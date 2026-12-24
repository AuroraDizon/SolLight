package main

/* Room access.

   Sol Light Locked: a room is opened with its phrase on people's devices; the server only ever
   sees the room's id and a hash of its token. Signed-in people may use any room whose phrase
   they know. The server notes who has used each room so the admin can see that rooms exist.

   Sol Light: the server makes each room's phrase and hands it to the room's members when they
   sign in, so nobody has to pass phrases around. Only members get in. (Because the server
   holds the phrase, it could read the room; that's the trade for not needing Tailscale.) */

import (
	"crypto/pbkdf2"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"
	"time"
)

// roomSecrets does what the app does with a phrase (core.js Crypt.room), so the server can
// work out a room's id and token in the Sol Light edition.
func roomSecrets(phrase string) (id, token string) {
	norm := strings.ToLower(strings.Join(strings.Fields(phrase), " "))
	master, _ := pbkdf2.Key(sha256.New, norm, []byte("sollight/v1/room"), 600000, 32)
	d := func(label string) []byte { s := sha256.Sum256(append([]byte(label), master...)); return s[:] }
	return hex.EncodeToString(d("id"))[:32], hex.EncodeToString(d("token"))
}

var phraseWords = strings.Fields(`amber anchor apple arbor aspen autumn badger banner barley beacon bell birch blossom bramble
breeze bridge brook bronze cabin candle canyon cedar chapel cherry cider cinder clover cobalt comet copper coral cottage
crane creek crimson crow dawn delta denim dew dove dragon drift dune eagle echo ember emerald falcon fern ferry fiddle
finch fjord flint forest fox frost garnet glacier glade granite grove harbor harvest hazel heron hollow honey horizon
ivory jasper juniper kestrel lantern larch lark laurel lemon lilac linen lotus lunar maple marble meadow mesa mist
moss nectar nebula north oak oasis ocean olive onyx orchard otter owl pebble pepper pine planet plum pollen poppy prairie
quartz quill rain raven reed ridge river robin rowan saffron sage sail salt sapphire shadow shore silver sky slate
snow sparrow spruce star stone storm summit swallow thistle thunder tide timber topaz trail tulip valley velvet violet
willow winter wren yarrow zephyr`)

func makePhrase() string {
	b := []byte(randHex(12))
	out := make([]string, 6)
	for i := range out {
		n := int(b[i*4])<<8 | int(b[i*4+1])
		out[i] = phraseWords[n%len(phraseWords)]
	}
	return strings.Join(out, " ")
}

func contains(xs []string, v string) bool {
	for _, x := range xs {
		if x == v {
			return true
		}
	}
	return false
}

// roomAllowed: may this account use this room? Hold acct.mu.
func roomAllowedLocked(u *User, id string) bool {
	if u == nil {
		return false
	}
	ri := acct.d.Rooms[id]
	if edition == "open" {
		return ri != nil && contains(ri.Members, u.ID)
	}
	if ri == nil {
		acct.d.Rooms[id] = &RoomInfo{ID: id, Owner: u.ID, Members: []string{u.ID}, Made: time.Now().Unix()}
		acct.dirty = true
	} else if !contains(ri.Members, u.ID) {
		ri.Members = append(ri.Members, u.ID)
		acct.dirty = true
	}
	return true
}

func roomAllowed(u *User, id string) bool {
	acct.mu.Lock()
	defer acct.mu.Unlock()
	return roomAllowedLocked(u, id)
}

