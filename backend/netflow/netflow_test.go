package netflow

import (
	"encoding/binary"
	"net/netip"
	"testing"
	"time"

	protoproducer "github.com/netsampler/goflow2/v2/producer/proto"
	"github.com/netsampler/goflow2/v2/utils"

	"zentmonitor/models"
)

type fakeGeo map[string]*models.GeoFields

func (f fakeGeo) Lookup(ip string) *models.GeoFields { return f[ip] }

func ptr(s string) *string { return &s }

var testGeo = fakeGeo{
	"8.8.8.8": {IPASN: ptr("AS15169"), ASName: ptr("Google LLC"), CountryCode: ptr("US")},
	"1.1.1.1": {IPASN: ptr("AS13335"), ASName: ptr("Cloudflare, Inc."), CountryCode: ptr("US")},
}

func TestAggregatorClassifiesDirectionAndSumsByAS(t *testing.T) {
	a := newAggregator(testGeo, nil)
	base := time.Date(2026, 1, 2, 3, 4, 10, 0, time.UTC)

	msg := func(src, dst []byte, bytes uint64) *protoproducer.ProtoProducerMessage {
		m := &protoproducer.ProtoProducerMessage{}
		m.TimeReceivedNs = uint64(base.UnixNano())
		m.SamplerAddress = []byte{10, 0, 0, 1}
		m.SrcAddr = src
		m.DstAddr = dst
		m.Proto = 6
		m.SrcPort = 40000
		m.DstPort = 443
		m.Bytes = bytes
		m.Packets = 2
		return m
	}

	for _, m := range []*protoproducer.ProtoProducerMessage{
		// local -> public: upload to Google
		msg([]byte{192, 168, 1, 10}, []byte{8, 8, 8, 8}, 100),
		msg([]byte{192, 168, 1, 11}, []byte{8, 8, 8, 8}, 50),
		// public -> CGNAT NAT: download from Cloudflare (header dst is local)
		msg([]byte{1, 1, 1, 1}, []byte{100, 67, 0, 2}, 30),
		// local <-> local and public <-> public: not attributable, dropped
		msg([]byte{192, 168, 1, 10}, []byte{192, 168, 1, 20}, 20),
		msg([]byte{8, 8, 8, 8}, []byte{1, 1, 1, 1}, 70),
	} {
		if _, _, err := a.Format(m); err != nil {
			t.Fatal(err)
		}
	}

	// Same minute is still open: nothing flushed yet.
	if got := a.takeBefore(base.Truncate(time.Minute)); len(got) != 0 {
		t.Fatalf("expected no rows before minute closes, got %d", len(got))
	}

	rows := a.takeBefore(base.Truncate(time.Minute).Add(time.Minute))
	if len(rows) != 2 {
		t.Fatalf("expected 2 AS/direction rows, got %d: %+v", len(rows), rows)
	}
	byKey := map[string]models.FlowASAggregate{}
	for _, r := range rows {
		byKey[r.ASN+"/"+r.Direction] = r
	}
	if g := byKey["AS15169/upload"]; g.Bytes != 150 || g.Flows != 2 || g.Packets != 4 || g.ASName != "Google LLC" || g.Country != "US" || g.Exporter != "10.0.0.1" {
		t.Fatalf("unexpected Google upload row: %+v", g)
	}
	if c := byKey["AS13335/download"]; c.Bytes != 30 || c.Flows != 1 || c.ASName != "Cloudflare, Inc." {
		t.Fatalf("unexpected Cloudflare download row: %+v", c)
	}

	// Per-IP breakdown: 8.8.8.8 upload sums both local sources, 1.1.1.1 download
	// is kept separate.
	ipRows := a.takeIPsBefore(base.Truncate(time.Minute).Add(time.Minute))
	if len(ipRows) != 2 {
		t.Fatalf("expected 2 IP/direction rows, got %d: %+v", len(ipRows), ipRows)
	}
	ipByKey := map[string]models.FlowASIPAggregate{}
	for _, r := range ipRows {
		ipByKey[r.IP+"/"+r.Direction] = r
	}
	if g := ipByKey["8.8.8.8/upload"]; g.Bytes != 150 || g.Flows != 2 || g.ASN != "AS15169" {
		t.Fatalf("unexpected Google IP row: %+v", g)
	}
	if c := ipByKey["1.1.1.1/download"]; c.Bytes != 30 || c.Flows != 1 {
		t.Fatalf("unexpected Cloudflare IP row: %+v", c)
	}
	if got := a.takeIPsBefore(base.Truncate(time.Minute).Add(time.Minute)); len(got) != 0 {
		t.Fatalf("expected empty IP buckets after flush, got %d", len(got))
	}

	// Flushed buckets are removed.
	if got := a.takeBefore(base.Truncate(time.Minute).Add(time.Minute)); len(got) != 0 {
		t.Fatalf("expected empty after flush, got %d", len(got))
	}
}

