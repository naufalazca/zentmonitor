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
	if widgets[5].Config == nil {
		t.Fatalf("config lost: %+v", widgets[5])
	}
	// Legacy flat single-device config folds into the Devices list on decode.
	if len(widgets[5].Config.Devices) != 1 ||
		widgets[5].Config.Devices[0].DeviceID != "d1" {
		t.Fatalf("legacy config not normalized: %+v", widgets[5].Config)
	}
	if widgets[5].Config.DeviceID != "" {
		t.Fatalf("legacy deviceId not cleared: %+v", widgets[5].Config)
	}
}

func TestDecodeMultiDeviceConfig(t *testing.T) {
	raw := []byte(`[{"id":"graph:abc","type":"graph","config":{"devices":[{"deviceId":"d1","metrics":["icmp.rtt_avg_ms"],"interfaces":[]},{"deviceId":"d2","metrics":["icmp.jitter_ms"],"interfaces":[]}],"rangeMs":3600000,"bucketSeconds":60}}]`)
	widgets, err := decodePageWidgets(raw)
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	config := widgets[0].Config
	if config == nil || len(config.Devices) != 2 {
		t.Fatalf("expected 2 devices, got %+v", config)
	}
	if config.Devices[0].DeviceID != "d1" || config.Devices[1].DeviceID != "d2" {
		t.Fatalf("device order lost: %+v", config.Devices)
	}
	if config.RangeMs != 3600000 || config.BucketSeconds != 60 {
		t.Fatalf("range/bucket lost: %+v", config)
	}
}
