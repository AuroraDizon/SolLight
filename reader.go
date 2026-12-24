package main

// Comics and ebooks. Comic pages come out of CBZ files directly; CBR (and CB7) files are unpacked
// once into the hub's cache with bsdtar (or unrar / 7z), because a packed RAR can't be read one
// page at a time quickly. PDFs and EPUBs are sent whole and opened in the app.

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

var (
	comicExt = map[string]string{".cbz": "application/vnd.comicbook+zip", ".cbr": "application/vnd.comicbook-rar", ".cb7": "application/x-cb7", ".pdf": "application/pdf"}
	bookExt  = map[string]string{".epub": "application/epub+zip", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8"}
	docExt   = map[string]string{".pdf": "application/pdf", ".epub": "application/epub+zip", ".txt": "text/plain; charset=utf-8"}
	pageExt  = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".gif": true, ".webp": true, ".bmp": true}

	comicCacheDir = ""
	comicMu       sync.Mutex
	comicIndex    = map[string][]string{} // file key -> page names in reading order
	comicBusy     = map[string]*sync.Mutex{}
	coverMu       sync.Mutex
	coverCache    = map[string][]byte{}
)

func kindExt(kind string) map[string]string {
	switch kind {
	case "music":
		return musicExt
	case "comics":
		return comicExt
	case "books":
		return bookExt
	}
	return videoExt
}

func fileKey(p string) string {
	st, err := os.Stat(p)
	if err != nil {
		return p
	}
	sum := sha1.Sum([]byte(fmt.Sprintf("%s|%d|%d", p, st.ModTime().UnixNano(), st.Size())))
	return hex.EncodeToString(sum[:12])
}

func natLess(a, b string) bool {
	// natural order: "page 2" before "page 10"
	a, b = strings.ToLower(a), strings.ToLower(b)
	for a != "" && b != "" {
		ca, cb := a[0], b[0]
		if isDigit(ca) && isDigit(cb) {
			i, j := 0, 0
			for i < len(a) && isDigit(a[i]) {
				i++
			}
			for j < len(b) && isDigit(b[j]) {
				j++
			}
			na, nb := strings.TrimLeft(a[:i], "0"), strings.TrimLeft(b[:j], "0")
			if len(na) != len(nb) {
				return len(na) < len(nb)
			}
			if na != nb {
				return na < nb
			}
			a, b = a[i:], b[j:]
			continue
		}
		if ca != cb {
			return ca < cb
		}
		a, b = a[1:], b[1:]
	}
	return len(a) < len(b)
}
func isDigit(c byte) bool { return c >= '0' && c <= '9' }

func isZip(p string) bool {
	f, err := os.Open(p)
	if err != nil {
		return false
	}
	defer f.Close()
	b := make([]byte, 4)
	io.ReadFull(f, b)
	return bytes.Equal(b[:2], []byte("PK"))
}

// pagesOf lists a comic's pages, unpacking a CBR/CB7 into the cache first if needed.
func pagesOf(p string) ([]string, string, error) {
	key := fileKey(p)
	comicMu.Lock()
	if pg, ok := comicIndex[key]; ok {
		comicMu.Unlock()
		if isZip(p) {
			return pg, "", nil
		}
		return pg, filepath.Join(comicCacheDir, key), nil
	}
	lk := comicBusy[key]
	if lk == nil {
		lk = &sync.Mutex{}
		comicBusy[key] = lk
	}
	comicMu.Unlock()
	lk.Lock() // one unpacking per comic at a time
	defer lk.Unlock()
	comicMu.Lock()
	if pg, ok := comicIndex[key]; ok {
		comicMu.Unlock()
		if isZip(p) {
			return pg, "", nil
		}
		return pg, filepath.Join(comicCacheDir, key), nil
	}
	comicMu.Unlock()

	var pages []string
	dir := ""
	if isZip(p) { // CBZ, and the many "CBR" files that are really zips
		zr, err := zip.OpenReader(p)
		if err != nil {
			return nil, "", err
		}
		for _, f := range zr.File {
			if !f.FileInfo().IsDir() && pageExt[strings.ToLower(path.Ext(f.Name))] && !strings.HasPrefix(path.Base(f.Name), ".") && !strings.Contains(f.Name, "__MACOSX") {
				pages = append(pages, f.Name)
			}
		}
		zr.Close()
	} else {
		dir = filepath.Join(comicCacheDir, key)
		if _, err := os.Stat(filepath.Join(dir, ".done")); err != nil {
			os.RemoveAll(dir)
			os.MkdirAll(dir, 0o700)
			if err := unpack(p, dir); err != nil {
				os.RemoveAll(dir)
				return nil, "", err
			}
			os.WriteFile(filepath.Join(dir, ".done"), nil, 0o600)
			go trimComicCache(key)
		}
		filepath.Walk(dir, func(fp string, info os.FileInfo, err error) error {
			if err == nil && !info.IsDir() && pageExt[strings.ToLower(filepath.Ext(fp))] && !strings.HasPrefix(info.Name(), ".") && !strings.Contains(fp, "__MACOSX") {
				rel, _ := filepath.Rel(dir, fp)
				pages = append(pages, filepath.ToSlash(rel))
			}
			return nil
		})
	}
	sort.Slice(pages, func(i, j int) bool { return natLess(pages[i], pages[j]) })
	comicMu.Lock()
	comicIndex[key] = pages
	comicMu.Unlock()
	return pages, dir, nil
}

