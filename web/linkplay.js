"use strict";
/* Play from a link (Watch › 🔗): a video from somewhere else, played inside Sol Light.
   - YouTube, Vimeo, Dailymotion and Twitch: the site's own player for sharing (it shows the
     site's ads, and an owner can refuse playing anywhere but their site).
   - A direct link to a video file or stream (.mp4, .webm, .m3u8, …): Sol Light's own <video>.
   - Anything else, or Netflix and friends that lock their video to their own apps: opened in
     the browser instead.
   Watching together works for YouTube, Vimeo and direct links: like Music, whoever last pressed
   play, pause or moved the time leads and the others follow (presence "lk"). */
const LinkPlay = (() => {
  const LOCKED = /(^|\.)(netflix\.com|disneyplus\.com|hulu\.com|max\.com|hbomax\.com|primevideo\.com|amazon\.[a-z.]+|tv\.apple\.com|paramountplus\.com|peacocktv\.com|crunchyroll\.com|spotify\.com)$/i;
  const FILE = /\.(mp4|m4v|webm|ogv|ogg|mov|mkv|m3u8|mp3|m4a|opus|flac|wav)(\?|#|$)/i;

  /* what a pasted link is: {kind, id, url, title, sync} or {kind: "open", why} */
  function parse(raw){
    let u; try { u = new URL(raw.trim().replace(/^(?!https?:\/\/)/i, "https://")); } catch { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    const h = u.hostname.replace(/^(www|m|music)\./, ""), url = u.href;
    let m;
    if (h === "youtu.be" && (m = /^\/([\w-]{11})/.exec(u.pathname))) return {kind: "youtube", id: m[1], url, start: ytStart(u), sync: true};
    if (/(^|\.)youtube(-nocookie)?\.com$/.test(h)){
      const id = u.searchParams.get("v") || (/^\/(?:shorts|live|embed|v)\/([\w-]{11})/.exec(u.pathname) || [])[1];
      if (id && /^[\w-]{11}$/.test(id)) return {kind: "youtube", id, url, start: ytStart(u), sync: true};
    }
    if (/(^|\.)vimeo\.com$/.test(h) && (m = /\/(?:video\/)?(\d{5,})(?:\/([0-9a-f]{6,}))?/.exec(u.pathname))) return {kind: "vimeo", id: m[1], hash: m[2] || u.searchParams.get("h") || "", url, sync: true};
    if (h === "dailymotion.com" && (m = /\/video\/([a-z0-9]+)/i.exec(u.pathname))) return {kind: "dailymotion", id: m[1], url, sync: false};
    if (h === "dai.ly" && (m = /^\/([a-z0-9]+)/i.exec(u.pathname))) return {kind: "dailymotion", id: m[1], url, sync: false};
    if (/(^|\.)twitch\.tv$/.test(h)){
      if ((m = /^\/videos\/(\d+)/.exec(u.pathname))) return {kind: "twitch", video: m[1], url, sync: false};
      if ((m = /^\/([A-Za-z0-9_]{3,25})\/?$/.exec(u.pathname))) return {kind: "twitch", channel: m[1], url, sync: false};
    }
    if (LOCKED.test(h)) return {kind: "open", url, why: "That site only plays its videos on its own site and apps, so it opens in your browser."};
    if (FILE.test(u.pathname)) return {kind: "file", url, sync: true};
    return {kind: "unknown", url, sync: true}; // try it as a video; if it isn't one, offer the browser
  }
  function ytStart(u){
    const t = u.searchParams.get("t") || u.searchParams.get("start") || ""; if (!t) return 0;
    if (/^\d+$/.test(t)) return +t;
    const m = /(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/.exec(t) || []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
  }
  const label = it => ({youtube: "YouTube", vimeo: "Vimeo", dailymotion: "Dailymotion", twitch: "Twitch"})[it.kind] || (() => { try { return new URL(it.url).hostname; } catch { return "Video"; } })();

  /* ---- players: each one answers time(), playing(), and does play(), pause(), seek(t) */
  function ytPlayer(it, frame, onUser){
    let t = it.start || 0, state = -1, ready = false, quiet = Date.now() + 5000;
    const send = (func, args = []) => frame.contentWindow?.postMessage(JSON.stringify({event: "command", func, args, id: 1, channel: "widget"}), "*");
    let hello = 0, back = null;
    const listen = () => { clearInterval(hello); hello = setInterval(() => { if (ready) return clearInterval(hello); frame.contentWindow?.postMessage(JSON.stringify({event: "listening", id: 1, channel: "widget"}), "*"); }, 400); };
    listen();
    // moving the player in the page (split screen) reloads it: carry on from the same moment
    let loads = 0;
    frame.addEventListener("load", () => { if (++loads < 2) return; back = {t, on: state === 1 || state === 3}; ready = false; state = -1; quiet = Date.now() + 5000; listen(); });
    const onMsg = e => {
      if (e.source !== frame.contentWindow || !/youtube/.test(e.origin)) return;
      let d; try { d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
      if (d.event === "onReady" || d.event === "initialDelivery") ready = true;
      if (ready && back){ const b = back; back = null; setTimeout(() => { send("seekTo", [b.t, true]); send(b.on ? "playVideo" : "pauseVideo"); }, 300); }
      const info = d.info || {};
      if (typeof info.currentTime === "number"){ const jump = Math.abs(info.currentTime - t) > 3 && state === 1; t = info.currentTime; if (jump && Date.now() > quiet) onUser(); }
      if (typeof info.playerState === "number" && info.playerState !== state){
        const was = state; state = info.playerState; ready = true;
        if ((state === 1 || state === 2) && (was === 1 || was === 2) && Date.now() > quiet) onUser(); // pressed play or pause in YouTube's player
      }
    };
    addEventListener("message", onMsg);
    return {
      time: () => t, playing: () => state === 1 || state === 3, ready: () => ready,
      play(){ quiet = Date.now() + 1500; send("playVideo"); }, pause(){ quiet = Date.now() + 1500; send("pauseVideo"); },
      seek(s){ quiet = Date.now() + 2000; t = s; send("seekTo", [s, true]); },
      done(){ removeEventListener("message", onMsg); clearInterval(hello); },
    };
  }
  function vimeoPlayer(it, frame, onUser){
    let t = 0, on = false, ready = false, quiet = Date.now() + 5000, back = null, loads = 0;
    frame.addEventListener("load", () => { if (++loads < 2) return; back = {t, on}; ready = false; quiet = Date.now() + 5000; });
    const send = (method, value) => frame.contentWindow?.postMessage(JSON.stringify(value === undefined ? {method} : {method, value}), "*");
    const onMsg = e => {
      if (e.source !== frame.contentWindow || !/vimeo/.test(e.origin)) return;
      let d; try { d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
      if (d.event === "ready"){ ready = true; for (const ev of ["timeupdate", "play", "pause", "seeked"]) send("addEventListener", ev); if (back){ const b = back; back = null; quiet = Date.now() + 3000; send("setCurrentTime", b.t); if (b.on) send("play"); } }
      if (d.event === "timeupdate" && d.data) t = d.data.seconds || 0;
      if (d.event === "play"){ on = true; if (Date.now() > quiet) onUser(); }
      if (d.event === "pause"){ on = false; if (Date.now() > quiet) onUser(); }
      if (d.event === "seeked"){ if (d.data) t = d.data.seconds || t; if (Date.now() > quiet) onUser(); }
    };
    addEventListener("message", onMsg);
    return {
      time: () => t, playing: () => on, ready: () => ready,
      play(){ quiet = Date.now() + 1500; send("play"); on = true; }, pause(){ quiet = Date.now() + 1500; send("pause"); on = false; },
      seek(s){ quiet = Date.now() + 2000; t = s; send("setCurrentTime", s); },
      done(){ removeEventListener("message", onMsg); },
    };
  }
  function filePlayer(video, onUser){
    let quiet = Date.now() + 4000; // starting up (autoplay, jumping to the start time) isn't someone pressing
    const user = () => { if (Date.now() > quiet) onUser(); };
    video.addEventListener("play", user); video.addEventListener("pause", () => { if (!video.ended) user(); }); video.addEventListener("seeked", user);
    return {
      time: () => video.currentTime || 0, playing: () => !video.paused && !video.ended, ready: () => video.readyState >= 1,
      play(){ quiet = Date.now() + 1500; video.play().catch(() => {}); }, pause(){ quiet = Date.now() + 1500; video.pause(); },
      seek(s){ quiet = Date.now() + 2000; video.currentTime = s; },
      done(){ video.pause(); video.removeAttribute("src"); video.load(); },
    };
  }
  function frameFor(src, title){
    // the site needs to know which page it's on (YouTube's "error 153" otherwise), so this frame sends the address of Sol Light's page, nothing more
    return el("iframe", {class: "lk-frame", src, title, allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin"});
  }

  /* ---- the player window */
  // where it shows: "" inside Watch (and so in split screen too), "big" over the whole window,
  // "small" floating in a corner
  let cur = null, P = null, view = null, mode = "";
  let together = false, room = null, ctl = 0, leader = "", snap = null;
  function openLink(raw, opts = {}){
    const it = typeof raw === "string" ? parse(raw) : raw;
    if (!it) return toast("That doesn't look like a web address.");
    if (it.kind === "open"){ toast(it.why, 7000); Links.open(it.url); return; }
    close(true);
    cur = it; mode = POP ? "big" : "";
    const onUser = () => { if (together){ ctl = Date.now(); leader = Device.client; takeSnap(); poke(); } };
    let media;
    if (it.kind === "youtube"){
      media = frameFor(`https://www.youtube-nocookie.com/embed/${it.id}?enablejsapi=1&autoplay=1&playsinline=1&rel=0&start=${Math.floor(opts.at ?? it.start ?? 0)}&origin=${encodeURIComponent(location.origin)}`, "YouTube video");
      P = ytPlayer(it, media, onUser);
    } else if (it.kind === "vimeo"){
      media = frameFor(`https://player.vimeo.com/video/${it.id}?autoplay=1${it.hash ? "&h=" + it.hash : ""}${opts.at ? "#t=" + Math.floor(opts.at) + "s" : ""}`, "Vimeo video");
      P = vimeoPlayer(it, media, onUser);
    } else if (it.kind === "dailymotion"){
      media = frameFor(`https://geo.dailymotion.com/player.html?video=${encodeURIComponent(it.id)}&autoplay=1`, "Dailymotion video"); P = null;
    } else if (it.kind === "twitch"){
      const q = it.video ? "video=v" + it.video : "channel=" + encodeURIComponent(it.channel);
      media = frameFor(`https://player.twitch.tv/?${q}&parent=${encodeURIComponent(location.hostname)}&autoplay=true`, "Twitch"); P = null;
    } else {
      media = el("video", {class: "lk-frame", controls: true, autoplay: true, playsinline: true, src: it.url});
      media.addEventListener("error", () => {
        if (cur !== it) return;
        const s = view?.querySelector(".lk-stage"); if (!s) return;
        s.replaceChildren(el("div", {class: "lk-fail"}, el("p", {}, it.kind === "file" ? "That video couldn't be played here (its format, or the site won't share it)." : "There's no video Sol Light can play at that address."),
          el("button", {class: "btn primary", onclick: () => { Links.open(it.url); close(); }}, "Open it in the browser")));
      }, {once: true});
      if (opts.at) media.addEventListener("loadedmetadata", () => { media.currentTime = opts.at; }, {once: true});
      P = filePlayer(media, onUser);
    }
    view = el("div", {id: "lkView", class: "glass"});
    view.append(el("div", {class: "lk-stage"}, media, el("div", {class: "w-bubbles lk-bubbles"})));
    drawBar(); place();
    if (!POP){ if (innerWidth >= 900){ if (!Layout.isSplit?.("watch")) setSide("watch"); } else setView("watch"); }
    Watch.render();
    try { History.add("watch", label(it), it.url); } catch {}
  }
  function drawBar(){
    if (!view || !cur) return;
    const r = R(), who = room ? [...new Set(others(room).map(([, p]) => p.name))] : [];
    const bar = el("div", {class: "lk-bar"},
      el("b", {class: "lk-title"}, "🔗 " + label(cur)),
      cur.sync && P && r && !isVault(r) ? (together
        ? el("span", {class: "note lk-who"}, `🎉 Together in ${room.title}` + (who.length ? " with " + who.join(", ") : " (waiting for others)"), " ", el("button", {class: "btn small", onclick: () => { together = false; room = null; drawBar(); poke(); }}, "Stop"))
        : el("button", {class: "btn small", title: `Everyone in ${r.title} who joins sees the same moment`, onclick: () => start(r)}, `🎉 Watch together in ${r.title}`)) : null,
      cur.sync ? null : el("span", {class: "note lk-who"}, "(watching together doesn't work with this site)"),
      el("span", {style: "flex:1"}),
      el("button", {class: "btn small", title: "Open it on the site, in your browser", onclick: () => Links.open(cur.url)}, "↗"),
      POP ? null : el("button", {class: "btn small" + (mode === "big" ? " on" : ""), title: mode === "big" ? "Back into Watch" : "Fill the window (chat shows over it)", onclick: () => setMode(mode === "big" ? "" : "big")}, mode === "big" ? "⤡ Back" : "⤢ Big"),
      POP ? null : el("button", {class: "btn small" + (mode === "small" ? " on" : ""), title: mode === "small" ? "Back into Watch" : "Make it small in a corner (keep watching while you chat or write)", onclick: () => setMode(mode === "small" ? "" : "small")}, mode === "small" ? "⤢" : "– Small"),
      !POP && innerWidth >= 900 ? el("button", {class: "btn small", title: "Split screen: the video on one side, the notebook (or what you pick) on the other", onclick: () => { setMode(""); Layout.isSplit("watch") ? toast("It's in split screen now: the other side is beside it. (Close the split with ✕ above it.)") : Layout.chooser(); }}, "◫ Split screen") : null,
      Device.app || POP ? null : el("button", {class: "btn small", title: together ? "Popping out isn't possible while watching together: use ◫ split screen or – instead" : "Open it in its own window", disabled: together, onclick: popIt}, "⧉ Pop out"),
      el("button", {class: "btn small", title: "Close", "aria-label": "Close", onclick: () => POP ? window.close() : close()}, "✕"));
    const old = view.querySelector(".lk-bar"); if (old) old.replaceWith(bar); else view.prepend(bar);
    sayRow();
  }
  // inside Watch the page holds it; big and small float above everything
  function place(){
    if (!view) return;
    view.classList.toggle("big", mode === "big"); view.classList.toggle("small", mode === "small");
    if (mode && view.parentNode !== document.body) document.body.append(view);
    if (!mode){ const w = $("#watchView"); if (w && view.parentNode !== w) w.replaceChildren(view); }
  }
  function setMode(m){ mode = m; place(); drawBar(); if (!m) Watch.render(); }
  function popIt(){
    if (!cur) return;
    const at = P ? Math.floor(P.time()) : 0;
    const w = window.open(location.origin + location.pathname + "?pop=link&u=" + encodeURIComponent(cur.url) + "&t=" + at, "sl-pop-link", "popup,width=960,height=600");
    if (!w) return toast("The window couldn't open (a pop-up blocker?).");
    close();
  }
  /* chat over it: new messages float up; a box to answer (when the chat itself can't be seen) */
  const chatShown = () => !!view && (mode === "big" || innerWidth < 900 || Layout.chatHidden());
  let sayOff = false;
  function sayRow(){
    view?.querySelector(".w-say-row")?.remove();
    const r = room || R(); if (!view || POP || sayOff || !chatShown() || !r || isVault(r)) return;
    const inp = el("input", {class: "w-say", placeholder: `Say something in ${r.title}…`, maxlength: 2000, "aria-label": "Message"});
    inp.addEventListener("keydown", async e => {
      e.stopPropagation();
      if (e.key === "Escape"){ inp.blur(); return; }
      if (e.key !== "Enter" || !inp.value.trim()) return;
      const text = inp.value.trim(); inp.value = ""; const uid = randHex(12);
      await Sync.put(r, "m:" + uid, {uid, author: Me.name, text, attachments: [], ts: Date.now() / 1000});
      Links.attach(r, uid); if (r === R()) renderMessages({bottom: true});
    });
    view.append(el("div", {class: "w-say-row lk-say"}, inp,
      el("button", {class: "w-say-x", title: "Hide the message box", "aria-label": "Hide the message box", onclick: () => { sayOff = true; sayRow(); }}, "×")));
  }
  function bubble(rm, m){
    if (!view || mode === "small") return; // new messages always float over it (like Watch's own player)
    const r = room || R(); if (rm !== r) return;
    const box = view.querySelector(".lk-bubbles"); if (!box) return;
    const text = m.text || (m.attachments?.length ? "sent something" : ""); if (!text) return;
    const prof = rm.profiles().find(x => x.name === m.author);
    const b = el("div", {class: "w-bubble" + (m.author === Me.name ? " mine" : "")}, avatarEl(prof || {name: m.author}, {size: "sm"}),
      el("div", {}, el("b", {}, m.author === Me.name ? "You" : m.author), el("span", {}, text.length > 220 ? text.slice(0, 220) + "…" : text)));
    box.append(b);
    while (box.children.length > 5) box.firstElementChild.remove();
    setTimeout(() => b.classList.add("going"), 9000); setTimeout(() => b.remove(), 10500);
  }
  function close(quietly){
    if (together && !quietly){ together = false; room = null; poke(); }
    P?.done?.(); P = null; cur = null; view?.remove(); view = null; mode = "";
    if (!quietly && !POP) Watch.render();
  }

  /* ---- together */
  const poke = () => { try { tick(); } catch {} };
  function takeSnap(){ if (P) snap = {pos: P.time(), playing: P.playing(), at: Date.now()}; }
  function start(r){ together = true; room = r; ctl = Date.now(); leader = Device.client; takeSnap(); drawBar(); poke(); }
  const localTime = (t, p) => p && p._rx ? t + (p._rx - p.at) : t;
  const projected = (w, p) => w.pos + (w.playing ? Math.max(0, Date.now() - localTime(w.at, p)) / 1000 : 0);
  const others = r => Object.entries(r.pres).filter(([c, p]) => c !== Device.client && p.lk && Date.now() - (p._rx || p.at) < 60000);
  let quietUntil = 0, lastWho = "";
  function follow(){
    if (!together || !room || !P) return;
    const who = others(room).map(([, p]) => p.name).join(","); if (who !== lastWho){ lastWho = who; drawBar(); }
    let best = null, bp = null, bc = 0, bid = "";
    for (const [c, p] of others(room)){ const pc = localTime(p.lk.ctl, p); if (!best || pc > bc){ best = p.lk; bp = p; bc = pc; bid = c; } }
    if (!best) return;
    if (bc > ctl + 300){ ctl = bc; leader = bid; }
    if (leader !== bid) return;
    const target = projected(best, bp);
    if (best.url !== cur.url){ quietUntil = Date.now() + 4000; const keep = room; openLink(best.url, {at: target}); together = true; room = keep; drawBar(); return; }
    if (Date.now() < quietUntil || !P.ready()) return;
    if (best.playing !== P.playing()){ quietUntil = Date.now() + 1500; best.playing ? P.play() : P.pause(); }
    if (Math.abs(target - P.time()) > 2.5){ quietUntil = Date.now() + 2500; P.seek(target); }
  }
  setInterval(follow, 1000);
  const dismissed = new Set();
  function checkInvites(){
    if (!S.started) return;
    let found = null;
    for (const r of visibleRooms()) for (const [c, p] of others(r)){
      if (together && room === r) continue;
      const k = r.id + "|" + c + "|" + p.lk.url; if (dismissed.has(k)) continue;
      found = {r, p, k};
    }
    const bar = $("#linkBar");
    if (!found){ bar?.remove(); return; }
    if (bar && bar.dataset.k === found.k) return;
    bar?.remove();
    document.body.append(el("div", {class: "ring glass", id: "linkBar", "data-k": found.k}, "🔗",
      el("span", {}, el("b", {}, found.p.name), ` is watching ${found.p.lk.title || "a video"} together in ${found.r.title}`),
      el("button", {class: "btn primary", onclick: () => { $("#linkBar")?.remove(); const w = found.p.lk; openLink(w.url, {at: projected(w, found.p)}); together = true; room = found.r; ctl = 0; leader = ""; drawBar(); }}, "Watch with them"),
      el("button", {class: "btn", onclick: () => { dismissed.add(found.k); $("#linkBar")?.remove(); }}, "Not now")));
  }
  setInterval(checkInvites, 2000);

  function ask(){
    modal("Play from a link", body => {
      const inp = el("input", {class: "field", type: "url", placeholder: "https://www.youtube.com/watch?v=…", autofocus: true});
      const go = () => { const v = inp.value.trim(); if (!v) return; closeModal(); openLink(v); };
      inp.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
      body.append(inp,
        el("p", {class: "note"}, "YouTube, Vimeo, Dailymotion and Twitch play here in their own players (with their ads), and links straight to a video file (.mp4, .webm, .m3u8). Netflix, Disney+ and the like only play on their own sites, so those open in your browser. YouTube, Vimeo and video files can be watched together."),
        el("div", {class: "setrow", style: "justify-content:flex-end;gap:8px"},
          el("button", {class: "btn", onclick: async () => { try { inp.value = await clipboardText(); } catch {} inp.focus(); }}, "Paste"),
          el("button", {class: "btn primary", onclick: go}, "▶ Play")));
      setTimeout(() => inp.focus(), 50);
    });
  }

  return {
    ask, open: openLink, parse, bubble, close: () => close(), place,
    node(){ return view; }, inWatch: () => !!view && !mode,
    layoutChanged(){ if (view){ drawBar(); } },
    presence(r){
      if (!together || r !== room || !cur) return {};
      if (!snap || Date.now() - snap.at > 30000) takeSnap();
      return {lk: {url: cur.url, title: label(cur), ctl, pos: snap ? +snap.pos.toFixed(1) : 0, playing: snap ? snap.playing : false, at: snap ? snap.at : Date.now()}};
    },
    on: () => !!cur,
  };
})();
