package controllers

import (
	"net/http/httptest"
	"testing"

	"zentmonitor/models"
	"zentmonitor/services"
)

func strPtr(s string) *string { return &s }

func claimsFor(role string, corp *string) *services.Claims {
	return &services.Claims{UserID: "u", Role: role, CorporateID: corp}
}

// canAccessTarget is the read gate for a single target: clients may only read
// their own corporate's devices, while unowned (NULL) targets stay global.
func TestCanAccessTarget(t *testing.T) {
	own := models.Target{ID: "own", CorporateID: strPtr("corp-a")}
	other := models.Target{ID: "other", CorporateID: strPtr("corp-b")}
	global := models.Target{ID: "global", CorporateID: nil}

	clientReq := httptest.NewRequest("GET", "/api/targets/own", nil)
	clientReq = clientReq.WithContext(withClaims(clientReq.Context(), claimsFor(models.RoleClient, strPtr("corp-a"))))

	adminReq := httptest.NewRequest("GET", "/api/targets/other", nil)
	adminReq = adminReq.WithContext(withClaims(adminReq.Context(), claimsFor(models.RoleSuperadmin, nil)))

	if !canAccessTarget(clientReq, own) {
		t.Error("client must read its own corporate's target")
	}
	if canAccessTarget(clientReq, other) {
		t.Error("client must not read another corporate's target")
	}
	if canAccessTarget(clientReq, global) {
		t.Error("client must not read unowned targets")
	}
	if !canAccessTarget(adminReq, other) {
		t.Error("superadmin must read every target")
	}
}
