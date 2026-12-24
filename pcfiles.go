package main

/* This PC in Server files (Windows app): the folders the person picks on their own computer show
   up in Server files beside the server's, so either side can be this PC or the server. Everything
   runs in the app on this PC, for the person sitting at it (the page reaches it at
   /api/local/files/…, with the app's own cookie), so the folders never go through the server.
   Copying and moving between this PC and the server is done here too, straight to and from the
   server's Server files (the person's own session), so big videos never pass through the page. */

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

func (d *Desk) pcRoots() []fileRoot {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]fileRoot{}, d.cfg.PCFolders...)
}

// suggested folders: the usual ones in the person's home, and each drive
func pcSuggestions() []map[string]string {
	out := []map[string]string{}
	if h, err := os.UserHomeDir(); err == nil {
		for _, n := range []string{"Desktop", "Documents", "Downloads", "Videos", "Music", "Pictures"} {
			if st, err := os.Stat(filepath.Join(h, n)); err == nil && st.IsDir() {
				out = append(out, map[string]string{"name": n, "path": filepath.Join(h, n)})
			}
		}
	}
	if runtime.GOOS == "windows" {
		for c := 'C'; c <= 'Z'; c++ {
			p := string(c) + ":\\"
			if st, err := os.Stat(p); err == nil && st.IsDir() {
				out = append(out, map[string]string{"name": "Drive " + string(c), "path": p})
			}
		}
	}
	return out
}

func (d *Desk) pcFiles(w http.ResponseWriter, r *http.Request, what string) {
	switch what {
	case "roots":
		if r.Method == "POST" {
			var b struct{ Action, Name, Path string }
			if readJSON(r, 8192, &b) != nil {
				fail(w, 400, "Bad request")
				return
			}
			p := filepath.Clean(strings.TrimSpace(b.Path))
			d.mu.Lock()
			switch b.Action {
			case "add":
				if st, err := os.Stat(p); err != nil || !st.IsDir() || !filepath.IsAbs(p) {
					d.mu.Unlock()
					fail(w, 400, "There's no folder at "+p+" on this PC.")
					return
				}
				for _, x := range d.cfg.PCFolders {
					if x.Path == p {
						d.mu.Unlock()
						fail(w, 400, "That folder is already on the list.")
						return
					}
				}
				name := trunc(strings.TrimSpace(b.Name), 40)
				if name == "" {
					name = filepath.Base(p)
					if name == "" || name == string(filepath.Separator) || strings.HasSuffix(name, ":\\") {
						name = p
					}
				}
				d.cfg.PCFolders = append(d.cfg.PCFolders, fileRoot{Name: name, Path: p})
			case "remove":
				out := d.cfg.PCFolders[:0]
				for _, x := range d.cfg.PCFolders {
					if x.Path != p {
						out = append(out, x)
					}
				}
				d.cfg.PCFolders = out
			default:
				d.mu.Unlock()
				fail(w, 400, "Bad request")
				return
			}
			d.save()
			d.mu.Unlock()
		}
		type rootOut struct {
			fileRoot
			OK    bool `json:"ok"`
			Write bool `json:"write"`
		}
		out := []rootOut{}
		for _, x := range d.pcRoots() {
			o := rootOut{fileRoot: x}
			if _, err := os.ReadDir(x.Path); err == nil {
				o.OK, o.Write = true, true
			}
			out = append(out, o)
		}
		jsonOut(w, 200, map[string]any{"roots": out, "media": pcSuggestions()})
	case "transfer":
		d.pcTransferStart(w, r)
	case "job", "cancel":
		xferJob(w, r, what)
	default:
		filesIn(w, r, d.pcRoots(), true, what) // the PC's owner may do everything with their own files
	}
}

/* ---- copying and moving between this PC and the server */

type pcJob struct {
	Done         bool
	Err, File    string
	Status       int
	Bytes, Total int64
	N, Count     int
	Stopped      bool // stopped part way by the person (not an error)
	cancel       bool
}

var pcJobs = struct {
	sync.Mutex
	m map[string]*pcJob
}{m: map[string]*pcJob{}}

