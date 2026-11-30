package models

import "testing"

func TestDecodePageWidgets(t *testing.T) {
	// Legacy rows store plain strings; current rows store entry objects. Both
	// must decode, and the legacy graph string must keep its unique id.
	raw := []byte(`["stats","devices","graph:abc",{"id":"health","type":"health"},{"type":"graph","id":"graph:def","config":{"deviceId":"d1","groups":["cpu"],"interfaces":[],"rangeMs":3600000,"bucketSeconds":60}}]`)
	widgets, err := decodePageWidgets(raw)
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(widgets) != 5 {
		t.Fatalf("expected 5 widgets, got %d", len(widgets))
	}
	if widgets[2].ID != "graph:abc" || widgets[2].Type != "graph" {
		t.Fatalf("legacy graph mismatch: %+v", widgets[2])
	}
	if widgets[3].ID != "health" || widgets[3].Type != "health" {
		t.Fatalf("entry mismatch: %+v", widgets[3])
	}
	if widgets[4].Config == nil || widgets[4].Config.DeviceID != "d1" {
		t.Fatalf("config lost: %+v", widgets[4])
	}
}
