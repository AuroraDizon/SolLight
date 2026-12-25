package main

import "path/filepath"

// windowOrder: the chosen browser first, then the rest in the usual order
func windowOrder(pref string) []string {
	out := []string{}
	if pref != "" {
		out = append(out, pref)
	}
	for _, k := range windowKinds {
		if k.ID != pref {
			out = append(out, k.ID)
		}
	}
	return out
}

// windowProfile: each browser keeps Sol Light's window in its own folder (two different browsers
// must never share one), the default browser in "window" as before
func (d *Desk) windowProfile() string {
	if b := d.cfg.WindowBrowser; b != "" && b != defaultWindowBrowser {
		return filepath.Join(d.dir, "window-"+b)
	}
	return filepath.Join(d.dir, "window")
}

// webProfile: web pages opened in a Sol Light window, kept apart from Sol Light's own
func (d *Desk) webProfile() string {
	b := d.cfg.WindowBrowser
	if b == "" {
		b = usualWindowBrowser()
	}
	return filepath.Join(d.dir, "web-"+b)
}

// usualWindowBrowser: the one used when none is chosen (Edge on Windows, else the first found)
func usualWindowBrowser() string {
	for _, id := range windowOrder("") {
		if windowBrowserPath(id) != "" {
			return id
		}
	}
	return ""
}
