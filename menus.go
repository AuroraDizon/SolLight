package main

/* Watch menus: the server's admins make their own categories and submenus
   (Movies › Marvel › X-Men…) and pick which movies and shows go in each, without moving anything
   on the disk (each movie keeps its own folder and pictures). Kept in <data>/menus.json:
   a flat list of menus, each with its parent, in the order they show, and its items. */

import (
	"encoding/json"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
)

type menuItem struct {
	Lib  string `json:"lib"`
	Path string `json:"path"`
	Keep bool   `json:"keep,omitempty"` // a source: show its subfolders as they are, not every video in one list
}

type watchMenu struct {
	ID     string     `json:"id"`
	Name   string     `json:"name"`
	Parent string     `json:"parent,omitempty"`
	Items  []menuItem `json:"items"`
	Pic    *menuItem  `json:"pic,omitempty"` // the item whose picture the menu shows
	// Plex-style: folders the menu fills from by itself (everything inside, new files too),
	// less the ones taken out by hand
	Sources []menuItem `json:"sources,omitempty"`
	Hidden  []menuItem `json:"hidden,omitempty"`
	// the order they were arranged in (filled ones too); new files go after, by name
	Order []menuItem `json:"order,omitempty"`
}

var menuMu sync.Mutex

// menuSet: "" for Watch's menus, "read" for Read's (books, comics), "music" for Music's,
// each in its own files
func menuSet(r *http.Request) string {
	switch f := r.URL.Query().Get("for"); f {
	case "read", "music":
		return f
	}
	return ""
}

func (h *Hub) menuFile(set string) string {
	if set != "" {
		return filepath.Join(h.dir, set+"-menus.json")
	}
	return filepath.Join(h.dir, "menus.json")
}

// folders kept off the front of Watch for everyone (admins still reach them in Organize menus
// and Server files): <data>/watch-hidden.json
func (h *Hub) hiddenFile(set string) string {
	if set != "" {
		return filepath.Join(h.dir, set+"-hidden.json")
	}
	return filepath.Join(h.dir, "watch-hidden.json")
}

func (h *Hub) loadHiddenFolders(set string) []menuItem {
	out := []menuItem{}
	if b, err := os.ReadFile(h.hiddenFile(set)); err == nil {
		json.Unmarshal(b, &out)
	}
	return out
}

func (h *Hub) hideFolder(w http.ResponseWriter, r *http.Request, u *User) {
	if !u.manages() {
		fail(w, 403, "Only the server's admins and managers can hide folders from Watch.")
		return
	}
	var in struct {
		Items []menuItem `json:"items"`
		Hide  bool       `json:"hide"`
	}
	if readJSON(r, 1<<20, &in) != nil {
		fail(w, 400, "Bad request")
		return
	}
	menuMu.Lock()
	defer menuMu.Unlock()
	set := menuSet(r)
	cur := h.loadHiddenFolders(set)
	drop := map[menuItem]bool{}
	for _, it := range in.Items {
		it.Path, it.Keep = strings.Trim(path.Clean("/"+it.Path), "/"), false
		if it.Lib != "" {
			drop[it] = true
		}
	}
	out := []menuItem{}
	for _, it := range cur {
		if !drop[it] {
			out = append(out, it)
		}
	}
	if in.Hide {
		for it := range drop {
			out = append(out, it)
		}
	}
	if len(out) > 2000 {
		out = out[:2000]
	}
	b, _ := json.MarshalIndent(out, "", " ")
	if err := writeAtomic(h.hiddenFile(set), b); err != nil {
		fail(w, 500, "Couldn't save that.")
		return
	}
	jsonOut(w, 200, map[string]any{"hiddenFolders": out})
}

func (h *Hub) loadMenus(set string) []watchMenu {
	out := []watchMenu{}
	if b, err := os.ReadFile(h.menuFile(set)); err == nil {
		json.Unmarshal(b, &out)
	}
	return out
}

// shown: an item as Watch draws it.
type menuShown struct {
	Lib     string `json:"lib"`
	Path    string `json:"path"`
	Name    string `json:"name"`
	Dir     bool   `json:"dir,omitempty"`
	Play    string `json:"play,omitempty"`    // a folder holding one movie: that video
	Art     string `json:"art,omitempty"`     // a folder's picture, as a path in the library
	Missing bool   `json:"missing,omitempty"` // moved or deleted on the disk
	Auto    bool   `json:"auto,omitempty"`    // came from one of the menu's folders, not put in by hand
	Show    bool   `json:"show,omitempty"`    // a TV show (kept as one, with its seasons inside)
	Book    string `json:"book,omitempty"`    // Read: a folder with no picture shows this book's cover
}

var episodeName = regexp.MustCompile(`(?i)\bS\d{1,2}\s*E\d{1,3}\b|\b\d{1,2}x\d{2}\b`)

