package main

// Reading a server's video for a conversion on this PC. ffmpeg used to fetch it straight from the server.
// Some mp4 and m4v files keep picture and sound far apart, and ffmpeg then jumps to and fro with a new
// request each time, throwing away most of what was on its way: a third of the speed, or far less. Now
// Sol Light fetches the video in blocks, remembers the last ones and a few ahead, and hands them to ffmpeg
// on this computer. It also keeps the sign-in code off ffmpeg's command line, where other programs see it.

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	feedBlock = 1 << 20
	feedKeep  = 128 // blocks remembered
	feedAhead = 4   // blocks fetched before they're asked for
)

var feedHTTP = &http.Client{Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, MaxIdleConnsPerHost: 16,
	DialContext: (&net.Dialer{Timeout: 15 * time.Second}).DialContext, TLSHandshakeTimeout: 15 * time.Second, ResponseHeaderTimeout: 30 * time.Second}}

type feedPart struct {
	ready chan struct{}
	data  []byte
	err   error
	used  int64
}

type feedSource struct {
	ctx  context.Context
	srv  *srvFiles
	path string
	size int64
	mod  string // the file's date: if that changes on the way, it's another file

	mu    sync.Mutex
	parts map[int64]*feedPart
	tick  int64
}

// fetch gets a stretch of the file, and tries again when the connection stumbles
func (s *feedSource) fetch(from, to int64) (data []byte, err error) {
	for try := 0; try < 4; try++ {
		if try > 0 {
			select {
			case <-s.ctx.Done():
				return nil, s.ctx.Err()
			case <-time.After(time.Duration(try) * time.Second):
			}
		}
		var again bool
		if data, again, err = s.fetchOnce(from, to); err == nil || !again {
			return data, err
		}
	}
	return nil, err
}

func (s *feedSource) fetchOnce(from, to int64) (data []byte, again bool, err error) {
	ctx, cancel := context.WithTimeout(s.ctx, 2*time.Minute)
	defer cancel()
	q := url.Values{"root": {strconv.Itoa(s.srv.root)}, "path": {s.path}}
	rq, err := http.NewRequestWithContext(ctx, "GET", s.srv.hub+"/hub/files/get?"+q.Encode(), nil)
	if err != nil {
		return nil, false, err
	}
	rq.Header.Set("X-SL-Session", s.srv.session)
	rq.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", from, to-1))
	resp, err := feedHTTP.Do(rq)
	if err != nil {
		return nil, true, errors.New("the server didn't answer")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusPartialContent {
		return nil, resp.StatusCode >= 500, errors.New("the server answered " + resp.Status)
	}
	_, total, _ := strings.Cut(resp.Header.Get("Content-Range"), "/")
	size, err := strconv.ParseInt(total, 10, 64)
	if err != nil {
		return nil, false, errors.New("the server didn't say how big the video is")
	}
	mod := resp.Header.Get("Last-Modified")
	if s.size == 0 { // the first one, before anything else runs
		s.size, s.mod = size, mod
	} else if size != s.size || mod != s.mod {
		return nil, false, errors.New("the video changed on the server")
	}
	data, err = io.ReadAll(io.LimitReader(resp.Body, to-from))
	if err != nil || int64(len(data)) != min(to, size)-from {
		return nil, true, errors.New("the connection to the server broke off")
	}
	return data, false, nil
}

// part: a block, fetched now if it isn't here or on its way
func (s *feedSource) part(i int64) *feedPart {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.tick++
	if p := s.parts[i]; p != nil {
		p.used = s.tick
		return p
	}
	for len(s.parts) >= feedKeep { // forget the one not used for longest
		var old int64 = -1
		for k, p := range s.parts {
			select {
			case <-p.ready:
				if old < 0 || p.used < s.parts[old].used {
					old = k
				}
			default:
			}
		}
		if old < 0 {
			break
		}
		delete(s.parts, old)
	}
	p := &feedPart{ready: make(chan struct{}), used: s.tick}
	s.parts[i] = p
	go func() {
		p.data, p.err = s.fetch(i*feedBlock, min((i+1)*feedBlock, s.size))
		if p.err != nil { // asked again, it gets a new chance
			s.mu.Lock()
			if s.parts[i] == p {
				delete(s.parts, i)
			}
			s.mu.Unlock()
		}
		close(p.ready)
	}()
	return p
}

type feedReader struct {
	s   *feedSource
	ctx context.Context
	at  int64
}

func (r *feedReader) Seek(off int64, whence int) (int64, error) {
	switch whence {
	case io.SeekCurrent:
		off += r.at
	case io.SeekEnd:
		off += r.s.size
	}
	if off < 0 {
		return 0, errors.New("before the start")
	}
	r.at = off
	return off, nil
}

func (r *feedReader) Read(b []byte) (int, error) {
	if r.at >= r.s.size {
		return 0, io.EOF
	}
	i := r.at / feedBlock
	p := r.s.part(i)
	for n := i + 1; n <= i+feedAhead && n*feedBlock < r.s.size; n++ {
		r.s.part(n)
	}
	select {
	case <-p.ready:
	case <-r.ctx.Done():
		return 0, r.ctx.Err()
	}
	if p.err != nil {
		return 0, p.err
	}
	n := copy(b, p.data[r.at-i*feedBlock:])
	r.at += int64(n)
	return n, nil
}

var feeds struct {
	sync.Mutex
	addr string
	m    map[string]*feedSource // by the secret name in the address
}

// feed gives an address on this computer where ffmpeg can read the server's file, until done is called
func feed(ctx context.Context, srv *srvFiles, path string) (addr string, done func(), err error) {
	ctx, cancel := context.WithCancel(ctx)
	s := &feedSource{ctx: ctx, srv: srv, path: path, parts: map[int64]*feedPart{}}
	if _, err := s.fetch(0, 1); err != nil {
		cancel()
		return "", nil, err
	}
	feeds.Lock()
	defer feeds.Unlock()
	if feeds.m == nil {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			cancel()
			return "", nil, err
		}
		feeds.addr, feeds.m = ln.Addr().String(), map[string]*feedSource{}
		go (&http.Server{Handler: http.HandlerFunc(serveFeed), ReadHeaderTimeout: 10 * time.Second}).Serve(ln)
	}
	name := randHex(24)
	feeds.m[name] = s
	return "http://" + feeds.addr + "/" + name, func() {
		cancel()
		feeds.Lock()
		delete(feeds.m, name)
		feeds.Unlock()
	}, nil
}

func serveFeed(w http.ResponseWriter, r *http.Request) {
	feeds.Lock()
	s := feeds.m[strings.TrimPrefix(r.URL.Path, "/")]
	own := r.Host == feeds.addr
	feeds.Unlock()
	if s == nil || !own || r.Method != "GET" && r.Method != "HEAD" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeContent(w, r, "", time.Time{}, &feedReader{s: s, ctx: r.Context()})
}
