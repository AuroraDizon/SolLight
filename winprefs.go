package main

/* The app's window is Edge or Chrome with a profile of its own. Reading the clipboard (the
   right-click menu's Paste) needs the browser's permission, and once someone presses "Block" by
   mistake there's no easy way back in an app window. So before the window opens, the profile is
   told to allow it for Sol Light's own address (and only that). */

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

func allowClipboard(profile string, port int) {
	file := filepath.Join(profile, "Default", "Preferences")
	prefs := map[string]any{}
	if b, err := os.ReadFile(file); err == nil {
		if json.Unmarshal(b, &prefs) != nil {
			return // something we don't understand: leave it alone
		}
	}
	obj := func(m map[string]any, k string) map[string]any {
		if x, ok := m[k].(map[string]any); ok {
			return x
		}
		x := map[string]any{}
		m[k] = x
		return x
	}
	exc := obj(obj(obj(prefs, "profile"), "content_settings"), "exceptions")
	clip := obj(exc, "clipboard")
	key := fmt.Sprintf("http://127.0.0.1:%d,*", port)
	if e, ok := clip[key].(map[string]any); ok {
		if s, _ := e["setting"].(float64); s == 1 {
			return // already allowed
		}
	}
	// Chrome's clock: microseconds since 1601
	now := strconv.FormatInt(time.Now().UnixMicro()+11644473600000000, 10)
	clip[key] = map[string]any{"last_modified": now, "setting": 1}
	b, err := json.Marshal(prefs)
	if err != nil {
		return
	}
	os.MkdirAll(filepath.Dir(file), 0o700)
	tmp := file + ".sl-tmp"
	if os.WriteFile(tmp, b, 0o600) == nil {
		os.Rename(tmp, file)
	}
}