// fillFrom: what a source folder brings into a menu. Movies one to a folder come as that folder
// (its poster plays it), loose videos as themselves, and TV shows (Season folders, or episode-
// numbered videos) as the show folder. Hidden ones are left out.
func (h *Hub) fillFrom(set string, src menuItem, hidden map[menuItem]bool, max int) []menuItem {
	l := h.lib(src.Lib)
	if l == nil {
		return nil
	}
	root, err := l.resolve(src.Path)
	if err != nil {
		return nil
	}
	isVid := func(n string) bool { return kindExt(l.Kind)[strings.ToLower(filepath.Ext(n))] != "" }
	offWatch := map[menuItem]bool{}
	for _, it := range h.loadHiddenFolders(set) {
		offWatch[it] = true
	}
	out := []menuItem{}
	var walk func(dir, rel string, depth int)
	walk = func(dir, rel string, depth int) {
		if len(out) >= max || depth > 10 {
			return
		}
		d, ok := readDirInfo(dir, isVid)
		if !ok {
			return
		}
		eps := 0
		for _, v := range d.vids {
			if episodeName.MatchString(v) {
				eps++
			}
		}
		if l.Kind != "video" { // Read: a folder of several books is a series (kept as one); one book comes as itself. Music: an album
			if depth > 0 && len(d.vids) >= 2 {
				out = append(out, menuItem{Lib: src.Lib, Path: rel})
				return
			}
			eps, d.season = 0, false
		}
		if d.season || eps >= 2 { // a TV show: the show itself
			out = append(out, menuItem{Lib: src.Lib, Path: rel})
			return
		}
		if l.Kind == "video" && depth > 0 && d.solo(dir, isVid) != "" { // a movie in its own folder
			out = append(out, menuItem{Lib: src.Lib, Path: rel})
			return
		}
		sort.Slice(d.vids, func(i, j int) bool { return strings.ToLower(d.vids[i]) < strings.ToLower(d.vids[j]) })
		for _, v := range d.vids {
			out = append(out, menuItem{Lib: src.Lib, Path: path.Join(rel, v)})
		}
		sort.Slice(d.dirs, func(i, j int) bool { return strings.ToLower(d.dirs[i]) < strings.ToLower(d.dirs[j]) })
		for _, n := range d.dirs {
			if offWatch[menuItem{Lib: src.Lib, Path: path.Join(rel, n)}] { // hidden from Watch: stays out unless put in by hand
				continue
			}
			if src.Keep { // its subfolders as they are (each opens, or plays if it's one movie)
				out = append(out, menuItem{Lib: src.Lib, Path: path.Join(rel, n)})
				continue
			}
			walk(filepath.Join(dir, n), path.Join(rel, n), depth+1)
		}
	}
	walk(root, src.Path, 0)
	keep := out[:0]
	for _, it := range out {
		if !hidden[it] {
			keep = append(keep, it)
		}
	}
	return keep
}

func (h *Hub) showItem(it menuItem) menuShown {
	s := menuShown{Lib: it.Lib, Path: it.Path, Name: path.Base(it.Path)}
	l := h.lib(it.Lib)
	if l == nil {
		s.Missing = true
		return s
	}
	p, err := l.resolve(it.Path)
	st, err2 := os.Stat(p)
	if err != nil || err2 != nil {
		s.Missing = true
		return s
	}
	if !st.IsDir() {
		s.Name = strings.TrimSuffix(s.Name, filepath.Ext(s.Name))
		if l.Kind != "video" { // a book's own chosen picture, if it has one
			if a := fileArt(p); a != "" {
				if rel, err := filepath.Rel(l.root, a); err == nil {
					s.Art = filepath.ToSlash(rel)
				}
			}
		}
		return s
	}
	s.Dir = true
	isVid := func(n string) bool { return kindExt(l.Kind)[strings.ToLower(filepath.Ext(n))] != "" }
	if l.Kind != "video" {
		if ents, err := os.ReadDir(p); err == nil {
			if a, _ := folderCover(p, ents, isVid); a != "" && !strings.HasPrefix(a, "../") {
				s.Art = path.Join(it.Path, a)
			} else {
				s.Book = firstBook(l.root, p, ents, kindExt(l.Kind), 1)
			}
		}
		return s
	}
	if seasonNum(s.Name) < 0 {
		s.Play = soloVideo(p, isVid)
	}
	if d, ok := readDirInfo(p, isVid); ok && s.Play == "" {
		eps := 0
		for _, v := range d.vids {
			if episodeName.MatchString(v) {
				eps++
			}
		}
		s.Show = d.season || eps >= 2
	}
	if ents, err := os.ReadDir(p); err == nil {
		if a, _ := folderCover(p, ents, isVid); a != "" {
			if strings.HasPrefix(a, "../") {
				a = path.Join(path.Dir(it.Path), strings.TrimPrefix(a, "../"))
			} else {
				a = path.Join(it.Path, a)
			}
			s.Art = a
		}
	}
	return s
}

