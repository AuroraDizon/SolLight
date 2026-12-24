package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"testing"
)

func TestCheckManifest(t *testing.T) {
	man := `{"app":"sollight","version":"9.0.0","files":{"SolLight.exe":"00"}}`
	if _, err := checkManifest(man, base64.StdEncoding.EncodeToString(make([]byte, 64))); err == nil {
		t.Fatal("a wrong signature was accepted")
	}
	_, priv, _ := ed25519.GenerateKey(nil)
	if _, err := checkManifest(man, base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(man)))); err == nil {
		t.Fatal("a list signed by another key was accepted")
	}
	if releaseURL("https://example.com/releases/download/x") || !releaseURL("https://github.com/o/r/releases/download/v1/SolLight.exe") {
		t.Fatal("releaseURL")
	}
}

func TestReactionKeysAccepted(t *testing.T) {
	for _, k := range []string{"rx:m1a2b3:p9x8:1", "hb:m1:p2", "m:abc"} {
		if !reKey.MatchString(k) {
			t.Fatalf("%s refused", k)
		}
	}
}
