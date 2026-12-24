//go:build windows

package main

/* The message overlay: when a message arrives and Sol Light isn't in front, chat bubbles (with
   the sender's picture) rise on top of whatever screen you're using, games and videos too (in
   windowed or borderless full screen), with a "Say something" box under them.
   - Only the bubbles and the box are part of the window (its shape is cut to them), so clicks
     anywhere else go straight to the game.
   - Drag a bubble to move the whole thing; where you leave it is remembered.
   - Click "Say something", type, and press Enter to answer (Esc to leave it); the game gets the
     keyboard back afterwards.
   Plain Win32: a layered, topmost window shaped with a region, and a small edit box. */

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var (
	gdi32                          = syscall.NewLazyDLL("gdi32.dll")
	procRegisterClassExW           = user32.NewProc("RegisterClassExW")
	procCreateWindowExW            = user32.NewProc("CreateWindowExW")
	procDefWindowProcW             = user32.NewProc("DefWindowProcW")
	procGetMessageW                = user32.NewProc("GetMessageW")
	procTranslateMessage           = user32.NewProc("TranslateMessage")
	procDispatchMessageW           = user32.NewProc("DispatchMessageW")
	procSetTimer                   = user32.NewProc("SetTimer")
	procShowWindow                 = user32.NewProc("ShowWindow")
	procSetWindowPos               = user32.NewProc("SetWindowPos")
	procSetLayeredWindowAttributes = user32.NewProc("SetLayeredWindowAttributes")
	procBeginPaint                 = user32.NewProc("BeginPaint")
	procEndPaint                   = user32.NewProc("EndPaint")
	procInvalidateRect             = user32.NewProc("InvalidateRect")
	procGetForegroundWindow        = user32.NewProc("GetForegroundWindow")
	procMonitorFromWindow          = user32.NewProc("MonitorFromWindow")
	procGetMonitorInfoW            = user32.NewProc("GetMonitorInfoW")
	procSetWindowRgn               = user32.NewProc("SetWindowRgn")
	procDrawTextW                  = user32.NewProc("DrawTextW")
	procFillRect                   = user32.NewProc("FillRect")
	procGetDC                      = user32.NewProc("GetDC")
	procReleaseDC                  = user32.NewProc("ReleaseDC")
	procSetProcessDPIAware         = user32.NewProc("SetProcessDPIAware")
	procCreateSolidBrush           = gdi32.NewProc("CreateSolidBrush")
	procCreateFontW                = gdi32.NewProc("CreateFontW")
	procSelectObject               = gdi32.NewProc("SelectObject")
	procSetTextColor               = gdi32.NewProc("SetTextColor")
	procSetBkMode                  = gdi32.NewProc("SetBkMode")
	procDeleteObject               = gdi32.NewProc("DeleteObject")
	procCreateRoundRectRgn         = gdi32.NewProc("CreateRoundRectRgn")
	procGetDeviceCaps              = gdi32.NewProc("GetDeviceCaps")
	procFillRgn                    = gdi32.NewProc("FillRgn")
	procFrameRgn                   = gdi32.NewProc("FrameRgn")
	procSetWindowLongPtrW          = user32.NewProc("SetWindowLongPtrW")
	procGetWindowRect              = user32.NewProc("GetWindowRect")
	procCombineRgn                 = gdi32.NewProc("CombineRgn")
	procCreateRectRgn              = gdi32.NewProc("CreateRectRgn")
	procCreateEllipticRgn          = gdi32.NewProc("CreateEllipticRgn")
	procSelectClipRgn              = gdi32.NewProc("SelectClipRgn")
	procCreateCompatibleDC         = gdi32.NewProc("CreateCompatibleDC")
	procCreateDIBSection           = gdi32.NewProc("CreateDIBSection")
	procBitBlt                     = gdi32.NewProc("BitBlt")
	procDeleteDC                   = gdi32.NewProc("DeleteDC")
	procSetBkColor                 = gdi32.NewProc("SetBkColor")
	procCreatePen                  = gdi32.NewProc("CreatePen")
	procRoundRect                  = gdi32.NewProc("RoundRect")
	procGetStockObject             = gdi32.NewProc("GetStockObject")
	procSetForegroundWindow        = user32.NewProc("SetForegroundWindow")
	procSetFocus                   = user32.NewProc("SetFocus")
	procMoveWindow                 = user32.NewProc("MoveWindow")
	procSendMessageW               = user32.NewProc("SendMessageW")
	procCallWindowProcW            = user32.NewProc("CallWindowProcW")
	procGetWindowTextW2            = user32.NewProc("GetWindowTextW")
	procSetWindowTextW             = user32.NewProc("SetWindowTextW")
	procScreenToClient             = user32.NewProc("ScreenToClient")
	procIsWindow                   = user32.NewProc("IsWindow")
)