// rooms: GET the rooms this account belongs to (Sol Light edition), POST to create, invite, leave, remove, rename.
func (h *Hub) roomsAPI(w http.ResponseWriter, r *http.Request, u *User, what string) {
	acct.mu.Lock()
	defer acct.mu.Unlock()
	if edition != "open" {
		if what == "" {
			jsonOut(w, 200, map[string]any{"rooms": []any{}, "managed": false})
			return
		}
		fail(w, 400, "In Sol Light Locked, rooms are shared by their phrase.")
		return
	}
	type roomOut struct {
		ID      string           `json:"id"`
		Name    string           `json:"name"`
		Phrase  string           `json:"phrase"`
		Owner   string           `json:"owner"`
		Members []map[string]any `json:"members"`
	}
	view := func(ri *RoomInfo) roomOut {
		o := roomOut{ID: ri.ID, Name: ri.Name, Phrase: ri.Phrase, Owner: ri.Owner, Members: []map[string]any{}}
		for _, m := range ri.Members {
			if x := acct.byID(m); x != nil {
				o.Members = append(o.Members, map[string]any{"id": x.ID, "display": x.Display, "avatar": x.Avatar})
			}
		}
		return o
	}
	var b struct{ ID, Name, User, Code string }
	if r.Method == "POST" {
		readJSON(r, 64<<10, &b)
	}
	ri := acct.d.Rooms[b.ID]
	canManage := func() bool { return ri != nil && (ri.Owner == u.ID || u.is("moderator")) }
	switch what {
	case "":
		out := []roomOut{}
		private := []string{}
		for _, x := range acct.d.Rooms {
			if contains(x.Members, u.ID) {
				if x.Phrase != "" {
					out = append(out, view(x))
				} else {
					private = append(private, x.ID)
				}
			}
		}
		jsonOut(w, 200, map[string]any{"rooms": out, "private": private, "managed": true})
		return
	case "private": // your own journal: a room only you are in, whose phrase only your devices know
		if !reRoom.MatchString(b.ID) {
			fail(w, 400, "Bad request")
			return
		}
		if ri == nil {
			ri = &RoomInfo{ID: b.ID, Owner: u.ID, Members: []string{u.ID}, Made: time.Now().Unix()}
			acct.d.Rooms[b.ID] = ri
		} else if ri.Owner != u.ID || ri.Phrase != "" {
			fail(w, 403, "That isn't your journal.")
			return
		}
	case "create":
		if !acct.d.Settings.MembersRooms && !u.is("moderator") {
			fail(w, 403, "On this server only moderators and admins can start rooms.")
			return
		}
		name := trunc(strings.TrimSpace(b.Name), 60)
		if name == "" {
			fail(w, 400, "Give the room a name.")
			return
		}
		acct.mu.Unlock()
		phrase := makePhrase()
		id, tok := roomSecrets(phrase)
		h.mu.Lock()
		h.room(id, tok)
		h.mu.Unlock()
		acct.mu.Lock()
		ri = &RoomInfo{ID: id, Name: name, Phrase: phrase, Owner: u.ID, Members: []string{u.ID}, Made: time.Now().Unix()}
		acct.d.Rooms[id] = ri
	case "invite":
		if ri == nil || !contains(ri.Members, u.ID) {
			fail(w, 404, "No such room.")
			return
		}
		x := acct.byID(b.User)
		if x == nil && b.Code != "" {
			x = acct.byCode(b.Code)
		}
		if x == nil {
			fail(w, 404, "Nobody on this server has that name or friend code.")
			return
		}
		if !contains(ri.Members, x.ID) {
			ri.Members = append(ri.Members, x.ID)
		}
	case "leave":
		if ri == nil {
			fail(w, 404, "No such room.")
			return
		}
		ri.Members = without(ri.Members, u.ID)
	case "remove":
		if !canManage() {
			fail(w, 403, "Only the person who started the room, or a moderator, can do that.")
			return
		}
		ri.Members = without(ri.Members, b.User)
	case "rename":
		if !canManage() {
			fail(w, 403, "Only the person who started the room, or a moderator, can do that.")
			return
		}
		ri.Name = trunc(strings.TrimSpace(b.Name), 60)
	case "join": // admins can step into any room
		if ri == nil || !u.is("admin") {
			fail(w, 403, "Only admins can do that.")
			return
		}
		if !contains(ri.Members, u.ID) {
			ri.Members = append(ri.Members, u.ID)
		}
	default:
		fail(w, 404, "Not found")
		return
	}
	acct.dirty = true
	acct.saveLocked()
	jsonOut(w, 200, map[string]any{"ok": true, "room": view(ri)})
}

func without(xs []string, v string) []string {
	out := []string{}
	for _, x := range xs {
		if x != v {
			out = append(out, x)
		}
	}
	return out
}
