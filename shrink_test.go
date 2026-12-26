package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A video that has been decided on leaves the list; the others stay, in the same order.
func TestShrinkDecidedLeavesList(t *testing.T) {
	dir := t.TempDir()
	put := func(n, s string) {
		if err := os.WriteFile(filepath.Join(dir, n), []byte(s), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	read := func(n string) string { b, _ := os.ReadFile(filepath.Join(dir, n)); return string(b) }
	e := &shrinkEngine{encs: map[string]string{}}
	for _, n := range []string{"a", "b", "c", "d"} {
		put(n+".mkv", "older "+n)
		put(n+" (smaller).mkv", "new "+n)
		e.items = append(e.items, &shrinkItem{ID: n, Name: n + ".mkv", NewName: n + " (smaller).mkv", State: "ready", Size: 7, NewSize: 5, dir: dir})
	}
	e.items = append(e.items, &shrinkItem{ID: "f", Name: "f.mkv", State: "failed", dir: dir})
	ids := func() string {
		var l []string
		b, _ := json.Marshal(e.state()["items"])
		var items []shrinkItem
		json.Unmarshal(b, &items)
		for _, it := range items {
			l = append(l, it.ID)
		}
		return strings.Join(l, "")
	}
	post := func(body string, want int) {
		t.Helper()
		w := httptest.NewRecorder()
		e.serve(w, httptest.NewRequest("POST", "/hub/shrink", strings.NewReader(body)), nil, "server")
		if w.Code != want {
			t.Fatalf("%s: %d %s", body, w.Code, w.Body)
		}
	}
	post(`{"action":"decide","ids":["b"],"choice":"use"}`, 200)
	if ids() != "acdf" || read("b.mkv") != "new b" || e.saved != 2 {
		t.Fatalf("use: list %s, b.mkv %q, saved %d", ids(), read("b.mkv"), e.saved)
	}
	post(`{"action":"decide","ids":["b"],"choice":"use"}`, 409) // a second click changes nothing
	if read("b.mkv") != "new b" {
		t.Fatal("the second click touched the file")
	}
	post(`{"action":"decide","ids":["a"],"choice":"keep"}`, 200)
	if ids() != "cdf" || read("a.mkv") != "older a" || read("a (smaller).mkv") != "new a" {
		t.Fatalf("keep: list %s", ids())
	}
	post(`{"action":"decide","ids":["c"],"choice":"discard"}`, 200)
	if ids() != "df" || read("c.mkv") != "older c" || read("c (smaller).mkv") != "" {
		t.Fatalf("discard: list %s", ids())
	}
	// the new copy is gone: nothing is touched, and it only leaves the list
	os.Remove(filepath.Join(dir, "d (smaller).mkv"))
	post(`{"action":"decide","ids":["d"],"choice":"use"}`, 200)
	if ids() != "f" || read("d.mkv") != "older d" {
		t.Fatalf("gone: list %s", ids())
	}
	post(`{"action":"remove","ids":["f"]}`, 200)
	if ids() != "" {
		t.Fatalf("remove: list %s", ids())
	}
}

// The person deleted the original by hand and gave the new copy its name. Nothing the list offers may
// touch that file: it's the only one left. The same on this computer and on the server's files.
func TestShrinkRenamedByHand(t *testing.T) {
	for _, remote := range []bool{false, true} {
		for _, body := range []string{`{"action":"decide","ids":["a"],"choice":"use"}`, `{"action":"decide","ids":["a"],"choice":"discard"}`,
			`{"action":"decide","ids":["a"],"choice":"keep"}`, `{"action":"remove","ids":["a"]}`, `{"action":"clear"}`} {
			dir := t.TempDir()
			film := filepath.Join(dir, "a.mkv")
			os.WriteFile(film, []byte("new"), 0o644) // was "a (smaller).mkv"
			it := &shrinkItem{ID: "a", Name: "a.mkv", NewName: "a (smaller).mkv", State: "ready", Size: 8, NewSize: 3, dir: dir}
			if remote {
				srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					filesIn(w, r, []fileRoot{{Name: "Films", Path: dir}}, true, strings.TrimPrefix(r.URL.Path, "/hub/files/"))
				}))
				defer srv.Close()
				it.dir, it.srv = "", &srvFiles{hub: srv.URL}
				if n, err := it.look("a.mkv"); err != nil || n != 3 {
					t.Fatal("the test server doesn't list the file", n, err)
				}
			}
			e := &shrinkEngine{encs: map[string]string{}, items: []*shrinkItem{it}}
			w := httptest.NewRecorder()
			e.serve(w, httptest.NewRequest("POST", "/", strings.NewReader(body)), nil, "")
			if b, _ := os.ReadFile(film); string(b) != "new" {
				t.Fatalf("remote %v %s: the only copy is %q", remote, body, b)
			}
			if w.Code != 200 || len(e.items) != 0 {
				t.Fatalf("remote %v %s: %d %s", remote, body, w.Code, w.Body)
			}
			// a different file under the original's name, with the new copy still there: not deleted either
			os.WriteFile(filepath.Join(dir, "a (smaller).mkv"), []byte("new"), 0o644)
			os.WriteFile(film, []byte("something else"), 0o644)
			e.items = []*shrinkItem{it}
			if _, err := e.decide("a", "use"); it.State == "ready" && err == nil {
				t.Fatalf("remote %v: used over another file", remote)
			}
			if b, _ := os.ReadFile(film); string(b) != "something else" {
				t.Fatalf("remote %v: another file was touched", remote)
			}
		}
	}
}

// ffmpeg is fetched into the app's folder, whole, and the encoders are looked for again afterwards.
func TestGetFFmpeg(t *testing.T) {
	var z bytes.Buffer
	zw := zip.NewWriter(&z)
	for _, n := range []string{"ffmpeg-x/bin/ffmpeg.exe", "ffmpeg-x/bin/ffplay.exe", "ffmpeg-x/bin/ffprobe.exe"} {
		f, _ := zw.Create(n)
		f.Write([]byte(n))
	}
	zw.Close()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write(z.Bytes()) }))
	defer srv.Close()
	was := ffmpegZip
	ffmpegZip = srv.URL
	defer func() { ffmpegZip = was }()
	deskShrink.encs = map[string]string{}
	dir := t.TempDir()
	getFFmpeg(dir)
	if ffGet.err != "" || ffGet.busy || deskShrink.encs != nil {
		t.Fatalf("err %q busy %v encoders %v", ffGet.err, ffGet.busy, deskShrink.encs)
	}
	l, _ := os.ReadDir(filepath.Join(dir, "ffmpeg", "bin"))
	if len(l) != 2 || l[0].Name() != "ffmpeg.exe" || l[1].Name() != "ffprobe.exe" {
		t.Fatalf("got %v", l)
	}
}
