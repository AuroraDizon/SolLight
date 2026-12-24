package main

// A small TURN relay (RFC 5766) built into the hub. Calls try to go straight
// between devices first; when a firewall or VPN blocks that, both sides fall
// back to bouncing their packets off the server. The packets are still
// encrypted end to end by the browsers (DTLS-SRTP), so the relay only moves
// scrambled bytes. Only the home network and Tailscale may use it, and it will
// only relay to addresses on the home network or Tailscale.

import (
	"crypto/hmac"
	"crypto/md5"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"hash/crc32"
	"io"
	"log"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	stunMagic = 0x2112A442

	mBinding    = 0x001
	mAllocate   = 0x003
	mRefresh    = 0x004
	mSend       = 0x006
	mData       = 0x007
	mCreatePerm = 0x008
	mChanBind   = 0x009

	clsReq  = 0x0000
	clsInd  = 0x0010
	clsOK   = 0x0100
	clsErr  = 0x0110
	clsMask = 0x0110

	aMapped      = 0x0001
	aUsername    = 0x0006
	aIntegrity   = 0x0008
	aErrorCode   = 0x0009
	aChannel     = 0x000C
	aLifetime    = 0x000D
	aPeer        = 0x0012
	aData        = 0x0013
	aRealm       = 0x0014
	aNonce       = 0x0015
	aRelayed     = 0x0016
	aTransport   = 0x0019
	aXorMapped   = 0x0020
	aSoftware    = 0x8022
	aFingerprint = 0x8028
)

type stunAttr struct {
	t   uint16
	v   []byte
	off int
}

type stunMsg struct {
	typ   uint16
	tx    [12]byte
	attrs []stunAttr
	raw   []byte
}

func (m *stunMsg) get(t uint16) []byte {
	for _, a := range m.attrs {
		if a.t == t {
			return a.v
		}
	}
	return nil
}

func parseStun(b []byte) (*stunMsg, bool) {
	if len(b) < 20 || b[0]&0xC0 != 0 || binary.BigEndian.Uint32(b[4:8]) != stunMagic {
		return nil, false
	}
	n := int(binary.BigEndian.Uint16(b[2:4]))
	if n%4 != 0 || 20+n > len(b) {
		return nil, false
	}
	m := &stunMsg{typ: binary.BigEndian.Uint16(b[0:2]), raw: b[:20+n]}
	copy(m.tx[:], b[8:20])
	for p := 20; p+4 <= 20+n; {
		t := binary.BigEndian.Uint16(b[p:])
		l := int(binary.BigEndian.Uint16(b[p+2:]))
		if p+4+l > 20+n {
			return nil, false
		}
		m.attrs = append(m.attrs, stunAttr{t: t, v: b[p+4 : p+4+l], off: p})
		p += 4 + (l+3)&^3
	}
	return m, true
}

type stunOut struct{ b []byte }

func newStun(typ uint16, tx [12]byte) *stunOut {
	b := make([]byte, 20, 128)
	binary.BigEndian.PutUint16(b, typ)
	binary.BigEndian.PutUint32(b[4:], stunMagic)
	copy(b[8:], tx[:])
	return &stunOut{b}
}

func (o *stunOut) setLen(n int) { binary.BigEndian.PutUint16(o.b[2:], uint16(n)) }

func (o *stunOut) add(t uint16, v []byte) {
	var h [4]byte
	binary.BigEndian.PutUint16(h[:], t)
	binary.BigEndian.PutUint16(h[2:], uint16(len(v)))
	o.b = append(o.b, h[:]...)
	o.b = append(o.b, v...)
	for len(o.b)%4 != 0 {
		o.b = append(o.b, 0)
	}
	o.setLen(len(o.b) - 20)
}

func (o *stunOut) addXor(t uint16, a *net.UDPAddr) {
	ip4 := a.IP.To4()
	var v []byte
	if ip4 != nil {
		v = make([]byte, 8)
		v[1] = 1
		binary.BigEndian.PutUint16(v[2:], uint16(a.Port)^(stunMagic>>16))
		binary.BigEndian.PutUint32(v[4:], binary.BigEndian.Uint32(ip4)^stunMagic)
	} else {
		v = make([]byte, 20)
		v[1] = 2
		binary.BigEndian.PutUint16(v[2:], uint16(a.Port)^(stunMagic>>16))
		x := append(o.b[4:8:8], o.b[8:20]...)
		ip := a.IP.To16()
		for i := 0; i < 16; i++ {
			v[4+i] = ip[i] ^ x[i]
		}
	}
	o.add(t, v)
}

