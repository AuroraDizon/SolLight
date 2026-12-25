package main

import (
	"bytes"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Two people in one room: neither can replace, add to or remove the other's files.
func TestBlobOwners(t *testing.T) {
	dir := t.TempDir()
	acct = openAccounts(dir)
	if acct.d.Rooms == nil {
		acct.d.Rooms = map[string]*RoomInfo{}
	}
	h := newHub(dir, 100)
	room, tok := strings.Repeat("ab", 16), strings.Repeat("cd", 16)
	ann, bob, mod := &User{ID: "ann", Role: "member"}, &User{ID: "bob", Role: "member"}, &User{ID: "mo", Role: "moderator"}
	do := func(u *User, method, p string, body string) int {
		req := httptest.NewRequest(method, "/hub/blob/"+room+"/"+p, bytes.NewBufferString(body))
		req.Header.Set("X-Room-Token", tok)
		w := httptest.NewRecorder()
		h.blob(w, req, u)
		return w.Code
	}
	// a one-piece file
	if c := do(ann, "PUT", "1111111111111111", "sealed"); c != 200 {
		t.Fatalf("ann's file: %d", c)
	}
	if c := do(bob, "PUT", "1111111111111111", "evil"); c == 200 {
		t.Fatal("bob replaced ann's file")
	}
	if c := do(ann, "PUT", "1111111111111111", "again"); c != 200 {
		t.Fatalf("resending her own file: %d", c)
	}
	if b, _ := os.ReadFile(filepath.Join(h.roomDir(room), "blobs", "1111111111111111")); string(b) != "sealed" {
		t.Fatalf("a stored file changed: %q", b)
	}
	// a big file in pieces
	if c := do(ann, "PUT", "2222222222222222/0", "p0"); c != 200 {
		t.Fatalf("ann's piece: %d", c)
	}
	if c := do(bob, "PUT", "2222222222222222/1", "evil"); c == 200 {
		t.Fatal("bob added a piece to ann's file")
	}
	if c := do(ann, "PUT", "2222222222222222/0", "changed"); c != 200 {
		t.Fatalf("resending a piece: %d", c)
	}
	if b, _ := os.ReadFile(filepath.Join(h.roomDir(room), "blobs", "2222222222222222.d", "0")); string(b) != "p0" {
		t.Fatalf("a stored piece changed: %q", b)
	}
	if c := do(bob, "DELETE", "2222222222222222", ""); c == 200 {
		t.Fatal("bob removed ann's file")
	}
	if c := do(bob, "GET", "2222222222222222/0", ""); c != 200 {
		t.Fatalf("bob can't read ann's piece: %d", c)
	}
	// files from before owners were kept: readable, removable only by a moderator
	os.Mkdir(filepath.Join(h.roomDir(room), "blobs", "3333333333333333.d"), 0700)
	os.WriteFile(filepath.Join(h.roomDir(room), "blobs", "3333333333333333.d", "0"), []byte("old"), 0600)
	if c := do(bob, "PUT", "3333333333333333/1", "x"); c == 200 {
		t.Fatal("someone added to an old file")
	}
	if c := do(ann, "DELETE", "3333333333333333", ""); c == 200 {
		t.Fatal("a member removed an old file")
	}
	if c := do(mod, "DELETE", "3333333333333333", ""); c != 200 {
		t.Fatalf("moderator: %d", c)
	}
	if c := do(ann, "DELETE", "2222222222222222", ""); c != 200 {
		t.Fatalf("ann stopping her own file: %d", c)
	}
}
