package controllers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"zentmonitor/models"
	"zentmonitor/services"
	"zentmonitor/topology"
)

type fakeTopologyStore struct {
	targets   []models.Target
	layout    models.TopologyLayout
	savedUser *string
	deleted   bool
}

func (f *fakeTopologyStore) ListTargets(context.Context) ([]models.Target, error) {
	return f.targets, nil
}

func (f *fakeTopologyStore) GetTarget(_ context.Context, id string) (models.Target, error) {
	for _, t := range f.targets {
		if t.ID == id {
			return t, nil
		}
	}
	return models.Target{}, models.ErrNotFound
}

func (f *fakeTopologyStore) ListDeviceFingerprints(context.Context) ([]models.DeviceFingerprint, error) {
	return nil, nil
}

func (f *fakeTopologyStore) GetDeviceFingerprint(context.Context, string) (models.DeviceFingerprint, error) {
	return models.DeviceFingerprint{}, models.ErrNotFound
}

func (f *fakeTopologyStore) ListDeviceInterfaces(context.Context, string) ([]models.DeviceInterface, error) {
	return nil, nil
}

func (f *fakeTopologyStore) ListDiscoveredNeighbors(context.Context, string) ([]models.DiscoveredNeighbor, error) {
	return nil, nil
}

func (f *fakeTopologyStore) ListTopologyLinks(context.Context) ([]models.TopologyLink, error) {
	return nil, nil
}

func (f *fakeTopologyStore) GetTopologyLayout(_ context.Context, scope string) (models.TopologyLayout, error) {
	if f.layout.Positions == nil {
		return models.TopologyLayout{Scope: scope, Positions: map[string]models.TopologyNodePosition{}}, nil
	}
	return f.layout, nil
}

func (f *fakeTopologyStore) SaveTopologyLayout(_ context.Context, scope string, positions map[string]models.TopologyNodePosition, userID *string) (models.TopologyLayout, error) {
	f.savedUser = userID
	f.layout = models.TopologyLayout{Scope: scope, Positions: positions, UpdatedAt: time.Now()}
	return f.layout, nil
}

func (f *fakeTopologyStore) DeleteTopologyLayout(context.Context, string) error {
	f.deleted = true
	f.layout = models.TopologyLayout{Positions: map[string]models.TopologyNodePosition{}}
	return nil
}

func (f *fakeTopologyStore) LatestMetrics(context.Context, string) ([]models.Metric, error) {
	return nil, nil
}

type fakeTopologyScanner struct {
	started bool
	status  topology.ScanStatus
}

func (f *fakeTopologyScanner) TriggerScan(targetID string) (bool, topology.ScanStatus) {
	s := f.status
	s.TargetID = targetID
	return f.started, s
}

func (f *fakeTopologyScanner) Status() topology.ScanStatus {
	return f.status
}

func newTestTopologyRouter(store *fakeTopologyStore, scanner *fakeTopologyScanner) http.Handler {
	auth := services.NewAuthService(nil, []byte(testSecret))
	srv := &Server{
		Auth:     auth,
		Topology: services.NewTopologyService(store, scanner),
	}
	return NewRouter(srv, "", nil)
}

func TestTopologyRBAC(t *testing.T) {
	router := newTestTopologyRouter(&fakeTopologyStore{}, &fakeTopologyScanner{started: true})
	cases := []struct {
		name   string
		role   string
		method string
		path   string
		want   int
	}{
		{"client denied GET", models.RoleClient, http.MethodGet, "/api/topology", http.StatusForbidden},
		{"client denied POST scan", models.RoleClient, http.MethodPost, "/api/topology/scan", http.StatusForbidden},
		{"manager allowed GET", models.RoleManager, http.MethodGet, "/api/topology", http.StatusOK},
		{"superadmin allowed GET", models.RoleSuperadmin, http.MethodGet, "/api/topology", http.StatusOK},
		{"superadmin allowed scan status", models.RoleSuperadmin, http.MethodGet, "/api/topology/scan/status", http.StatusOK},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, nil)
			req.Header.Set("Authorization", "Bearer "+mintToken(t, tc.role, nil, time.Now().Add(time.Hour)))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Errorf("%s %s (%s): code=%d want %d body=%s", tc.method, tc.path, tc.role, rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

func TestTopologyScanEmptyBodyAndSingleFlight(t *testing.T) {
	store := &fakeTopologyStore{}
	scanner := &fakeTopologyScanner{started: true, status: topology.ScanStatus{Running: true}}
	router := newTestTopologyRouter(store, scanner)
	token := mintToken(t, models.RoleManager, nil, time.Now().Add(time.Hour))

	req := httptest.NewRequest(http.MethodPost, "/api/topology/scan", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("empty POST /scan code=%d want 202 body=%s", rec.Code, rec.Body.String())
	}

	scanner.started = false
	req2 := httptest.NewRequest(http.MethodPost, "/api/topology/scan", bytes.NewBufferString(`{}`))
	req2.Header.Set("Authorization", "Bearer "+token)
	rec2 := httptest.NewRecorder()
	router.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("already running POST /scan code=%d want 200 body=%s", rec2.Code, rec2.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(rec2.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if body["already_running"] != true {
		t.Fatalf("expected already_running=true, got %+v", body)
	}
}

func TestTopologyScanRejectsNonSNMPTarget(t *testing.T) {
	store := &fakeTopologyStore{
		targets: []models.Target{{ID: "t-icmp", Name: "PingOnly", Kind: models.KindICMP}},
	}
	router := newTestTopologyRouter(store, &fakeTopologyScanner{started: true})
	token := mintToken(t, models.RoleSuperadmin, nil, time.Now().Add(time.Hour))

	req := httptest.NewRequest(http.MethodPost, "/api/topology/scan", bytes.NewBufferString(`{"target_id":"t-icmp"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("non-SNMP target scan code=%d want 400 body=%s", rec.Code, rec.Body.String())
	}
}

func TestTopologyLayoutSaveValidationAndReset(t *testing.T) {
	store := &fakeTopologyStore{}
	router := newTestTopologyRouter(store, &fakeTopologyScanner{})
	token := mintToken(t, models.RoleManager, nil, time.Now().Add(time.Hour))

	// Invalid empty node key.
	reqBad := httptest.NewRequest(http.MethodPut, "/api/topology/layout", bytes.NewBufferString(`{"positions":{"":{"x":10,"y":20}}}`))
	reqBad.Header.Set("Authorization", "Bearer "+token)
	recBad := httptest.NewRecorder()
	router.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusBadRequest {
		t.Fatalf("empty key code=%d want 400 body=%s", recBad.Code, recBad.Body.String())
	}

	// Valid save.
	reqOK := httptest.NewRequest(http.MethodPut, "/api/topology/layout", bytes.NewBufferString(`{"positions":{"target:r1":{"x":100,"y":200}}}`))
	reqOK.Header.Set("Authorization", "Bearer "+token)
	recOK := httptest.NewRecorder()
	router.ServeHTTP(recOK, reqOK)
	if recOK.Code != http.StatusOK {
		t.Fatalf("save layout code=%d want 200 body=%s", recOK.Code, recOK.Body.String())
	}

	// Reset.
	reqDel := httptest.NewRequest(http.MethodDelete, "/api/topology/layout", nil)
	reqDel.Header.Set("Authorization", "Bearer "+token)
	recDel := httptest.NewRecorder()
	router.ServeHTTP(recDel, reqDel)
	if recDel.Code != http.StatusNoContent || !store.deleted {
		t.Fatalf("reset layout code=%d deleted=%v want 204/true", recDel.Code, store.deleted)
	}
}