type pcXfer struct {
	Up      bool     `json:"up"` // this PC → the server (else the server → this PC)
	Move    bool     `json:"move"`
	Replace bool     `json:"replace"`
	Names   []string `json:"names"`
	PCRoot  int      `json:"pcRoot"`
	PCPath  string   `json:"pcPath"`
	SrvRoot int      `json:"srvRoot"`
	SrvPath string   `json:"srvPath"`
	Hub     string   `json:"hub"`
	Session string   `json:"session"`
}

func (d *Desk) pcTransferStart(w http.ResponseWriter, r *http.Request) {
	var b pcXfer
	if readJSON(r, 1<<20, &b) != nil || len(b.Names) == 0 {
		fail(w, 400, "Bad request")
		return
	}
	if u, err := url.Parse(b.Hub); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		fail(w, 400, "Bad server address")
		return
	}
	for _, n := range b.Names {
		if !okName(n) {
			fail(w, 400, "Bad name")
			return
		}
	}
	dir, _, err := fmPathIn(d.pcRoots(), b.PCRoot, b.PCPath, true)
	if err != nil {
		fail(w, 404, err.Error())
		return
	}
	c := &srvFiles{hub: strings.TrimRight(b.Hub, "/"), session: b.Session, root: b.SrvRoot}
	// what's already there (asked before anything is copied, like copying on the server)
	if !b.Replace {
		var names []string
		if b.Up {
			names, err = c.names(b.SrvPath)
		} else {
			names, err = localNames(dir)
		}
		if err != nil {
			fail(w, 502, err.Error())
			return
		}
		have := map[string]bool{}
		for _, n := range names {
			have[strings.ToLower(n)] = true
		}
		for _, n := range b.Names {
			if have[strings.ToLower(n)] {
				fail(w, 409, "exists:"+n)
				return
			}
		}
	}
	id, j := newXferJob()
	go func() {
		var err error
		if b.Up {
			err = pcUp(c, j, dir, b)
		} else {
			err = pcDown(c, j, dir, b)
		}
		finishXferJob(id, j, err)
	}()
	jsonOut(w, 200, map[string]string{"id": id})
}

func localNames(dir string) ([]string, error) {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	out := []string{}
	for _, e := range ents {
		out = append(out, e.Name())
	}
	return out, nil
}

// the server's Server files, reached with the person's own session
type srvFiles struct {
	hub, session string
	root         int
}

var pcHTTP = &http.Client{Timeout: 0}

func (c *srvFiles) req(method, what string, q url.Values, body io.Reader, size int64) (*http.Response, error) {
	if q == nil {
		q = url.Values{}
	}
	q.Set("root", strconv.Itoa(c.root))
	rq, err := http.NewRequest(method, c.hub+"/hub/files/"+what+"?"+q.Encode(), body)
	if err != nil {
		return nil, err
	}
	rq.Header.Set("X-SL-Session", c.session)
	if size >= 0 && body != nil {
		rq.ContentLength = size
	}
	resp, err := pcHTTP.Do(rq)
	if err != nil {
		return nil, errors.New("the server didn't answer")
	}
	if resp.StatusCode != 200 {
		defer resp.Body.Close()
		var j struct{ Error string }
		json.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(&j)
		if j.Error == "" {
			j.Error = "the server answered " + resp.Status
		}
		return nil, errors.New(j.Error)
	}
	return resp, nil
}

func (c *srvFiles) list(p string) ([]fmEntry, error) {
	resp, err := c.req("GET", "list", url.Values{"path": {p}}, nil, -1)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var j struct{ Entries []fmEntry }
	if err := json.NewDecoder(resp.Body).Decode(&j); err != nil {
		return nil, err
	}
	return j.Entries, nil
}

func (c *srvFiles) names(p string) ([]string, error) {
	es, err := c.list(p)
	if err != nil {
		return nil, err
	}
	out := []string{}
	for _, e := range es {
		out = append(out, e.Name)
	}
	return out, nil
}