type wRect struct{ L, T, R, B int32 }
type wMsg struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      struct{ x, y int32 }
	private uint32
}
type wPaint struct {
	hdc       uintptr
	erase     int32
	rc        wRect
	restore   int32
	incUpdate int32
	reserved  [32]byte
}
type wClass struct {
	size       uint32
	style      uint32
	wndProc    uintptr
	clsExtra   int32
	wndExtra   int32
	instance   uintptr
	icon       uintptr
	cursor     uintptr
	background uintptr
	menuName   *uint16
	className  *uint16
	iconSm     uintptr
}
type wMonitor struct {
	size    uint32
	monitor wRect
	work    wRect
	flags   uint32
}

type overlayItem struct {
	name, text  string
	room, rname string
	mine        bool
	avatar      uintptr // a 32x32 (scaled) bitmap, or 0
	color       uint32  // the name's colour (COLORREF 0x00BBGGRR)
	born        time.Time
}

type overlayPlace struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// an answer typed into the overlay, for the app to send
type overlayReply struct {
	Room string `json:"room"`
	Text string `json:"text"`
}

var (
	overlayFile    string
	overlayIn      = make(chan overlayItem, 16)
	overlayCmd     = make(chan int, 4) // 1 = show it to move it, 0 = done, 2 = back to the middle
	overlayStart   = make(chan struct{}, 1)
	overlayReplies = make(chan overlayReply, 16)
	ovItems        []overlayItem
	ovHwnd, ovEdit uintptr
	ovEditProc     uintptr
	ovScale        = 1.0
	ovMoving       bool
	ovEditing      bool
	ovPrevFG       uintptr
	ovPlace        = overlayPlace{0.5, 0.55}
	ovPlaced       bool
	ovMon          wRect
	ovBubbles      []wRect // where each bubble is (same order as ovItems; empty rect = not shown)
	ovBar          wRect   // the "Say something" box
	ovAvatars      = map[string]uintptr{}
	// kept on screen (Settings): the box stays while Sol Light isn't in front, to start a chat too
	ovPin      = make(chan overlayPinState, 4)
	ovPinned   overlayPinState
	ovRoomPick = -1 // which of ovPinned.Rooms the box writes to (-1: the last message's room)
	ovGrip     wRect
	ovSwitch   wRect
)

type overlayRoom struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}
type overlayMsg struct {
	Name string `json:"name"`
	Text string `json:"text"`
	Mine bool   `json:"mine"`
}
type overlayPinState struct {
	Show    bool                    `json:"show"`
	Rooms   []overlayRoom           `json:"rooms"`
	Room    string                  `json:"room"`    // the room open in Sol Light
	Recent  map[string][]overlayMsg `json:"recent"`  // room -> its last few messages, to read back
	Avatars map[string]string       `json:"avatars"` // name -> picture
}

var (
	ovHistory    []overlayItem // shown instead of the live bubbles while you're typing
	ovSwitchHint time.Time
)

// the last few messages of the room you're writing to, as bubbles
func overlayHistory() {
	room, rname := lastRoom()
	ovHistory = ovHistory[:0]
	for _, m := range ovPinned.Recent[room] {
		it := overlayItem{name: m.Name, text: m.Text, room: room, rname: rname, mine: m.Mine, color: colorRef(""), born: time.Now()}
		if m.Mine {
			it.color = 0x00FFFFFF
		}
		it.avatar = avatarBitmap(ovPinned.Avatars[m.Name])
		ovHistory = append(ovHistory, it)
	}
}

// what's on show: the room's last messages while typing, otherwise the new ones as they come
func shown() []overlayItem {
	if ovEditing && len(ovHistory) > 0 {
		return ovHistory
	}
	return ovItems
}

// overlayKeep: the app says whether to keep the box up, and which rooms it can write to.
func overlayKeep(st overlayPinState) {
	if st.Show {
		overlayBoot()
	}
	select {
	case ovPin <- st:
	default:
	}
}

const (
	ovLife   = 14 * time.Second
	ovFade   = 900 * time.Millisecond
	ovWidth  = 420
	ovHeight = 440
	ovEx     = 0x00080000 | 0x00000008 | 0x00000080 | 0x08000000 // LAYERED | TOPMOST | TOOLWINDOW | NOACTIVATE
	cBubble  = 0x00352434                                        // theirs: deep plum
	cMine    = 0x008A2A6B                                        // yours: Sol Light purple
	cBar     = 0x00221A1E
	cBarEdge = 0x00544551
	cText    = 0x00F4F0F5
	cHint    = 0x00A0949C
)