func (o *stunOut) integrity(key []byte) {
	o.setLen(len(o.b) - 20 + 24)
	mac := hmac.New(sha1.New, key)
	mac.Write(o.b)
	o.add(aIntegrity, mac.Sum(nil))
}

func (o *stunOut) fingerprint() {
	o.setLen(len(o.b) - 20 + 8)
	v := make([]byte, 4)
	binary.BigEndian.PutUint32(v, crc32.ChecksumIEEE(o.b)^0x5354554e)
	o.add(aFingerprint, v)
}

func xorAddr(v []byte, tx [12]byte) *net.UDPAddr {
	if len(v) < 8 {
		return nil
	}
	port := int(binary.BigEndian.Uint16(v[2:]) ^ (stunMagic >> 16))
	switch v[1] {
	case 1:
		ip := make(net.IP, 4)
		binary.BigEndian.PutUint32(ip, binary.BigEndian.Uint32(v[4:8])^stunMagic)
		return &net.UDPAddr{IP: ip, Port: port}
	case 2:
		if len(v) < 20 {
			return nil
		}
		x := make([]byte, 16)
		binary.BigEndian.PutUint32(x, stunMagic)
		copy(x[4:], tx[:])
		ip := make(net.IP, 16)
		for i := range ip {
			ip[i] = v[4+i] ^ x[i]
		}
		return &net.UDPAddr{IP: ip, Port: port}
	}
	return nil
}

// ---------------------------------------------------------------- the relay

type turnAlloc struct {
	key      string
	relay    *net.UDPConn
	tcp      bool
	send     func([]byte)
	mapped   *net.UDPAddr
	expires  time.Time
	perms    map[string]time.Time
	chans    map[uint16]*net.UDPAddr
	byAddr   map[string]uint16
	chanExp  map[uint16]time.Time
	lastTx   [12]byte
	lastResp []byte
}

type Turn struct {
	mu     sync.Mutex
	port   int
	secret []byte
	realm  string
	nonce  string
	allocs map[string]*turnAlloc
	udp    map[string]*net.UDPConn
	ips    []string
}

func newTurn(port int) *Turn {
	t := &Turn{port: port, realm: "sollight", allocs: map[string]*turnAlloc{}, udp: map[string]*net.UDPConn{}}
	t.secret = make([]byte, 32)
	rand.Read(t.secret)
	nb := make([]byte, 12)
	rand.Read(nb)
	t.nonce = hex.EncodeToString(nb)
	return t
}

// Creds hands out a username and password that work for a day.
func (t *Turn) Creds() (string, string) {
	user := fmt.Sprintf("%d:hl", time.Now().Add(24*time.Hour).Unix())
	return user, t.pass(user)
}

func (t *Turn) pass(user string) string {
	mac := hmac.New(sha1.New, t.secret)
	mac.Write([]byte(user))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

// URLs lists the addresses devices can reach the relay on.
func (t *Turn) URLs() []string {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := []string{}
	for _, ip := range t.ips {
		out = append(out, fmt.Sprintf("turn:%s:%d?transport=udp", ip, t.port))
	}
	for _, ip := range t.ips {
		out = append(out, fmt.Sprintf("turn:%s:%d?transport=tcp", ip, t.port))
	}
	return out
}

// turnTest lets the relay run on a test machine that has no home or Tailscale address.
var turnTest = os.Getenv("HL_TURN_TEST") == "1"

func turnOK(ip string) bool { return turnTest || homeOrTailnet(ip) }

func localIPs() []string {
	var out []string
	ifs, _ := net.Interfaces()
	for _, in := range ifs {
		if in.Flags&net.FlagUp == 0 || in.Flags&net.FlagLoopback != 0 {
			continue
		}
		skip := false
		for _, p := range []string{"docker", "br-", "veth", "virbr", "lxc", "cni", "flannel", "podman"} {
			if strings.HasPrefix(in.Name, p) {
				skip = true
			}
		}
		if skip {
			continue
		}
		addrs, _ := in.Addrs()
		for _, a := range addrs {
			n, ok := a.(*net.IPNet)
			if !ok || n.IP.To4() == nil || n.IP.IsLoopback() || n.IP.IsLinkLocalUnicast() {
				continue
			}
			if turnOK(n.IP.String()) {
				out = append(out, n.IP.String())
			}
		}
	}
	return out
}

func (t *Turn) Run() {
	go t.serveTCP()
	go func() {
		for {
			t.scan()
			t.janitor()
			time.Sleep(30 * time.Second)
		}
	}()
}

// scan opens a UDP listener on each home/Tailscale address (Tailscale can come up after the hub).
func (t *Turn) scan() {
	ips := localIPs()
	t.mu.Lock()
	t.ips = ips
	var fresh []*net.UDPConn
	for _, ip := range ips {
		if _, ok := t.udp[ip]; ok {
			continue
		}
		c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.ParseIP(ip), Port: t.port})
		if err != nil {
			log.Printf("turn: can't listen on %s:%d: %v", ip, t.port, err)
			t.udp[ip] = nil
			continue
		}
		log.Printf("turn: call relay on %s:%d", ip, t.port)
		t.udp[ip] = c
		fresh = append(fresh, c)
	}
	t.mu.Unlock()
	for _, c := range fresh {
		go t.serveUDP(c)
	}
}

