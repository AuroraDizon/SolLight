package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

func randHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func writeAtomic(p string, b []byte) error {
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

func nowMs() int64 { return time.Now().UnixMilli() }

func jsonOut(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, msg string) {
	jsonOut(w, status, map[string]string{"error": msg})
}

func readJSON(r *http.Request, limit int64, v any) error {
	return json.NewDecoder(io.LimitReader(r.Body, limit)).Decode(v)
}

// tool finds a helper program such as ffmpeg: next to Sol Light itself first (so on Windows
// you can just drop ffmpeg.exe and ffprobe.exe beside SolLightServer.exe, or unpack ffmpeg into
// a folder named "ffmpeg" there), then on the PATH, then in the usual install places.
func tool(name string) (string, bool) {
	exe := name
	if runtime.GOOS == "windows" {
		exe += ".exe"
	}
	var dirs []string
	if self, err := os.Executable(); err == nil {
		d := filepath.Dir(self)
		dirs = append(dirs, d, filepath.Join(d, "ffmpeg"), filepath.Join(d, "ffmpeg", "bin"), filepath.Join(d, "tools"))
	}
	for _, d := range dirs {
		p := filepath.Join(d, exe)
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p, true
		}
	}
	if p, err := exec.LookPath(name); err == nil {
		return p, true
	}
	if runtime.GOOS == "windows" {
		for _, base := range []string{os.Getenv("ProgramFiles"), `C:\ffmpeg`, os.Getenv("ProgramFiles") + `\7-Zip`, os.Getenv("ProgramFiles") + `\WinRAR`} {
			for _, p := range []string{filepath.Join(base, exe), filepath.Join(base, "bin", exe), filepath.Join(base, "ffmpeg", "bin", exe)} {
				if st, err := os.Stat(p); err == nil && !st.IsDir() {
					return p, true
				}
			}
		}
	}
	return name, false
}

func toolPath(name string) string { p, _ := tool(name); return p }
func haveTool(name string) bool   { _, ok := tool(name); return ok }

// firstOf: the first of these that isn't empty
func firstOf(s ...string) string {
	for _, x := range s {
		if x != "" {
			return x
		}
	}
	return ""
}

func who(r *http.Request) string {
	return "The server"
}

// underDir: p is dir itself or somewhere inside it. A drive or disk root (D:\ or /) already ends
// in a separator, so one isn't added again (a whole drive like D: couldn't be opened).
func underDir(p, dir string) bool {
	if runtime.GOOS == "windows" {
		p, dir = strings.ToLower(p), strings.ToLower(dir)
	}
	if p == dir {
		return true
	}
	if !strings.HasSuffix(dir, string(filepath.Separator)) {
		dir += string(filepath.Separator)
	}
	return strings.HasPrefix(p, dir)
}

func okName(n string) bool {
	return n != "" && n != "." && n != ".." && !strings.ContainsAny(n, "/\\\x00") && len(n) <= 255
}