func hasPages(dir string) bool {
	found := false
	filepath.Walk(dir, func(fp string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && pageExt[strings.ToLower(filepath.Ext(fp))] {
			found = true
			return filepath.SkipAll
		}
		return nil
	})
	return found
}

// unpack opens a RAR or 7z comic with whichever tool the server has.
func unpack(p, dir string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	tries := [][]string{
		{"bsdtar", "-xf", p, "-C", dir},
		{"unrar", "x", "-inul", "-o+", p, dir + "/"},
		{"7z", "x", "-y", "-o" + dir, p},
	}
	var last error = errNoUnpacker
	for _, t := range tries {
		bin, ok := tool(t[0])
		if !ok {
			continue
		}
		out, err := exec.CommandContext(ctx, bin, t[1:]...).CombinedOutput()
		if hasPages(dir) {
			return nil // some tools grumble about one odd file but still unpack the pages
		}
		if err != nil {
			msg := strings.TrimSpace(string(out))
			if len(msg) > 200 {
				msg = msg[:200]
			}
			last = errorf("%s couldn't unpack it (%v) %s", t[0], err, msg)
		} else {
			last = errorf("%s found no pages in it", t[0])
		}
		os.RemoveAll(dir)
		os.MkdirAll(dir, 0o700)
	}
	if last != errNoUnpacker {
		if !haveTool("unrar") {
			return errorf("%v. Installing unrar on the server usually fixes this (Ubuntu: sudo apt install unrar; Windows: install 7-Zip or WinRAR)", last)
		}
	}
	return last
}

var errNoUnpacker = errorf("The server has nothing to unpack CBR files with yet. On Ubuntu run:  sudo apt install libarchive-tools unrar   On Windows: install 7-Zip.")

type stringErr string

func (e stringErr) Error() string       { return string(e) }
func errorf(f string, a ...any) error   { return stringErr(sprintf(f, a...)) }
func sprintf(f string, a ...any) string { return strings.TrimSpace(fmt.Sprintf(f, a...)) }

// keep the cache to the 25 most recently opened comics
func trimComicCache(keep string) {
	ents, err := os.ReadDir(comicCacheDir)
	if err != nil || len(ents) <= 25 {
		return
	}
	type d struct {
		name string
		t    time.Time
	}
	var ds []d
	for _, e := range ents {
		if info, err := e.Info(); err == nil && e.Name() != keep {
			ds = append(ds, d{e.Name(), info.ModTime()})
		}
	}
	sort.Slice(ds, func(i, j int) bool { return ds[i].t.Before(ds[j].t) })
	for i := 0; i < len(ds)-24; i++ {
		os.RemoveAll(filepath.Join(comicCacheDir, ds[i].name))
		comicMu.Lock()
		delete(comicIndex, ds[i].name)
		comicMu.Unlock()
	}
}

func (h *Hub) comicPages(w http.ResponseWriter, l *mediaLib, p string) {
	if l.Kind != "comics" {
		fail(w, 400, "Not a comic.")
		return
	}
	pages, _, err := pagesOf(p)
	if err != nil {
		log.Printf("hub: opening comic %s: %v", filepath.Base(p), err)
		fail(w, 500, err.Error())
		return
	}
	jsonOut(w, 200, map[string]any{"pages": len(pages)})
}

// readPage returns the bytes of one page.
func readPage(p string, n int) ([]byte, string, error) {
	pages, dir, err := pagesOf(p)
	if err != nil {
		return nil, "", err
	}
	if n < 0 || n >= len(pages) {
		return nil, "", errorf("no such page")
	}
	name := pages[n]
	if dir != "" {
		os.Chtimes(dir, time.Now(), time.Now())
		b, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(name)))
		return b, name, err
	}
	zr, err := zip.OpenReader(p)
	if err != nil {
		return nil, "", err
	}
	defer zr.Close()
	for _, f := range zr.File {
		if f.Name == name {
			rc, err := f.Open()
			if err != nil {
				return nil, "", err
			}
			defer rc.Close()
			b, err := io.ReadAll(io.LimitReader(rc, 64<<20))
			return b, name, err
		}
	}
	return nil, "", errorf("page missing")
}

