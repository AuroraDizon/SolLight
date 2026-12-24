package main

/* Links to one video for another app on the phone (VLC, MX Player and the like).
   The app's own address carries the account's sign-in key, which shouldn't end up in another
   app's history, so the server hands out a link that opens only that one file, only for 12 hours,
   and stops working when the server restarts. */

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

var linkKey = func() []byte { b := make([]byte, 32); rand.Read(b); return b }()

func linkSig(uid, what, lib, path, at, start string, exp int64) string {
	m := hmac.New(sha256.New, linkKey)
	m.Write([]byte(uid + "\x00" + what + "\x00" + lib + "\x00" + path + "\x00" + at + "\x00" + start + "\x00" + strconv.FormatInt(exp, 10)))
	return hex.EncodeToString(m.Sum(nil))
}

// GET /hub/media/link?lib=&path= (signed in): {"url": "/hub/media/file?..."}.
// With at=N (another sound track) and start=S: a link to the server's conversion with that
// track picked out instead, as HLS, since other apps can't choose a file's sound track themselves.
func mediaLink(w http.ResponseWriter, r *http.Request, u *User) {
	q := r.URL.Query()
	lib, p := q.Get("lib"), q.Get("path")
	if lib == "" || p == "" {
		fail(w, 400, "Which file?")
		return
	}
	exp := time.Now().Add(12 * time.Hour).Unix()
	what, at, start := "file", q.Get("at"), q.Get("start")
	if _, err := strconv.Atoi(at); err != nil {
		at, start = "", ""
	} else {
		what = "stream"
		if _, err := strconv.ParseFloat(start, 64); err != nil {
			start = "0"
		}
	}
	v := url.Values{"lib": {lib}, "path": {p}, "u": {u.ID}, "exp": {strconv.FormatInt(exp, 10)}, "sig": {linkSig(u.ID, what, lib, p, at, start, exp)}}
	if what == "stream" {
		v.Set("at", at)
		v.Set("start", start)
		v.Set("a", "aac")
		v.Set("f", "hls")
	}
	jsonOut(w, 200, map[string]any{"url": "/hub/media/" + what + "?" + v.Encode()})
}

// linkUser: the account a signed file link was made for, or nil if it isn't a good link for this request
func linkUser(r *http.Request, what string) *User {
	q := r.URL.Query()
	sig := q.Get("sig")
	if (what != "file" && what != "stream") || sig == "" {
		return nil
	}
	exp, err := strconv.ParseInt(q.Get("exp"), 10, 64)
	if err != nil || time.Now().Unix() > exp {
		return nil
	}
	if what == "stream" && (q.Get("a") != "aac" || q.Get("f") != "hls" || q.Has("v") || q.Has("h")) {
		return nil // a stream link is for one exact conversion
	}
	at, start := q.Get("at"), q.Get("start")
	if what == "file" {
		at, start = "", ""
	}
	if !hmac.Equal([]byte(sig), []byte(linkSig(q.Get("u"), what, q.Get("lib"), q.Get("path"), at, start, exp))) {
		return nil
	}
	acct.mu.Lock()
	defer acct.mu.Unlock()
	u := acct.byID(q.Get("u"))
	if u == nil || u.Disabled {
		return nil
	}
	return u
}