// GET /hub/menus: every menu with its items ready to draw. POST (admins): the whole list, changed.
func (h *Hub) menus(w http.ResponseWriter, r *http.Request, u *User) {
	set := menuSet(r)
	if u == nil {
		fail(w, 403, "Sign in to this server first.")
		return
	}
	if r.Method == "POST" {
		if !u.manages() {
			fail(w, 403, "Only the server's admins and managers can change the menus.")
			return
		}
		var in []watchMenu
		if readJSON(r, 4<<20, &in) != nil {
			fail(w, 400, "Bad request")
			return
		}
		ids := map[string]bool{}
		clean := []watchMenu{}
		for _, m := range in {
			m.Name = trunc(strings.TrimSpace(m.Name), 60)
			if m.ID == "" || ids[m.ID] || m.Name == "" || len(clean) >= 500 {
				continue
			}
			ids[m.ID] = true
			items := []menuItem{}
			seen := map[menuItem]bool{}
			for _, it := range m.Items {
				it.Path = strings.Trim(path.Clean("/"+it.Path), "/")
				if it.Lib == "" || it.Path == "" || seen[it] || len(items) >= 2000 {
					continue
				}
				seen[it] = true
				items = append(items, it)
			}
			m.Items = items
			cl := func(in []menuItem, n int) []menuItem {
				o, seen := []menuItem{}, map[menuItem]bool{}
				for _, it := range in {
					it.Path = strings.Trim(path.Clean("/"+it.Path), "/")
					if it.Lib == "" || seen[it] || len(o) >= n {
						continue
					}
					seen[it] = true
					o = append(o, it)
				}
				return o
			}
			m.Sources, m.Hidden, m.Order = cl(m.Sources, 50), cl(m.Hidden, 5000), cl(m.Order, 6000)
			clean = append(clean, m)
		}
		for i := range clean { // a parent that's gone, or a loop: back to the top
			seen := map[string]bool{clean[i].ID: true}
			for p := clean[i].Parent; p != ""; {
				if !ids[p] || seen[p] {
					clean[i].Parent = ""
					break
				}
				seen[p] = true
				next := ""
				for _, x := range clean {
					if x.ID == p {
						next = x.Parent
					}
				}
				p = next
			}
		}
		b, _ := json.MarshalIndent(clean, "", " ")
		menuMu.Lock()
		err := writeAtomic(h.menuFile(set), b)
		menuMu.Unlock()
		if err != nil {
			fail(w, 500, "The server couldn't save the menus.")
			return
		}
	}
	menuMu.Lock()
	ms := h.loadMenus(set)
	menuMu.Unlock()
	type out struct {
		watchMenu
		Shown []menuShown `json:"shown"`
		PicAt *menuShown  `json:"picAt,omitempty"`
	}
	res := []out{}
	for _, m := range ms {
		o := out{watchMenu: m, Shown: []menuShown{}}
		seen := map[menuItem]bool{}
		for _, it := range m.Items {
			seen[it] = true
			o.Shown = append(o.Shown, h.showItem(it))
		}
		hidden := map[menuItem]bool{}
		for _, it := range m.Hidden {
			hidden[it] = true
		}
		var auto []menuShown
		for _, src := range m.Sources {
			for _, it := range h.fillFrom(set, src, hidden, 3000) {
				if seen[it] {
					continue
				}
				seen[it] = true
				s := h.showItem(it)
				s.Auto = true
				auto = append(auto, s)
			}
		}
		sort.SliceStable(auto, func(i, j int) bool { return strings.ToLower(auto[i].Name) < strings.ToLower(auto[j].Name) })
		o.Shown = append(o.Shown, auto...)
		if len(m.Order) > 0 {
			at := map[menuItem]int{}
			for i, it := range m.Order {
				at[menuItem{Lib: it.Lib, Path: it.Path}] = i
			}
			rank := func(s menuShown, i int) int {
				if n, ok := at[menuItem{Lib: s.Lib, Path: s.Path}]; ok {
					return n
				}
				return len(m.Order) + i
			}
			ranks := make([]int, len(o.Shown))
			for i, s := range o.Shown {
				ranks[i] = rank(s, i)
			}
			ord := make([]int, len(o.Shown))
			for i := range ord {
				ord[i] = i
			}
			sort.SliceStable(ord, func(a, b int) bool { return ranks[ord[a]] < ranks[ord[b]] })
			sorted := make([]menuShown, len(o.Shown))
			for i, j := range ord {
				sorted[i] = o.Shown[j]
			}
			o.Shown = sorted
		}
		if m.Pic != nil {
			s := h.showItem(*m.Pic)
			o.PicAt = &s
		}
		res = append(res, o)
	}
	jsonOut(w, 200, map[string]any{"menus": res, "canEdit": u.manages(), "hiddenFolders": h.loadHiddenFolders(set)})
}
