package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// A server that restarts in the middle of a conversion is waited for; when the sign-in ends on the way,
// the list says that, and not that the new copy came out too short.
func TestConvertServerGoesAway(t *testing.T) {
	if !ffmpegOK() {
		t.Skip("no ffmpeg here")
	}
	dir := t.TempDir()
	film := filepath.Join(dir, "a.mkv")
	if b, err := exec.Command(toolPath("ffmpeg"), "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=24", "-t", "600",
		"-c:v", "libx264", "-preset", "ultrafast", "-b:v", "8M", "-minrate", "8M", "-maxrate", "8M", "-bufsize", "8M", "-x264-params", "nal-hrd=cbr", film).CombinedOutput(); err != nil {
		t.Skipf("%v %s", err, b)
	}
	st, _ := os.Stat(film)
	for _, c := range []struct {
		name  string
		code  int           // what the server says while it's away
		away  time.Duration // for how long
		state string
		why   string
	}{{"restart", 0, 10 * time.Second, "ready", ""}, {"signed out", 401, time.Hour, "failed", "signed out"}} {
		t.Run(c.name, func(t *testing.T) {
			var converting atomic.Bool
			var from atomic.Int64
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if converting.Load() && strings.HasSuffix(r.URL.Path, "/get") {
					from.CompareAndSwap(0, time.Now().Add(700*time.Millisecond).UnixNano())
					if past := time.Now().UnixNano() - from.Load(); past > 0 && past < int64(c.away) {
						if c.code == 0 {
							panic(http.ErrAbortHandler) // the connection just breaks
						}
						w.WriteHeader(c.code)
						return
					}
					time.Sleep(30 * time.Millisecond)
				}
				filesIn(w, r, []fileRoot{{Name: "Films", Path: dir}}, true, strings.TrimPrefix(r.URL.Path, "/hub/files/"))
			}))
			defer srv.Close()
			e := &shrinkEngine{tmp: t.TempDir(), encs: map[string]string{"h264": "libx264"}, encsAt: time.Now()}
			it := &shrinkItem{ID: "a", Name: "a.mkv", Size: st.Size(), Format: "h264", Quality: "smaller", State: "queued", Remote: true, srv: &srvFiles{hub: srv.URL, session: "code"}}
			e.items = []*shrinkItem{it}
			converting.Store(true)
			e.kick()
			for end := time.Now().Add(80 * time.Second); e.working() && time.Now().Before(end); {
				time.Sleep(100 * time.Millisecond)
			}
			e.mu.Lock()
			defer e.mu.Unlock()
			t.Logf("%s: %s", it.State, it.Why)
			if it.State != c.state || !strings.Contains(it.Why, c.why) {
				t.Fatalf("%s: %q, want %s", it.State, it.Why, c.state)
			}
		})
	}
}
