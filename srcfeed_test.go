package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

// The converter gets exactly the server's bytes, however it jumps around, also when the connection
// stumbles; only through the secret address, and never a mix of two versions of a file.
func TestFeed(t *testing.T) {
	dir := t.TempDir()
	film := make([]byte, 9*feedBlock+12345)
	rand.New(rand.NewSource(1)).Read(film)
	os.WriteFile(filepath.Join(dir, "a.m4v"), film, 0o600)
	var asked, stumbles atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if asked.Add(1) == 4 {
			stumbles.Add(1)
			w.WriteHeader(502)
			return
		}
		if r.Header.Get("X-SL-Session") != "code" {
			w.WriteHeader(401)
			return
		}
		filesIn(w, r, []fileRoot{{Name: "Films", Path: dir}}, true, strings.TrimPrefix(r.URL.Path, "/hub/files/"))
	}))
	defer srv.Close()
	if _, _, _, err := feed(context.Background(), &srvFiles{hub: srv.URL, session: "wrong"}, "a.m4v"); err == nil {
		t.Fatal("no error without the right sign-in")
	}
	addr, _, done, err := feed(context.Background(), &srvFiles{hub: srv.URL, session: "code"}, "a.m4v")
	if err != nil {
		t.Fatal(err)
	}
	get := func(u string, from, to int) (int, []byte) {
		rq, _ := http.NewRequest("GET", u, nil)
		if to > 0 {
			rq.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", from, to-1))
		}
		resp, err := http.DefaultClient.Do(rq)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, b
	}
	for i := 0; i < 60; i++ {
		from := rand.Intn(len(film) - 1)
		to := min(len(film), from+1+rand.Intn(2*feedBlock))
		if code, b := get(addr, from, to); code != 206 || !bytes.Equal(b, film[from:to]) {
			t.Fatalf("%d-%d: %d, %d bytes", from, to, code, len(b))
		}
	}
	if code, b := get(addr, 0, 0); code != 200 || !bytes.Equal(b, film) {
		t.Fatalf("whole: %d, %d bytes", code, len(b))
	}
	if stumbles.Load() != 1 {
		t.Fatal("the stumble wasn't tried")
	}
	if code, _ := get(addr[:strings.LastIndex(addr, "/")]+"/other", 0, 0); code != 404 {
		t.Fatalf("another name: %d", code)
	}
	done()
	if code, _ := get(addr, 0, 0); code != 404 {
		t.Fatalf("after done: %d", code)
	}

	addr, _, done, err = feed(context.Background(), &srvFiles{hub: srv.URL, session: "code"}, "a.m4v")
	if err != nil {
		t.Fatal(err)
	}
	defer done()
	os.WriteFile(filepath.Join(dir, "a.m4v"), film[:5*feedBlock], 0o600)
	if _, b := get(addr, 0, 0); len(b) != 0 {
		t.Fatalf("%d bytes of a file that changed", len(b))
	}
}
