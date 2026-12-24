package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCopyStopKeepsEverything(t *testing.T) {
	d := t.TempDir()
	src, dst := filepath.Join(d, "src"), filepath.Join(d, "dst")
	os.MkdirAll(src, 0o755)
	os.MkdirAll(dst, 0o755)
	big := bytes.Repeat([]byte("x"), 96<<20)
	for _, n := range []string{"a", "b", "c"} {
		os.WriteFile(filepath.Join(src, n), big, 0o644)
	}
	os.WriteFile(filepath.Join(dst, "a"), []byte("OLD"), 0o644)
	j := &pcJob{}
	go func() { // press Stop as soon as the first file is part way
		for {
			pcJobs.Lock()
			b := j.Bytes
			pcJobs.Unlock()
			if b > 2<<20 {
				pcJobs.Lock()
				j.cancel = true
				pcJobs.Unlock()
				return
			}
			time.Sleep(200 * time.Microsecond)
		}
	}()
	err := copyMoveNames(j, src, dst, []string{"a", "b", "c"}, false)
	if err == nil {
		t.Skip("finished before the stop arrived")
	}
	if got, _ := os.ReadFile(filepath.Join(dst, "a")); string(got) != "OLD" && len(got) != len(big) {
		t.Fatalf("replaced file damaged: %d bytes", len(got))
	}
	es, _ := os.ReadDir(dst)
	for _, e := range es {
		if strings.HasPrefix(e.Name(), ".sl-") {
			t.Fatalf("half copy left: %s", e.Name())
		}
	}
	for _, n := range []string{"a", "b", "c"} {
		if st, err := os.Stat(filepath.Join(src, n)); err != nil || st.Size() != int64(len(big)) {
			t.Fatalf("original %s touched", n)
		}
	}
	t.Logf("stopped after %d of %d; dst has %d entries; err %v", j.N, j.Count, len(es), err)
}
