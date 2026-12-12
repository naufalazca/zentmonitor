package services

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"log/slog"
	"strings"
	"time"

	_ "image/png" // registers the PNG decoder so image.Decode accepts screenshots

	"golang.org/x/image/draw"

	"zentmonitor/models"
)

// SlugName reduces a device name to a filename- and object-key-safe slug,
// falling back to "device" when nothing survives. Shared by RFO PDF filenames
// and incident photo bucket keys so both read like the device list.
func SlugName(target string) string {
	keep := make([]rune, 0, len(target))
	for _, r := range target {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
			keep = append(keep, r)
		// A dot is kept so a host/IP survives as "10.66.3.1"; filenames may
		// contain it anywhere after the first character.
		case r == '-' || r == '_' || r == '.':
			keep = append(keep, r)
		default:
			keep = append(keep, '-')
		}
	}
	slug := string(keep)
	if slug == "" {
		return "device"
	}
	return slug
}

// authorizeIncident loads the incident and folds the corporate scope through
// its target, so a client-scoped caller can only reach incidents of devices
// in their own corporate — the same rule UpdateIncident applies to its target.
func (s *IncidentService) authorizeIncident(ctx context.Context, incidentID, corporateID string) (models.Incident, error) {
	inc, err := s.db.GetIncident(ctx, incidentID)
	if err != nil {
		return models.Incident{}, err
	}
	if err := s.authorizeTarget(ctx, inc.TargetID, corporateID); err != nil {
		return models.Incident{}, err
	}
	return inc, nil
}

// ListActions returns one incident's action log, oldest first.
func (s *IncidentService) ListActions(ctx context.Context, incidentID, corporateID string) ([]models.IncidentAction, error) {
	if _, err := s.authorizeIncident(ctx, incidentID, corporateID); err != nil {
		return nil, err
	}
	return s.db.ListIncidentActions(ctx, incidentID)
}

// CreateAction appends one entry to the incident's action log. userID may be
// nil when the actor is unknown.
func (s *IncidentService) CreateAction(ctx context.Context, incidentID, action string, userID *string, corporateID string) (models.IncidentAction, error) {
	action = strings.TrimSpace(action)
	if action == "" {
		return models.IncidentAction{}, &ValidationError{"action required"}
	}
	if _, err := s.authorizeIncident(ctx, incidentID, corporateID); err != nil {
		return models.IncidentAction{}, err
	}
	return s.db.CreateIncidentAction(ctx, incidentID, action, userID)
}

// DeleteAction removes one log entry. The photo object is deleted best-effort:
// a stale bucket object is cosmetic litter, while failing the whole delete
// over it would leave an action the user explicitly asked to remove.
func (s *IncidentService) DeleteAction(ctx context.Context, incidentID, actionID, corporateID string, storage *R2Storage) error {
	if _, err := s.authorizeIncident(ctx, incidentID, corporateID); err != nil {
		return err
	}
	act, err := s.db.GetIncidentAction(ctx, incidentID, actionID)
	if err != nil {
		return err
	}
	if act.PhotoKey != nil && storage.Enabled() {
		if err := storage.Delete(ctx, *act.PhotoKey); err != nil {
			slog.Warn("incident action photo delete skipped", "key", *act.PhotoKey, "err", err)
		}
	}
	return s.db.DeleteIncidentAction(ctx, incidentID, actionID)
}

