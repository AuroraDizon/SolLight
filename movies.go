package main

/* Movies kept one to a folder (so each has its own poster.jpg) shouldn't need a click into the
   folder and another on the video: in Watch, a folder holding just one video is its poster, and
   pressing it plays the movie. Collections (Movies › Marvel › Fox's X-Men › Logan) also show every
   such movie further down, so nobody has to click through the tree; the subfolders stay to narrow
   it down. TV shows are left alone: a folder with Season folders, or with several videos, is never
   walked into or flattened. */

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

type dirInfo struct {
	ents   []os.DirEntry
	vids   []string // video files directly inside
	dirs   []string // folders directly inside (links followed)
	season bool     // has a "Season 1"-style folder: a TV show
}

func readDirInfo(dir string, isVid func(string) bool) (dirInfo, bool) {
	var d dirInfo
	ents, err := os.ReadDir(dir)
	if err != nil {
		return d, false
	}
	d.ents = ents
	for _, e := range ents {
		n := e.Name()
		if strings.HasPrefix(n, ".") {
			continue
		}
		isDir := e.IsDir()
		if e.Type()&os.ModeSymlink != 0 {
			st, err := os.Stat(filepath.Join(dir, n))
			if err != nil {
				continue
			}
			isDir = st.IsDir()
		}
		switch {
		case isDir:
			d.dirs = append(d.dirs, n)
			if seasonNum(n) >= 0 {
				d.season = true
			}
		case isVid(n):
			d.vids = append(d.vids, n)
		}
	}
	return d, true
}

// soloVideo: the one video in a folder that holds exactly one (and isn't a TV show), else "".
// A folder with one video that also holds other folders with videos in them (a stray video beside
// some shows, say) is a collection, not a movie: extras/subtitle folders don't count.
func soloVideo(dir string, isVid func(string) bool) string {
	d, ok := readDirInfo(dir, isVid)
	if !ok {
		return ""
	}
	return d.solo(dir, isVid)
}

var extrasDir = regexp.MustCompile(`(?i)^(extras?|featurettes?|behind ?the ?scenes|deleted ?scenes|trailers?|interviews?|scenes|shorts|subs|subtitles|other|specials? ?features?|bonus)$`)

func (d dirInfo) solo(dir string, isVid func(string) bool) string {
	if len(d.vids) != 1 || d.season {
		return ""
	}
	for _, n := range d.dirs {
		if !extrasDir.MatchString(n) && holdsVideos(filepath.Join(dir, n), isVid, 2) {
			return ""
		}
	}
	return d.vids[0]
}

// holdsVideos: any video in the folder or the folders below it (looking `depth` levels down)
func holdsVideos(dir string, isVid func(string) bool, depth int) bool {
	d, ok := readDirInfo(dir, isVid)
	if !ok {
		return false
	}
	if len(d.vids) > 0 {
		return true
	}
	if depth <= 0 {
		return len(d.dirs) > 0 // can't tell: treat it as holding some
	}
	for _, n := range d.dirs {
		if holdsVideos(filepath.Join(dir, n), isVid, depth-1) {
			return true
		}
	}
	return false
}