// TestNetFlowPipeDecodesV9 runs a hand-built NetFlow v9 template+data packet
// through the same goflow2 pipe and producer the listener wires, proving the
// decoder, template store, and aggregator agree end to end.
func TestNetFlowPipeDecodesV9(t *testing.T) {
	cfg, err := (&protoproducer.ProducerConfig{}).Compile()
	if err != nil {
		t.Fatal(err)
	}
	prod, err := protoproducer.CreateProtoProducer(cfg, protoproducer.CreateSamplingSystem)
	if err != nil {
		t.Fatal(err)
	}
	agg := newAggregator(testGeo, nil)
	pipe := utils.NewNetFlowPipe(&utils.PipeConfig{Format: agg, Producer: prod})

	u16 := func(v []byte, x uint16) []byte { return binary.BigEndian.AppendUint16(v, x) }
	u32 := func(v []byte, x uint32) []byte { return binary.BigEndian.AppendUint32(v, x) }

	// Template flowset: 6 fields — IN_BYTES(1,4), IN_PKTS(2,4), PROTOCOL(4,1),
	// L4_SRC_PORT(7,2), IPV4_SRC_ADDR(8,4), IPV4_DST_ADDR(12,4).
	tpl := []byte{}
	tpl = u16(tpl, 256)
	tpl = u16(tpl, 6)
	for _, f := range [][2]uint16{{1, 4}, {2, 4}, {4, 1}, {7, 2}, {8, 4}, {12, 4}} {
		tpl = u16(tpl, f[0])
		tpl = u16(tpl, f[1])
	}
	flowset := u16(nil, 0)
	flowset = u16(flowset, uint16(4+len(tpl)))
	flowset = append(flowset, tpl...)

	data := []byte{}
	data = u16(data, 256)
	data = u16(data, 4+20) // fixed 20-byte payload incl. padding
	data = u32(data, 1500)
	data = u32(data, 10)
	data = append(data, 6)
	data = u16(data, 40000)
	data = append(data, 192, 168, 1, 10, 8, 8, 8, 8, 0) // local -> public = upload

	pkt := []byte{}
	pkt = u16(pkt, 9)
	pkt = u16(pkt, 2)
	pkt = u32(pkt, 12345)
	pkt = u32(pkt, 1700000000)
	pkt = u32(pkt, 1)
	pkt = u32(pkt, 42)
	pkt = append(pkt, flowset...)
	pkt = append(pkt, data...)

	at := time.Date(2026, 1, 2, 3, 4, 10, 0, time.UTC)
	msg := &utils.Message{
		Src:      netip.MustParseAddrPort("10.0.0.1:2055"),
		Received: at,
		Payload:  pkt,
	}
	if err := pipe.DecodeFlow(msg); err != nil {
		t.Fatalf("decode: %v", err)
	}

	rows := agg.takeBefore(at.Truncate(time.Minute).Add(time.Minute))
	if len(rows) != 1 {
		t.Fatalf("expected 1 AS row, got %d", len(rows))
	}
	r := rows[0]
	if r.Exporter != "10.0.0.1" || r.ASN != "AS15169" || r.ASName != "Google LLC" ||
		r.Direction != models.FlowUpload || r.Bytes != 1500 || r.Packets != 10 || r.Flows != 1 {
		t.Fatalf("unexpected decoded row: %+v", r)
	}
}

func TestIsLocalWithPrefixes(t *testing.T) {
	extra := []netip.Prefix{netip.MustParsePrefix("160.25.54.0/23")}
	if !isLocal(netip.MustParseAddr("160.25.54.13"), extra) {
		t.Error("prefix member should be local")
	}
	if isLocal(netip.MustParseAddr("8.8.8.8"), extra) {
		t.Error("public address outside prefixes must not be local")
	}
	if isLocal(netip.MustParseAddr("160.25.54.13"), nil) {
		t.Error("without prefixes a public address must not be local")
	}
	if !isLocal(netip.MustParseAddr("10.0.0.1"), nil) {
		t.Error("RFC1918 must stay local")
	}
}
