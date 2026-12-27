package main

// In-window browsing: Sol Light's window is a Chromium browser that Sol Light starts with a private
// control pipe (DevTools protocol over two inherited pipes, never a network port). Through it,
// web pages shown in Sol Light's Browse view (an iframe of Sol Light's own page) have their
// "don't show me inside another page" rules (X-Frame-Options, CSP frame-ancestors) lifted, for
// that frame only: other frames and windows keep them. A small helper is added to those frames
// so Sol Light's address bar can show where the page is and send back/forward/reload.
//
// It also tells when Sol Light's own page has died (the window then stays, all gray): the page is
// loaded again, and the log says so.

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"io"
	"log"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var cdpDebug = os.Getenv("SOLLIGHT_CDP_DEBUG") != ""

type cdpMsg struct {
	ID        int             `json:"id,omitempty"`
	Method    string          `json:"method,omitempty"`
	Params    json.RawMessage `json:"params,omitempty"`
	Result    json.RawMessage `json:"result,omitempty"`
	Error     json.RawMessage `json:"error,omitempty"`
	SessionID string          `json:"sessionId,omitempty"`
}

type cdpConn struct {
	w      io.WriteCloser
	origin string // Sol Light's own page, like http://127.0.0.1:47841
	ok     atomic.Bool

	mu      sync.Mutex
	id      int
	wait    map[int]func(json.RawMessage, bool)
	pageURL map[string]string // session → URL of the page's main frame
	pageID  map[string]string // session → the page's main frame id
	frames  map[string]bool   // Browse panel frames (see Page.frameNavigated)
	crashes []time.Time       // when Sol Light's own page died, lately
	dialog  map[string]bool   // sessions whose page shows a question (prompt and the like)

	stuck   atomic.Bool  // Sol Light's own page doesn't answer, or keeps crashing
	onStuck atomic.Value // func(bool): told when that changes
}

func newCDP(w io.WriteCloser, r io.Reader, origin string) *cdpConn {
	c := &cdpConn{w: w, origin: origin, wait: map[int]func(json.RawMessage, bool){},
		pageURL: map[string]string{}, pageID: map[string]string{}, frames: map[string]bool{}, dialog: map[string]bool{}}
	go c.read(r)
	c.call("", "Fetch.enable", map[string]any{"patterns": []any{map[string]any{"resourceType": "Document", "requestStage": "Response"}}}, nil)
	c.call("", "Target.setAutoAttach", map[string]any{"autoAttach": true, "waitForDebuggerOnStart": false, "flatten": true}, func(_ json.RawMessage, ok bool) {
		c.ok.Store(ok)
	})
	return c
}

func (c *cdpConn) call(sess, method string, params any, cb func(json.RawMessage, bool)) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.id++
	m := map[string]any{"id": c.id, "method": method, "params": params}
	if sess != "" {
		m["sessionId"] = sess
	}
	if cb != nil {
		c.wait[c.id] = cb
	}
	b, _ := json.Marshal(m)
	if _, err := c.w.Write(append(b, 0)); err != nil {
		c.ok.Store(false)
	}
}

func (c *cdpConn) ours(sess string) bool {
	return strings.HasPrefix(c.pageURL[sess], c.origin+"/")
}

func (c *cdpConn) read(r io.Reader) {
	defer func() { // the browser closed
		c.ok.Store(false)
		c.mu.Lock()
		clear(c.pageURL)
		c.mu.Unlock()
	}()
	br := bufio.NewReaderSize(r, 1<<20)
	for {
		line, err := br.ReadBytes(0)
		if err != nil {
			return
		}
		var m cdpMsg
		if json.Unmarshal(line[:len(line)-1], &m) != nil {
			continue
		}
		if m.ID != 0 {
			c.mu.Lock()
			cb := c.wait[m.ID]
			delete(c.wait, m.ID)
			c.mu.Unlock()
			if cb != nil {
				cb(m.Result, m.Error == nil)
			}
			continue
		}
		if cdpDebug {
			log.Printf("cdp %s %s %.200s", m.SessionID, m.Method, m.Params)
		}
		c.event(m)
	}
}