func (t *Turn) janitor() {
	now := time.Now()
	t.mu.Lock()
	defer t.mu.Unlock()
	for k, a := range t.allocs {
		if now.After(a.expires) {
			a.relay.Close()
			delete(t.allocs, k)
			continue
		}
		for ip, e := range a.perms {
			if now.After(e) {
				delete(a.perms, ip)
			}
		}
		for ch, e := range a.chanExp {
			if now.After(e) {
				delete(a.byAddr, a.chans[ch].String())
				delete(a.chans, ch)
				delete(a.chanExp, ch)
			}
		}
	}
}

func (t *Turn) serveUDP(c *net.UDPConn) {
	local := c.LocalAddr().(*net.UDPAddr)
	buf := make([]byte, 65536)
	for {
		n, from, err := c.ReadFromUDP(buf)
		if err != nil {
			return
		}
		if !turnOK(from.IP.String()) || n < 4 {
			continue
		}
		b := append([]byte(nil), buf[:n]...)
		key := "u|" + from.String() + "|" + local.String()
		send := func(p []byte) { c.WriteToUDP(p, from) }
		t.packet(b, key, from, local, false, send)
	}
}

func (t *Turn) serveTCP() {
	ln, err := net.Listen("tcp", fmt.Sprintf(":%d", t.port))
	if err != nil {
		log.Printf("turn: can't listen on tcp %d: %v", t.port, err)
		return
	}
	for {
		c, err := ln.Accept()
		if err != nil {
			time.Sleep(time.Second)
			continue
		}
		go t.tcpConn(c)
	}
}

func (t *Turn) tcpConn(c net.Conn) {
	if turnTest {
		log.Printf("turn: tcp from %s", c.RemoteAddr())
	}
	defer c.Close()
	from := c.RemoteAddr().(*net.TCPAddr)
	if !turnOK(from.IP.String()) {
		return
	}
	la := c.LocalAddr().(*net.TCPAddr)
	local := &net.UDPAddr{IP: la.IP, Port: la.Port}
	if v4 := local.IP.To4(); v4 != nil {
		local.IP = v4
	}
	fromU := &net.UDPAddr{IP: from.IP, Port: from.Port}
	key := "t|" + from.String()
	var wmu sync.Mutex
	send := func(p []byte) {
		wmu.Lock()
		c.SetWriteDeadline(time.Now().Add(10 * time.Second))
		c.Write(p)
		wmu.Unlock()
	}
	defer func() {
		t.mu.Lock()
		if a := t.allocs[key]; a != nil {
			a.relay.Close()
			delete(t.allocs, key)
		}
		t.mu.Unlock()
	}()
	hdr := make([]byte, 4)
	for {
		c.SetReadDeadline(time.Now().Add(15 * time.Minute))
		if _, err := io.ReadFull(c, hdr); err != nil {
			return
		}
		l := int(binary.BigEndian.Uint16(hdr[2:]))
		var total int
		if hdr[0]&0xC0 == 0x40 {
			total = 4 + (l+3)&^3
		} else if hdr[0]&0xC0 == 0 {
			total = 20 + l
		} else {
			return
		}
		b := make([]byte, total)
		copy(b, hdr)
		if _, err := io.ReadFull(c, b[4:]); err != nil {
			return
		}
		t.packet(b, key, fromU, local, true, send)
	}
}