func overlayBoot() {
	select {
	case overlayStart <- struct{}{}:
		if b, err := os.ReadFile(overlayFile); err == nil {
			var p overlayPlace
			if json.Unmarshal(b, &p) == nil && p.X > 0 && p.X < 1 && p.Y > 0 && p.Y < 1 {
				ovPlace = p
			}
		}
		go overlayLoop()
	default:
	}
}

// overlayShow adds a bubble (starts the overlay the first time).
func overlayShow(name, text, color, room, roomName, avatar string, mine bool) {
	overlayBoot()
	text = strings.TrimSpace(text)
	if r := []rune(text); len(r) > 300 {
		text = string(r[:300]) + "…"
	}
	it := overlayItem{name: name, text: text, color: colorRef(color), room: room, rname: roomName, mine: mine, born: time.Now()}
	if mine {
		it.color = 0x00FFFFFF
	}
	it.avatar = avatarBitmap(avatar)
	select {
	case overlayIn <- it:
	default:
	}
}

// overlayMove: on = show the box so it can be dragged; reset = back to the middle.
func overlayMove(on, reset bool) {
	overlayBoot()
	c := 0
	if on {
		c = 1
	}
	if reset {
		c = 2
	}
	select {
	case overlayCmd <- c:
	default:
	}
}

// overlayNextReply waits a while for something typed into the overlay.
func overlayNextReply(wait time.Duration) []overlayReply {
	var out []overlayReply
	select {
	case r := <-overlayReplies:
		out = append(out, r)
	case <-time.After(wait):
		return nil
	}
	for {
		select {
		case r := <-overlayReplies:
			out = append(out, r)
		default:
			return out
		}
	}
}

// avatarBitmap turns a picture (a data: URL) into a small bitmap, kept for next time.
func avatarBitmap(src string) uintptr { return pictureBitmap(src, int(sc(34)), true) }

func pictureBitmap(src string, n int, cache bool) uintptr {
	if src == "" {
		return 0
	}
	ck := strconv.Itoa(n) + "|" + src
	if b, ok := ovAvatarsGet(ck); ok && cache {
		return b
	}
	i := strings.Index(src, ",")
	if i < 0 {
		return 0
	}
	raw, err := base64.StdEncoding.DecodeString(src[i+1:])
	if err != nil {
		return 0
	}
	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return 0
	}
	type bmi struct {
		size                        uint32
		w, h                        int32
		planes, bits                uint16
		comp, sizeImg               uint32
		xppm, yppm, used, important int32
	}
	info := bmi{w: int32(n), h: -int32(n), planes: 1, bits: 32}
	info.size = uint32(unsafe.Sizeof(info))
	var bits unsafe.Pointer
	hb, _, _ := procCreateDIBSection.Call(0, uintptr(unsafe.Pointer(&info)), 0, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if hb == 0 || bits == nil {
		return 0
	}
	px := unsafe.Slice((*byte)(bits), n*n*4)
	b := img.Bounds()
	side := b.Dx()
	if b.Dy() < side {
		side = b.Dy()
	}
	ox, oy := b.Min.X+(b.Dx()-side)/2, b.Min.Y+(b.Dy()-side)/2
	for y := 0; y < n; y++ {
		for x := 0; x < n; x++ {
			r, g, bl, _ := img.At(ox+x*side/n, oy+y*side/n).RGBA()
			o := (y*n + x) * 4
			px[o], px[o+1], px[o+2], px[o+3] = byte(bl>>8), byte(g>>8), byte(r>>8), 255
		}
	}
	if cache {
		ovAvatarsPut(ck, hb)
	}
	return hb
}

var ovAvMu = make(chan struct{}, 1)

func ovAvatarsGet(k string) (uintptr, bool) {
	ovAvMu <- struct{}{}
	defer func() { <-ovAvMu }()
	b, ok := ovAvatars[k]
	return b, ok
}
func ovAvatarsPut(k string, b uintptr) {
	ovAvMu <- struct{}{}
	defer func() { <-ovAvMu }()
	if len(ovAvatars) > 80 {
		for kk, bb := range ovAvatars {
			procDeleteObject.Call(bb)
			delete(ovAvatars, kk)
		}
	}
	ovAvatars[k] = b
}

func colorRef(hex string) uint32 {
	hex = strings.TrimPrefix(hex, "#")
	if len(hex) != 6 {
		return 0x00F0C3DE // a soft pink-lilac
	}
	v := func(s string) uint32 {
		var n uint32
		for _, c := range s {
			n <<= 4
			switch {
			case c >= '0' && c <= '9':
				n |= uint32(c - '0')
			case c >= 'a' && c <= 'f':
				n |= uint32(c-'a') + 10
			case c >= 'A' && c <= 'F':
				n |= uint32(c-'A') + 10
			}
		}
		return n
	}
	return v(hex[4:6])<<16 | v(hex[2:4])<<8 | v(hex[0:2])
}

