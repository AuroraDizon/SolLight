"use strict";
/* Camera: photos, short video messages, and video calls.
   Calls go straight between your devices (WebRTC, encrypted end to end by the browser
   engine itself). The hub only passes along the sealed "how to reach me" notes that set a
   call up, and it can't read those either. */
const Media = (() => {
  const md = () => navigator.mediaDevices;
  const supported = () => !!(md() && md().getUserMedia);
  const stop = s => s && s.getTracks().forEach(t => t.stop());
  let camStream = null, facing = "user";
  /* the front or back camera. Phones need "exact" to really switch (otherwise some keep the same
     camera), and can't open both at once, so the old one must be stopped first. */
  async function facingStream(want, withAudio){
    const size = {width: {ideal: 1280}, height: {ideal: 720}};
    try { return await md().getUserMedia({video: {facingMode: {exact: want}, ...size}, audio: !!withAudio}); }
    catch (e){ if (e && e.name === "NotAllowedError") throw e; }
    return md().getUserMedia({video: {facingMode: want, ...size}, audio: !!withAudio});
  }
  // more than one camera on this device (a phone or tablet): show the Flip button
  let manyCams = false;
  const countCams = () => md()?.enumerateDevices?.().then(ds => { manyCams = ds.filter(d => d.kind === "videoinput").length > 1; }).catch(() => {});

  async function openCam(withAudio){
    stop(camStream);
    camStream = await facingStream(facing, withAudio);
    return camStream;
  }
  function camErr(e){
    const n = e && e.name;
    if (n === "NotAllowedError") return "The camera is blocked. Allow camera (and microphone) access for Sol Light, then try again.";
    if (n === "NotFoundError" || n === "OverconstrainedError") return "No camera was found on this device.";
    if (n === "NotReadableError") return "The camera is busy in another app.";
    return "The camera couldn't start" + (e && e.message ? ": " + e.message : ".");
  }
  function pickRecorderType(){
    for (const t of ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]) if (window.MediaRecorder && MediaRecorder.isTypeSupported(t)) return t;
    return "";
  }

  /* the camera window: mode "photo", "video" or "both" */
  function camera({mode = "both", onFile}){
    if (!supported()) return toast("This device doesn't offer a camera to Sol Light.");
    let tab = mode === "video" ? "video" : "photo", shot = null, clip = null, rec = null, chunks = [];
    const stage = el("div", {class: "cam-stage"}), vid = el("video", {autoplay: true, playsinline: true, class: facing === "user" ? "mirror" : ""});
    vid.muted = true;
    const bar = el("div", {class: "setrow", style: "justify-content:center;margin-top:12px"});
    const seg = el("div", {class: "seg", style: "padding:0 0 10px;justify-content:center"});
    const cleanup = () => { stop(camStream); camStream = null; if (rec && rec.state !== "inactive") try { rec.stop(); } catch {} };
    const body = modal("Camera", (b, box) => { box.style.width = "min(720px,100%)"; b.append(seg, stage, bar); });
    S.onModalClose = cleanup;
    async function live(){
      shot = null; clip = null;
      stage.replaceChildren(vid);
      try { vid.srcObject = await openCam(tab === "video"); vid.className = facing === "user" ? "mirror" : ""; await vid.play().catch(() => {}); }
      catch (e){ stage.replaceChildren(el("p", {class: "muted", style: "padding:30px;text-align:center"}, camErr(e))); }
      drawCam();
    }
    function drawCam(){
      if (mode === "both") seg.replaceChildren(
        el("button", {class: "btn", "aria-pressed": tab === "photo", onclick: () => { if (rec) return; tab = "photo"; live(); }}, icon("camera"), "Photo"),
        el("button", {class: "btn", "aria-pressed": tab === "video", onclick: () => { if (rec) return; tab = "video"; live(); }}, icon("video"), "Video message"));
      const flip = el("button", {class: "btn", title: "Switch camera", onclick: () => { facing = facing === "user" ? "environment" : "user"; live(); }}, "⟲ Flip");
      if (shot || clip){
        bar.replaceChildren(el("button", {class: "btn", onclick: live}, "Retake"),
          el("button", {class: "btn primary", onclick: () => { const f = shot || clip; cleanup(); S.onModalClose = null; closeModal(); onFile(f); }}, icon("send"), shot ? "Use this photo" : "Send this video"));
      } else if (tab === "photo"){
        bar.replaceChildren(flip, el("button", {class: "btn primary", onclick: snap}, icon("camera"), "Take photo"));
      } else if (!rec){
        bar.replaceChildren(flip, el("button", {class: "btn primary", onclick: startRec}, el("span", {style: "color:#e8404f"}, "●"), "Record"));
      } else {
        bar.replaceChildren(el("button", {class: "btn end", onclick: () => rec.stop()}, "■ Stop"));
      }
    }
    function snap(){
      if (!vid.videoWidth) return;
      const c = document.createElement("canvas"); c.width = vid.videoWidth; c.height = vid.videoHeight;
      const g = c.getContext("2d"); if (facing === "user"){ g.translate(c.width, 0); g.scale(-1, 1); } g.drawImage(vid, 0, 0);
      c.toBlob(b => {
        shot = new File([b], `Photo ${new Date().toLocaleString().replace(/[/:,]/g, "-")}.jpg`, {type: "image/jpeg"});
        stop(camStream); stage.replaceChildren(el("img", {src: URL.createObjectURL(b), alt: "Your photo"})); drawCam();
      }, "image/jpeg", .9);
    }
    function startRec(){
      if (!camStream) return;
      const type = pickRecorderType();
      try { rec = new MediaRecorder(camStream, type ? {mimeType: type, videoBitsPerSecond: 1500000} : undefined); }
      catch (e){ toast("Recording isn't available on this device."); return; }
      chunks = [];
      rec.ondataavailable = e => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        const t = (rec.mimeType || type || "video/webm").split(";")[0], ext = t.includes("mp4") ? "mp4" : "webm";
        clip = new File(chunks, `Video ${new Date().toLocaleString().replace(/[/:,]/g, "-")}.${ext}`, {type: t});
        rec = null; stop(camStream);
        stage.replaceChildren(el("video", {controls: true, playsinline: true, src: URL.createObjectURL(clip)})); drawCam();
      };
      rec.start(1000);
      stage.append(el("div", {class: "rec-dot"}, el("i"), "Recording"));
      setTimeout(() => { if (rec && rec.state === "recording") rec.stop(); }, 180000);
      drawCam();
    }
    live();
    return body;
  }

  /* ================================================ video calls
     Each connection carries four fixed slots: your voice, your camera, your screen and your
     screen's sound. Sharing a screen only swaps what's in a slot, so nothing has to be set up
     again. A tiny side channel tells the others when you mute, turn the camera off or share.
     Devices try to reach each other directly first; when a firewall or VPN is in the way,
     they bounce the (still end-to-end encrypted) call off the hub's relay instead. */
  const KINDS = ["audio", "video", "video", "audio"];
  const call = {room: null, local: null, screen: null, peers: new Map(), mic: true, cam: true, mini: false, since: 0, watch: 0, ice: null, iceAt: 0, fails: new Map(), big: null, left: new Map(), theater: false, seenShare: new Set()};
  const tiles = new Map();
  let ringing = null, ringTimer = null;
  const ringDismissed = new Set();
  const relayOnly = () => { try { return localStorage.getItem("sl.relayOnly") === "1"; } catch { return false; } };
  const canShare = () => !!(md() && md().getDisplayMedia) && !Net.native();

  function inCall(room){ return Object.entries(room.pres).filter(([c, p]) => p.call && Date.now() - p.at < 60000).map(([c, p]) => ({client: c, ...p})); }

  async function loadIce(force){
    if (!force && call.ice && Date.now() - call.iceAt < 6 * 3600e3) return call.ice;
    try {
      const r = await Net.fetch(Sync.hubURL("/hub/turn"), {timeout: 5000});
      const j = await r.json();
      call.ice = j.urls && j.urls.length ? [{urls: j.urls, username: j.username, credential: j.credential}] : [];
    } catch { call.ice = call.ice || []; }
    call.iceAt = Date.now();
    return call.ice;
  }
  function slotTrack(i){
    const L = call.local, Sc = call.screen;
    if (i === 0) return L && L.getAudioTracks()[0] || null;
    if (i === 1) return L && L.getVideoTracks()[0] || null;
    if (i === 2) return Sc && Sc.getVideoTracks()[0] || null;
    return Sc && Sc.getAudioTracks()[0] || null;
  }
  /* in a call: swap between the front and back camera, without leaving */
  async function flipCam(){
    const old = call.local && call.local.getVideoTracks()[0]; if (!old) return;
    const was = call.facing || "user", want = was === "environment" ? "user" : "environment";
    old.stop();
    let nt = null, now = want;
    try { nt = (await facingStream(want)).getVideoTracks()[0]; }
    catch {
      now = was;
      try { nt = (await facingStream(was)).getVideoTracks()[0]; toast("Couldn't switch to the other camera."); }
      catch { toast("The camera stopped working; the others can still hear you."); }
    }
    call.local.removeTrack(old);
    if (nt){ nt.enabled = call.cam; call.local.addTrack(nt); call.facing = nt.getSettings?.().facingMode || now; }
    const me = tiles.get("me"); if (me){ me.v.srcObject = call.local; me.v.play().catch(() => {}); }
    for (const p of call.peers.values()){ const t = p.pc.getTransceivers()[1]; if (t) t.sender.replaceTrack(nt).catch(() => {}); }
    broadcast(); draw();
  }
  /* coming back (a picture chooser or another app was open): a phone may have stopped the camera
     and paused the pictures while the page was out of sight. Start the camera again if it ended,
     and set every picture playing. */
  async function revive(){
    if (!call.room || document.hidden) return;
    const old = call.local && call.local.getVideoTracks()[0];
    if (call.cam && call.local && (!old || old.readyState === "ended")){
      let nt = null;
      try { nt = (await facingStream(call.facing || "user")).getVideoTracks()[0]; } catch {}
      if (nt){
        if (old) call.local.removeTrack(old);
        call.local.addTrack(nt);
        for (const p of call.peers.values()){ const t = p.pc.getTransceivers()[1]; if (t) t.sender.replaceTrack(nt).catch(() => {}); }
        const me = tiles.get("me"); if (me) me.v.srcObject = call.local;
        broadcast(); draw();
      }
    }
    for (const t of tiles.values()) if (t.v && t.v.paused && t.v.srcObject) t.v.play().catch(() => {});
  }
  document.addEventListener("visibilitychange", () => setTimeout(revive, 300));
  addEventListener("focus", () => setTimeout(revive, 300));
  function myState(){ return {mic: call.mic && !!slotTrack(0), cam: call.cam && !!slotTrack(1), screen: !!call.screen}; }
  function sendState(p){ try { if (p.dc && p.dc.readyState === "open") p.dc.send(JSON.stringify(myState())); } catch {} }
  function broadcast(){ for (const p of call.peers.values()) sendState(p); }

  async function start(room){
    if (call.room){ if (call.room === room){ call.mini = false; draw(); return; } return toast("You're already in a call in " + call.room.title + "."); }
    if (!window.RTCPeerConnection) return toast("This device can't make calls.");
    call.local = null;
    if (supported()){
      try { call.local = await md().getUserMedia({audio: {echoCancellation: true, noiseSuppression: true}, video: {width: {ideal: 1280}, height: {ideal: 720}, facingMode: "user"}}); }
      catch (e){
        try { call.local = await md().getUserMedia({audio: {echoCancellation: true, noiseSuppression: true}, video: false}); toast("No camera; joining with your voice only."); }
        catch (e2){
          if (e && e.name === "NotAllowedError") return toast(camErr(e));
          toast("No camera or microphone found; you can still see and hear the others.");
        }
      }
    }
    if (!call.local) call.local = new MediaStream();
    call.room = room; call.facing = "user"; countCams(); call.mic = true; call.cam = !!call.local.getVideoTracks().length; call.mini = false; call.since = Date.now(); call.fails.clear(); call.big = null;
    stopRing();
    draw();
    await loadIce(true);
    if (call.room !== room) return;
    clearInterval(call.watch); call.watch = setInterval(() => { if (call.room) connectAll(); }, 4000);
    presenceNow(); connectAll();
  }
  function presenceNow(){ tick(); }
  function hangup(){
    if (!call.room) return;
    const room = call.room;
    for (const [c, p] of call.peers){ Sync.signal(room, c, {t: "bye"}); p.pc.close(); }
    call.peers.clear(); stop(call.local); stop(call.screen); call.local = null; call.screen = null; call.room = null; clearInterval(call.watch); tiles.clear();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    call.theater = false; call.seenShare.clear(); ui = null;
    if (pip) try { pip.close(); } catch {}
    callBox.hidden = true; callBox.replaceChildren();
    presenceNow();
  }
  function peer(c, name, offerer){
    let p = call.peers.get(c);
    if (p) return p;
    const pc = new RTCPeerConnection({iceServers: call.ice || [], iceTransportPolicy: relayOnly() ? "relay" : "all"});
    p = {pc, name, pending: [], cam: new MediaStream(), scr: new MediaStream(), made: Date.now(), state: {}, relay: false, dc: null};
    call.peers.set(c, p);
    p.dc = pc.createDataChannel("hl", {negotiated: true, id: 0});
    p.dc.onopen = () => sendState(p);
    p.dc.onmessage = e => { try { p.state = JSON.parse(e.data) || {}; } catch {} draw(); };
    if (offerer) for (let i = 0; i < 4; i++) pc.addTransceiver(slotTrack(i) || KINDS[i], {direction: "sendrecv"});
    pc.onicecandidate = e => { if (e.candidate && call.room) Sync.signal(call.room, c, {t: "ice", c: e.candidate.toJSON()}); };
    pc.ontrack = e => {
      const i = pc.getTransceivers().indexOf(e.transceiver);
      const s = i >= 2 ? p.scr : p.cam;
      if (!s.getTracks().includes(e.track)) s.addTrack(e.track);
      draw();
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === "connected"){ call.fails.delete(c); tune(p); pathOf(p); sendState(p); }
      if (st === "failed" || st === "closed"){ if (st === "failed") call.fails.set(c, (call.fails.get(c) || 0) + 1); drop(c); setTimeout(connectAll, 500); }
      draw();
    };
    return p;
  }
  async function tune(p){
    try {
      const s = p.pc.getTransceivers()[2] && p.pc.getTransceivers()[2].sender;
      if (!s) return;
      const prm = s.getParameters();
      if (prm.encodings && prm.encodings.length){ prm.encodings[0].maxBitrate = 6000000; await s.setParameters(prm); }
    } catch {}
  }
  /* is this connection direct, or bouncing off the relay? */
  async function pathOf(p){
    try {
      const st = await p.pc.getStats();
      let pair = null;
      st.forEach(r => { if (r.type === "transport" && r.selectedCandidatePairId) pair = st.get(r.selectedCandidatePairId); });
      if (!pair) st.forEach(r => { if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r; });
      if (!pair) return;
      const l = st.get(pair.localCandidateId), r = st.get(pair.remoteCandidateId);
      const relay = (l && l.candidateType === "relay") || (r && r.candidateType === "relay");
      if (relay !== p.relay){ p.relay = relay; draw(); }
    } catch {}
  }
  function drop(c){ const p = call.peers.get(c); if (!p) return; try { p.pc.close(); } catch {} call.peers.delete(c); draw(); }
  async function connectAll(){
    if (!call.room) return;
    if (Date.now() - call.iceAt > 6 * 3600e3) await loadIce(true);
    // someone who just said goodbye isn't called back until their presence catches up (unless they rejoin)
    const gone = x => { const t = call.left.get(x.client); return t && Date.now() - t < 20000 && (x.callSince || 0) < t; };
    const here = inCall(call.room).filter(x => x.client !== Device.client && !gone(x));
    for (const x of here){
      if (call.peers.has(x.client)) continue;
      if (Device.client < x.client){ // the lower id makes the offer, so two people never both do
        const p = peer(x.client, x.name, true);
        try {
          const offer = await p.pc.createOffer(); await p.pc.setLocalDescription(offer);
          Sync.signal(call.room, x.client, {t: "offer", sdp: p.pc.localDescription.toJSON(), name: Me.name});
        } catch (e){ console.warn("call offer", e); drop(x.client); }
      }
    }
    for (const [c, p] of call.peers){
      const age = Date.now() - p.made, st = p.pc.connectionState;
      if (st === "connected") pathOf(p);
      if (!here.some(x => x.client === c) && age > 20000) drop(c);
      // a connection that hasn't come up gets a fresh try
      else if ((st === "new" || st === "connecting" || st === "disconnected") && age > (Device.client < c ? 20000 : 30000)){
        call.fails.set(c, (call.fails.get(c) || 0) + 1);
        drop(c); if (Device.client < c) setTimeout(connectAll, 300);
      }
    }
    draw();
  }
  async function onSignal(room, from, m){
    if (m.t === "bye"){ if (call.room === room){ call.left.set(from, Date.now()); drop(from); } return; }
    if (m.t === "offer") call.left.delete(from);
    if (call.room !== room) return;
    let p = call.peers.get(from);
    try {
      if (m.t === "offer"){
        if (p && p.pc.remoteDescription){ drop(from); p = null; } // they started over
        if (!p) p = peer(from, m.name, false);
        if (m.name) p.name = m.name;
        await p.pc.setRemoteDescription(m.sdp);
        const ts = p.pc.getTransceivers();
        for (let i = 0; i < ts.length && i < 4; i++){ ts[i].direction = "sendrecv"; await ts[i].sender.replaceTrack(slotTrack(i)); }
        const ans = await p.pc.createAnswer(); await p.pc.setLocalDescription(ans);
        Sync.signal(room, from, {t: "answer", sdp: p.pc.localDescription.toJSON()});
        for (const c of p.pending.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      } else if (m.t === "answer" && p){
        if (p.pc.signalingState !== "have-local-offer") return;
        await p.pc.setRemoteDescription(m.sdp);
        for (const c of p.pending.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      } else if (m.t === "ice"){
        if (p && p.pc.remoteDescription) await p.pc.addIceCandidate(m.c).catch(() => {});
        else if (p) p.pending.push(m.c);
        else if (Device.client > from){ p = peer(from, "", false); p.pending.push(m.c); }
      }
    } catch (e){ console.warn("call signal", e); }
  }

  /* screen sharing (Windows and desktop browsers) */
  async function shareScreen(){
    if (call.screen) return stopScreen();
    let s;
    try {
      s = await md().getDisplayMedia({
        video: {frameRate: {ideal: 30}, width: {ideal: 1920}, height: {ideal: 1080}},
        audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true, suppressLocalAudioPlayback: false},
        systemAudio: "include", windowAudio: "window", selfBrowserSurface: "exclude", surfaceSwitching: "include"});
    } catch (e){
      if (e && e.name === "NotAllowedError") return; // they pressed Cancel
      return toast("Screen sharing couldn't start" + (e && e.message ? ": " + e.message : "."));
    }
    if (!call.room){ stop(s); return; }
    call.screen = s;
    const v = s.getVideoTracks()[0];
    if (v){ try { v.contentHint = "motion"; } catch {} v.onended = () => { if (call.screen === s) stopScreen(); }; }
    if (!s.getAudioTracks().length) toast("Sharing without sound. For sound, share your entire screen and tick “Share system audio”.");
    for (const p of call.peers.values()) swapScreen(p);
    broadcast(); draw();
  }
  function stopScreen(){
    const s = call.screen; call.screen = null; stop(s);
    for (const p of call.peers.values()) swapScreen(p);
    broadcast(); draw();
  }
  function swapScreen(p){
    const ts = p.pc.getTransceivers();
    if (ts[2]) ts[2].sender.replaceTrack(slotTrack(2)).catch(() => {});
    if (ts[3]) ts[3].sender.replaceTrack(slotTrack(3)).catch(() => {});
    tune(p);
  }

  /* video tiles are kept between redraws (and never taken out of the page) so the picture never
     blinks and a popped-out screen keeps playing */
  const canPip = () => !!document.pictureInPictureEnabled;
  function tile(key, stream, opts){
    let t = tiles.get(key);
    if (!t || t.stream !== stream){
      const v = el("video", {autoplay: true, playsinline: true}); v.srcObject = stream; if (opts.muted) v.muted = true;
      v.play().catch(() => {});
      v.addEventListener("resize", () => draw()); // first frame arrived: take down "Connecting…"
      t = {stream, v, wait: el("div", {class: "wait"}), nm: el("span", {class: "nm"}), tag: el("span", {class: "tag"}), node: null};
      t.node = el("div", {class: "call-tile" + (opts.cls ? " " + opts.cls : "")}, v, t.wait, t.nm, t.tag);
      if (opts.screen){
        t.node.title = "Double-click for full screen";
        t.node.ondblclick = () => fullscreen(t.node);
        const tools = el("div", {class: "tile-tools"});
        if (canPip() && !opts.muted) tools.append(el("button", {class: "btn icon", title: "Pop out into its own window", "aria-label": "Pop out into its own window", onclick: e => { e.stopPropagation(); popOut(t); }}, icon("pip")));
        tools.append(el("button", {class: "btn icon", title: "Full screen", "aria-label": "Full screen", onclick: e => { e.stopPropagation(); fullscreen(t.node); }}, "⛶"));
        t.node.append(tools);
        v.addEventListener("enterpictureinpicture", () => draw());
        v.addEventListener("leavepictureinpicture", () => draw());
      }
      tiles.set(key, t);
    }
    if (key === "me") t.node.classList.toggle("back", call.facing === "environment"); // the back camera isn't mirrored
    const inPip = document.pictureInPictureElement === t.v;
    const wait = inPip ? "Playing in its own window" : opts.wait;
    t.wait.hidden = !wait;
    t.wait.textContent = wait || "";
    t.nm.textContent = opts.name;
    t.tag.textContent = opts.tag || ""; t.tag.hidden = !opts.tag;
    if (t.v.paused) t.v.play().catch(() => {});
    return t.node;
  }
  async function popOut(t){
    try {
      if (document.pictureInPictureElement === t.v){ await document.exitPictureInPicture(); return; }
      await t.v.requestPictureInPicture();
      call.theater = false; call.mini = true; draw(); // give the window back to the chat
    } catch (e){ toast("Couldn't pop it out" + (e && e.message ? ": " + e.message : ".")); }
  }
  function fullscreen(node){
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (node.requestFullscreen) node.requestFullscreen().catch(() => {});
  }
  // a picture is showing if the track is live and either unmuted or the player is actually drawing frames
  const liveVideo = (s, key) => { const t = key && tiles.get(key); if (t && t.stream === s && t.v.videoWidth > 0 && !t.v.paused && s.getVideoTracks().some(x => x.readyState === "live")) return true; return s.getVideoTracks().some(x => x.readyState === "live" && !x.muted); };
  function peerName(c, p){ return p.name || (call.room.pres[c] || {}).name || "…"; }
  // put these nodes in this order, moving only the ones that are out of place
  function setKids(parent, kids){
    kids = kids.filter(Boolean);
    kids.forEach((k, i) => { if (parent.children[i] !== k) parent.insertBefore(k, parent.children[i] || null); });
    while (parent.children.length > kids.length) parent.lastElementChild.remove();
  }
  let ui = null, wakeTimer = 0;
  function frame(box){
    if (ui && ui.box === box && box.contains(ui.stage)) return ui;
    ui = {box, head: el("div", {class: "call-head"}), stage: el("div", {class: "call-stage"}), grid: el("div", {class: "call-grid"}), help: el("p", {class: "call-help"}), bar: el("div", {class: "call-bar"})};
    box.replaceChildren(ui.head, ui.stage, ui.grid, ui.help, ui.bar);
    box.onmousemove = () => { box.classList.add("awake"); clearTimeout(wakeTimer); wakeTimer = setTimeout(() => box.classList.remove("awake"), 2500); };
    return ui;
  }
  addEventListener("keydown", e => { if (e.key === "Escape" && call.theater && !document.fullscreenElement){ call.theater = false; draw(); } });
  /* the whole call in its own small window that stays on top (Edge and Chrome on the PC) */
  const callBox = document.getElementById("callBox");
  let pip = null;
  const canPopCall = () => !!window.documentPictureInPicture && !Net.native();
  async function popCall(){
    if (pip){ pip.close(); return; }
    let w;
    try { w = await documentPictureInPicture.requestWindow({width: Math.min(640, screen.availWidth / 2 | 0), height: 420}); }
    catch (e){ return toast("Couldn't open the call in its own window" + (e && e.message ? ": " + e.message : ".")); }
    pip = w;
    const d = w.document;
    for (const n of document.querySelectorAll('link[rel="stylesheet"], style')){
      const c = n.cloneNode(true); if (n.href) c.href = n.href; d.head.append(c);
    }
    d.title = "Call · " + (call.room ? call.room.title : "Sol Light");
    d.documentElement.setAttribute("style", document.documentElement.getAttribute("style") || "");
    d.documentElement.className = document.documentElement.className;
    d.body.className = document.body.className + " pip-call";
    const sprite = document.querySelector('body > svg[width="0"]'); if (sprite) d.body.append(sprite.cloneNode(true));
    call.mini = false; call.theater = false;
    d.body.append(callBox);
    w.addEventListener("keydown", e => { if (e.key === "Escape" && call.theater){ call.theater = false; draw(); } });
    w.addEventListener("pagehide", () => { pip = null; document.body.append(callBox); draw(); });
    draw();
  }
  function draw(){
    const box = callBox;
    if (!call.room){ box.hidden = true; return; }
    const others = [...call.peers.entries()];
    for (const k of [...tiles.keys()]){ const c = k.split(":")[0]; if (c !== "me" && !call.peers.has(c)) tiles.delete(k); }
    if (!call.screen) tiles.delete("me:scr");

    const screens = [], cams = [], sharing = [];
    for (const [c, p] of others){
      const st = p.pc.connectionState, fails = call.fails.get(c) || 0;
      let wait = "";
      if (st !== "connected") wait = fails >= 2 ? "Still can't reach " + peerName(c, p) + ". Retrying…" : "Connecting…";
      else if (p.state.cam === false || !liveVideo(p.cam, c)) wait = p.cam.getTracks().length ? (p.state.cam === false ? "Camera off" : "Voice only") : "Connecting…";
      cams.push(tile(c, p.cam, {name: peerName(c, p) + (p.state.mic === false ? " · muted" : ""), wait, tag: st === "connected" && p.relay ? "via server" : ""}));
      if (st === "connected" && p.state.screen){
        sharing.push(c);
        screens.push(tile(c + ":scr", p.scr, {name: peerName(c, p) + "'s screen", cls: "screen", screen: true, wait: liveVideo(p.scr, c + ":scr") ? "" : "Starting their screen…"}));
      }
    }
    // when someone starts sharing, their screen fills the window (once; you can step out of it)
    for (const c of sharing) if (!call.seenShare.has(c)){ call.seenShare.add(c); if (!document.pictureInPictureElement){ call.theater = true; call.mini = false; } }
    for (const c of [...call.seenShare]) if (!sharing.includes(c)) call.seenShare.delete(c);
    if (!screens.length) call.theater = false;

    if (call.local) cams.push(tile("me", call.local, {name: "You" + (call.mic ? "" : " · muted"), cls: "me", muted: true, wait: call.cam && call.local.getVideoTracks().length ? "" : (call.local.getVideoTracks().length ? "Camera off" : "No camera")}));
    if (call.screen) cams.push(tile("me:scr", call.screen, {name: "Your screen", cls: "screen mine", muted: true, screen: true}));
    if (!others.length){ const f0 = frame(box); f0.waitTile = f0.waitTile || el("div", {class: "call-tile"}, el("div", {class: "wait"}, "Waiting for someone to join…")); cams.unshift(f0.waitTile); }
    const trouble = others.some(([c, p]) => p.pc.connectionState !== "connected" && (call.fails.get(c) || 0) >= 2);

    box.hidden = false;
    box.className = "glass" + (pip ? " popped" : "") + (call.mini ? " mini" : "") + (screens.length ? " has-screen" : "") + (call.theater ? " theater" : "");
    const f = frame(box);
    const btn = (label, ic, on, fn) => el("button", {class: "btn" + (on ? "" : " off"), onclick: fn, title: label}, typeof ic === "string" ? icon(ic) : ic, el("span", {class: "wide"}, label));
    f.head.replaceChildren(...[icon("video"), el("span", {}, "Call · " + call.room.title),
      canPopCall() ? el("button", {class: "btn icon", title: pip ? "Put the call back in Sol Light" : "Pop the call out into its own window", "aria-label": pip ? "Put the call back" : "Pop the call out", onclick: popCall}, icon("pip")) : null,
      pip ? null : el("button", {class: "btn icon", title: call.mini ? "Make bigger" : "Make smaller", "aria-label": "Resize call", onclick: () => { call.mini = !call.mini; if (call.mini) call.theater = false; draw(); }}, call.mini ? "⤢" : "–")].filter(Boolean));
    f.stage.hidden = !screens.length;
    setKids(f.stage, screens);
    f.grid.className = "call-grid" + (screens.length ? " strip" : "");
    setKids(f.grid, cams);
    f.help.hidden = !trouble;
    f.help.textContent = "A VPN's kill switch or a firewall may be blocking the call. Sol Light keeps trying, through the server too.";
    f.bar.replaceChildren(...[
      slotTrack(0) ? btn(call.mic ? "Mute" : "Unmute", "mic", call.mic, () => { call.mic = !call.mic; call.local.getAudioTracks().forEach(t => t.enabled = call.mic); broadcast(); draw(); }) : null,
      slotTrack(1) ? btn(call.cam ? "Camera off" : "Camera on", "camera", call.cam, () => { call.cam = !call.cam; call.local.getVideoTracks().forEach(t => t.enabled = call.cam); broadcast(); draw(); }) : null,
      slotTrack(1) && manyCams ? el("button", {class: "btn", title: "Switch between the front and back camera", onclick: flipCam}, "⟲", el("span", {class: "wide"}, "Flip camera")) : null,
      canShare() ? el("button", {class: "btn" + (call.screen ? " sharing" : ""), onclick: shareScreen, title: call.screen ? "Stop sharing your screen" : "Share your screen"}, icon("screen"), el("span", {class: "wide"}, call.screen ? "Stop sharing" : "Share screen")) : null,
      screens.length ? el("button", {class: "btn" + (call.theater ? " sharing" : ""), title: call.theater ? "Show the call controls and cameras" : "Fill the window with the shared screen", onclick: () => { call.theater = !call.theater; if (call.theater) call.mini = false; draw(); }}, "⛶", el("span", {class: "wide"}, call.theater ? "Exit big screen" : "Big screen")) : null,
      screens.length && canPip() && !pip ? el("button", {class: "btn", title: "Pop the shared screen out into its own window", onclick: () => { const t = tiles.get(sharing[0] + ":scr"); if (t) popOut(t); }}, icon("pip"), el("span", {class: "wide"}, document.pictureInPictureElement ? "Back in" : "Pop out")) : null,
      el("button", {class: "btn end", onclick: hangup}, icon("phone-off"), el("span", {class: "wide"}, "Leave"))].filter(Boolean));
    for (const t of tiles.values()) if (t.v.paused && t.node.isConnected) t.v.play().catch(() => {});
  }

  /* someone started a call in one of your rooms */
  function checkRing(){
    if (call.room){ stopRing(); $("#callBtn").classList.remove("ringing"); return; }
    let found = null;
    for (const r of visibleRooms()){
      const who = inCall(r).filter(x => x.client !== Device.client && x.pid !== Me.pid);
      if (who.length){ const key = r.id + ":" + Math.min(...who.map(x => x.callSince || 0)); if (!ringDismissed.has(key)){ found = {room: r, who, key}; break; } }
    }
    $("#callBtn").classList.toggle("ringing", !!found && found.room === R());
    if (!found){ stopRing(); return; }
    if (ringing && ringing.key === found.key) return;
    stopRing(); ringing = found;
    const names = [...new Set(found.who.map(x => x.name))].join(" and ");
    const bar = el("div", {class: "ring glass", id: "ringBar"}, icon("video"), el("span", {}, el("b", {}, names), ` ${found.who.length > 1 ? "are" : "is"} in a call in ${found.room.title}`),
      el("button", {class: "btn primary", onclick: () => { const r = found.room; stopRing(); selectRoom(r); start(r); }}, "Join"),
      el("button", {class: "btn", onclick: () => { ringDismissed.add(found.key); stopRing(); }}, "Not now"));
    document.body.append(bar);
    let n = 0;
    const ring = () => { if (!ringing || n++ > 12) return; if (S.set.sound) chime(); };
    ring(); ringTimer = setInterval(ring, 2600);
    alertArrival(found.room, `${names} · ${found.room.title}`, "Calling you on Sol Light", true);
  }
  function stopRing(){ ringing = null; clearInterval(ringTimer); $("#ringBar")?.remove(); }

  return {
    supported,
    photo(cb){ camera({mode: "photo", onFile: cb}); },
    chatCamera(cb){ camera({mode: "both", onFile: cb}); },
    start, hangup, onSignal,
    presence(room){ return call.room === room ? {call: true, callSince: call.since} : {call: false}; },
    _peers: () => call.peers,
    synced(){ if (call.room) connectAll(); checkRing(); },
    get active(){ return call.room; },

  };
})();

$("#camBtn").onclick = () => Media.photo(f => addPending([f])); // photos only: videos can't be sent in chat
$("#callBtn").onclick = () => Media.start(Media.active || R());
