package main

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// sniffExt reads the start of a file and says which extension it should have
// (".mkv", ".mp4", ".srt"...), or "" when it can't tell. Used by "Fix missing
// extensions" in Server files, for files whose extension was lost in a rename.
func sniffExt(p string) string {
	f, err := os.Open(p)
	if err != nil {
		return ""
	}
	defer f.Close()
	b := make([]byte, 64*1024)
	n, _ := io.ReadFull(f, b)
	b = b[:n]
	if n < 12 {
		return ""
	}
	return sniffBytes(b)
}

// sniffBytes does the work of sniffExt on the first bytes of a file
func sniffBytes(b []byte) string {
	n := len(b)
	has := func(off int, s string) bool { return len(b) >= off+len(s) && string(b[off:off+len(s)]) == s }
	switch {
	case has(0, "\x1a\x45\xdf\xa3"): // EBML: Matroska or WebM
		if i := bytes.Index(b[:min(n, 64)], []byte("\x42\x82")); i >= 0 && bytes.Contains(b[i:min(n, i+16)], []byte("webm")) {
			return ".webm"
		}
		return ".mkv"
	case has(4, "ftyp"):
		brand := string(b[8:12])
		switch {
		case strings.HasPrefix(brand, "qt"):
			return ".mov"
		case brand == "M4A " || brand == "M4B ":
			return ".m4a"
		case brand == "M4V " || brand == "M4VH" || brand == "M4VP":
			return ".m4v"
		case strings.HasPrefix(brand, "3g"):
			return ".3gp"
		case brand == "heic" || brand == "heix" || brand == "mif1":
			return ".heic"
		case brand == "avif":
			return ".avif"
		}
		return ".mp4"
	case has(4, "wide") || has(4, "pnot"):
		return ".mov"
	case has(4, "moov") || has(4, "mdat") || has(4, "free") || has(4, "skip") || has(4, "uuid"):
		return ".mp4"
	case has(0, ".RMF"):
		return ".rmvb"
	case has(0, "\x00\x00\x01\xb3"):
		return ".mpg"
	case has(0, "RIFF") && (has(8, "AVI ") || has(8, "AVIX")):
		return ".avi"
	case has(0, "RIFF") && has(8, "WAVE"):
		return ".wav"
	case has(0, "RIFF") && has(8, "WEBP"):
		return ".webp"
	case has(0, "\x30\x26\xb2\x75\x8e\x66\xcf\x11"):
		return ".wmv"
	case has(0, "FLV"):
		return ".flv"
	case has(0, "\x00\x00\x01\xba"):
		return ".mpg"
	case tsAt(b, 188) >= 0:
		return ".ts"
	case n >= 196 && b[4] == 0x47 && b[196] == 0x47: // Blu-ray .m2ts (192-byte packets)
		return ".m2ts"
	case has(0, "OggS"):
		if bytes.Contains(b[:min(n, 64)], []byte("OpusHead")) {
			return ".opus"
		}
		if bytes.Contains(b[:min(n, 64)], []byte("theora")) {
			return ".ogv"
		}
		return ".ogg"
	case has(0, "fLaC"):
		return ".flac"
	case has(0, "ID3") || (b[0] == 0xff && b[1]&0xe0 == 0xe0 && b[1]&0x06 != 0):
		return ".mp3"
	case b[0] == 0xff && b[1]&0xf6 == 0xf0:
		return ".aac"
	case has(0, "\xff\xd8\xff"):
		return ".jpg"
	case has(0, "\x89PNG"):
		return ".png"
	case has(0, "GIF8"):
		return ".gif"
	case has(0, "%PDF"):
		return ".pdf"
	case has(0, "PK\x03\x04"):
		if bytes.Contains(b, []byte("mimetypeapplication/epub+zip")) {
			return ".epub"
		}
		return ".zip"
	case has(0, "Rar!"):
		return ".rar"
	case has(0, "7z\xbc\xaf"):
		return ".7z"
	case has(0, "\x1f\x8b"):
		return ".gz"
	case has(0, "MZ"):
		return ".exe"
	}
	// text: subtitles and friends
	t := b
	if bytes.HasPrefix(t, []byte("\xef\xbb\xbf")) {
		t = t[3:]
	}
	if !utf8.Valid(t[:max(0, len(t)-4)]) && bytes.IndexByte(t, 0) >= 0 {
		return ""
	}
	s := strings.TrimLeft(string(t), " \t\r\n")
	low := strings.ToLower(s)
	switch {
	case strings.HasPrefix(s, "WEBVTT"):
		return ".vtt"
	case strings.HasPrefix(low, "[script info]"):
		if strings.Contains(low, "scripttype: v4.00+") || strings.Contains(low, "[v4+ styles]") {
			return ".ass"
		}
		return ".ssa"
	case srtStart(s):
		return ".srt"
	case strings.HasPrefix(s, "{") && strings.Contains(s, "}{") && len(s) > 3 && s[1] >= '0' && s[1] <= '9':
		return ".sub"
	case strings.HasPrefix(low, "#extm3u"):
		return ".m3u"
	case strings.HasPrefix(low, "<?xml") && strings.Contains(low, "<tvshow"), strings.HasPrefix(low, "<?xml") && strings.Contains(low, "<movie"), strings.HasPrefix(low, "<?xml") && strings.Contains(low, "<episodedetails"):
		return ".nfo"
	}
	return ""
}

// srtStart: "1" then a "00:00:01,000 --> 00:00:04,000" line
func srtStart(s string) bool {
	lines := strings.SplitN(strings.ReplaceAll(s, "\r", ""), "\n", 3)
	if len(lines) < 2 {
		return false
	}
	first := strings.TrimSpace(lines[0])
	if first == "" || strings.Trim(first, "0123456789") != "" {
		return false
	}
	return strings.Contains(lines[1], "-->") && strings.Count(lines[1], ":") >= 4
}

// sniffNames: the extension each named file in dir should have, for those that have no
// extension of their own (or one that isn't a real extension, like ".Eng Subs").
func sniffNames(dir string, names []string) (map[string]string, map[string]string) {
	out, why := map[string]string{}, map[string]string{}
	for _, n := range names {
		if !okName(n) {
			continue
		}
		p := filepath.Join(dir, n)
		if fi, err := os.Stat(p); err != nil || fi.IsDir() {
			continue
		}
		out[n] = sniffExt(p)
		if out[n] == "" {
			if w := sniffWhy(p); w != "" {
				why[n] = w
			}
		}
	}
	return out, why
}

// tsAt: where an MPEG transport stream's packets start (0x47 every 188 bytes), or -1
func tsAt(b []byte, size int) int {
	for i := 0; i < size && i+size*4 < len(b); i++ {
		if b[i] == 0x47 && b[i+size] == 0x47 && b[i+size*2] == 0x47 && b[i+size*3] == 0x47 && b[i+size*4] == 0x47 {
			return i
		}
	}
	return -1
}

// sniffWhy: why a file's type couldn't be told, in words, or ""
func sniffWhy(p string) string {
	f, err := os.Open(p)
	if err != nil {
		return "the server can't read it"
	}
	defer f.Close()
	b := make([]byte, 64*1024)
	n, _ := io.ReadFull(f, b)
	if n == 0 {
		return "it's empty"
	}
	if bytes.Count(b[:n], []byte{0}) == n {
		return "it starts with nothing but blank space, so it may not have finished downloading or copying"
	}
	return ""
}