func (c *cdpConn) event(m cdpMsg) {
	switch m.Method {
	case "Target.attachedToTarget":
		var p struct {
			SessionID  string
			TargetInfo struct{ TargetID, Type, URL string }
		}
		json.Unmarshal(m.Params, &p)
		switch p.TargetInfo.Type {
		case "page":
			c.mu.Lock()
			c.pageURL[p.SessionID] = p.TargetInfo.URL
			c.pageID[p.SessionID] = p.TargetInfo.TargetID
			c.mu.Unlock()
			c.call(p.SessionID, "Page.enable", map[string]any{}, nil)
			c.call(p.SessionID, "Inspector.enable", map[string]any{}, nil)
			go c.watch(p.SessionID)
			c.call(p.SessionID, "Target.setAutoAttach", map[string]any{"autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true}, nil)
		case "iframe":
			c.mu.Lock()
			mine := c.ours(m.SessionID) && c.frames[p.TargetInfo.TargetID]
			c.mu.Unlock()
			if mine {
				c.call(p.SessionID, "Page.enable", map[string]any{}, nil)
				c.call(p.SessionID, "Page.addScriptToEvaluateOnNewDocument", map[string]any{"source": browseHelper(c.origin), "worldName": "sollight", "runImmediately": true}, func(r json.RawMessage, ok bool) {
					if cdpDebug {
						log.Printf("cdp helper added: %v %s", ok, r)
					}
				})
			}
		}
		// Always, whatever waitingForDebugger says: the browser reports a popped-out call as not waiting
		// while it is held, and that froze both windows. It does nothing to a page that isn't held.
		c.call(p.SessionID, "Runtime.runIfWaitingForDebugger", map[string]any{}, nil)
	case "Target.detachedFromTarget":
		var p struct{ SessionID string }
		json.Unmarshal(m.Params, &p)
		c.mu.Lock()
		delete(c.pageURL, p.SessionID)
		delete(c.pageID, p.SessionID)
		delete(c.dialog, p.SessionID)
		c.mu.Unlock()
	case "Page.frameNavigated":
		var p struct {
			Frame struct{ ID, ParentID, URL, Name string }
		}
		json.Unmarshal(m.Params, &p)
		c.mu.Lock()
		// the Browse panel: the frame named "slbrowse" placed directly in a Sol Light page
		if p.Frame.Name == "slbrowse" && c.ours(m.SessionID) && p.Frame.ParentID == c.pageID[m.SessionID] {
			c.frames[p.Frame.ID] = true
		}
		c.mu.Unlock()
		if p.Frame.ParentID == "" {
			c.mu.Lock()
			if _, ok := c.pageURL[m.SessionID]; ok {
				c.pageURL[m.SessionID] = p.Frame.URL
			}
			c.mu.Unlock()
		}
	case "Page.frameDetached":
		var p struct{ FrameID, Reason string }
		json.Unmarshal(m.Params, &p)
		if p.Reason == "swap" { // moved into its own process: still the same frame
			return
		}
		c.mu.Lock()
		delete(c.frames, p.FrameID)
		c.mu.Unlock()
	case "Page.javascriptDialogOpening", "Page.javascriptDialogClosed":
		c.mu.Lock()
		c.dialog[m.SessionID] = m.Method == "Page.javascriptDialogOpening"
		c.mu.Unlock()
	case "Inspector.targetCrashed":
		c.crashed(m.SessionID)
	case "Fetch.requestPaused":
		c.paused(m)
	}
}

// crashed: a page died (out of memory, a fault in the browser or the graphics driver). Sol Light's own
// is loaded again, but not over and over: after three times in ten minutes it's left alone.
func (c *cdpConn) crashed(sess string) {
	c.mu.Lock()
	if !c.ours(sess) {
		c.mu.Unlock()
		return
	}
	var lately []time.Time
	for _, t := range c.crashes {
		if time.Since(t) < 10*time.Minute {
			lately = append(lately, t)
		}
	}
	c.crashes = append(lately, time.Now())
	n := len(c.crashes)
	c.mu.Unlock()
	if n > 3 {
		log.Printf("window: the page crashed again (%d times in 10 minutes); leaving it", n)
		c.setStuck(true)
		return
	}
	log.Printf("window: the page crashed; loading it again")
	c.call(sess, "Page.reload", map[string]any{}, func(_ json.RawMessage, ok bool) {
		if !ok {
			log.Printf("window: the page couldn't be loaded again")
		}
	})
}

// watch asks a page now and then whether it's still there. When Sol Light's own stops answering, and
// when it's back, the log says so and onStuck is told: a frozen window can't help itself.
func (c *cdpConn) watch(sess string) {
	var answered atomic.Bool // asked anew each time: a page that crashed never answers what it was asked before
	misses, told := 0, false
	for {
		answered.Store(false)
		c.call(sess, "Runtime.evaluate", map[string]any{"expression": "1"}, func(json.RawMessage, bool) { answered.Store(true) })
		before := time.Now().Round(0) // the clock on the wall: it goes on while the PC sleeps
		time.Sleep(stuckTick)
		c.mu.Lock()
		_, open := c.pageURL[sess]
		ours, asks := c.ours(sess), c.dialog[sess]
		c.mu.Unlock()
		if !open {
			if told {
				c.setStuck(false)
			}
			return
		}
		switch {
		case answered.Load():
			misses = 0
		case asks, time.Now().Round(0).Sub(before) > stuckTick+10*time.Second:
			misses = 0 // the page waits for an answer to a question of its own, or the PC slept
		default:
			misses++
		}
		if stuck := misses >= 2; ours && stuck != told {
			told = stuck
			if stuck {
				log.Printf("window: the page has stopped answering")
			} else {
				log.Printf("window: the page answers again")
			}
			c.setStuck(stuck)
		}
	}
}

var stuckTick = 10 * time.Second

func (c *cdpConn) setStuck(on bool) {
	if c.stuck.Swap(on) == on {
		return
	}
	if f, _ := c.onStuck.Load().(func(bool)); f != nil {
		go f(on)
	}
}

type cdpHeader struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

// paused: a page is about to load into some frame. Only frames placed directly in Sol Light's
// own page get the framing rules lifted; everything else goes through untouched.
func (c *cdpConn) paused(m cdpMsg) {
	var p struct {
		RequestID          string
		FrameID            string
		ResponseStatusCode int
		ResponseHeaders    []cdpHeader
	}
	json.Unmarshal(m.Params, &p)
	pass := func() { c.call(m.SessionID, "Fetch.continueRequest", map[string]any{"requestId": p.RequestID}, nil) }
	c.mu.Lock()
	mine := c.frames[p.FrameID]
	c.mu.Unlock()
	hs, changed := liftFrameRules(p.ResponseHeaders)
	if !mine || !changed || p.ResponseStatusCode < 200 || p.ResponseStatusCode >= 300 && p.ResponseStatusCode < 400 {
		pass()
		return
	}
	c.call(m.SessionID, "Fetch.getResponseBody", map[string]any{"requestId": p.RequestID}, func(res json.RawMessage, ok bool) {
		var b struct {
			Body          string
			Base64Encoded bool
		}
		if !ok || json.Unmarshal(res, &b) != nil {
			pass()
			return
		}
		if !b.Base64Encoded {
			b.Body = base64.StdEncoding.EncodeToString([]byte(b.Body))
		}
		c.call(m.SessionID, "Fetch.fulfillRequest", map[string]any{"requestId": p.RequestID, "responseCode": p.ResponseStatusCode, "responseHeaders": hs, "body": b.Body}, func(_ json.RawMessage, ok bool) {
			if !ok {
				log.Printf("browse: couldn't show a page inside Sol Light")
			}
		})
	})
}

// liftFrameRules drops X-Frame-Options and the frame-ancestors part of any CSP, and the
// encoding headers (the body handed back is already unpacked). changed is false when the page
// had no such rule, so it can pass through as it came.
func liftFrameRules(in []cdpHeader) (out []cdpHeader, changed bool) {
	for _, h := range in {
		switch strings.ToLower(h.Name) {
		case "x-frame-options":
			changed = true
			continue
		case "content-security-policy":
			var keep []string
			for _, d := range strings.Split(h.Value, ";") {
				if f := strings.Fields(d); len(f) > 0 && strings.EqualFold(f[0], "frame-ancestors") {
					changed = true
					continue
				}
				if strings.TrimSpace(d) != "" {
					keep = append(keep, strings.TrimSpace(d))
				}
			}
			if len(keep) == 0 {
				continue
			}
			h.Value = strings.Join(keep, "; ")
		case "content-encoding", "content-length", "transfer-encoding":
			continue
		}
		out = append(out, h)
	}
	if out == nil {
		out = []cdpHeader{}
	}
	return out, changed
}

// browseHelper runs (apart from the page's own scripts) in pages shown in Browse: it tells Sol
// Light where the page is, takes back/forward/reload from Sol Light, and keeps links that would
// open a new window in the same view.
func browseHelper(origin string) string {
	o, _ := json.Marshal(origin)
	return `(() => {
  if (window.parent !== window.top || window === window.top) return;
  const O = ` + string(o) + `;
  let last = "";
  const tell = () => { const s = location.href + "\n" + document.title; if (s !== last){ last = s; try { parent.postMessage({slBrowse: 1, url: location.href, title: document.title}, O); } catch {} } };
  setInterval(tell, 600); addEventListener("DOMContentLoaded", tell); addEventListener("load", tell); tell();
  addEventListener("message", e => {
    if (e.origin !== O || !e.data || !e.data.slBrowseCmd) return;
    const c = e.data.slBrowseCmd;
    if (c === "back") history.back(); else if (c === "forward") history.forward(); else if (c === "reload") location.reload();
  });
  addEventListener("click", e => {
    const a = e.target.closest && e.target.closest("a[target=_blank][href^='http']");
    if (!a || e.ctrlKey || e.shiftKey || e.metaKey || e.button !== 0 || e.defaultPrevented) return;
    e.preventDefault(); location.href = a.href;
  }, true);
})();`
}
