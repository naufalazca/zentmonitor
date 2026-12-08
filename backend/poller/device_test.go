package poller

import (
	"context"
	"errors"
	"testing"

	"zentmonitor/models"
)

func icmpMetric() models.Metric     { return models.Metric{Metric: "icmp.up", Value: 1} }
func icmpDownMetric() models.Metric { return models.Metric{Metric: "icmp.up", Value: 0} }
func snmpMetric() models.Metric     { return models.Metric{Metric: "snmp.cpu.load", Value: 5} }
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
		name        string
		kind        models.Kind
		credHost    string
		icmpMs      []models.Metric
		icmpErr     error
		enrichMs    []models.Metric
		enrichErr   error
		wantLen     int
		wantErr     bool
		wantPing    bool
		wantEnrich  bool
	}{
		{"snmp both ok", models.KindSNMP, "", []models.Metric{icmpMetric()}, nil, []models.Metric{snmpMetric()}, nil, 2, false, true, true},
		{"snmp icmp ok snmp err", models.KindSNMP, "", []models.Metric{icmpMetric()}, nil, nil, boom, 1, false, true, true},
		{"dead host up=0", models.KindSNMP, "", []models.Metric{icmpDownMetric()}, nil, []models.Metric{snmpMetric()}, nil, 1, false, true, false},
		{"icmp err", models.KindSNMP, "", nil, boom, []models.Metric{snmpMetric()}, nil, 0, true, true, false},
		{"icmp kind ping only", models.KindICMP, "", []models.Metric{icmpMetric()}, nil, nil, nil, 1, false, true, false},
		{"script with cred gated", models.KindScript, "10.0.0.5", []models.Metric{icmpMetric()}, nil, []models.Metric{snmpMetric()}, nil, 2, false, true, true},
		{"script cred dead host", models.KindScript, "10.0.0.5", []models.Metric{icmpDownMetric()}, nil, []models.Metric{snmpMetric()}, nil, 1, false, true, false},
		{"script cred ping err", models.KindScript, "10.0.0.5", nil, boom, []models.Metric{snmpMetric()}, nil, 0, true, true, false},
		{"script without cred ungated", models.KindScript, "", nil, nil, []models.Metric{snmpMetric()}, nil, 1, false, false, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var enrichCalled, pingCalled bool
			icmpFn := func(context.Context, models.Target) ([]models.Metric, error) {
				pingCalled = true
				return c.icmpMs, c.icmpErr
			}
			ms, err := collectDevice(context.Background(),
				models.Target{Kind: c.kind, CredentialHost: c.credHost},
				icmpFn, stubFn(c.enrichMs, c.enrichErr, &enrichCalled), nil)
			if (err != nil) != c.wantErr {
				t.Fatalf("err=%v wantErr=%v", err, c.wantErr)
			}
			if len(ms) != c.wantLen {
				t.Fatalf("len=%d want %d", len(ms), c.wantLen)
			}
			if enrichCalled != c.wantEnrich {
				t.Fatalf("enrichCalled=%v want %v", enrichCalled, c.wantEnrich)
			}
			if pingCalled != c.wantPing {
				t.Fatalf("pingCalled=%v want %v", pingCalled, c.wantPing)
			}
		})
	}
}

func TestWantsIcmpGate(t *testing.T) {
	cases := []struct {
		kind     models.Kind
		credHost string
		want     bool
	}{
		{models.KindICMP, "", false},
		{models.KindSNMP, "", true},
		{models.KindScript, "10.0.0.5", true},
		{models.KindScript, "", false},
	}
	for _, c := range cases {
		t.Run(string(c.kind)+"/"+c.credHost, func(t *testing.T) {
			got := wantsIcmpGate(models.Target{Kind: c.kind, CredentialHost: c.credHost})
			if got != c.want {
				t.Fatalf("wantsIcmpGate=%v want %v", got, c.want)
			}
		})
	}
}
