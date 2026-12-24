//go:build windows

package main

/* The music overlay: a small player on top of the screen (over games too), with the album
   picture, the song, a progress line, and back / play-pause / next. Drag it anywhere; where you
   leave it is remembered. The music itself still plays in Sol Light; this only shows it and
   sends the buttons back. Same kind of window as the chat overlay (overlay_windows.go). */

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

type musicState struct {
	Show    bool    `json:"show"`
	Title   string  `json:"title"`
	Album   string  `json:"album"`
	Art     string  `json:"art"` // data: URL, small
	Playing bool    `json:"playing"`
	Pos     float64 `json:"pos"`
	Dur     float64 `json:"dur"`
	Loop    string  `json:"loop"` // off | all | one
}

var (
	muIn       = make(chan musicState, 8)
	muCmds     = make(chan string, 16)
	muStart    = make(chan struct{}, 1)
	muHwnd     uintptr
	muState    musicState
	muAt       time.Time // when Pos was true
	muArt      uintptr
	muArtSrc   string
	muPlace    = overlayPlace{0.5, 0.12}
	muPlaced   bool
	muMon      wRect
	muButtons  [4]wRect // loop, back, play/pause, next
	muClosed   bool     // hidden with ✕ until the next song
	muLastSong string
)

const (
	muW = 420
	muH = 92
)

func musicFile() string {
	if overlayFile == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(overlayFile), "music-overlay.json")
}

// musicOverlay: the app tells us what's playing (and whether to show it).
func musicOverlay(st musicState) {
	select {
	case muStart <- struct{}{}:
		if b, err := os.ReadFile(musicFile()); err == nil {
			var p overlayPlace
			if json.Unmarshal(b, &p) == nil && p.X > 0 && p.X < 1 && p.Y > 0 && p.Y < 1 {
				muPlace = p
			}
		}
		go musicLoop()
	default:
	}
	select {
	case muIn <- st:
	default:
	}
}

// musicNextCmds waits a while for buttons pressed on the overlay.
func musicNextCmds(wait time.Duration) []string {
	var out []string
	select {
	case c := <-muCmds:
		out = append(out, c)
	case <-time.After(wait):
		return nil
	}
	for {
		select {
		case c := <-muCmds:
			out = append(out, c)
		default:
			return out
		}
	}
}

func musicLoop() {
	runtime.LockOSThread()
	procSetProcessDPIAware.Call()
	name, _ := syscall.UTF16PtrFromString("Sol LightMusic")
	inst, _, _ := kernel32.NewProc("GetModuleHandleW").Call(0)
	cls := wClass{wndProc: syscall.NewCallback(musicProc), className: name, instance: inst}
	cls.size = uint32(unsafe.Sizeof(cls))
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(&cls)))
	title, _ := syscall.UTF16PtrFromString("Sol Light music")
	muHwnd, _, _ = procCreateWindowExW.Call(ovEx, uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(title)),
		0x80000000, 0, 0, muW, muH, 0, 0, inst, 0)
	if muHwnd == 0 {
		return
	}
	if dc, _, _ := procGetDC.Call(muHwnd); dc != 0 {
		if dpi, _, _ := procGetDeviceCaps.Call(dc, 88); dpi > 0 {
			ovScale = float64(dpi) / 96
		}
		procReleaseDC.Call(muHwnd, dc)
	}
	procSetTimer.Call(muHwnd, 1, 250, 0)
	var m wMsg
	for {
		r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			return
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}
}

func musicPlaceIt() {
	var mi wMonitor
	mi.size = uint32(unsafe.Sizeof(mi))
	fg, _, _ := procGetForegroundWindow.Call()
	if fg == muHwnd {
		fg = 0
	}
	mon, _, _ := procMonitorFromWindow.Call(fg, 2)
	procGetMonitorInfoW.Call(mon, uintptr(unsafe.Pointer(&mi)))
	muMon = mi.monitor
	w, h := sc(muW), sc(muH)
	x := mi.monitor.L + int32(float64(mi.monitor.R-mi.monitor.L)*muPlace.X) - w/2
	y := mi.monitor.T + int32(float64(mi.monitor.B-mi.monitor.T)*muPlace.Y) - h/2
	procSetWindowPos.Call(muHwnd, ^uintptr(0), uintptr(x), uintptr(y), uintptr(w), uintptr(h), 0x0010|0x0040)
	rgn, _, _ := procCreateRoundRectRgn.Call(0, 0, uintptr(w+1), uintptr(h+1), uintptr(sc(30)), uintptr(sc(30)))
	procSetWindowRgn.Call(muHwnd, rgn, 1)
	procSetLayeredWindowAttributes.Call(muHwnd, 0, 238, 2)
	muPlaced = true
	// the three buttons, on the right
	b := sc(34)
	cy := (h - b) / 2
	x0 := w - sc(14) - 4*b - 3*sc(6)
	for i := 0; i < 4; i++ {
		l := x0 + int32(i)*(b+sc(6))
		muButtons[i] = wRect{l, cy, l + b, cy + b}
	}
}

