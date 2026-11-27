// Package services holds business logic that sits between the HTTP
// controllers and the models (database) layer.
package services

import (
	"encoding/json"

	"zentmonitor/models"
)

// ValidationError signals a bad request (maps to HTTP 400).
type ValidationError struct{ Msg string }

func (e *ValidationError) Error() string { return e.Msg }

func normalizeTarget(t *models.Target) error {
	if t.Name == "" {
		return &ValidationError{"name required"}
	}
	if !t.Kind.Valid() {
		return &ValidationError{"kind must be icmp, snmp or script"}
	}
	if len(t.Config) == 0 {
		t.Config = json.RawMessage(`{}`)
	}
	if !json.Valid(t.Config) {
		return &ValidationError{"config must be valid JSON"}
	}
	if t.IntervalSeconds <= 0 {
		t.IntervalSeconds = 60
	}
	if t.TimeoutSeconds <= 0 {
		t.TimeoutSeconds = 10
	}
	return nil
}
