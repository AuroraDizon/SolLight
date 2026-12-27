package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestClearUnfinished(t *testing.T) {
	dir := t.TempDir()
	old := time.Now().Add(-48 * time.Hour)
	for name, age := range map[string]time.Time{".sl-smaller-0a1b2c3d.mkv": old, ".sl-smaller-0a1b2c3e.mkv": time.Now(), "Film.mkv": old, ".sl-smaller-mine.mkv": old} {
		p := filepath.Join(dir, name)
		os.WriteFile(p, []byte("x"), 0o600)
		os.Chtimes(p, age, age)
	}
	clearUnfinished(dir)
	for name, want := range map[string]bool{".sl-smaller-0a1b2c3d.mkv": false, ".sl-smaller-0a1b2c3e.mkv": true, "Film.mkv": true, ".sl-smaller-mine.mkv": true} {
		if _, err := os.Stat(filepath.Join(dir, name)); (err == nil) != want {
			t.Errorf("%s: there %v, want %v", name, err == nil, want)
		}
	}
}
