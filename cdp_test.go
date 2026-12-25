package main

import "testing"

func TestLiftFrameRules(t *testing.T) {
	out, changed := liftFrameRules([]cdpHeader{
		{"X-Frame-Options", "DENY"},
		{"Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; img-src *"},
		{"Content-Encoding", "gzip"},
		{"Set-Cookie", "a=1"},
	})
	if !changed {
		t.Fatal("not changed")
	}
	want := map[string]string{"Content-Security-Policy": "default-src 'self'; img-src *", "Set-Cookie": "a=1"}
	if len(out) != len(want) {
		t.Fatalf("got %v", out)
	}
	for _, h := range out {
		if want[h.Name] != h.Value {
			t.Fatalf("got %v", out)
		}
	}
	if _, changed := liftFrameRules([]cdpHeader{{"Content-Security-Policy", "default-src 'self'"}}); changed {
		t.Fatal("a page without framing rules was changed")
	}
}
