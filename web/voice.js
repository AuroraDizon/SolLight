"use strict";
/* Voice channels: always-open voice rooms you drop in and out of, like Ventrilo or TeamSpeak.
   Each room has the server's list of channels (Admin › Server › Voice channels). Click one to
   join; everyone in it hears everyone else. Push-to-talk is optional (hold the key you pick
   while Sol Light's window is in front). Voice goes straight between devices, end-to-end
   encrypted, through the server's relay only when a firewall is in the way. */

const Voice = (() => {
  const v = {room: null, ch: "", local: null, peers: new Map(), muted: false, deaf: false, ptt: false, pttKey: "", pttDown: false,
    ice: null, iceAt: 0, timer: 0, talking: false, open: false, meter: null};
  const box = () => $("#voiceBox");
  const st = (k, d) => { try { const o = JSON.parse(localStorage.getItem("sl.voice") || "{}"); return k in o ? o[k] : d; } catch { return d; } };
  const setSt = (k, val) => { try { const o = JSON.parse(localStorage.getItem("sl.voice") || "{}"); o[k] = val; localStorage.setItem("sl.voice", JSON.stringify(o)); } catch {} };
  v.ptt = st("ptt", false); v.pttKey = st("pttKey", "Backquote");
  const vols = () => st("vols", {});

  const channels = () => (Server.cfg?.voiceChannels?.length ? Server.cfg.voiceChannels : ["Lobby"]);
  function members(room, ch){
    return Object.entries(room.pres || {}).filter(([c, p]) => p.voice === ch && Date.now() - (p._rx || p.at) < 60000).map(([c, p]) => ({client: c, ...p}));
  }
  async function loadIce(){
    if (v.ice && Date.now() - v.iceAt < 6 * 3600e3) return v.ice;
    try { const j = await (await Net.fetch(Sync.hubURL("/hub/turn"), {timeout: 5000})).json(); v.ice = j.urls?.length ? [{urls: j.urls, username: j.username, credential: j.credential}] : []; }
    catch { v.ice = v.ice || []; }
    v.iceAt = Date.now(); return v.ice;
  }
  function micOn(){ return !v.muted && (!v.ptt || v.pttDown); }
  function applyMic(){ if (v.local) v.local.getAudioTracks().forEach(t => t.enabled = micOn()); broadcast(); }

  async function join(room, ch){
    if (!Server.on("voice")) return toast("Voice channels are switched off on this server.");
    if (v.room === room && v.ch === ch) return;
    if (typeof Media !== "undefined" && Media.active) return toast("Hang up the call first.");
    if (v.room) leave(true);
    if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) return toast("This device can't do voice.");
    try { v.local = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}, video: false}); }
    catch (e){ return toast(e && e.name === "NotAllowedError" ? "The microphone is blocked. Allow it for Sol Light, then try again." : "No microphone was found."); }
    v.room = room; v.ch = ch; applyMic();
    startMeter();
    await loadIce();
    clearInterval(v.timer); v.timer = setInterval(connectAll, 3000);
    tick(); connectAll(); draw();
    chirp(true);
  }
  function leave(quiet){
    if (!v.room) return;
    for (const [c, p] of v.peers){ Sync.signal(v.room, c, {vc: 1, t: "bye"}); try { p.pc.close(); } catch {} p.audio?.remove(); }
    v.peers.clear();
    v.local?.getTracks().forEach(t => t.stop()); v.local = null;
    stopMeter();
    clearInterval(v.timer); v.room = null; v.ch = "";
    tick(); draw();
    if (!quiet) chirp(false);
  }
  function chirp(up){
    try {
      const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
      o.frequency.setValueAtTime(up ? 520 : 780, t); o.frequency.linearRampToValueAtTime(up ? 780 : 520, t + .12);
      g.gain.setValueAtTime(.05, t); g.gain.exponentialRampToValueAtTime(.0001, t + .25);
      o.connect(g).connect(a.destination); o.start(t); o.stop(t + .3); setTimeout(() => a.close(), 500);
    } catch {}
  }
  // a small meter on your own voice, so others see who's talking
  function startMeter(){
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)(), an = ac.createAnalyser(); an.fftSize = 512;
      ac.createMediaStreamSource(v.local).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const t = setInterval(() => {
        an.getByteTimeDomainData(buf); let peak = 0; for (const x of buf) peak = Math.max(peak, Math.abs(x - 128));
        const talking = micOn() && peak > 10;
        if (talking !== v.talking){ v.talking = talking; broadcast(); draw(); }
      }, 150);
      v.meter = {ac, t};
    } catch {}
  }
  function stopMeter(){ if (v.meter){ clearInterval(v.meter.t); try { v.meter.ac.close(); } catch {} v.meter = null; } v.talking = false; }

  function myState(){ return {talk: v.talking, mute: !micOn() && !v.ptt ? true : v.muted, deaf: v.deaf}; }
  function broadcast(){ for (const p of v.peers.values()) try { if (p.dc?.readyState === "open") p.dc.send(JSON.stringify(myState())); } catch {} }

  function peer(c, name){
    let p = v.peers.get(c); if (p) return p;
    const pc = new RTCPeerConnection({iceServers: v.ice || []});
    p = {pc, name, state: {}, pending: [], made: Date.now(), audio: el("audio", {autoplay: true})};
    p.audio.volume = Math.min(1, (vols()[name] ?? 100) / 100);
    p.audio.muted = v.deaf;
    v.peers.set(c, p);
    p.dc = pc.createDataChannel("v", {negotiated: true, id: 0});
    p.dc.onopen = () => broadcast();
    p.dc.onmessage = e => { try { p.state = JSON.parse(e.data) || {}; } catch {} draw(); };
    for (const t of v.local.getAudioTracks()) pc.addTrack(t, v.local);
    pc.ontrack = e => { p.audio.srcObject = e.streams[0] || new MediaStream([e.track]); p.audio.play?.().catch(() => {}); };
    pc.onicecandidate = e => { if (e.candidate) Sync.signal(v.room, c, {vc: 1, t: "ice", cand: e.candidate.toJSON(), ch: v.ch}); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed" || pc.connectionState === "closed") drop(c); draw(); };
    $("#voiceAudio")?.append(p.audio);
    return p;
  }
  function drop(c){ const p = v.peers.get(c); if (!p) return; try { p.pc.close(); } catch {} p.audio?.remove(); v.peers.delete(c); draw(); }

  async function connectAll(){
    if (!v.room) return;
    const here = members(v.room, v.ch).filter(m => m.client !== Device.client);
    const ids = new Set(here.map(m => m.client));
    for (const c of [...v.peers.keys()]) if (!ids.has(c)) drop(c);
    for (const m of here){
      const p = v.peers.get(m.client);
      if (p && (p.pc.connectionState === "connected" || Date.now() - p.made < 15000)) continue;
      if (p) drop(m.client);
      if (Device.client < m.client){ // one side offers, so the two don't cross
        const np = peer(m.client, m.name);
        const offer = await np.pc.createOffer(); await np.pc.setLocalDescription(offer);
        Sync.signal(v.room, m.client, {vc: 1, t: "offer", sdp: np.pc.localDescription.sdp, ch: v.ch, name: Me.name});
      }
    }
    draw();
  }
  async function onSignal(room, from, m){
    if (!v.room || room !== v.room) return;
    if (m.t === "bye"){ drop(from); return; }
    if (m.ch !== v.ch) return;
    try {
      if (m.t === "offer"){
        if (v.peers.has(from)) drop(from);
        const p = peer(from, m.name || "Someone");
        await p.pc.setRemoteDescription({type: "offer", sdp: m.sdp});
        const ans = await p.pc.createAnswer(); await p.pc.setLocalDescription(ans);
        Sync.signal(room, from, {vc: 1, t: "answer", sdp: p.pc.localDescription.sdp, ch: v.ch});
        for (const c of p.pending) await p.pc.addIceCandidate(c).catch(() => {}); p.pending = [];
      } else if (m.t === "answer"){
        const p = v.peers.get(from); if (!p) return;
        await p.pc.setRemoteDescription({type: "answer", sdp: m.sdp});
        for (const c of p.pending) await p.pc.addIceCandidate(c).catch(() => {}); p.pending = [];
      } else if (m.t === "ice"){
        const p = v.peers.get(from); if (!p) return;
        if (p.pc.remoteDescription) await p.pc.addIceCandidate(m.cand).catch(() => {}); else p.pending.push(m.cand);
      }
    } catch (e){ console.warn("voice", e); }
  }

  /* the panel */
  function draw(){
    const b = box(); if (!b) return;
    $("#voiceBtn")?.classList.toggle("on", !!v.room);
    if (!v.open){ b.hidden = true; return; }
    const r = R(); if (!r){ b.hidden = true; return; }
    b.hidden = false;
    const audio = $("#voiceAudio") || el("div", {id: "voiceAudio", hidden: true});
    const chans = channels().map(ch => {
      const ms = members(r, ch), mine = v.room === r && v.ch === ch;
      const people = ms.map(m => {
        const p = v.peers.get(m.client), s = m.client === Device.client ? myState() : (p?.state || {});
        const talking = m.client === Device.client ? v.talking : s.talk;
        return el("div", {class: "vc-person" + (talking ? " talking" : "") + (s.mute ? " muted" : "")},
          avatarEl(r.get("u:" + m.pid) || {name: m.name}, {size: "sm"}), el("span", {}, m.client === Device.client ? m.name + " (you)" : m.name),
          s.mute ? el("small", {}, "muted") : null, s.deaf ? el("small", {}, "can't hear") : null,
          m.client !== Device.client && mine ? el("input", {type: "range", min: 0, max: 100, value: vols()[m.name] ?? 100, title: "Volume", class: "vc-vol",
            oninput: e => { const o = vols(); o[m.name] = +e.target.value; setSt("vols", o); if (p) p.audio.volume = o[m.name] / 100; }}) : null);
      });
      return el("div", {class: "vc-chan" + (mine ? " here" : "")},
        el("button", {class: "btn vc-name", onclick: () => mine ? null : join(r, ch)}, icon("headset"), ch, ms.length ? el("b", {}, String(ms.length)) : null),
        ...people);
    });
    const ctl = v.room ? el("div", {class: "vc-ctl"},
      el("span", {class: "note", style: "margin:0"}, v.room === r ? "In " + v.ch : `In ${v.ch} (${v.room.title})`),
      el("button", {class: "btn" + (v.muted ? " sharing" : ""), onclick: () => { v.muted = !v.muted; applyMic(); draw(); }}, v.muted ? "Unmute" : "Mute"),
      el("button", {class: "btn" + (v.deaf ? " sharing" : ""), onclick: () => { v.deaf = !v.deaf; for (const p of v.peers.values()) p.audio.muted = v.deaf; broadcast(); draw(); }}, v.deaf ? "Hear again" : "Deafen"),
      el("button", {class: "btn danger", onclick: () => leave()}, "Leave")) : el("p", {class: "note", style: "margin:4px 0"}, "Click a channel to join it.");
    const pttRow = el("div", {class: "vc-ptt"},
      el("label", {class: "chk", style: "margin:0"}, el("input", {type: "checkbox", checked: v.ptt, onchange: e => { v.ptt = e.target.checked; setSt("ptt", v.ptt); applyMic(); draw(); }}), el("span", {}, "Push to talk")),
      v.ptt ? el("button", {class: "btn", onclick: e => { const bt = e.currentTarget; bt.textContent = "Press a key…"; const once = ev => { ev.preventDefault(); v.pttKey = ev.code; setSt("pttKey", ev.code); removeEventListener("keydown", once, true); draw(); }; addEventListener("keydown", once, true); }}, "Key: " + keyName(v.pttKey)) : null,
      v.ptt ? el("button", {class: "btn", onpointerdown: () => { v.pttDown = true; applyMic(); }, onpointerup: () => { v.pttDown = false; applyMic(); }, onpointerleave: () => { if (v.pttDown){ v.pttDown = false; applyMic(); } }}, "Hold to talk") : null);
    b.replaceChildren(el("div", {class: "vc-head"}, el("b", {}, "Voice"), el("button", {class: "btn icon", "aria-label": "Close", onclick: () => { v.open = false; draw(); }}, icon("x"))),
      ...chans, ctl, pttRow, audio);
  }
  const keyName = c => (c || "").replace(/^Key/, "").replace(/^Digit/, "").replace("Backquote", "`").replace("Space", "Space bar") || "none";
  const typingIn = e => /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable;
  addEventListener("keydown", e => { if (v.room && v.ptt && e.code === v.pttKey && !e.repeat && !typingIn(e)){ v.pttDown = true; applyMic(); } });
  addEventListener("keyup", e => { if (v.room && v.ptt && e.code === v.pttKey){ v.pttDown = false; applyMic(); } });
  addEventListener("blur", () => { if (v.pttDown){ v.pttDown = false; applyMic(); } });
  addEventListener("beforeunload", () => leave(true));

  return {
    init(){ $("#voiceBtn").onclick = () => { v.open = !v.open; draw(); }; },
    presence(room){ return v.room === room ? {voice: v.ch} : {}; },
    onSignal, synced: draw, leave,
    get active(){ return !!v.room; },
  };
})();
