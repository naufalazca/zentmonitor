package services

import (
	"encoding/json"
	"strings"
	"testing"

	"zentmonitor/models"
)

func TestOLTCredentialPasswordNotMarshalled(t *testing.T) {
	b, err := json.Marshal(models.OLTCredential{
		ID: "id", Name: "olt", Kind: "cdata", Host: "10.0.0.1", Port: 1005,
		Username: "admin", Password: "s3cret",
	})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "s3cret") || strings.Contains(string(b), "password") {
		t.Fatalf("password leaked into JSON: %s", b)
	}
}

func TestNormalizeOLTCredential(t *testing.T) {
	c := models.OLTCredential{Name: " olt ", Host: " 10.0.0.1 ", Username: " admin "}
	if err := normalizeOLTCredential(&c); err != nil {
		t.Fatal(err)
	}
	if c.Name != "olt" || c.Host != "10.0.0.1" || c.Username != "admin" || c.Port != 1005 {
		t.Fatalf("normalize mismatch: %+v", c)
	}
	if c.Kind != "cdata" {
		t.Fatalf("kind should default to cdata, got %q", c.Kind)
	}
	badKind := models.OLTCredential{Name: "x", Kind: "nope", Host: "h", Username: "u"}
	if err := normalizeOLTCredential(&badKind); err == nil {
		t.Fatal("unknown kind must fail")
	}
	bad := models.OLTCredential{Name: "x", Host: "h", Username: "u", Port: 70000}
	if err := normalizeOLTCredential(&bad); err == nil {
		t.Fatal("out-of-range port must fail")
	}
	empty := models.OLTCredential{}
	if err := normalizeOLTCredential(&empty); err == nil {
		t.Fatal("empty name must fail")
	}
}
