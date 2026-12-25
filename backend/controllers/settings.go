package controllers

import (
	"bytes"
	"image"
	// Register decoders so image.Decode accepts the formats we allow.
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"zentmonitor/models"
)

// maxLogoBytes caps the uploaded file so a bogus client cannot fill the volume.
const maxLogoBytes = 5 << 20

type companySettings struct {
	Name    string `json:"name"`
	LogoURL string `json:"logo_url"`
	HasLogo bool   `json:"has_logo"`
}

func (s *Server) getCompanySettings(w http.ResponseWriter, r *http.Request) {
	_, err := os.Stat(s.CompanyLogoPath)
	hasLogo := err == nil
	writeJSON(w, http.StatusOK, companySettings{
		Name:    s.CompanyName,
		LogoURL: "/api/settings/logo",
		HasLogo: hasLogo,
	})
}

// getCompanyLogo streams the uploaded logo. Authenticated but not role-gated:
// the logo is the publisher's mark on every report, not customer data.
func (s *Server) getCompanyLogo(w http.ResponseWriter, r *http.Request) {
	b, err := os.ReadFile(s.CompanyLogoPath)
	if err != nil {
		writeError(w, http.StatusNotFound, "logo belum diunggah")
		return
	}
	w.Header().Set("Content-Type", http.DetectContentType(b))
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(b)
}

// uploadCompanyLogo accepts one PNG/JPEG image, verifies it decodes, and writes
// it atomically so a crash mid-write cannot leave a truncated logo behind.
func (s *Server) uploadCompanyLogo(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxLogoBytes)
	if err := r.ParseMultipartForm(maxLogoBytes); err != nil {
		writeError(w, http.StatusBadRequest, "file terlalu besar atau tidak valid")
		return
	}
	file, _, err := r.FormFile("logo")
	if err != nil {
		writeError(w, http.StatusBadRequest, "field logo wajib diisi")
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxLogoBytes+1))
	if err != nil || len(data) > maxLogoBytes {
		writeError(w, http.StatusBadRequest, "file terlalu besar")
		return
	}
	// Decode is the real trust boundary: it rejects a renamed non-image even
	// when the declared content-type claims PNG.
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "png" && format != "jpeg") {
		writeError(w, http.StatusBadRequest, "hanya PNG atau JPEG yang diizinkan")
		return
	}
	if cfg.Width <= 0 || cfg.Height <= 0 {
		writeError(w, http.StatusBadRequest, "gambar tidak valid")
		return
	}

	if err := writeFileAtomic(s.CompanyLogoPath, data); err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, companySettings{
		Name:    s.CompanyName,
		LogoURL: "/api/settings/logo",
		HasLogo: true,
	})
}

func (s *Server) getSLASettings(w http.ResponseWriter, r *http.Request) {
	cfg, err := s.Settings.SLA(r.Context())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) updateSLASettings(w http.ResponseWriter, r *http.Request) {
	var req models.SLASettings
	if !decodeJSON(w, r, &req) {
		return
	}
	saved, err := s.Settings.UpdateSLA(r.Context(), req, callerID(r))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

// writeFileAtomic writes to a sibling temp file and renames it into place so a
// reader never sees a half-written logo.
func writeFileAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}
	tmp, err := os.CreateTemp(dir, ".logo-*"+strings.ToLower(filepath.Ext(path)))
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpName)
		return err
	}
	return os.Rename(tmpName, path)
}
