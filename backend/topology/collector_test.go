package topology

import (
	"testing"

	"zentmonitor/models"
)

func TestNormalizeMAC(t *testing.T) {
	cases := []struct {
		name string
		in   any
		want string
	}{
		{"raw 6 bytes", []byte{0xD4, 0x01, 0xC3, 0x00, 0x1A, 0xFF}, "d4:01:c3:00:1a:ff"},
		{"colon hex", "AA:BB:CC:DD:EE:01", "aa:bb:cc:dd:ee:01"},
		{"dash hex", "aa-bb-cc-dd-ee-02", "aa:bb:cc:dd:ee:02"},
		{"cisco dot hex", "aabb.ccdd.ee03", "aa:bb:cc:dd:ee:03"},
		{"all zero ignored", []byte{0, 0, 0, 0, 0, 0}, ""},
		{"broadcast ignored", "FF:FF:FF:FF:FF:FF", ""},
		{"wrong length", []byte{1, 2, 3}, ""},
		{"non mac string", "sfp-sfpplus1", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := NormalizeMAC(tc.in); got != tc.want {
				t.Errorf("NormalizeMAC(%v) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestParseIPv4(t *testing.T) {
	cases := []struct {
		name string
		in   any
		want string
	}{
		{"raw 4 bytes", []byte{10, 10, 0, 1}, "10.10.0.1"},
		{"dotted string", " 172.16.5.2 ", "172.16.5.2"},
		{"unspecified rejected", "0.0.0.0", ""},
		{"loopback rejected", "127.0.0.1", ""},
		{"ipv6 rejected", "fe80::1", ""},
		{"garbage rejected", "not-an-ip", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := ParseIPv4(tc.in); got != tc.want {
				t.Errorf("ParseIPv4(%v) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestParseLLDPManAddrSuffix(t *testing.T) {
	key, ip, ok := ParseLLDPManAddrSuffix("0.12.1.1.4.10.20.30.40")
	if !ok || key != "0.12.1" || ip != "10.20.30.40" {
		t.Fatalf("got (%q, %q, %v), want (0.12.1, 10.20.30.40, true)", key, ip, ok)
	}
	if _, _, ok := ParseLLDPManAddrSuffix("0.12.1.2.16.0.0.0.1"); ok {
		t.Fatal("non-IPv4 subtype must be rejected")
	}
}

func TestNormalizePortName(t *testing.T) {
	cases := map[string]string{
		"GigabitEthernet0/1":    "gi0/1",
		"Gi0/1":                 "gi0/1",
		"TenGigabitEthernet1/1": "te1/1",
		"FastEthernet0/24":      "fa0/24",
		"Ethernet1/2":           "eth1/2",
		"sfp-sfpplus1":          "sfp-sfpplus1",
	}
	for in, want := range cases {
		if got := NormalizePortName(in); got != want {
			t.Errorf("NormalizePortName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestResolveLLDPLocalPort(t *testing.T) {
	ifaces := []models.DeviceInterface{
		{IfIndex: "101", Name: "GigabitEthernet0/1", Descr: "GigabitEthernet0/1", Alias: "Uplink"},
		{IfIndex: "102", Name: "sfp-sfpplus1", Descr: "sfp-sfpplus1", MACAddress: "aa:bb:cc:00:00:02"},
	}

	idx, name := ResolveLLDPLocalPort("5", "Gi0/1", "", ifaces)
	if idx != "101" || name != "GigabitEthernet0/1" {
		t.Fatalf("abbrev match got (%q, %q), want (101, GigabitEthernet0/1)", idx, name)
	}

	idx, name = ResolveLLDPLocalPort("9", "", "aa:bb:cc:00:00:02", ifaces)
	if idx != "102" || name != "sfp-sfpplus1" {
		t.Fatalf("mac match got (%q, %q), want (102, sfp-sfpplus1)", idx, name)
	}

	idx, name = ResolveLLDPLocalPort("102", "", "", ifaces)
	if idx != "102" || name != "sfp-sfpplus1" {
		t.Fatalf("fallback ifIndex match got (%q, %q), want (102, sfp-sfpplus1)", idx, name)
	}
}

func TestMergeSamePortObservations(t *testing.T) {
	obs := []models.DiscoveredNeighbor{
		{
			LocalIfIndex:   "2",
			LocalIfName:    "sfp-sfpplus1",
			Protocol:       ProtocolMikroTik,
			RemoteIP:       "10.10.0.2",
			RemoteMAC:      "aa:bb:cc:dd:ee:01",
			RemoteIdentity: "DIST-01",
			RemotePlatform: "CCR2004",
			RemoteVersion:  "7.16",
		},
		{
			LocalIfIndex:    "2",
			LocalIfName:     "sfp-sfpplus1",
			Protocol:        ProtocolLLDP,
			RemoteMAC:       "aa:bb:cc:dd:ee:01",
			RemoteChassisID: "aa:bb:cc:dd:ee:01",
			RemoteIdentity:  "DIST-01",
			RemotePortID:    "sfp-sfpplus2",
			RemotePortDesc:  "To Core",
		},
	}

	merged := MergeSamePortObservations(obs)
	if len(merged) != 1 {
		t.Fatalf("len=%d want 1", len(merged))
	}
	m := merged[0]
	if m.Protocol != ProtocolLLDP {
		t.Errorf("protocol=%q want lldp", m.Protocol)
	}
	if m.RemotePortID != "sfp-sfpplus2" {
		t.Errorf("remote_port_id=%q want sfp-sfpplus2", m.RemotePortID)
	}
	if m.RemoteIP != "10.10.0.2" || m.RemotePlatform != "CCR2004" || m.RemoteVersion != "7.16" {
		t.Errorf("complementary mikrotik fields lost: ip=%q platform=%q version=%q", m.RemoteIP, m.RemotePlatform, m.RemoteVersion)
	}
}

func TestSanitizeSNMPTextAndBinaryIDs(t *testing.T) {
	if got := asText([]byte("CORE-01\x00\xff ")); got != "CORE-01" {
		t.Errorf("asText failed to strip NUL/invalid UTF-8: got %q", got)
	}
	if got := asChassisID([]byte{0x04, 0xff, 0x01, 0x02}); got != "04ff0102" {
		t.Errorf("asChassisID binary fallback=%q want 04ff0102", got)
	}
	if got := asPortOrMAC([]byte{0x01, 0x80, 0xc2, 0x00}); got != "0180c200" {
		t.Errorf("asPortOrMAC binary fallback=%q want 0180c200", got)
	}
	if got := asPortOrMAC([]byte("sfp-sfpplus1\x00")); got != "sfp-sfpplus1" {
		t.Errorf("asPortOrMAC printable string=%q want sfp-sfpplus1", got)
	}
}

func TestDecodeLLDPPortIDAndChassisIDSubtypes(t *testing.T) {
	// 6-byte ASCII interface names must not be misread as MAC addresses.
	for _, subtype := range []int64{5, 7, 0} {
		if got := decodeLLDPPortID(subtype, []byte("ether1")); got != "ether1" {
			t.Errorf("decodeLLDPPortID(subtype=%d, ether1) = %q, want ether1", subtype, got)
		}
	}
	if got := decodeLLDPPortID(3, []byte{0xD4, 0x01, 0xC3, 0x00, 0x1A, 0xFF}); got != "d4:01:c3:00:1a:ff" {
		t.Errorf("decodeLLDPPortID(mac) = %q", got)
	}
	if got := decodeLLDPPortID(3, []byte("ether1")); got != "65:74:68:65:72:31" {
		t.Errorf("explicit mac subtype 3 should decode 6 bytes as MAC, got %q", got)
	}
	if got := decodeLLDPPortID(4, []byte{0x01, 10, 20, 30, 40}); got != "10.20.30.40" {
		t.Errorf("decodeLLDPPortID(networkAddress) = %q want 10.20.30.40", got)
	}
	if got := decodeLLDPChassisID(4, []byte{0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0x01}); got != "aa:bb:cc:dd:ee:01" {
		t.Errorf("decodeLLDPChassisID(mac) = %q", got)
	}
	if got := decodeLLDPChassisID(6, []byte("ether2")); got != "ether2" {
		t.Errorf("decodeLLDPChassisID(ifName) = %q want ether2", got)
	}
	if got := decodeLLDPChassisID(5, []byte{0x01, 172, 16, 0, 1}); got != "172.16.0.1" {
		t.Errorf("decodeLLDPChassisID(networkAddress) = %q want 172.16.0.1", got)
	}
}
