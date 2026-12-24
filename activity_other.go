//go:build !windows

package main

import "os"

func activitySupported() bool { return os.Getenv("HL_FAKE_ACTIVITY") != "" }

// For testing on other systems: HL_FAKE_ACTIVITY="game:Stardew Valley"
func detectActivity(games, media bool) Activity {
	v := os.Getenv("HL_FAKE_ACTIVITY")
	if v == "" {
		return Activity{}
	}
	kind, title := "game", v
	if i := indexByte(v, ':'); i > 0 {
		kind, title = v[:i], v[i+1:]
	}
	if (kind == "game" && !games) || (kind == "media" && !media) {
		return Activity{}
	}
	return Activity{Kind: kind, Title: title}
}

func indexByte(s string, c byte) int {
	for i := 0; i < len(s); i++ {
		if s[i] == c {
			return i
		}
	}
	return -1
}
