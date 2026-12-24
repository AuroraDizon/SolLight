//go:build windows

package main

import (
	"regexp"
	"strconv"
	"strings"
)

var (
	procEnumWindows      = user32.NewProc("EnumWindows")
	procGetWindowTextW   = user32.NewProc("GetWindowTextW")
	procGetWindowTextLen = user32.NewProc("GetWindowTextLengthW")
	procIsWindowVisible  = user32.NewProc("IsWindowVisible")
)

func activitySupported() bool { return true }

func regQuery(key, value string) string { return regGet(key, value) }

// steamGame reads the game Steam says is running, if any.
func steamGame() string {
	v := regQuery(`HKCU\Software\Valve\Steam`, "RunningAppID")
	if v == "" {
		return ""
	}
	id, err := strconv.ParseInt(strings.TrimPrefix(strings.ToLower(v), "0x"), 16, 64)
	if err != nil || id == 0 {
		return ""
	}
	name := regQuery(`HKCU\Software\Valve\Steam\Apps\`+strconv.FormatInt(id, 10), "Name")
	if name == "" {
		return "a Steam game"
	}
	return name
}

func windowTitles() []string {
	var titles []string
	eachWindow(func(hwnd uintptr) {
		if t := windowText(hwnd); t != "" {
			titles = append(titles, t)
		}
	})
	return titles
}

var browserSuffix = regexp.MustCompile(`\s*[-—]\s*(Microsoft​? Edge|Google Chrome|Mozilla Firefox|Brave|Opera|Vivaldi)$`)
var tabCount = regexp.MustCompile(`\s+and \d+ more pages?$`)

type mediaRule struct {
	re   *regexp.Regexp
	site string
}

var mediaRules = []mediaRule{
	{regexp.MustCompile(`^(.+?)\s*[|\-–]\s*Netflix$`), "Netflix"},
	{regexp.MustCompile(`^Netflix$`), "Netflix"},
	{regexp.MustCompile(`^(?:\(\d+\)\s*)?(.+?)\s*-\s*YouTube$`), "YouTube"},
	{regexp.MustCompile(`^(?:▶\s*)?(.+?)\s*[-–|]\s*Plex$`), "Plex"},
	{regexp.MustCompile(`^(?:Watch\s+)?(.+?)\s*\|\s*Disney\+$`), "Disney+"},
	{regexp.MustCompile(`^(?:Watch\s+)?(.+?)\s*\|\s*Hulu$`), "Hulu"},
	{regexp.MustCompile(`^Prime Video:\s*(.+)$`), "Prime Video"},
	{regexp.MustCompile(`^(?:Watch\s+)?(.+?)\s*\|\s*Prime Video$`), "Prime Video"},
	{regexp.MustCompile(`^(.+?)\s*[-|]\s*Crunchyroll$`), "Crunchyroll"},
	{regexp.MustCompile(`^(.+?)\s*\|\s*Max$`), "Max"},
	{regexp.MustCompile(`^(.+?)\s*-\s*VLC media player$`), ""},
	{regexp.MustCompile(`^(.+?)\s*-\s*(?:Media Player|Films & TV|Movies & TV)$`), ""},
	{regexp.MustCompile(`^Plex$`), "Plex"},
}

func detectMedia() string {
	for _, raw := range windowTitles() {
		t := browserSuffix.ReplaceAllString(tabCount.ReplaceAllString(raw, ""), "")
		variants := []string{t}
		if t != raw { // Edge can add a profile name: "Show | Netflix - Personal - Microsoft Edge"
			if i := strings.LastIndexAny(t, "-—"); i > 0 {
				variants = append(variants, strings.TrimSpace(t[:i]))
			}
		}
		for _, t := range variants {
			for _, r := range mediaRules {
				m := r.re.FindStringSubmatch(t)
				if m == nil {
					continue
				}
				title := ""
				if len(m) > 1 {
					title = strings.TrimSpace(m[1])
				}
				switch {
				case title != "" && r.site != "":
					return title + " on " + r.site
				case title != "":
					return title
				case r.site != "":
					return "something on " + r.site
				}
			}
		}
	}
	return ""
}

func detectActivity(games, media bool) Activity {
	if games {
		if g := steamGame(); g != "" {
			return Activity{Kind: "game", Title: g}
		}
		if g := otherGame(); g != "" {
			return Activity{Kind: "game", Title: g}
		}
	}
	if media {
		if m := detectMedia(); m != "" {
			return Activity{Kind: "media", Title: m}
		}
	}
	return Activity{}
}
