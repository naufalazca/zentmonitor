// Package netflow receives NetFlow v5/v9 and IPFIX packets over UDP, resolves
// each flow's destination IP to an AS via the local IPinfo MMDB, sums bytes
// into per-minute buckets per (exporter, AS), and flushes those buckets to
// Postgres. Raw records are never stored.
package netflow

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/netip"
	"strconv"
	"sync"
	"time"

	protoproducer "github.com/netsampler/goflow2/v2/producer/proto"
	"github.com/netsampler/goflow2/v2/utils"

	"zentmonitor/models"
)

const (
	// flushInterval is how often completed minute buckets are written. Kept
	// below one minute so a bucket lands soon after it closes.
	flushInterval = 30 * time.Second
	// maxBuckets caps in-memory history (2 hours) so a DB outage cannot grow
	// the map without bound; oldest buckets drop first.
	maxBuckets = 120
	// insertTimeout bounds one flush batch against a slow database.
	insertTimeout = 30 * time.Second
)

// cgnat is RFC 6598 shared address space (100.64.0.0/10), used by carrier NAT
// and overlays; netip.Addr.IsPrivate only covers RFC 1918 and IPv6 ULA.
var cgnat = netip.MustParsePrefix("100.64.0.0/10")

// isLocal reports whether addr belongs to the monitored/local side: RFC 1918,
// IPv6 ULA, loopback, link-local, multicast, unspecified, CGNAT, or one of the
// extra public prefixes (NETFLOW_LOCAL_PREFIXES) for upstream/transit exporters.
func isLocal(addr netip.Addr, extra []netip.Prefix) bool {
	if addr.IsPrivate() || addr.IsLoopback() || addr.IsLinkLocalUnicast() ||
		addr.IsLinkLocalMulticast() || addr.IsMulticast() || addr.IsUnspecified() ||
		cgnat.Contains(addr) {
		return true
	}
	for _, p := range extra {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

// Sentinel AS keys for destinations that have no public ASN.
const (
	asnPrivate = "PRIVATE"
	asnUnknown = "UNKNOWN"
)

// ASLookup resolves an IP to AS fields. *services.GeoIP implements it; nil or
// a not-ready implementation simply yields UNKNOWN destinations.
type ASLookup interface {
	Lookup(ip string) *models.GeoFields
}

// Store is the slice of persistence the listener needs.
type Store interface {
	InsertFlowASAggregates(ctx context.Context, rows []models.FlowASAggregate) error
	InsertFlowASIPAggregates(ctx context.Context, rows []models.FlowASIPAggregate) error
}

// Server owns the UDP listener and the in-memory aggregator.
type Server struct {
	store      Store
	listenAddr string
	agg        *aggregator
	log        *slog.Logger
}

func New(store Store, listenAddr string, geo ASLookup, localPrefixes []netip.Prefix) *Server {
	return &Server{
		store:      store,
		listenAddr: listenAddr,
		agg:        newAggregator(geo, localPrefixes),
		log:        slog.Default(),
	}
}

// Run blocks until ctx is cancelled or the receiver fails.
func (s *Server) Run(ctx context.Context) error {
	host, portStr, err := net.SplitHostPort(s.listenAddr)
	if err != nil {
		return fmt.Errorf("invalid NETFLOW_LISTEN %q: %w", s.listenAddr, err)
	}
	port, err := strconv.Atoi(portStr)
	if err != nil || port <= 0 || port > 65535 {
		return fmt.Errorf("invalid NETFLOW_LISTEN port %q", portStr)
	}

	cfg, err := (&protoproducer.ProducerConfig{}).Compile()
	if err != nil {
		return fmt.Errorf("producer config: %w", err)
	}
	prod, err := protoproducer.CreateProtoProducer(cfg, protoproducer.CreateSamplingSystem)
	if err != nil {
		return fmt.Errorf("create producer: %w", err)
	}
	// Aggregator implements format.FormatInterface: the pipe calls Format with
	// each decoded flow, synchronously before the message returns to its pool.
	pipe := utils.NewNetFlowPipe(&utils.PipeConfig{
		Format:   s.agg,
		Producer: prod,
	})
	recv, err := utils.NewUDPReceiver(&utils.UDPReceiverConfig{
		Workers:   2,
		Sockets:   1,
		QueueSize: 10000,
	})
	if err != nil {
		return fmt.Errorf("create receiver: %w", err)
	}
	if err := recv.Start(host, port, pipe.DecodeFlow); err != nil {
		return fmt.Errorf("listen udp %s: %w", s.listenAddr, err)
	}
	defer recv.Stop()
	s.log.Info("netflow listening", "addr", s.listenAddr)

	// Template errors are expected until the first template packet arrives;
	// throttle so a misconfigured exporter cannot flood the log.
	go func() {
		var last time.Time
		for err := range recv.Errors() {
			if time.Since(last) < 30*time.Second {
				continue
			}
			last = time.Now()
			s.log.Warn("netflow packet error", "err", err)
		}
	}()

	ticker := time.NewTicker(flushInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			s.flush(time.Now().UTC())
			return nil
		case now := <-ticker.C:
			s.flush(now.UTC())
		}
	}
}

// flush writes buckets older than the current minute. The cutoff keeps the
// live bucket open so late packets in the same minute still add to it.
func (s *Server) flush(now time.Time) {
	cutoff := now.Truncate(time.Minute)
	rows := s.agg.takeBefore(cutoff)
	ips := s.agg.takeIPsBefore(cutoff)
	if len(rows) == 0 && len(ips) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), insertTimeout)
	defer cancel()
	if len(rows) > 0 {
		if err := s.store.InsertFlowASAggregates(ctx, rows); err != nil {
			if !errors.Is(err, context.Canceled) {
				s.log.Error("netflow AS flush failed; bucket dropped", "rows", len(rows), "err", err)
			}
		}
	}
	if len(ips) > 0 {
		if err := s.store.InsertFlowASIPAggregates(ctx, ips); err != nil {
			if !errors.Is(err, context.Canceled) {
				s.log.Error("netflow IP flush failed; bucket dropped", "rows", len(ips), "err", err)
			}
		}
	}
	s.log.Debug("netflow flushed", "as_rows", len(rows), "ip_rows", len(ips))
}