func (c *srvFiles) op(b map[string]any) error {
	b["root"] = c.root
	buf, _ := json.Marshal(b)
	resp, err := c.req("POST", "op", nil, strings.NewReader(string(buf)), int64(len(buf)))
	if err != nil {
		return err
	}
	resp.Body.Close()
	return nil
}

// counts what will be copied, so the progress bar knows the size
type xferItem struct {
	rel  string // under the folder copied from, with "/"
	dir  bool
	size int64
	mod  int64
}

func pcUp(c *srvFiles, j *pcJob, dir string, b pcXfer) error {
	var items []xferItem
	for _, n := range b.Names {
		err := filepath.WalkDir(filepath.Join(dir, n), func(p string, e fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			rel, _ := filepath.Rel(dir, p)
			it := xferItem{rel: filepath.ToSlash(rel), dir: e.IsDir()}
			if !e.IsDir() {
				fi, err := e.Info()
				if err != nil {
					return err
				}
				if !fi.Mode().IsRegular() {
					return nil
				}
				it.size, it.mod = fi.Size(), fi.ModTime().UnixMilli()
			}
			items = append(items, it)
			return nil
		})
		if err != nil {
			return fmt.Errorf("couldn't read %s on this PC: %v", n, err)
		}
	}
	setTotals(j, items)
	made := map[string]bool{}
	for _, it := range items {
		if j.cancelled() {
			return errStopped
		}
		parent, name := path.Dir(it.rel), path.Base(it.rel)
		if parent == "." {
			parent = ""
		}
		to := joinRel(b.SrvPath, parent)
		if it.dir {
			if !made[it.rel] {
				// an existing folder is fine (the files inside are what's replaced or kept)
				if err := c.op(map[string]any{"action": "mkdir", "path": to, "name": name}); err != nil && !strings.Contains(err.Error(), "already") {
					return fmt.Errorf("couldn't make the folder %s on the server: %v", it.rel, err)
				}
				made[it.rel] = true
			}
			continue
		}
		j.set(it.rel)
		f, err := os.Open(filepath.Join(dir, filepath.FromSlash(it.rel)))
		if err != nil {
			return fmt.Errorf("couldn't read %s: %v", it.rel, err)
		}
		q := url.Values{"path": {to}, "name": {name}, "size": {strconv.FormatInt(it.size, 10)}, "mod": {strconv.FormatInt(it.mod, 10)}, "replace": {"1"}}
		resp, err := c.req("POST", "put", q, &countReader{r: f, j: j}, it.size)
		f.Close()
		if err != nil {
			if j.cancelled() {
				return errStopped // the server throws its half-copy away and keeps what was there
			}
			return fmt.Errorf("%s didn't go to the server: %v", it.rel, err)
		}
		resp.Body.Close()
		if b.Move { // its copy is complete on the server: now the original can go
			if err := os.Remove(filepath.Join(dir, filepath.FromSlash(it.rel))); err != nil {
				return fmt.Errorf("copied %s, but couldn't remove it from this PC: %v", it.rel, err)
			}
		}
		j.next()
	}
	if b.Move { // the folders left behind are empty now
		for i := len(items) - 1; i >= 0; i-- {
			if items[i].dir {
				os.Remove(filepath.Join(dir, filepath.FromSlash(items[i].rel)))
			}
		}
	}
	return nil
}

