package poller

import (
	"context"
	"errors"
	"testing"

	"zentmonitor/models"
)

func icmpMetric() models.Metric  { return models.Metric{Metric: "icmp.up", Value: 1} }
func snmpMetric() models.Metric  { return models.Metric{Metric: "snmp.cpu.load", Value: 5} }
func stubFn(ms []models.Metric, err error, called *bool) collectFn {
	return func(context.Context, models.Target) ([]models.Metric, error) {
		if called != nil {
			*called = true
		}
		return ms, err
	}
}

func TestCollectDevice(t *testing.T) {
	boom := errors.New("boom")
	cases := []struct {
		name      string
		kind      models.Kind
		icmpMs    []models.Metric
		icmpErr   error
		snmpMs    []models.Metric
		snmpErr   error
		wantLen   int
		wantErr   bool
		wantSnmp  bool
	}{
		{"snmp both ok", models.KindSNMP, []models.Metric{icmpMetric()}, nil, []models.Metric{snmpMetric()}, nil, 2, false, true},
		{"snmp icmp only", models.KindSNMP, []models.Metric{icmpMetric()}, nil, nil, boom, 1, false, true},
		{"snmp snmp only", models.KindSNMP, nil, boom, []models.Metric{snmpMetric()}, nil, 1, false, true},
		{"snmp both fail", models.KindSNMP, nil, boom, nil, boom, 0, true, true},
		{"icmp kind ping only", models.KindICMP, []models.Metric{icmpMetric()}, nil, nil, nil, 1, false, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var snmpCalled bool
			ms, err := collectDevice(context.Background(), models.Target{Kind: c.kind},
				stubFn(c.icmpMs, c.icmpErr, nil), stubFn(c.snmpMs, c.snmpErr, &snmpCalled))
			if (err != nil) != c.wantErr {
				t.Fatalf("err=%v wantErr=%v", err, c.wantErr)
			}
			if len(ms) != c.wantLen {
				t.Fatalf("len=%d want %d", len(ms), c.wantLen)
			}
			if snmpCalled != c.wantSnmp {
				t.Fatalf("snmpCalled=%v want %v", snmpCalled, c.wantSnmp)
			}
		})
	}
}