func overlayLoop() {
	runtime.LockOSThread()
	procSetProcessDPIAware.Call()
	name, _ := syscall.UTF16PtrFromString("Sol LightOverlay")
	inst, _, _ := kernel32.NewProc("GetModuleHandleW").Call(0)
	cls := wClass{style: 0x0008, wndProc: syscall.NewCallback(overlayProc), className: name, instance: inst} // CS_DBLCLKS
	cls.size = uint32(unsafe.Sizeof(cls))
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(&cls)))
	title, _ := syscall.UTF16PtrFromString("Sol Light messages")
	ovHwnd, _, _ = procCreateWindowExW.Call(ovEx, uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(title)),
		0x80000000|0x02000000, 0, 0, ovWidth, ovHeight, 0, 0, inst, 0) // WS_POPUP | CLIPCHILDREN
	if ovHwnd == 0 {
		return
	}
	if dc, _, _ := procGetDC.Call(ovHwnd); dc != 0 {
		if dpi, _, _ := procGetDeviceCaps.Call(dc, 88); dpi > 0 { // LOGPIXELSX
			ovScale = float64(dpi) / 96
		}
		procReleaseDC.Call(ovHwnd, dc)
	}
	// the typing box (hidden until "Say something" is clicked)
	edCls, _ := syscall.UTF16PtrFromString("EDIT")
	ovEdit, _, _ = procCreateWindowExW.Call(0, uintptr(unsafe.Pointer(edCls)), 0, 0x40000000|0x0080, 0, 0, 10, 10, ovHwnd, 101, inst, 0) // CHILD | ES_AUTOHSCROLL
	procSendMessageW.Call(ovEdit, 0x0030, overlayFont(16, false, true), 1)                                                               // WM_SETFONT
	procSendMessageW.Call(ovEdit, 0x00C5, 1000, 0)                                                                                       // EM_LIMITTEXT
	ovEditProc, _, _ = procSetWindowLongPtrW.Call(ovEdit, ^uintptr(3), syscall.NewCallback(editProc))                                    // GWLP_WNDPROC (-4)
	procSetTimer.Call(ovHwnd, 1, 40, 0)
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

func sc(v int) int32 { return int32(float64(v) * ovScale) }

var ovFonts = map[[3]int]uintptr{}

func overlayFont(size int, bold, serif bool) uintptr {
	k := [3]int{size, b2i(bold), b2i(serif)}
	if f, ok := ovFonts[k]; ok {
		return f
	}
	w := 400
	if bold {
		w = 600
	}
	faceName := "Segoe UI"
	if serif {
		faceName = "Georgia"
	}
	face, _ := syscall.UTF16PtrFromString(faceName)
	f, _, _ := procCreateFontW.Call(uintptr(int32(-sc(size))), 0, 0, 0, uintptr(w), 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(face)))
	ovFonts[k] = f
	return f
}
func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

func drawText(dc uintptr, s string, r *wRect, flags uintptr) {
	u, err := syscall.UTF16FromString(strings.ReplaceAll(s, "\x00", ""))
	if err != nil || len(u) < 2 {
		return
	}
	procDrawTextW.Call(dc, uintptr(unsafe.Pointer(&u[0])), uintptr(len(u)-1), uintptr(unsafe.Pointer(r)), flags)
}

const dtWord = 0x0010 | 0x0800 // WORDBREAK | NOPREFIX

func nonEmpty(s string) string {
	if s == "" {
		return "Sent something"
	}
	return s
}

func lastRoom() (string, string) {
	if ovRoomPick >= 0 && ovRoomPick < len(ovPinned.Rooms) {
		return ovPinned.Rooms[ovRoomPick].ID, ovPinned.Rooms[ovRoomPick].Title
	}
	for i := len(ovItems) - 1; i >= 0; i-- {
		if ovItems[i].room != "" {
			return ovItems[i].room, ovItems[i].rname
		}
	}
	for _, r := range ovPinned.Rooms {
		if r.ID == ovPinned.Room {
			return r.ID, r.Title
		}
	}
	if len(ovPinned.Rooms) > 0 {
		return ovPinned.Rooms[0].ID, ovPinned.Rooms[0].Title
	}
	return "", ""
}

func pinnedUp() bool { return ovPinned.Show && len(ovPinned.Rooms) > 0 }