// SaveActionPhoto validates, downscales, and stores a photo for one action,
// then records the object key on the row. Photos are re-encoded to JPEG on a
// white background so alpha channels, color profiles, and unsupported quirks
// cannot produce a broken or bloated object in the bucket.
func (s *IncidentService) SaveActionPhoto(ctx context.Context, incidentID, actionID, corporateID string, data []byte, storage *R2Storage) (models.IncidentAction, error) {
	inc, err := s.authorizeIncident(ctx, incidentID, corporateID)
	if err != nil {
		return models.IncidentAction{}, err
	}
	target, err := s.db.GetTarget(ctx, inc.TargetID)
	if err != nil {
		return models.IncidentAction{}, err
	}
	act, err := s.db.GetIncidentAction(ctx, incidentID, actionID)
	if err != nil {
		return models.IncidentAction{}, err
	}
	if !storage.Enabled() {
		return models.IncidentAction{}, &ValidationError{"penyimpanan foto belum dikonfigurasi"}
	}
	if len(data) > 10<<20 {
		return models.IncidentAction{}, &ValidationError{"foto terlalu besar"}
	}
	// DecodeConfig reads only the header; use its reported format instead of
	// sniffing magic bytes so the reject list matches what Decode will pick.
	// The dimension cap is a memory guard: a tiny PNG claiming 40000x40000
	// pixels would otherwise allocate ~6.4GB on Decode before any size check
	// could run.
	const maxDim = 8000
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "png" && format != "jpeg") {
		return models.IncidentAction{}, &ValidationError{"hanya PNG atau JPEG yang diizinkan"}
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > maxDim || cfg.Height > maxDim {
		return models.IncidentAction{}, &ValidationError{"dimensi gambar tidak valid"}
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return models.IncidentAction{}, &ValidationError{"hanya PNG atau JPEG yang diizinkan"}
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	scaled := false
	if w > 1600 || h > 1600 {
		scale := 1600 / float64(max(w, h))
		b = image.Rect(0, 0, max(1, int(float64(w)*scale)), max(1, int(float64(h)*scale)))
		scaled = true
	}
	// White base flattens transparency (PNG alpha); JPEG has no alpha channel.
	canvas := image.NewRGBA(b)
	draw.Draw(canvas, canvas.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	if scaled {
		draw.CatmullRom.Scale(canvas, canvas.Bounds(), img, img.Bounds(), draw.Over, nil)
	} else {
		draw.Draw(canvas, canvas.Bounds(), img, img.Bounds().Min, draw.Over)
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, canvas, &jpeg.Options{Quality: 85}); err != nil {
		return models.IncidentAction{}, err
	}
	// Key layout: incidents/<device-slug>/<upload-date>/<actionId>.jpg. The
	// slug comes from the incident's target so bucket folders read like the
	// device list; re-uploading after a device rename writes a new key (the
	// old object is replaced via the key recorded on the row, so nothing
	// dangles). Everything is re-encoded to JPEG, so the extension is stable.
	day := time.Now().UTC().Format("2006-01-02")
	key := fmt.Sprintf("incidents/%s/%s/%s.jpg", SlugName(target.Name), day, actionID)
	if err := storage.Put(ctx, key, buf.Bytes(), "image/jpeg"); err != nil {
		return models.IncidentAction{}, err
	}
	// Best-effort cleanup of the previous object when a re-upload moved the
	// key (device renamed or another day); stale objects are only litter.
	if act.PhotoKey != nil && *act.PhotoKey != key && storage.Enabled() {
		if err := storage.Delete(ctx, *act.PhotoKey); err != nil {
			slog.Warn("old action photo delete skipped", "key", *act.PhotoKey, "err", err)
		}
	}
	return s.db.UpdateIncidentActionPhoto(ctx, incidentID, actionID, key)
}

// ActionPhoto returns the stored photo bytes and content type for one action.
// A missing photo surfaces as ErrNotFound just like a missing action.
func (s *IncidentService) ActionPhoto(ctx context.Context, incidentID, actionID, corporateID string, storage *R2Storage) ([]byte, string, error) {
	if _, err := s.authorizeIncident(ctx, incidentID, corporateID); err != nil {
		return nil, "", err
	}
	act, err := s.db.GetIncidentAction(ctx, incidentID, actionID)
	if err != nil {
		return nil, "", err
	}
	if act.PhotoKey == nil {
		return nil, "", models.ErrNotFound
	}
	if !storage.Enabled() {
		// The row references a bucket the deployment cannot reach; fail as a
		// missing photo instead of panicking on the disabled client.
		return nil, "", models.ErrNotFound
	}
	return storage.Get(ctx, *act.PhotoKey)
}
