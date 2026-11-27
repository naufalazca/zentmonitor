// Command snmpdump inspects a device's SNMP data. Usage:
//
//	go run ./tools/snmpdump <host> [community] [oid ...]     # walk OID(s) (default: system+ifTable)
//	go run ./tools/snmpdump get <host> [community] <oid>...   # GET specific OIDs
package main

import (
	"fmt"
	"os"
	"time"

	"github.com/gosnmp/gosnmp"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Println("usage: snmpdump [get] <host> [community] [oid ...]")
		os.Exit(1)
	}
	getMode := os.Args[1] == "get"
	rest := os.Args[1:]
	if getMode {
		rest = os.Args[2:]
	}

	target := "127.0.0.1"
	community := "public"
	var oids []string
	if len(rest) > 0 {
		target = rest[0]
	}
	if len(rest) > 1 {
		community = rest[1]
	}
	if len(rest) > 2 {
		oids = rest[2:]
	}

	g := &gosnmp.GoSNMP{
		Target:    target,
		Port:      161,
		Community: community,
		Version:   gosnmp.Version2c,
		Timeout:   3 * time.Second,
		Retries:   1,
		MaxOids:   gosnmp.MaxOids,
	}
	if err := g.Connect(); err != nil {
		fmt.Println("connect error:", err)
		os.Exit(1)
	}
	defer g.Conn.Close()

	if getMode {
		pkt, err := g.Get(oids)
		if err != nil {
			fmt.Println("get error:", err)
			os.Exit(1)
		}
		for _, pdu := range pkt.Variables {
			fmt.Printf("%s = [%s] %s\n", pdu.Name, pdu.Type, fmtVal(pdu.Value))
		}
		return
	}

	if len(oids) == 0 {
		oids = []string{"1.3.6.1.2.1.1", "1.3.6.1.2.1.2.2.1"}
	}
	for _, root := range oids {
		fmt.Printf("=== WALK %s ===\n", root)
		err := g.BulkWalk(root, func(pdu gosnmp.SnmpPDU) error {
			fmt.Printf("%s = [%s] %s\n", pdu.Name, pdu.Type, fmtVal(pdu.Value))
			return nil
		})
		if err != nil {
			fmt.Println("walk error:", err)
		}
	}
}

func fmtVal(v any) string {
	switch x := v.(type) {
	case []byte:
		return string(x)
	default:
		return fmt.Sprintf("%v", v)
	}
}