// layout: where the bubbles and the box go (bottom up), and cut the window to just those
func overlayLayout() {
	W, H := sc(ovWidth), sc(ovHeight)
	dc, _, _ := procGetDC.Call(ovHwnd)
	defer procReleaseDC.Call(ovHwnd, dc)
	rgn, _, _ := procCreateRectRgn.Call(0, 0, 0, 0)
	add := func(r wRect, round int32) {
		x, _, _ := procCreateRoundRectRgn.Call(uintptr(r.L), uintptr(r.T), uintptr(r.R+1), uintptr(r.B+1), uintptr(round), uintptr(round))
		procCombineRgn.Call(rgn, rgn, x, 2) // RGN_OR
		procDeleteObject.Call(x)
	}
	room, _ := lastRoom()
	y := H - sc(4)
	ovBar = wRect{}
	if room != "" || ovMoving {
		ovBar = wRect{sc(4), H - sc(4) - sc(42), W - sc(4), H - sc(4)}
		add(ovBar, sc(42))
		y = ovBar.T - sc(10)
		ovGrip = wRect{ovBar.L, ovBar.T, ovBar.L + sc(30), ovBar.B}
		ovSwitch = wRect{}
		if len(ovPinned.Rooms) > 1 {
			ovSwitch = wRect{ovBar.R - sc(30), ovBar.T + sc(9), ovBar.R - sc(8), ovBar.B - sc(9)}
		}
	}
	items := shown()
	ovBubbles = make([]wRect, len(items))
	maxW := W - sc(8)
	for i := len(items) - 1; i >= 0; i-- {
		it := items[i]
		textW := maxW - sc(14+34+10+16)
		procSelectObject.Call(dc, overlayFont(16, false, true))
		tr := wRect{0, 0, textW, 0}
		drawText(dc, nonEmpty(it.text), &tr, dtWord|0x0400)
		procSelectObject.Call(dc, overlayFont(14, true, false))
		nr := wRect{0, 0, textW, 0}
		drawText(dc, it.name, &nr, 0x0020|0x0800|0x0400)
		w := tr.R
		if nr.R > w {
			w = nr.R
		}
		bw := sc(14+34+10+16) + w
		if bw > maxW {
			bw = maxW
		}
		bh := sc(10) + (nr.B - nr.T) + sc(3) + (tr.B - tr.T) + sc(11)
		if bh < sc(54) {
			bh = sc(54)
		}
		if y-bh < 0 {
			break
		}
		x := W - sc(4) - bw // lined up on the right, like the video chat
		ovBubbles[i] = wRect{x, y - bh, x + bw, y}
		add(ovBubbles[i], sc(26))
		y -= bh + sc(8)
	}
	if ovMoving && len(ovItems) == 0 {
		hint := wRect{sc(4), ovBar.T - sc(90), W - sc(4), ovBar.T - sc(10)}
		ovBubbles = nil
		add(hint, sc(24))
	}
	procSetWindowRgn.Call(ovHwnd, rgn, 1)
	if ovEditing {
		right := ovBar.R - sc(18)
		if ovSwitch.R > 0 {
			right = ovSwitch.L
		}
		procMoveWindow.Call(ovEdit, uintptr(ovGrip.R+sc(4)), uintptr(ovBar.T+sc(10)), uintptr(right-ovGrip.R-sc(4)), uintptr(sc(24)), 1)
	}
}

func overlayPlaceIt() {
	var mi wMonitor
	mi.size = uint32(unsafe.Sizeof(mi))
	fg, _, _ := procGetForegroundWindow.Call()
	if fg == ovHwnd {
		fg = 0
	}
	mon, _, _ := procMonitorFromWindow.Call(fg, 2) // NEAREST
	procGetMonitorInfoW.Call(mon, uintptr(unsafe.Pointer(&mi)))
	ovMon = mi.monitor
	w, h := sc(ovWidth), sc(ovHeight)
	x := mi.monitor.L + int32(float64(mi.monitor.R-mi.monitor.L)*ovPlace.X) - w/2
	y := mi.monitor.T + int32(float64(mi.monitor.B-mi.monitor.T)*ovPlace.Y) - h/2
	procSetWindowPos.Call(ovHwnd, ^uintptr(0), uintptr(x), uintptr(y), uintptr(w), uintptr(h), 0x0010|0x0040)
	ovPlaced = true
}

func overlaySavePlace() {
	var r wRect
	procGetWindowRect.Call(ovHwnd, uintptr(unsafe.Pointer(&r)))
	mw, mh := float64(ovMon.R-ovMon.L), float64(ovMon.B-ovMon.T)
	if mw <= 0 || mh <= 0 {
		return
	}
	cx, cy := (float64(r.L+r.R)/2-float64(ovMon.L))/mw, (float64(r.T+r.B)/2-float64(ovMon.T))/mh
	if cx < 0.02 || cx > 0.98 || cy < 0.02 || cy > 0.98 {
		return
	}
	ovPlace = overlayPlace{cx, cy}
	if b, err := json.Marshal(ovPlace); err == nil && overlayFile != "" {
		os.WriteFile(overlayFile, b, 0o600)
	}
}

func inRect(r wRect, x, y int32) bool { return x >= r.L && x < r.R && y >= r.T && y < r.B }