func pcDown(c *srvFiles, j *pcJob, dir string, b pcXfer) error {
	var items []xferItem
	var walk func(rel string) error
	walk = func(rel string) error {
		es, err := c.list(joinRel(b.SrvPath, rel))
		if err != nil {
			return err
		}
		for _, e := range es {
			r := joinRel(rel, e.Name)
			if e.Dir {
				items = append(items, xferItem{rel: r, dir: true})
				if err := walk(r); err != nil {
					return err
				}
			} else {
				items = append(items, xferItem{rel: r, size: e.Size, mod: e.Mod * 1000})
			}
		}
		return nil
	}
	// the names picked: files, or folders to go through
	top, err := c.list(b.SrvPath)
	if err != nil {
		return err
	}
	for _, n := range b.Names {
		for _, e := range top {
			if e.Name != n {
				continue
			}
			if e.Dir {
				items = append(items, xferItem{rel: n, dir: true})
				if err := walk(n); err != nil {
					return err
				}
			} else {
				items = append(items, xferItem{rel: n, size: e.Size, mod: e.Mod * 1000})
			}
		}
	}
	setTotals(j, items)
	for _, it := range items {
		if j.cancelled() {
			return errStopped
		}
		to := filepath.Join(dir, filepath.FromSlash(it.rel))
		if it.dir {
			if err := os.MkdirAll(to, 0o755); err != nil {
				return fmt.Errorf("couldn't make the folder %s on this PC: %v", it.rel, err)
			}
			continue
		}
		j.set(it.rel)
		resp, err := c.req("GET", "get", url.Values{"path": {joinRel(b.SrvPath, it.rel)}}, nil, -1)
		if err != nil {
			return fmt.Errorf("couldn't fetch %s: %v", it.rel, err)
		}
		tmp, err := os.CreateTemp(filepath.Dir(to), ".sl-down-*")
		if err != nil {
			resp.Body.Close()
			return fmt.Errorf("couldn't save into %s on this PC: %v", path.Dir(it.rel), err)
		}
		n, err := io.Copy(tmp, &countReader{r: resp.Body, j: j})
		resp.Body.Close()
		tmp.Close()
		if err != nil || n != it.size {
			os.Remove(tmp.Name())
			if j.cancelled() {
				return errStopped
			}
			return fmt.Errorf("%s didn't finish coming over", it.rel)
		}
		os.Chmod(tmp.Name(), 0o644)
		os.Remove(to)
		if err := os.Rename(tmp.Name(), to); err != nil {
			os.Remove(tmp.Name())
			return fmt.Errorf("couldn't save %s: %v", it.rel, err)
		}
		if it.mod > 0 {
			t := time.UnixMilli(it.mod)
			os.Chtimes(to, t, t)
		}
		if b.Move { // its copy is complete on this PC: now the original on the server can go
			parent := path.Dir(it.rel)
			if parent == "." {
				parent = ""
			}
			if err := c.op(map[string]any{"action": "delete", "forever": true, "path": joinRel(b.SrvPath, parent), "names": []string{path.Base(it.rel)}}); err != nil {
				return fmt.Errorf("copied %s, but couldn't remove it from the server: %v", it.rel, err)
			}
		}
		j.next()
	}
	if b.Move && !j.cancelled() { // every file came over: take away the server's folders that are empty now
		for i := len(items) - 1; i >= 0; i-- {
			it := items[i]
			if !it.dir {
				continue
			}
			if es, err := c.list(joinRel(b.SrvPath, it.rel)); err != nil || len(es) > 0 {
				continue // something new is in it: it stays
			}
			parent := path.Dir(it.rel)
			if parent == "." {
				parent = ""
			}
			c.op(map[string]any{"action": "delete", "forever": true, "path": joinRel(b.SrvPath, parent), "names": []string{path.Base(it.rel)}})
		}
	}
	return nil
}

func joinRel(a, b string) string {
	if a == "" {
		return b
	}
	if b == "" {
		return a
	}
	return a + "/" + b
}

func setTotals(j *pcJob, items []xferItem) {
	pcJobs.Lock()
	defer pcJobs.Unlock()
	for _, it := range items {
		if !it.dir {
			j.Total += it.size
			j.Count++
		}
	}
}
func (j *pcJob) set(f string) { pcJobs.Lock(); j.File = f; pcJobs.Unlock() }
func (j *pcJob) next()        { pcJobs.Lock(); j.N++; pcJobs.Unlock() }
func (j *pcJob) cancelled() bool {
	pcJobs.Lock()
	defer pcJobs.Unlock()
	return j.cancel
}

type countReader struct {
	r io.Reader
	j *pcJob
}

func (c *countReader) Read(p []byte) (int, error) {
	if c.j.cancelled() {
		return 0, errors.New("stopped")
	}
	n, err := c.r.Read(p)
	pcJobs.Lock()
	c.j.Bytes += int64(n)
	pcJobs.Unlock()
	return n, err
}
