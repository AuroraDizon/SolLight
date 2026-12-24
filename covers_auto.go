package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

/*
Finding cover pictures that are already sitting in the media folders, whatever they're called.

A video's picture, best first:
  - "Film-poster.jpg", the one chosen in Sol Light (Watch › 🖼, or Server files › Make it the cover)
  - "Film.jpg" beside "Film.mkv" (same name)
  - "Film-poster.jpg", "Film cover.png", "Film.thumb.jpg" and the like (Kodi and Plex names)
  - the same with the year or punctuation left out ("Batman Forever.jpg" for "Batman Forever (1995).mkv")

A folder's picture, best first:
  - poster / folder / cover / front / album / show .jpg .png .webp
  - a picture named like the folder ("Batman Forever (1995)/Batman Forever.jpg")
  - a picture with "poster", "cover" or "folder" at the end of its name
  - for a season folder: the show folder's "season01-poster.jpg", "Season 1.jpg", "season-specials-poster.jpg"
  - the only picture in it that isn't one video's own
*/

var (
	coverWord  = regexp.MustCompile(`(?i)[\s._-]*(poster|cover|folder|front|thumb|fanart|landscape|banner|clearart|clearlogo|logo|disc|art)$`)
	yearInName = regexp.MustCompile(`[(\[]\s*(19|20)\d\d\s*[)\]]`)
	seasonName = regexp.MustCompile(`(?i)^(?:season|series|staffel|saison|temporada)[\s._-]*0*(\d{1,3})$|^s0*(\d{1,3})$`)
)

// nameKey: lower case letters and digits only, no extension or year
func nameKey(n string) string {
	n = strings.ToLower(strings.TrimSuffix(n, filepath.Ext(n)))
	n = yearInName.ReplaceAllString(n, "")
	var b strings.Builder
	for _, r := range n {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r > 127 {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// picWord: a picture's name without the extension and its trailing kind word, and how good that kind is
// for a cover (lower is better; 9 means only as a last resort)
func picWord(n string) (string, int) {
	base := strings.TrimSuffix(n, filepath.Ext(n))
	m := coverWord.FindStringSubmatch(base)
	if m == nil {
		return base, 2
	}
	rest := strings.TrimSuffix(base, m[0])
	switch strings.ToLower(m[1]) {
	case "poster", "cover", "folder", "front":
		return rest, 1
	case "thumb":
		return rest, 3
	case "art":
		if rest != "" { // "album art", "boxart"
			return rest, 3
		}
	}
	return rest, 9
}

func isPic(e os.DirEntry) bool {
	return !e.IsDir() && !strings.HasPrefix(e.Name(), ".") && imageExt[strings.ToLower(filepath.Ext(e.Name()))] != ""
}

// videoCovers: for each video in ents (by name), its picture
func videoCovers(ents []os.DirEntry, isVideo func(string) bool) map[string]os.DirEntry {
	exact := map[string]os.DirEntry{}
	type cand struct {
		e    os.DirEntry
		rank int
	}
	loose := map[string]cand{}
	for _, e := range ents {
		if !isPic(e) {
			continue
		}
		n := e.Name()
		exact[strings.ToLower(strings.TrimSuffix(n, filepath.Ext(n)))] = e
		rest, rank := picWord(n)
		if rank >= 9 || rest == "" {
			continue
		}
		k := nameKey(rest + ".x")
		if c, ok := loose[k]; k != "" && (!ok || rank < c.rank) {
			loose[k] = cand{e, rank}
		}
	}
	out := map[string]os.DirEntry{}
	for _, e := range ents {
		n := e.Name()
		if e.IsDir() || !isVideo(n) {
			continue
		}
		if p, ok := exact[strings.ToLower(strings.TrimSuffix(n, filepath.Ext(n)))]; ok {
			out[n] = p
		} else if c, ok := loose[nameKey(n)]; ok {
			out[n] = c.e
		}
	}
	return out
}

// folderCover: the picture for the folder dir (its entries in ents), as a name inside it, or
// "../name" for a season picture kept in the show folder
func folderCover(dir string, ents []os.DirEntry, isVideo func(string) bool) (string, int64) {
	info := func(e os.DirEntry) int64 {
		if fi, err := e.Info(); err == nil {
			return fi.ModTime().Unix()
		}
		return 0
	}
	var best os.DirEntry
	for _, e := range ents {
		if isPic(e) && artName.MatchString(e.Name()) && (best == nil || artPriority(e.Name()) < artPriority(best.Name())) {
			best = e
		}
	}
	if best != nil {
		return best.Name(), info(best)
	}
	videos := 0
	for _, e := range ents {
		if !e.IsDir() && isVideo(e.Name()) {
			videos++
		}
	}
	own := map[string]bool{} // pictures that belong to one episode
	if videos > 1 {
		for _, p := range videoCovers(ents, isVideo) {
			own[p.Name()] = true
		}
		// and every other picture named after one of the videos ("Ep1.jpg" and "Ep1-poster.png" both)
		vk := map[string]bool{}
		for _, e := range ents {
			if !e.IsDir() && isVideo(e.Name()) {
				vk[nameKey(e.Name())] = true
			}
		}
		for _, e := range ents {
			if rest, _ := picWord(e.Name()); isPic(e) && vk[nameKey(rest+".x")] {
				own[e.Name()] = true
			}
		}
	}
	folder := nameKey(filepath.Base(dir) + ".x")
	bestRank := 99
	var pics []os.DirEntry
	for _, e := range ents {
		if !isPic(e) || own[e.Name()] {
			continue
		}
		rest, rank := picWord(e.Name())
		if k := nameKey(rest + ".x"); k == "seasonspecials" || strings.HasPrefix(k, "season") && seasonNum(k) >= 0 {
			continue // a season's poster kept in the show folder, not the show's own
		}
		pics = append(pics, e)
		r := 99
		switch {
		case folder != "" && nameKey(rest+".x") == folder && rank < 9:
			r = rank
		case rank == 1:
			r = 5
		}
		if r < bestRank {
			best, bestRank = e, r
		}
	}
	if best != nil {
		return best.Name(), info(best)
	}
	// a season folder: Plex and Kodi keep its poster in the show folder
	if n := seasonNum(filepath.Base(dir)); n >= 0 {
		if up, err := os.ReadDir(filepath.Dir(dir)); err == nil {
			for _, e := range up {
				if !isPic(e) {
					continue
				}
				rest, rank := picWord(e.Name())
				if rank >= 9 || rank == 3 {
					continue
				}
				k := nameKey(rest + ".x")
				if k == "seasonspecials" && n == 0 || strings.HasPrefix(k, "season") && seasonNum(k) == n {
					return "../" + e.Name(), info(e)
				}
			}
		}
	}
	if len(pics) == 1 {
		return pics[0].Name(), info(pics[0])
	}
	return "", 0
}

// seasonNum: 1 for "Season 1", "Season 01", "S01", "season01"; 0 for "Specials"; -1 otherwise
func seasonNum(n string) int {
	n = strings.TrimSpace(n)
	if strings.EqualFold(n, "specials") || strings.EqualFold(n, "season specials") {
		return 0
	}
	if m := seasonName.FindStringSubmatch(n); m != nil {
		s := m[1]
		if s == "" {
			s = m[2]
		}
		v, _ := strconv.Atoi(s)
		return v
	}
	return -1
}