func startReply() {
	if ovEditing {
		return
	}
	fg, _, _ := procGetForegroundWindow.Call()
	if fg != ovHwnd {
		ovPrevFG = fg
	}
	ovEditing = true
	overlayHistory()
	procSetWindowTextW.Call(ovEdit, uintptr(unsafe.Pointer(&[]uint16{0}[0])))
	overlayLayout()
	procShowWindow.Call(ovEdit, 5)
	procSetForegroundWindow.Call(ovHwnd)
	procSetFocus.Call(ovEdit)
	procInvalidateRect.Call(ovHwnd, 0, 1)
}

func endReply(send bool) {
	if !ovEditing {
		return
	}
	if send {
		buf := make([]uint16, 1001)
		n, _, _ := procGetWindowTextW2.Call(ovEdit, uintptr(unsafe.Pointer(&buf[0])), 1001)
		text := strings.TrimSpace(syscall.UTF16ToString(buf[:n]))
		room, rname := lastRoom()
		if text != "" && room != "" {
			select {
			case overlayReplies <- overlayReply{Room: room, Text: text}:
			default:
			}
			ovItems = append(ovItems, overlayItem{name: "You", text: text, room: room, rname: rname, mine: true, color: 0x00FFFFFF, born: time.Now()})
			if len(ovItems) > 6 {
				ovItems = ovItems[len(ovItems)-6:]
			}
		}
	}
	ovEditing = false
	procShowWindow.Call(ovEdit, 0)
	if ovPrevFG != 0 {
		if ok, _, _ := procIsWindow.Call(ovPrevFG); ok != 0 {
			procSetForegroundWindow.Call(ovPrevFG) // back to the game
		}
	}
	overlayLayout()
	procInvalidateRect.Call(ovHwnd, 0, 1)
}

func editProc(hwnd, msg, wp, lp uintptr) uintptr {
	if msg == 0x0100 { // WM_KEYDOWN
		switch wp {
		case 0x0D: // Enter
			endReply(true)
			return 0
		case 0x1B: // Esc
			endReply(false)
			return 0
		}
	}
	if msg == 0x0102 && (wp == 0x0D || wp == 0x1B) { // no beep for those
		return 0
	}
	if msg == 0x0008 { // WM_KILLFOCUS: clicked away
		r, _, _ := procCallWindowProcW.Call(ovEditProc, hwnd, msg, wp, lp)
		if ovEditing {
			ovPrevFG = 0
			endReply(false)
		}
		return r
	}
	r, _, _ := procCallWindowProcW.Call(ovEditProc, hwnd, msg, wp, lp)
	return r
}

var ovBarBrush uintptr

