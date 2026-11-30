package controllers

import (
	"context"
	"net/http"

	"zentmonitor/models"
	"zentmonitor/services"
)

type claimsKey struct{}

func withClaims(ctx context.Context, c *services.Claims) context.Context {
	return context.WithValue(ctx, claimsKey{}, c)
}

// ClaimsFrom returns the authenticated caller, or nil when the request never
// passed jwtAuth (only possible on public routes).
func ClaimsFrom(r *http.Request) *services.Claims {
	c, _ := r.Context().Value(claimsKey{}).(*services.Claims)
	return c
}

// RequireRole allows the request only when the caller's role is in the set.
func RequireRole(roles ...string) func(http.Handler) http.Handler {
	allowed := make(map[string]bool, len(roles))
	for _, role := range roles {
		allowed[role] = true
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims := ClaimsFrom(r)
			if claims == nil || !allowed[claims.Role] {
				writeError(w, http.StatusForbidden, "akses ditolak")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// corporateScope returns the corporate filter for the caller: clients are
// pinned to their own corporate, everyone else sees all (empty string).
func corporateScope(r *http.Request) string {
	claims := ClaimsFrom(r)
	if claims == nil || claims.Role != models.RoleClient || claims.CorporateID == nil {
		return ""
	}
	return *claims.CorporateID
}

// canAccessTarget reports whether the caller may see a given target. Clients are
// limited to their own corporate; unowned (NULL corporate) targets are global.
func canAccessTarget(r *http.Request, target models.Target) bool {
	scope := corporateScope(r)
	if scope == "" {
		return true
	}
	return target.CorporateID != nil && *target.CorporateID == scope
}
