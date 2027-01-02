package services

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"

	"zentmonitor/models"
)

// TargetService handles target CRUD and triggers a poller reload after
// mutations so changes apply without a restart.
type TargetService struct {
	db     *models.DB
	reload func()
	geo    *GeoIP
}

func NewTargetService(db *models.DB, reload func(), geo *GeoIP) *TargetService {
	return &TargetService{db: db, reload: reload, geo: geo}
}

// snmpSelection is the part of an SNMP config the update diff cares about.
type snmpSelection struct {
	Interfaces []string          `json:"interfaces"`
	Labels     map[string]string `json:"interface_labels"`
}

func parseSelection(raw json.RawMessage) snmpSelection {
	var s snmpSelection
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &s)
	}
	return s
}

// InterfaceRemovalError signals that the update would stop polling interfaces
// and delete their metrics. The client must re-send with
// confirm_removed_interfaces to proceed.
type InterfaceRemovalError struct {
	Removed []string
	Labels  map[string]string
}

func (e *InterfaceRemovalError) Error() string {
	return "menghapus interface akan menghapus metricsnya; konfirmasi diperlukan"
}

type UpdateResult struct {
	Target   models.Target
	Warnings []string
}

// List returns targets, scoped to a single corporate when corporateID is set
// (client role). An empty id returns every target for global roles.
func (s *TargetService) List(ctx context.Context, corporateID string) ([]models.Target, error) {
	return s.db.ListTargetsByCorporate(ctx, corporateID)
}

func (s *TargetService) Get(ctx context.Context, id string) (models.Target, error) {
	return s.db.GetTarget(ctx, id)
}

func (s *TargetService) Create(ctx context.Context, t models.Target) (models.Target, error) {
	t.CorporateID = normalizeCorporate(t.CorporateID)
	t.VendorID = emptyToNil(t.VendorID)
	t.CircuitID = emptyToNil(t.CircuitID)
	if t.SLATargetPct != nil && *t.SLATargetPct == 0 {
		t.SLATargetPct = nil
	}
	if err := normalizeTarget(&t); err != nil {
		return models.Target{}, err
	}
	if err := validateKindConfig(&t); err != nil {
		return models.Target{}, err
	}
	s.enrichGeo(&t)
	out, err := s.db.CreateTarget(ctx, t)
	if err == nil {
		s.triggerReload()
	}
	return out, err
}

// Update replaces a target. When the SNMP interface allowlist shrinks, the
// metrics of the removed interfaces are deleted — after an explicit
// confirmation so a stale client cannot wipe data silently.
func (s *TargetService) Update(ctx context.Context, t models.Target, confirm []string) (UpdateResult, error) {
	existing, err := s.db.GetTarget(ctx, t.ID)
	if err != nil {
		return UpdateResult{}, err
	}
	if t.Kind == "" {
		t.Kind = existing.Kind
	}
	// Absent corporate_id (nil) means "unchanged": preserve the current owner.
	// An explicit empty string clears it (Unassigned). Without this, any partial
	// PUT would silently move the device out of its corporate.
	if t.CorporateID == nil {
		t.CorporateID = existing.CorporateID
	}
	// Same convention for vendor/circuit: nil keeps the stored value, an
	// explicit empty string clears it (NULL).
	if t.VendorID == nil {
		t.VendorID = existing.VendorID
	} else {
		t.VendorID = emptyToNil(t.VendorID)
	}
	if t.CircuitID == nil {
		t.CircuitID = existing.CircuitID
	} else {
		t.CircuitID = emptyToNil(t.CircuitID)
	}
	// SLA target override: nil keeps the stored value, an explicit 0 clears it.
	if t.SLATargetPct == nil {
		t.SLATargetPct = existing.SLATargetPct
	} else if *t.SLATargetPct == 0 {
		t.SLATargetPct = nil
	}
	t.CorporateID = normalizeCorporate(t.CorporateID)
	if err := normalizeTarget(&t); err != nil {
		return UpdateResult{}, err
	}
	if err := validateKindConfig(&t); err != nil {
		return UpdateResult{}, err
	}
	s.enrichGeo(&t)

	oldSel := parseSelection(existing.Config)
	removed := removedInterfaces(oldSel.Interfaces, parseSelection(t.Config).Interfaces)
	if len(removed) > 0 && !allConfirmed(removed, confirm) {
		return UpdateResult{}, &InterfaceRemovalError{
			Removed: removed,
			Labels:  s.labelsFor(ctx, t.ID, removed, oldSel.Labels),
		}
	}

	out, err := s.db.UpdateTarget(ctx, t)
	if err != nil {
		return UpdateResult{}, err
	}
	s.triggerReload()

	var result UpdateResult
	result.Target = out
	if len(removed) > 0 {
		if _, err := s.db.DeleteInterfaceMetrics(ctx, t.ID, removed); err != nil {
			slog.Error("delete interface metrics failed; config updated, metrics orphaned",
				"target", t.ID, "interfaces", removed, "err", err)
			result.Warnings = append(result.Warnings,
				"Polling interface sudah berhenti, tetapi metrics lama gagal dihapus (cek log server).")
		}
	}
	return result, nil
}

