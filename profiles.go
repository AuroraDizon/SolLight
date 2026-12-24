package main

/* Profile pages: banner, status line and links, beside the name, picture and about text kept on the
   account. The banner is two JPEG/PNG/WebP files in <data>/profiles (a wide one for the profile page and
   a small one for the card that shows over a name); they're sent inline, as data: pictures, so the same
   answer works for friends on other servers. */

import (
	"bytes"
	"encoding/base64"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (h *Hub) profBannerFile(id string, small bool) string {
	n := id + "-wide"
	if small {
		n = id + "-small"
	}
	return filepath.Join(h.dir, "profiles", n)
}

// picture from a data: URL, checked to really be a picture
func dataPicture(s string, max int) ([]byte, string, error) {
	i := strings.Index(s, ";base64,")
	if !strings.HasPrefix(s, "data:image/") || i < 0 {
		return nil, "", errors.New("That isn't a picture.")
	}
	b, err := base64.StdEncoding.DecodeString(s[i+8:])
	if err != nil || len(b) > max {
		return nil, "", errors.New("That picture is too big.")
	}
	switch {
	case bytes.HasPrefix(b, []byte{0xff, 0xd8, 0xff}):
		return b, "image/jpeg", nil
	case bytes.HasPrefix(b, []byte("\x89PNG")):
		return b, "image/png", nil
	case len(b) > 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		return b, "image/webp", nil
	}
	return nil, "", errors.New("That isn't a picture.")
}

// setBanner: called with acct.mu held
func (h *Hub) setBanner(u *User, wide, small string) error {
	if wide == "" {
		os.Remove(h.profBannerFile(u.ID, false))
		os.Remove(h.profBannerFile(u.ID, true))
		u.Banner = 0
		acct.dirty = true
		return nil
	}
	w, _, err := dataPicture(wide, 1200<<10)
	if err != nil {
		return err
	}
	s, _, err := dataPicture(small, 200<<10)
	if err != nil {
		s = nil
	}
	os.MkdirAll(filepath.Join(h.dir, "profiles"), 0o755)
	if os.WriteFile(h.profBannerFile(u.ID, false), w, 0o644) != nil {
		return errors.New("The server couldn't save the banner.")
	}
	if s != nil {
		os.WriteFile(h.profBannerFile(u.ID, true), s, 0o644)
	} else {
		os.Remove(h.profBannerFile(u.ID, true))
	}
	u.Banner = time.Now().Unix()
	acct.dirty = true
	return nil
}

func (h *Hub) bannerData(id string, small bool) string {
	b, err := os.ReadFile(h.profBannerFile(id, small))
	if err != nil && small {
		b, err = os.ReadFile(h.profBannerFile(id, false))
	}
	if err != nil {
		return ""
	}
	_, typ, err := dataPicture("data:image/x;base64,"+base64.StdEncoding.EncodeToString(b), 2<<20)
	if err != nil {
		return ""
	}
	return "data:" + typ + ";base64," + base64.StdEncoding.EncodeToString(b)
}

func cleanLinks(in []ProfileLink) []ProfileLink {
	out := []ProfileLink{}
	for _, l := range in {
		raw := strings.TrimSpace(l.URL)
		if raw == "" {
			continue
		}
		if !strings.Contains(raw, "://") {
			raw = "https://" + raw
		}
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || len(raw) > 300 {
			continue
		}
		out = append(out, ProfileLink{Label: trunc(strings.TrimSpace(l.Label), 40), URL: u.String()})
		if len(out) == 8 {
			break
		}
	}
	return out
}

// profileOut: what others see of x. card: the small card over a name (small banner, the last few
// things only). history: they may see what x watched, listened to and read.
func (h *Hub) profileOut(x *User, card, history bool) map[string]any {
	out := map[string]any{"id": x.ID, "display": x.Display, "avatar": x.Avatar, "about": x.About, "code": x.Code, "role": x.Role,
		"since": x.Created, "status": x.Status, "links": x.Links}
	if x.Banner > 0 {
		out["banner"] = h.bannerData(x.ID, card)
	}
	if history && !x.HideHistory {
		hs := h.historyOf(x.ID)
		mend := false
		for i, it := range hs { // never a bare web address: the title if it's known, else the site's name
			if y := linkItem(it, false); y != it || y.URL != "" && y.Detail == "" {
				hs[i], mend = y, true
			}
		}
		if mend {
			go h.mendLinks(x.ID) // looked up properly for next time
		}
		if card && len(hs) > 3 {
			hs = hs[:3]
		}
		out["history"] = hs
	}
	return out
}