func musicSavePlace() {
	var r wRect
	procGetWindowRect.Call(muHwnd, uintptr(unsafe.Pointer(&r)))
	mw, mh := float64(muMon.R-muMon.L), float64(muMon.B-muMon.T)
	if mw <= 0 || mh <= 0 {
		return
	}
	cx, cy := (float64(r.L+r.R)/2-float64(muMon.L))/mw, (float64(r.T+r.B)/2-float64(muMon.T))/mh
	if cx < 0.02 || cx > 0.98 || cy < 0.02 || cy > 0.98 {
		return
	}
	muPlace = overlayPlace{cx, cy}
	if b, err := json.Marshal(muPlace); err == nil && musicFile() != "" {
		os.WriteFile(musicFile(), b, 0o600)
	}
}

func musicClose() wRect { return wRect{sc(muW) - sc(22), sc(4), sc(muW) - sc(4), sc(22)} }

func musicProc(hwnd, msg, wp, lp uintptr) uintptr {
	switch msg {
	case 0x0084: // WM_NCHITTEST: buttons can be clicked, the rest drags
		pt := struct{ x, y int32 }{int32(int16(lp & 0xFFFF)), int32(int16((lp >> 16) & 0xFFFF))}
		procScreenToClient.Call(hwnd, uintptr(unsafe.Pointer(&pt)))
		for _, b := range muButtons {
			if inRect(b, pt.x, pt.y) {
				return 1
			}
		}
		if inRect(musicClose(), pt.x, pt.y) {
			return 1
		}
		return 2
	case 0x0201: // WM_LBUTTONDOWN
		x, y := int32(int16(lp&0xFFFF)), int32(int16((lp>>16)&0xFFFF))
		if inRect(musicClose(), x, y) {
			muClosed = true
			procShowWindow.Call(hwnd, 0)
			return 0
		}
		for i, b := range muButtons {
			if inRect(b, x, y) {
				c := [4]string{"loop", "prev", "toggle", "next"}[i]
				if c == "toggle" { // show the change straight away
					muState.Playing = !muState.Playing
					muAt = time.Now()
				}
				select {
				case muCmds <- c:
				default:
				}
				procInvalidateRect.Call(hwnd, 0, 0)
			}
		}
		return 0
	case 0x0232: // WM_EXITSIZEMOVE
		musicSavePlace()
		return 0
	case 0x0113: // WM_TIMER
		changed := false
		for {
			select {
			case st := <-muIn:
				if st.Title != muLastSong { // a new song brings it back after ✕
					muClosed = false
					muLastSong = st.Title
				}
				if st.Art != muArtSrc {
					if muArt != 0 {
						procDeleteObject.Call(muArt)
					}
					muArt, muArtSrc = pictureBitmap(st.Art, int(sc(64)), false), st.Art
				}
				muState, muAt = st, time.Now()
				changed = true
				continue
			default:
			}
			break
		}
		if !muState.Show || muClosed || muState.Title == "" {
			procShowWindow.Call(hwnd, 0)
			muPlaced = false
			return 0
		}
		if !muPlaced {
			musicPlaceIt()
		}
		if changed {
			procSetWindowPos.Call(hwnd, ^uintptr(0), 0, 0, 0, 0, 0x0001|0x0002|0x0010|0x0040)
			procShowWindow.Call(hwnd, 4)
		}
		procInvalidateRect.Call(hwnd, 0, 0) // the progress line moves
		return 0
	case 0x0014:
		return 1
	case 0x000F: // WM_PAINT
		var ps wPaint
		dc, _, _ := procBeginPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
		W, H := sc(muW), sc(muH)
		bg, _, _ := procCreateSolidBrush.Call(0x00281C27)
		full := wRect{0, 0, W, H}
		procFillRect.Call(dc, uintptr(unsafe.Pointer(&full)), bg)
		procDeleteObject.Call(bg)
		procSetBkMode.Call(dc, 1)
		// the album picture
		ax, ay, an := sc(14), (H-sc(64))/2, sc(64)
		if muArt != 0 {
			mdc, _, _ := procCreateCompatibleDC.Call(dc)
			old, _, _ := procSelectObject.Call(mdc, muArt)
			clip, _, _ := procCreateRoundRectRgn.Call(uintptr(ax), uintptr(ay), uintptr(ax+an+1), uintptr(ay+an+1), uintptr(sc(14)), uintptr(sc(14)))
			procSelectClipRgn.Call(dc, clip)
			procBitBlt.Call(dc, uintptr(ax), uintptr(ay), uintptr(an), uintptr(an), mdc, 0, 0, 0x00CC0020)
			procSelectClipRgn.Call(dc, 0)
			procDeleteObject.Call(clip)
			procSelectObject.Call(mdc, old)
			procDeleteDC.Call(mdc)
		} else {
			sq, _, _ := procCreateSolidBrush.Call(0x00463044)
			rg, _, _ := procCreateRoundRectRgn.Call(uintptr(ax), uintptr(ay), uintptr(ax+an+1), uintptr(ay+an+1), uintptr(sc(14)), uintptr(sc(14)))
			procFillRgn.Call(dc, rg, sq)
			procDeleteObject.Call(rg)
			procDeleteObject.Call(sq)
			procSelectObject.Call(dc, overlayFont(26, false, false))
			procSetTextColor.Call(dc, 0x00F0C3DE)
			r := wRect{ax, ay, ax + an, ay + an}
			drawText(dc, "♪", &r, 0x0020|0x0001|0x0004)
		}
		// the song
		tx, tr := ax+an+sc(12), muButtons[0].L-sc(10)
		procSelectObject.Call(dc, overlayFont(15, true, false))
		procSetTextColor.Call(dc, cText)
		r := wRect{tx, sc(18), tr, sc(40)}
		drawText(dc, muState.Title, &r, 0x0020|0x8000|0x0800)
		procSelectObject.Call(dc, overlayFont(13, false, false))
		procSetTextColor.Call(dc, cHint)
		r = wRect{tx, sc(40), tr, sc(60)}
		drawText(dc, muState.Album, &r, 0x0020|0x8000|0x0800)
		// the progress line
		pos := muState.Pos
		if muState.Playing {
			pos += time.Since(muAt).Seconds()
		}
		if muState.Dur > 0 {
			if pos > muState.Dur {
				pos = muState.Dur
			}
			track, _, _ := procCreateSolidBrush.Call(0x00463A45)
			fill, _, _ := procCreateSolidBrush.Call(0x00F0A6C9)
			line := wRect{tx, sc(68), tr, sc(71)}
			procFillRect.Call(dc, uintptr(unsafe.Pointer(&line)), track)
			line.R = tx + int32(float64(tr-tx)*pos/muState.Dur)
			procFillRect.Call(dc, uintptr(unsafe.Pointer(&line)), fill)
			procDeleteObject.Call(track)
			procDeleteObject.Call(fill)
		}
		// the buttons
		btn, _, _ := procCreateSolidBrush.Call(0x00433042)
		main, _, _ := procCreateSolidBrush.Call(0x008A2A6B)
		labels := [4]string{"🔁", "⏮", "⏸", "⏭"}
		if !muState.Playing {
			labels[2] = "▶"
		}
		if muState.Loop == "one" {
			labels[0] = "🔂"
		}
		loopOn, _, _ := procCreateSolidBrush.Call(0x006B3A6B)
		defer procDeleteObject.Call(loopOn)
		for i, b := range muButtons {
			br := btn
			if i == 2 {
				br = main
			}
			if i == 0 && muState.Loop != "" && muState.Loop != "off" {
				br = loopOn
			}
			rg, _, _ := procCreateEllipticRgn.Call(uintptr(b.L), uintptr(b.T), uintptr(b.R+1), uintptr(b.B+1))
			procFillRgn.Call(dc, rg, br)
			procDeleteObject.Call(rg)
			procSelectObject.Call(dc, overlayFontFace(15, "Segoe UI Symbol"))
			procSetTextColor.Call(dc, cText)
			if i == 0 && (muState.Loop == "" || muState.Loop == "off") {
				procSetTextColor.Call(dc, cHint)
			}
			bb := b
			drawText(dc, labels[i], &bb, 0x0020|0x0001|0x0004)
		}
		procDeleteObject.Call(btn)
		procDeleteObject.Call(main)
		// a small ✕ to hide it
		procSelectObject.Call(dc, overlayFont(12, false, false))
		procSetTextColor.Call(dc, cHint)
		cr := musicClose()
		drawText(dc, "✕", &cr, 0x0020|0x0001|0x0004)
		procEndPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
		return 0
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, msg, wp, lp)
	return r
}

var muFonts = map[string]uintptr{}

func overlayFontFace(size int, face string) uintptr {
	k := face + "|" + string(rune(size))
	if f, ok := muFonts[k]; ok {
		return f
	}
	fp, _ := syscall.UTF16PtrFromString(face)
	f, _, _ := procCreateFontW.Call(uintptr(int32(-sc(size))), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(fp)))
	muFonts[k] = f
	return f
}