func (t *Turn) packet(b []byte, key string, from, local *net.UDPAddr, tcp bool, send func([]byte)) {
	if b[0]&0xC0 == 0x40 { // ChannelData from the device
		ch := binary.BigEndian.Uint16(b)
		l := int(binary.BigEndian.Uint16(b[2:]))
		if 4+l > len(b) {
			return
		}
		t.mu.Lock()
		a := t.allocs[key]
		var peer *net.UDPAddr
		if a != nil {
			peer = a.chans[ch]
		}
		t.mu.Unlock()
		if peer != nil {
			a.relay.WriteToUDP(b[4:4+l], peer)
		}
		return
	}
	m, ok := parseStun(b)
	if !ok {
		return
	}
	method := m.typ &^ clsMask
	class := m.typ & clsMask
	if class == clsInd {
		if method == mSend {
			peer := xorAddr(m.get(aPeer), m.tx)
			data := m.get(aData)
			if peer == nil || data == nil {
				return
			}
			t.mu.Lock()
			a := t.allocs[key]
			okp := a != nil && a.perms[peer.IP.String()].After(time.Now())
			t.mu.Unlock()
			if okp {
				a.relay.WriteToUDP(data, peer)
			}
		}
		return
	}
	if class != clsReq {
		return
	}
	if method == mBinding {
		r := newStun(mBinding|clsOK, m.tx)
		r.addXor(aXorMapped, from)
		r.fingerprint()
		send(r.b)
		return
	}
	hkey, code := t.auth(m)
	if code != 0 {
		t.fail(m, code, send)
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	a := t.allocs[key]
	reply := func(r *stunOut) {
		r.integrity(hkey)
		r.fingerprint()
		if a != nil {
			a.lastTx, a.lastResp = m.tx, r.b
		}
		send(r.b)
	}
	errReply := func(code int) {
		r := newStun(method|clsErr, m.tx)
		r.add(aErrorCode, errCode(code))
		r.integrity(hkey)
		send(r.b)
	}
	switch method {
	case mAllocate:
		if a != nil {
			if a.lastTx == m.tx && a.lastResp != nil {
				send(a.lastResp)
			} else {
				errReply(437)
			}
			return
		}
		if tr := m.get(aTransport); len(tr) < 1 || tr[0] != 17 {
			errReply(442)
			return
		}
		relay, err := net.ListenUDP("udp4", &net.UDPAddr{IP: local.IP})
		if err != nil {
			errReply(508)
			return
		}
		a = &turnAlloc{key: key, relay: relay, tcp: tcp, send: send, mapped: from,
			expires: time.Now().Add(lifetime(m)), perms: map[string]time.Time{},
			chans: map[uint16]*net.UDPAddr{}, byAddr: map[string]uint16{}, chanExp: map[uint16]time.Time{}}
		t.allocs[key] = a
		go t.relayLoop(a)
		r := newStun(mAllocate|clsOK, m.tx)
		r.addXor(aRelayed, relay.LocalAddr().(*net.UDPAddr))
		r.add(aLifetime, u32(uint32(time.Until(a.expires)/time.Second)))
		r.addXor(aXorMapped, from)
		reply(r)
	case mRefresh:
		if a == nil {
			errReply(437)
			return
		}
		lt := lifetime(m)
		r := newStun(mRefresh|clsOK, m.tx)
		if lt == 0 {
			a.relay.Close()
			delete(t.allocs, key)
			r.add(aLifetime, u32(0))
			a = nil
		} else {
			a.expires = time.Now().Add(lt)
			r.add(aLifetime, u32(uint32(lt/time.Second)))
		}
		reply(r)
	case mCreatePerm:
		if a == nil {
			errReply(437)
			return
		}
		var peers []*net.UDPAddr
		for _, at := range m.attrs {
			if at.t == aPeer {
				p := xorAddr(at.v, m.tx)
				if p == nil || !turnOK(p.IP.String()) {
					errReply(403)
					return
				}
				peers = append(peers, p)
			}
		}
		if len(peers) == 0 {
			errReply(400)
			return
		}
		for _, p := range peers {
			a.perms[p.IP.String()] = time.Now().Add(5 * time.Minute)
		}
		reply(newStun(mCreatePerm|clsOK, m.tx))
	case mChanBind:
		if a == nil {
			errReply(437)
			return
		}
		cv := m.get(aChannel)
		p := xorAddr(m.get(aPeer), m.tx)
		if len(cv) < 2 || p == nil {
			errReply(400)
			return
		}
		ch := binary.BigEndian.Uint16(cv)
		if ch < 0x4000 || ch > 0x7FFF || !turnOK(p.IP.String()) {
			errReply(400)
			return
		}
		if old, ok := a.chans[ch]; ok && old.String() != p.String() {
			errReply(400)
			return
		}
		if old, ok := a.byAddr[p.String()]; ok && old != ch {
			errReply(400)
			return
		}
		a.chans[ch] = p
		a.byAddr[p.String()] = ch
		a.chanExp[ch] = time.Now().Add(10 * time.Minute)
		a.perms[p.IP.String()] = time.Now().Add(5 * time.Minute)
		reply(newStun(mChanBind|clsOK, m.tx))
	default:
		errReply(400)
	}
}

func (t *Turn) relayLoop(a *turnAlloc) {
	buf := make([]byte, 65536)
	for {
		n, peer, err := a.relay.ReadFromUDP(buf)
		if err != nil {
			return
		}
		t.mu.Lock()
		ok := a.perms[peer.IP.String()].After(time.Now())
		ch, hasCh := a.byAddr[peer.String()]
		t.mu.Unlock()
		if !ok {
			continue
		}
		if hasCh {
			l := 4 + n
			if a.tcp {
				l = 4 + (n+3)&^3
			}
			out := make([]byte, l)
			binary.BigEndian.PutUint16(out, ch)
			binary.BigEndian.PutUint16(out[2:], uint16(n))
			copy(out[4:], buf[:n])
			a.send(out)
			continue
		}
		var tx [12]byte
		rand.Read(tx[:])
		r := newStun(mData|clsInd, tx)
		r.addXor(aPeer, peer)
		r.add(aData, buf[:n])
		a.send(r.b)
	}
}

// auth checks the long-term credentials; it returns the message-integrity key, or an error code.
func (t *Turn) auth(m *stunMsg) ([]byte, int) {
	user := string(m.get(aUsername))
	mi := -1
	for _, a := range m.attrs {
		if a.t == aIntegrity {
			mi = a.off
			break
		}
	}
	if mi < 0 || user == "" {
		return nil, 401
	}
	if string(m.get(aNonce)) != t.nonce {
		return nil, 438
	}
	exp, err := strconv.ParseInt(strings.SplitN(user, ":", 2)[0], 10, 64)
	if err != nil || time.Now().Unix() > exp {
		return nil, 401
	}
	sum := md5.Sum([]byte(user + ":" + t.realm + ":" + t.pass(user)))
	key := sum[:]
	head := append([]byte(nil), m.raw[:mi]...)
	binary.BigEndian.PutUint16(head[2:], uint16(mi-20+24))
	mac := hmac.New(sha1.New, key)
	mac.Write(head)
	var got []byte
	for _, a := range m.attrs {
		if a.t == aIntegrity {
			got = a.v
		}
	}
	if !hmac.Equal(mac.Sum(nil), got) {
		return nil, 401
	}
	return key, 0
}

func (t *Turn) fail(m *stunMsg, code int, send func([]byte)) {
	r := newStun((m.typ&^clsMask)|clsErr, m.tx)
	r.add(aErrorCode, errCode(code))
	r.add(aRealm, []byte(t.realm))
	r.add(aNonce, []byte(t.nonce))
	r.fingerprint()
	send(r.b)
}

func lifetime(m *stunMsg) time.Duration {
	v := m.get(aLifetime)
	if len(v) < 4 {
		return 10 * time.Minute
	}
	s := binary.BigEndian.Uint32(v)
	if s == 0 {
		return 0
	}
	if s > 3600 {
		s = 3600
	}
	return time.Duration(s) * time.Second
}

func u32(v uint32) []byte { b := make([]byte, 4); binary.BigEndian.PutUint32(b, v); return b }

func errCode(code int) []byte {
	reason := map[int]string{400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 437: "Allocation Mismatch",
		438: "Stale Nonce", 442: "Unsupported Transport Protocol", 508: "Insufficient Capacity"}[code]
	b := []byte{0, 0, byte(code / 100), byte(code % 100)}
	return append(b, reason...)
}