func (h *Hub) comicPage(w http.ResponseWriter, l *mediaLib, p string, n, width int) {
	b, name, err := readPage(p, n)
	if err != nil {
		fail(w, 404, "Page not found.")
		return
	}
	if width > 0 {
		if small, ok := shrink(b, width, 85); ok {
			b, name = small, "x.jpg"
		}
	}
	ct := imageExt[strings.ToLower(path.Ext(name))]
	if ct == "" {
		ct = http.DetectContentType(b)
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Write(b)
}

// cover: a small picture for the shelf (first page of a comic, the cover of an EPUB)
func (h *Hub) cover(w http.ResponseWriter, r *http.Request, l *mediaLib, p string) {
	// a picture chosen for it ("<book>-poster.jpg", or one with the same name beside it) wins
	if a := fileArt(p); a != "" {
		w.Header().Set("Cache-Control", "private, max-age=3600")
		http.ServeFile(w, r, a)
		return
	}
	key := fileKey(p)
	coverMu.Lock()
	b, ok := coverCache[key]
	coverMu.Unlock()
	if !ok {
		var raw []byte
		ext := strings.ToLower(filepath.Ext(p))
		switch {
		case ext == ".epub":
			raw = epubCover(p)
		case l.Kind == "comics" && ext != ".pdf":
			raw, _, _ = readPage(p, 0)
		}
		if raw != nil {
			if small, ok := shrink(raw, 300, 80); ok {
				raw = small
			}
		}
		b = raw
		coverMu.Lock()
		if len(coverCache) > 600 {
			coverCache = map[string][]byte{}
		}
		coverCache[key] = b
		coverMu.Unlock()
	}
	if b == nil {
		fail(w, 404, "No cover.")
		return
	}
	w.Header().Set("Content-Type", http.DetectContentType(b))
	w.Header().Set("Cache-Control", "private, max-age=604800")
	w.Write(b)
}

func epubCover(p string) []byte {
	zr, err := zip.OpenReader(p)
	if err != nil {
		return nil
	}
	defer zr.Close()
	read := func(name string) []byte {
		for _, f := range zr.File {
			if f.Name == name {
				rc, err := f.Open()
				if err != nil {
					return nil
				}
				defer rc.Close()
				b, _ := io.ReadAll(io.LimitReader(rc, 20<<20))
				return b
			}
		}
		return nil
	}
	var cont struct {
		Rootfiles []struct {
			Path string `xml:"full-path,attr"`
		} `xml:"rootfiles>rootfile"`
	}
	if xml.Unmarshal(read("META-INF/container.xml"), &cont) != nil || len(cont.Rootfiles) == 0 {
		return nil
	}
	opfPath := cont.Rootfiles[0].Path
	var opf struct {
		Meta []struct {
			Name    string `xml:"name,attr"`
			Content string `xml:"content,attr"`
		} `xml:"metadata>meta"`
		Items []struct {
			ID    string `xml:"id,attr"`
			Href  string `xml:"href,attr"`
			Type  string `xml:"media-type,attr"`
			Props string `xml:"properties,attr"`
		} `xml:"manifest>item"`
	}
	if xml.Unmarshal(read(opfPath), &opf) != nil {
		return nil
	}
	coverID := ""
	for _, m := range opf.Meta {
		if m.Name == "cover" {
			coverID = m.Content
		}
	}
	href := ""
	for _, it := range opf.Items {
		if strings.Contains(it.Props, "cover-image") || (coverID != "" && it.ID == coverID) || (href == "" && strings.HasPrefix(it.Type, "image/") && strings.Contains(strings.ToLower(it.ID+it.Href), "cover")) {
			href = it.Href
			if strings.Contains(it.Props, "cover-image") || it.ID == coverID {
				break
			}
		}
	}
	if href == "" {
		return nil
	}
	return read(path.Join(path.Dir(opfPath), href))
}

// shrink scales a picture down to the given width as a JPEG (pictures already small enough,
// and formats Go can't read such as WebP, are left alone).
func shrink(b []byte, width, quality int) ([]byte, bool) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width <= width {
		return nil, false
	}
	src, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, false
	}
	sb := src.Bounds()
	h := sb.Dy() * width / sb.Dx()
	if h < 1 {
		h = 1
	}
	dst := image.NewRGBA(image.Rect(0, 0, width, h))
	// box filter: average the source pixels that fall in each destination pixel
	for y := 0; y < h; y++ {
		y0 := sb.Min.Y + y*sb.Dy()/h
		y1 := sb.Min.Y + (y+1)*sb.Dy()/h
		if y1 <= y0 {
			y1 = y0 + 1
		}
		for x := 0; x < width; x++ {
			x0 := sb.Min.X + x*sb.Dx()/width
			x1 := sb.Min.X + (x+1)*sb.Dx()/width
			if x1 <= x0 {
				x1 = x0 + 1
			}
			var r, g, bl, n uint32
			step := 1
			if (x1-x0)*(y1-y0) > 64 {
				step = 2
			}
			for yy := y0; yy < y1; yy += step {
				for xx := x0; xx < x1; xx += step {
					cr, cg, cb, _ := src.At(xx, yy).RGBA()
					r, g, bl, n = r+cr, g+cg, bl+cb, n+1
				}
			}
			dst.SetRGBA(x, y, color.RGBA{uint8(r / n >> 8), uint8(g / n >> 8), uint8(bl / n >> 8), 255})
		}
	}
	var out bytes.Buffer
	if jpeg.Encode(&out, dst, &jpeg.Options{Quality: quality}) != nil {
		return nil, false
	}
	return out.Bytes(), true
}
