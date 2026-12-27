package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Opened from Explorer, Sol Light has __COMPAT_LAYER set, which makes Edge start itself over and lose
// the control pipe; the window then closed at once.
func TestWindowStays(t *testing.T) {
	p := windowBrowserPath("edge")
	if p == "" {
		t.Skip("no Edge here")
	}
	dir, err := os.MkdirTemp("", "sollight-window")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir) // Edge may hold on to it for a moment
	t.Setenv("__COMPAT_LAYER", "DetectorsAppHealth")
	w, err := startWindow(p, []string{"--app=data:text/html,test", "--user-data-dir=" + dir, "--no-first-run", "--window-size=300,200"}, "http://127.0.0.1:1", true)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { w.Kill(); w.Wait(); time.Sleep(500 * time.Millisecond) }()
	for i := 0; i < 40 && w.open() && !w.canBrowse(); i++ {
		time.Sleep(100 * time.Millisecond)
	}
	time.Sleep(time.Second)
	if !w.open() || !w.canBrowse() {
		t.Fatalf("open %v, control %v", w.open(), w.canBrowse())
	}
}

// Sol Light's page dies: the window loads it again by itself, but gives up when it keeps dying.
func TestWindowComesBack(t *testing.T) {
	p := windowBrowserPath("edge")
	if p == "" {
		t.Skip("no Edge here")
	}
	dir, err := os.MkdirTemp("", "sollight-window")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	var loads atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			loads.Add(1)
		}
		w.Header().Set("Content-Type", "text/html")
		w.Write([]byte("<title>test</title>"))
	}))
	defer srv.Close()
	w, err := startWindow(p, []string{"--app=" + srv.URL + "/", "--user-data-dir=" + dir, "--no-first-run", "--window-size=300,200"}, srv.URL, true)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { w.Kill(); w.Wait(); time.Sleep(500 * time.Millisecond) }()
	reach := func(n int32) bool {
		for i := 0; i < 80 && loads.Load() < n; i++ {
			time.Sleep(100 * time.Millisecond)
		}
		time.Sleep(500 * time.Millisecond)
		return loads.Load() == n
	}
	if !reach(1) {
		t.Fatalf("loaded %d times at the start", loads.Load())
	}
	for i := int32(1); i <= 4; i++ {
		w.cdp.mu.Lock()
		sess := ""
		for k := range w.cdp.pageURL {
			if w.cdp.ours(k) {
				sess = k
			}
		}
		w.cdp.mu.Unlock()
		w.cdp.call(sess, "Page.crash", map[string]any{}, nil)
		if i <= 3 && !reach(i+1) {
			t.Fatalf("crash %d: loaded %d times", i, loads.Load())
		}
	}
	time.Sleep(1500 * time.Millisecond)
	if loads.Load() != 4 || !w.open() {
		t.Fatalf("after the fourth crash: loaded %d times, open %v", loads.Load(), w.open())
	}
}

// A call popped out into its own window (document picture-in-picture) opens under the control pipe
// too. It once stayed held at the start: an empty white window, and Sol Light itself frozen.
func TestCallPopsOut(t *testing.T) {
	p := windowBrowserPath("edge")
	if p == "" {
		t.Skip("no Edge here")
	}
	dir, err := os.MkdirTemp("", "sollight-window")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		w.Write([]byte("<title>test</title><p id=box>the call</p>"))
	}))
	defer srv.Close()
	w, err := startWindow(p, []string{"--app=" + srv.URL + "/", "--user-data-dir=" + dir, "--no-first-run", "--window-size=500,400"}, srv.URL, true)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { w.Kill(); w.Wait(); time.Sleep(500 * time.Millisecond) }()
	sess := ""
	for i := 0; i < 80 && sess == ""; i++ {
		time.Sleep(100 * time.Millisecond)
		w.cdp.mu.Lock()
		for k := range w.cdp.pageURL {
			if w.cdp.ours(k) {
				sess = k
			}
		}
		w.cdp.mu.Unlock()
	}
	time.Sleep(time.Second)
	run := func(js string) string {
		got := make(chan string, 1)
		w.cdp.call(sess, "Runtime.evaluate", map[string]any{"expression": js, "userGesture": true, "awaitPromise": true, "returnByValue": true}, func(r json.RawMessage, _ bool) { got <- string(r) })
		select {
		case s := <-got:
			return s
		case <-time.After(8 * time.Second):
			return "no answer: the page is frozen"
		}
	}
	// the timer and the frame only run when neither window is held
	for i := 0; i < 2; i++ {
		got := run(`(async () => {
			const w = await documentPictureInPicture.requestWindow({width: 300, height: 200});
			w.document.body.append(document.getElementById("box"));
			await new Promise(r => setTimeout(r, 300));
			await new Promise(r => w.requestAnimationFrame(r));
			const s = w.document.body.textContent;
			document.body.append(w.document.getElementById("box"));
			w.close();
			await new Promise(r => setTimeout(r, 300));
			return "popped: " + s;
		})()`)
		if !strings.Contains(got, "popped: the call") {
			t.Fatalf("time %d: %s", i+1, got)
		}
	}
}

// A frozen page is noticed, and so is it coming back.
func TestStuckIsNoticed(t *testing.T) {
	p := windowBrowserPath("edge")
	if p == "" {
		t.Skip("no Edge here")
	}
	defer func(was time.Duration) { stuckTick = was }(stuckTick)
	stuckTick = 500 * time.Millisecond
	dir, err := os.MkdirTemp("", "sollight-window")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		w.Write([]byte("<title>test</title><script>setTimeout(() => { const t = Date.now(); while (Date.now() - t < 5000); }, 3000)</script>"))
	}))
	defer srv.Close()
	w, err := startWindow(p, []string{"--app=" + srv.URL + "/", "--user-data-dir=" + dir, "--no-first-run", "--window-size=300,200"}, srv.URL, true)
	if err != nil {
		t.Fatal(err)
	}
	told := make(chan bool, 9)
	w.cdp.onStuck.Store(func(on bool) { told <- on })
	defer func() { w.Kill(); w.Wait(); time.Sleep(500 * time.Millisecond) }()
	for _, want := range []bool{true, false} {
		select {
		case got := <-told:
			if got != want {
				t.Fatalf("told %v, want %v", got, want)
			}
		case <-time.After(15 * time.Second):
			t.Fatalf("not told (%v)", want)
		}
	}
}