type asKey struct {
	exporter  string
	direction string
	asn       string
}

type ipKey struct {
	exporter  string
	direction string
	asn       string
	ip        string
}

// aggregator sums flow bytes by remote AS (and remote IP inside it) per minute.
type aggregator struct {
	mu            sync.Mutex
	geo           ASLookup
	localPrefixes []netip.Prefix
	buckets   map[int64]map[asKey]*models.FlowASAggregate
	ipBuckets map[int64]map[ipKey]*models.FlowASIPAggregate
}

func newAggregator(geo ASLookup, localPrefixes []netip.Prefix) *aggregator {
	return &aggregator{
		geo:           geo,
		localPrefixes: localPrefixes,
		buckets:   make(map[int64]map[asKey]*models.FlowASAggregate),
		ipBuckets: make(map[int64]map[ipKey]*models.FlowASIPAggregate),
	}
}

// Format is goflow2's FormatInterface. It consumes the decoded message
// synchronously; returning no key/data means no transport send.
func (a *aggregator) Format(data interface{}) ([]byte, []byte, error) {
	msg, ok := data.(*protoproducer.ProtoProducerMessage)
	if !ok {
		return nil, nil, nil
	}
	exporter, ok := addrString(msg.SamplerAddress)
	if !ok {
		return nil, nil, nil
	}
	srcAddr, ok := addrFromBytes(msg.SrcAddr)
	if !ok {
		return nil, nil, nil
	}
	dstAddr, ok := addrFromBytes(msg.DstAddr)
	if !ok {
		return nil, nil, nil
	}

	// Classify direction by which side is local; the router's flow records
	// have swapped src/dst for inbound traffic, so header position alone does
	// not tell upload from download.
	srcLocal, dstLocal := isLocal(srcAddr, a.localPrefixes), isLocal(dstAddr, a.localPrefixes)
	var direction string
	var remote netip.Addr
	switch {
	case dstLocal && !srcLocal:
		direction = models.FlowDownload
		remote = srcAddr
	case srcLocal && !dstLocal:
		direction = models.FlowUpload
		remote = dstAddr
	default:
		// local<->local or public<->public (transit): not attributable.
		return nil, nil, nil
	}
	asn, asName, country := a.resolveAS(remote)

	ts := time.Now().UTC()
	if msg.TimeReceivedNs != 0 {
		ts = time.Unix(0, int64(msg.TimeReceivedNs)).UTC()
	}
	a.add(ts, exporter, direction, asn, asName, country, remote.String(), int64(msg.Bytes), int64(msg.Packets))
	return nil, nil, nil
}

