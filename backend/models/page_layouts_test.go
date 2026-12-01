package models

import "testing"

func TestDecodePageWidgets(t *testing.T) {
	// Legacy rows store plain strings; current rows store entry objects. Both
	// must decode, and the legacy graph string must keep its unique id.
	raw := []byte(`["stats","devices","graph:abc","card:xyz",{"id":"health","type":"health"},{"type":"graph","id":"graph:def","config":{"deviceId":"d1","groups":["cpu"],"interfaces":[],"rangeMs":3600000,"bucketSeconds":60}}]`)
	widgets, err := decodePageWidgets(raw)
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(widgets) != 6 {
		t.Fatalf("expected 6 widgets, got %d", len(widgets))
	}
	if widgets[2].ID != "graph:abc" || widgets[2].Type != "graph" {
		t.Fatalf("legacy graph mismatch: %+v", widgets[2])
	}
	if widgets[3].ID != "card:xyz" || widgets[3].Type != "card" {
		t.Fatalf("legacy card mismatch: %+v", widgets[3])
	}
	if widgets[4].ID != "health" || widgets[4].Type != "health" {
		t.Fatalf("entry mismatch: %+v", widgets[4])
	}
	if widgets[5].Config == nil || widgets[5].Config.DeviceID != "d1" {
		t.Fatalf("config lost: %+v", widgets[5])
	}
}
