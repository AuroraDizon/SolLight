package main

import (
	"net/http/httptest"
	"testing"
)

func TestNeedsSetupCode(t *testing.T) {
	old := edition
	defer func() { edition = old }()
	cases := []struct {
		ed, addr, xff string
		want          bool
	}{
		{"locked", "127.0.0.1:5000", "", false},
		{"locked", "192.168.1.20:5000", "", true},
		{"locked", "100.101.1.2:5000", "", true},
		{"locked", "127.0.0.1:5000", "1.2.3.4", true},
		{"open", "127.0.0.1:5000", "", false},
		{"open", "192.168.1.20:5000", "", false},
		{"open", "8.8.8.8:5000", "", true},
		{"open", "127.0.0.1:5000", "8.8.8.8", true},
	}
	for _, c := range cases {
		edition = c.ed
		r := httptest.NewRequest("POST", "/hub/auth/register", nil)
		r.RemoteAddr = c.addr
		if c.xff != "" {
			r.Header.Set("X-Forwarded-For", c.xff)
		}
		if got := needsSetupCode(r); got != c.want {
			t.Errorf("%s %s xff=%q: got %v", c.ed, c.addr, c.xff, got)
		}
	}
}