func (s *TargetService) Delete(ctx context.Context, id string) error {
	err := s.db.DeleteTarget(ctx, id)
	if err == nil {
		s.triggerReload()
	}
	return err
}

// removedInterfaces returns the old allowlist entries missing from the new one,
// order-stable by first appearance in old.
func removedInterfaces(oldIDs, newIDs []string) []string {
	keep := make(map[string]bool, len(newIDs))
	for _, id := range newIDs {
		keep[id] = true
	}
	var removed []string
	for _, id := range oldIDs {
		if !keep[id] {
			removed = append(removed, id)
		}
	}
	return removed
}

// labelsFor fills interface descriptions for the confirmation prompt. Stored
// config labels win; missing ones fall back to the freshest ifDescr the poller
// recorded, so the user confirms by name even on legacy configs.
func (s *TargetService) labelsFor(ctx context.Context, targetID string, removed []string, stored map[string]string) map[string]string {
	out := make(map[string]string, len(removed))
	missing := false
	for _, id := range removed {
		if name := stored[id]; name != "" {
			out[id] = name
		} else {
			missing = true
		}
	}
	if !missing {
		return out
	}
	ms, err := s.db.LatestMetrics(ctx, targetID)
	if err != nil {
		return out
	}
	for _, m := range ms {
		idx, _ := m.Labels["ifIndex"].(string)
		name, _ := m.Labels["name"].(string)
		if idx == "" || name == "" || out[idx] != "" {
			continue
		}
		out[idx] = name
	}
	return out
}

func allConfirmed(removed, confirm []string) bool {
	ok := make(map[string]bool, len(confirm))
	for _, id := range confirm {
		ok[id] = true
	}
	for _, id := range removed {
		if !ok[id] {
			return false
		}
	}
	return true
}

// validateKindConfig runs kind-specific config checks after normalization.
func validateKindConfig(t *models.Target) error {
	switch t.Kind {
	case models.KindSNMP:
		if err := validateSNMPConfig(t.Config); err != nil {
			return err
		}
		return validateICMPConfig(t.Config)
	case models.KindICMP:
		return validateICMPConfig(t.Config)
	}
	return nil
}

func (s *TargetService) triggerReload() {
	if s.reload != nil {
		s.reload()
	}
}

// enrichGeo fills the target's IP ownership/country from the local MMDB. It is
// best-effort: a missing database, a hostname host, or a lookup miss leaves the
// fields nil so target creation is never blocked by geo.
func (s *TargetService) enrichGeo(t *models.Target) {
	if s.geo == nil {
		return
	}
	host := configHost(t.Config)
	if host == "" {
		return
	}
	if geo := s.geo.Lookup(host); geo != nil {
		t.GeoFields = *geo
	}
}

// configHost pulls the polled host out of a target config. icmp and snmp both
// use "host"; script targets resolve theirs from the credential host joined at
// read time, carried in CredentialHost.
func configHost(raw json.RawMessage) string {
	var cfg struct {
		Host string `json:"host"`
	}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &cfg)
	}
	return strings.TrimSpace(cfg.Host)
}

// normalizeCorporate trims a corporate id and treats an explicit empty string as
// an unassign (NULL). A nil pointer means "not provided" and stays nil.
func normalizeCorporate(id *string) *string {
	if id == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*id)
	if trimmed == "" {
		return nil
	}
	return &trimmed
}

// emptyToNil trims an optional string and turns an explicit empty one into
// NULL, so clearing a field persists as NULL.
func emptyToNil(s *string) *string {
	if s == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*s)
	if trimmed == "" {
		return nil
	}
	return &trimmed
}