func overlayProc(hwnd, msg, wp, lp uintptr) uintptr {
	switch msg {
	case 0x0084: // WM_NCHITTEST
		pt := struct{ x, y int32 }{int32(int16(lp & 0xFFFF)), int32(int16((lp >> 16) & 0xFFFF))}
		procScreenToClient.Call(hwnd, uintptr(unsafe.Pointer(&pt)))
		if inRect(ovGrip, pt.x, pt.y) {
			return 2 // the dots at the left of the box: drag
		}
		if inRect(ovBar, pt.x, pt.y) && !ovMoving {
			return 1 // HTCLIENT: the typing box (and the room switch)
		}
		return 2 // HTCAPTION: drag the bubbles to move it all
	case 0x0201: // WM_LBUTTONDOWN in the box
		x, y := int32(int16(lp&0xFFFF)), int32(int16((lp>>16)&0xFFFF))
		if inRect(ovSwitch, x, y) { // one click only says how; changing rooms takes a double-click
			ovSwitchHint = time.Now()
			procInvalidateRect.Call(hwnd, 0, 1)
			return 0
		}
		startReply()
		return 0
	case 0x0203: // WM_LBUTTONDBLCLK
		x, y := int32(int16(lp&0xFFFF)), int32(int16((lp>>16)&0xFFFF))
		if inRect(ovSwitch, x, y) && len(ovPinned.Rooms) > 1 { // the next room
			ovSwitchHint = time.Time{}
			cur, _ := lastRoom()
			i := 0
			for k, r := range ovPinned.Rooms {
				if r.ID == cur {
					i = k + 1
				}
			}
			ovRoomPick = i % len(ovPinned.Rooms)
			if ovEditing {
				overlayHistory()
				overlayLayout()
			}
			procInvalidateRect.Call(hwnd, 0, 1)
			return 0
		}
		startReply()
		return 0
	case 0x0232: // WM_EXITSIZEMOVE: dropped somewhere new
		overlaySavePlace()
		return 0
	case 0x0133: // WM_CTLCOLOREDIT
		procSetTextColor.Call(wp, cText)
		procSetBkColor.Call(wp, cBar)
		if ovBarBrush == 0 {
			ovBarBrush, _, _ = procCreateSolidBrush.Call(cBar)
		}
		return ovBarBrush
	case 0x0113: // WM_TIMER
		changed := false
	drain:
		for {
			select {
			case it := <-overlayIn:
				ovItems = append(ovItems, it)
				if len(ovItems) > 6 {
					ovItems = ovItems[len(ovItems)-6:]
				}
				changed = true
			case st := <-ovPin:
				if st.Show != ovPinned.Show || len(st.Rooms) != len(ovPinned.Rooms) {
					changed = true
				}
				ovPinned = st
				if ovRoomPick >= len(st.Rooms) {
					ovRoomPick = -1
				}
				if ovEditing { // a new message while typing
					overlayHistory()
					changed = true
				}
			case c := <-overlayCmd:
				if c == 2 {
					ovPlace = overlayPlace{0.5, 0.55}
					if overlayFile != "" {
						os.Remove(overlayFile)
					}
					ovPlaced = false
				} else {
					ovMoving = c == 1
					if !ovMoving {
						overlaySavePlace()
					}
				}
				changed = true
			default:
				break drain
			}
		}
		now := time.Now()
		if ovEditing { // keep everything up while you're typing
			for i := range ovItems {
				if now.Sub(ovItems[i].born) > ovLife-3*time.Second {
					ovItems[i].born = now.Add(-ovLife + 3*time.Second)
				}
			}
		}
		keep := ovItems[:0]
		for _, it := range ovItems {
			if now.Sub(it.born) < ovLife {
				keep = append(keep, it)
			} else {
				changed = true
			}
		}
		ovItems = keep
		if len(ovItems) == 0 && !ovMoving && !ovEditing && !pinnedUp() {
			if changed {
				procShowWindow.Call(hwnd, 0)
				ovPlaced = false
			}
			return 0
		}
		alpha := 242.0
		if !ovMoving && !ovEditing && !pinnedUp() && len(ovItems) > 0 { // all of it fades with the last bubble
			age := now.Sub(ovItems[len(ovItems)-1].born)
			if age > ovLife-ovFade {
				alpha *= float64(ovLife-age) / float64(ovFade)
			}
			if alpha < 0 {
				alpha = 0
			}
		}
		procSetLayeredWindowAttributes.Call(hwnd, 0, uintptr(uint8(alpha)), 2) // LWA_ALPHA
		if !ovSwitchHint.IsZero() && time.Since(ovSwitchHint) > 2500*time.Millisecond {
			ovSwitchHint = time.Time{}
			procInvalidateRect.Call(hwnd, 0, 1)
		}
		if changed {
			if !ovPlaced {
				overlayPlaceIt()
			}
			overlayLayout()
			procSetWindowPos.Call(hwnd, ^uintptr(0), 0, 0, 0, 0, 0x0001|0x0002|0x0010|0x0040) // stay on top of the game
			procShowWindow.Call(hwnd, 4)                                                      // SW_SHOWNOACTIVATE
			procInvalidateRect.Call(hwnd, 0, 1)
		}
		return 0
	case 0x0014: // WM_ERASEBKGND
		return 1
	case 0x000F: // WM_PAINT
		var ps wPaint
		dc, _, _ := procBeginPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
		W, H := sc(ovWidth), sc(ovHeight)
		bg, _, _ := procCreateSolidBrush.Call(0x00201419)
		full := wRect{0, 0, W, H}
		procFillRect.Call(dc, uintptr(unsafe.Pointer(&full)), bg) // only the shaped parts are seen
		procDeleteObject.Call(bg)
		procSetBkMode.Call(dc, 1)
		if ovMoving && len(ovItems) == 0 {
			procSelectObject.Call(dc, overlayFont(15, true, false))
			procSetTextColor.Call(dc, 0x00F0C3DE)
			r := wRect{sc(20), ovBar.T - sc(80), W - sc(20), ovBar.T - sc(20)}
			drawText(dc, "Drag me where you'd like your messages,\nthen press Done in Settings.", &r, dtWord|0x0001)
		}
		for i, it := range shown() {
			if i >= len(ovBubbles) || ovBubbles[i].R == 0 {
				continue
			}
			b := ovBubbles[i]
			col := uintptr(cBubble)
			if it.mine {
				col = cMine
			}
			br, _, _ := procCreateSolidBrush.Call(col)
			rg, _, _ := procCreateRoundRectRgn.Call(uintptr(b.L), uintptr(b.T), uintptr(b.R+1), uintptr(b.B+1), uintptr(sc(26)), uintptr(sc(26)))
			procFillRgn.Call(dc, rg, br)
			procDeleteObject.Call(rg)
			procDeleteObject.Call(br)
			// the picture, in a circle
			ax, ay, an := b.L+sc(12), b.T+sc(10), sc(34)
			if it.avatar != 0 {
				mdc, _, _ := procCreateCompatibleDC.Call(dc)
				old, _, _ := procSelectObject.Call(mdc, it.avatar)
				clip, _, _ := procCreateEllipticRgn.Call(uintptr(ax), uintptr(ay), uintptr(ax+an+1), uintptr(ay+an+1))
				procSelectClipRgn.Call(dc, clip)
				procBitBlt.Call(dc, uintptr(ax), uintptr(ay), uintptr(an), uintptr(an), mdc, 0, 0, 0x00CC0020) // SRCCOPY
				procSelectClipRgn.Call(dc, 0)
				procDeleteObject.Call(clip)
				procSelectObject.Call(mdc, old)
				procDeleteDC.Call(mdc)
			} else {
				circ, _, _ := procCreateSolidBrush.Call(0x005A3A55)
				cr, _, _ := procCreateEllipticRgn.Call(uintptr(ax), uintptr(ay), uintptr(ax+an+1), uintptr(ay+an+1))
				procFillRgn.Call(dc, cr, circ)
				procDeleteObject.Call(cr)
				procDeleteObject.Call(circ)
				procSelectObject.Call(dc, overlayFont(15, true, false))
				procSetTextColor.Call(dc, cText)
				ir := wRect{ax, ay, ax + an, ay + an}
				first := []rune(strings.TrimSpace(it.name) + "?")[0]
				drawText(dc, strings.ToUpper(string(first)), &ir, 0x0020|0x0001|0x0004) // SINGLELINE | CENTER | VCENTER
			}
			tx := ax + an + sc(10)
			procSelectObject.Call(dc, overlayFont(14, true, false))
			procSetTextColor.Call(dc, uintptr(it.color))
			nr := wRect{tx, b.T + sc(9), b.R - sc(14), b.T + sc(9) + sc(20)}
			drawText(dc, it.name, &nr, 0x0020|0x8000|0x0800)
			procSelectObject.Call(dc, overlayFont(16, false, true))
			procSetTextColor.Call(dc, cText)
			tr := wRect{tx, b.T + sc(29), b.R - sc(14), b.B}
			drawText(dc, nonEmpty(it.text), &tr, dtWord)
		}
		if ovBar.R > 0 {
			fill, _, _ := procCreateSolidBrush.Call(cBar)
			edge, _, _ := procCreateSolidBrush.Call(cBarEdge)
			rg, _, _ := procCreateRoundRectRgn.Call(uintptr(ovBar.L), uintptr(ovBar.T), uintptr(ovBar.R+1), uintptr(ovBar.B+1), uintptr(sc(42)), uintptr(sc(42)))
			procFillRgn.Call(dc, rg, fill)
			procFrameRgn.Call(dc, rg, edge, 1, 1)
			procDeleteObject.Call(rg)
			procDeleteObject.Call(fill)
			procDeleteObject.Call(edge)
			// the grip: six small dots
			dot, _, _ := procCreateSolidBrush.Call(cHint)
			for gy := 0; gy < 3; gy++ {
				for gx := 0; gx < 2; gx++ {
					cx, cy := ovGrip.L+sc(13)+int32(gx)*sc(6), (ovBar.T+ovBar.B)/2-sc(6)+int32(gy)*sc(6)
					d := wRect{cx, cy, cx + sc(3), cy + sc(3)}
					procFillRect.Call(dc, uintptr(unsafe.Pointer(&d)), dot)
				}
			}
			procDeleteObject.Call(dot)
			if ovSwitch.R > 0 {
				procSelectObject.Call(dc, overlayFontFace(15, "Segoe UI Symbol"))
				procSetTextColor.Call(dc, cHint)
				sw := ovSwitch
				drawText(dc, "⇄", &sw, 0x0020|0x0001|0x0004)
			}
			if !ovEditing {
				_, rname := lastRoom()
				hint := "Say something…"
				if rname != "" {
					hint = "Say something in " + rname + "…"
				}
				if ovMoving {
					hint = "(the reply box goes here)"
				}
				if time.Since(ovSwitchHint) < 2500*time.Millisecond {
					hint = "Double-click ⇄ to write to another room"
				}
				procSelectObject.Call(dc, overlayFont(15, false, true))
				procSetTextColor.Call(dc, cHint)
				right := ovBar.R - sc(18)
				if ovSwitch.R > 0 {
					right = ovSwitch.L
				}
				r := wRect{ovGrip.R + sc(2), ovBar.T, right, ovBar.B}
				drawText(dc, hint, &r, 0x0020|0x0004|0x8000|0x0800)
			}
		}
		procEndPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
		return 0
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, msg, wp, lp)
	return r
}