// resolveAS maps a public IP to (asn, name, country). Local ranges return the
// PRIVATE sentinel without a lookup (callers only pass remote addresses).
func (a *aggregator) resolveAS(addr netip.Addr) (asn, name, country string) {
	if isLocal(addr, a.localPrefixes) {
		return asnPrivate, "Jaringan lokal", ""
	}
	if a.geo != nil {
		if g := a.geo.Lookup(addr.String()); g != nil {
			if g.IPASN != nil {
				asn = *g.IPASN
			}
			if g.ASName != nil {
				name = *g.ASName
			}
			if g.CountryCode != nil {
				country = *g.CountryCode
			}
		}
	}
	if asn == "" && name == "" {
		return asnUnknown, "Tidak diketahui", country
	}
	if asn == "" {
		asn = name
	}
	if name == "" {
		name = asn
	}
	return asn, name, country
}

func addrFromBytes(raw []byte) (netip.Addr, bool) {
	addr, ok := netip.AddrFromSlice(raw)
	if !ok {
		return netip.Addr{}, false
	}
	return addr.Unmap(), true
}

func addrString(raw []byte) (string, bool) {
	addr, ok := addrFromBytes(raw)
	if !ok {
		return "", false
	}
	return addr.String(), true
}

func (a *aggregator) add(ts time.Time, exporter, direction, asn, asName, country, ip string, bytes, packets int64) {
	bucket := ts.Truncate(time.Minute).Unix()
	key := asKey{exporter: exporter, direction: direction, asn: asn}
	ikey := ipKey{exporter: exporter, direction: direction, asn: asn, ip: ip}
	bucketTime := time.Unix(bucket, 0).UTC()

	a.mu.Lock()
	defer a.mu.Unlock()
	b := a.buckets[bucket]
	if b == nil {
		b = make(map[asKey]*models.FlowASAggregate)
		a.buckets[bucket] = b
	}
	row := b[key]
	if row == nil {
		row = &models.FlowASAggregate{
			Bucket:    bucketTime,
			Exporter:  exporter,
			Direction: direction,
			ASN:       asn,
			ASName:    asName,
			Country:   country,
		}
		b[key] = row
	}
	row.Bytes += bytes
	row.Packets += packets
	row.Flows++

	ib := a.ipBuckets[bucket]
	if ib == nil {
		ib = make(map[ipKey]*models.FlowASIPAggregate)
		a.ipBuckets[bucket] = ib
	}
	irow := ib[ikey]
	if irow == nil {
		irow = &models.FlowASIPAggregate{
			Bucket:    bucketTime,
			Exporter:  exporter,
			Direction: direction,
			ASN:       asn,
			IP:        ip,
		}
		ib[ikey] = irow
	}
	irow.Bytes += bytes
	irow.Packets += packets
	irow.Flows++

	for len(a.buckets) > maxBuckets {
		oldest := int64(0)
		first := true
		for k := range a.buckets {
			if first || k < oldest {
				oldest = k
				first = false
			}
		}
		delete(a.buckets, oldest)
		delete(a.ipBuckets, oldest)
	}
}

// takeBefore removes and returns all buckets strictly older than cutoff.
func (a *aggregator) takeBefore(cutoff time.Time) []models.FlowASAggregate {
	limit := cutoff.Unix()
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []models.FlowASAggregate
	for k, rows := range a.buckets {
		if k >= limit {
			continue
		}
		for _, r := range rows {
			out = append(out, *r)
		}
		delete(a.buckets, k)
	}
	return out
}

// takeIPsBefore removes and returns all per-IP buckets strictly older than cutoff.
func (a *aggregator) takeIPsBefore(cutoff time.Time) []models.FlowASIPAggregate {
	limit := cutoff.Unix()
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []models.FlowASIPAggregate
	for k, rows := range a.ipBuckets {
		if k >= limit {
			continue
		}
		for _, r := range rows {
			out = append(out, *r)
		}
		delete(a.ipBuckets, k)
	}
	return out
}
