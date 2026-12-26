"use strict";
/* Music: a small player that floats in a corner and keeps playing while you use the rest of
   Sol Light. Opens from Music in the › menu at the top; "–" shrinks it, "✕" stops and hides it.
   On phones and upright tablets it isn't floating: it has its own strip above the tabs.
   On the PC the page plays the songs itself. In the Android app a small player inside the app
   (with lock-screen controls) plays them, so the music keeps going with the screen off. */

/* ---- playlists: yours alone, kept on this device and in your private diary room (if you have one) */
const Playlists = {
  map: (() => { try { return JSON.parse(localStorage.getItem("sl.playlists") || "{}"); } catch { return {}; } })(),
  merge(){ const v = Vault.room; if (!v) return; for (const r of v.list("pl:")) if (r.id && (!this.map[r.id] || (r.at || 0) > (this.map[r.id].at || 0))) this.map[r.id] = r; },
  all(){ this.merge(); return Object.values(this.map).filter(p => !p.deleted).sort((a, b) => a.name.localeCompare(b.name)); },
  get(id){ this.merge(); const p = this.map[id]; return p && !p.deleted ? p : null; },
  save(p){
    p.at = Date.now() / 1000; this.map[p.id] = p;
    try { localStorage.setItem("sl.playlists", JSON.stringify(this.map)); } catch {}
    if (Vault.room) Sync.put(Vault.room, "pl:" + p.id, p).catch(() => {});
    return p;
  },
  create(name){ return this.save({id: randHex(8), name, tracks: []}); },
  remove(id){ const p = this.map[id]; if (p) this.save({id, name: p.name, tracks: [], deleted: true}); },
};

const Music = (() => {
  let queue = [], at = -1, shuffle = false, open = false, mini = false;
  // looping: "off", "all" (the whole list, round again) or "one" (this song over and over)
  let repeat = (() => { try { const r = localStorage.getItem("sl.music.loop"); return r === "all" || r === "one" ? r : "off"; } catch { return "off"; } })();
  const LOOP = {off: ["↻", "Loop: off"], all: ["↻", "Loop: the whole list"], one: ["↻1", "Loop: this song"]};
  function cycleLoop(){
    repeat = repeat === "off" ? "all" : repeat === "all" ? "one" : "off";
    try { localStorage.setItem("sl.music.loop", repeat); } catch {}
    P.repeat(repeat); toast(LOOP[repeat][1] + "."); draw();
  }
  let lib = "", path = "", list = null, err = "", loading = false;
  let tab = "library", plOpen = null; // which playlist is open in the Playlists tab
  const box = () => $("#musicBox");
  const baseOf = p => p.split("/").pop();
  const dirOf = p => p.split("/").slice(0, -1).join("/");
  const trackName = n => n.replace(/\.[^.]+$/, "").replace(/^\d{1,3}[\s.\-_]+/, "").replace(/_/g, " ");
  const cur = () => queue[at];

  /* ---- two ways of playing: the page itself, or the Android app's own player */
  const native = !!(window.SolLightAndroid && SolLightAndroid.musicLoad);
  const audio = native ? null : new Audio();
  let nst = {i: -1, pos: 0, dur: 0, playing: false}; // the Android player's last reported state
  const nativeItems = () => JSON.stringify(queue.map(t => ({...t, url: MediaHub.url("file", {lib: t.lib, path: t.path}), art: t.art ? MediaHub.url("file", {lib: t.lib, path: t.art}) : "", artPath: t.art || ""})));
  const P = {
    playing: () => native ? nst.playing : !!audio.src && !audio.paused,
    pos: () => native ? nst.pos : audio.currentTime || 0,
    dur: () => native ? nst.dur : (isFinite(audio.duration) ? audio.duration : 0),
    load(i){
      if (native){
        try { SolLightAndroid.musicLoad(nativeItems(), i, repeat === "all"); if (repeat === "one") SolLightAndroid.musicControl("repeat-one", 0); } catch {}
        nst = {i, pos: 0, dur: 0, playing: true};
        return;
      }
      const t = queue[i];
      audio.src = MediaHub.src(t.lib, t.path);
      audio.play().catch(() => {});
    },
    set(on){ if (native){ if (nst.playing !== on) try { SolLightAndroid.musicControl(on ? "play" : "pause", 0); nst.playing = on; } catch {} } else if (audio.src) on ? audio.play().catch(() => {}) : audio.pause(); },
    toggle(){ if (native) try { SolLightAndroid.musicControl(nst.playing ? "pause" : "play", 0); nst.playing = !nst.playing; } catch {} else audio.paused ? audio.play() : audio.pause(); },
    seek(s){ if (native) try { SolLightAndroid.musicControl("seek", Math.round(s * 1000)); } catch {} else audio.currentTime = s; },
    stop(){ if (native) try { SolLightAndroid.musicControl("stop", 0); } catch {} else { audio.pause(); audio.removeAttribute("src"); audio.load(); } },
    repeat(mode){ if (native) try { SolLightAndroid.musicControl(mode === "all" ? "repeat-on" : mode === "one" ? "repeat-one" : "repeat-off", 0); } catch {} },
    volume(v){ if (!native) audio.volume = v; },
  };
  if (native){
    // follow what the Android player is doing (it moves on to the next song by itself)
    setInterval(() => {
      let s; try { s = JSON.parse(SolLightAndroid.musicState() || "{}"); } catch { return; }
      if (s.i == null) return;
      const changed = s.i !== nst.i || s.playing !== nst.playing;
      if (s.playing !== nst.playing && together && Date.now() > quietUntil && s.i === nst.i) mine(); // paused or played from the lock screen
      nst = {i: s.i, pos: (s.pos || 0) / 1000, dur: (s.dur || 0) / 1000, playing: !!s.playing};
      // Sol Light was reopened while the phone kept playing: pick the list back up
      if (!queue.length && !s.stopped && s.i >= 0){
        try { queue = JSON.parse(SolLightAndroid.musicQueue() || "[]").map(t => ({lib: t.lib, path: t.path, name: t.name, album: t.album, art: t.artPath || ""})); } catch { queue = []; }
        if (queue.length){ at = s.i; open = true; mini = narrow(); draw(); checkActivity(); }
      }
      if (s.i >= 0 && s.i < queue.length && s.i !== at) at = s.i;
      if (s.stopped && queue.length){ queue = []; at = -1; changed || draw(); checkActivity(); }
      if (changed){ takeSnap(); draw(); checkActivity(); } else timeTick();
    }, 1000);
  } else {
    audio.preload = "auto";
    audio.addEventListener("ended", () => { if (repeat === "one"){ audio.currentTime = 0; audio.play().catch(() => {}); } else go(at + 1); });
    audio.addEventListener("play", () => { takeSnap(); draw(); checkActivity(); });
    audio.addEventListener("pause", () => { takeSnap(); draw(); checkActivity(); });
    audio.addEventListener("error", () => { if (cur()){ toast(`Couldn't play “${cur().name}”.`); setTimeout(() => go(at + 1), 800); } });
    audio.addEventListener("timeupdate", timeTick);
    try { audio.volume = +(localStorage.getItem("sl.vol") ?? 1); } catch {}
    if ("mediaSession" in navigator){
      const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch {} };
      h("play", () => { mine(); audio.play(); }); h("pause", () => { mine(); audio.pause(); });
      h("nexttrack", () => next()); h("previoustrack", () => prev());
    }
  }
  function timeTick(){
    const s = $("#mSeek"); if (s && !s.dragging){ s.max = P.dur() || 0; s.value = P.pos(); }
    const t = $("#mTime"); if (t) t.textContent = cur() ? `${fmtDur(P.pos())} / ${fmtDur(P.dur())}` : "";
  }

  async function browse(l, p){
    lib = l; path = p || ""; list = null; err = ""; loading = true; draw();
    try { list = await MediaHub.json("list", {lib, path}); } catch (e){ err = e.message; }
    loading = false; draw();
  }
  const track = (l, dirPath, f, art) => ({lib: l, path: (dirPath ? dirPath + "/" : "") + f.name, name: trackName(f.name), album: baseOf(dirPath) || "", art: art ? (dirPath ? dirPath + "/" : "") + art : ""});
  function playTracks(tracks, start){
    mine();
    queue = tracks.slice();
    if (shuffle && queue.length > 1){ const first = queue.splice(start, 1)[0]; queue.sort(() => Math.random() - .5); queue.unshift(first); start = 0; }
    go(start);
  }
  function go(i){
    if (!queue.length) return;
    if (i >= queue.length){ if (repeat !== "all"){ if (!native) audio.pause(); draw(); return; } i = 0; }
    at = Math.max(0, i);
    P.load(at);
    const t = cur();
    if (t) History.add("music", t.name, t.album || "");
    if (!native && "mediaSession" in navigator){
      try {
        navigator.mediaSession.metadata = new MediaMetadata({title: t.name, album: t.album, artist: dirOf(dirOf(t.path)).split("/").pop() || "",
          artwork: t.art ? [{src: MediaHub.src(t.lib, t.art), sizes: "512x512"}] : []});
      } catch {}
    }
    takeSnap(); shareQueue();
    open = true; draw(); checkActivity();
  }
  function next(){ mine(); if (native) try { SolLightAndroid.musicControl("next", 0); } catch {} else go(at + 1); }
  function prev(){
    mine();
    if (native){ try { SolLightAndroid.musicControl("prev", 0); } catch {} return; }
    if (P.pos() > 4) P.seek(0); else go(Math.max(0, at - 1));
  }
  function stop(){ if (together) leave(); P.stop(); queue = []; at = -1; open = false; draw(); checkActivity(); }

  /* ---- listening together: everyone in a room hears the same song at the same moment.
     Whoever last pressed something (play, pause, skip, moved the time, changed the queue) leads,
     and the others follow them. The queue is a room record ("lt:q") everyone can change; where
     each person is goes in their presence note ("lt"). On Android the phone's own player plays,
     so it keeps going with the screen off. */
  const QK = "lt:q";
  let together = false, room = null, ctl = 0, leader = "", qv = "", snap = null, quietUntil = 0, apart = 0;
  const slim = t => ({lib: t.lib, path: t.path, name: t.name, album: t.album || "", art: t.art || ""});
  function mine(){ if (!together) return; ctl = Date.now(); leader = Device.client; setTimeout(() => { takeSnap(); poke(); }, 400); }
  function takeSnap(){ snap = {pos: P.pos(), playing: P.playing(), at: Date.now()}; }
  const poke = () => { try { tick(); } catch {} }; // send this device's note now
  // the queue changed here (a new list, shuffle, added, moved, taken out): share it
  function shareQueue(){
    if (!together || !room) return;
    const q = queue.slice(0, 500).map(slim), rec = room.recs.get(QK)?.d;
    if (rec && JSON.stringify(rec.q) === JSON.stringify(q)){ qv = rec.v; return; }
    qv = randHex(6);
    Sync.put(room, QK, {v: qv, q}).catch(() => {});
  }
  function start(r){
    together = true; room = r; mine(); shareQueue(); takeSnap();
    toast(`Listening together in ${r.title}: everyone who joins hears what you hear.`);
    draw(); poke();
  }
  function leave(){ together = false; room = null; leader = ""; draw(); poke(); }
  const localTime = (t, p) => p && p._rx ? t + (p._rx - p.at) : t;
  const projected = (w, p) => w.pos + (w.playing ? Math.max(0, Date.now() - localTime(w.at, p)) / 1000 : 0);
  const others = r => Object.entries(r.pres).filter(([c, p]) => c !== Device.client && p.lt && Date.now() - (p._rx || p.at) < 60000);
  function follow(){
    if (!together || !room) return;
    if (!Rooms.list.includes(room)){ leave(); return; }
    let best = null, bp = null, bc = 0, bid = "";
    for (const [c, p] of others(room)){ const pc = localTime(p.lt.ctl, p); if (!best || pc > bc){ best = p.lt; bp = p; bc = pc; bid = c; } }
    if (!best) return;
    let fresh = false;
    if (bc > ctl + 300){ ctl = bc; leader = bid; fresh = true; } // someone pressed something after you did
    if (leader !== bid) return; // you lead (or whoever did has gone): the others follow you
    // their queue
    if (best.qv && best.qv !== qv){
      const rec = room.recs.get(QK)?.d;
      if (!rec || rec.v !== best.qv) return; // not here yet
      const was = cur()?.path;
      queue = (rec.q || []).slice(); qv = rec.v; fresh = true;
      const i = queue.findIndex(t => t.path === was);
      if (i >= 0 && was === best.path){ at = i; if (native) try { SolLightAndroid.musicReorder(nativeItems(), at); } catch {} draw(); }
    }
    const target = projected(best, bp);
    if (!cur() || cur().path !== best.path){
      // they moved on: right away if they pressed something, else give each phone a moment to get to the end itself
      if (!fresh){ apart ||= Date.now(); if (Date.now() - apart < 5000) return; }
      apart = 0;
      let i = queue[best.i]?.path === best.path ? best.i : queue.findIndex(t => t.path === best.path);
      if (i < 0) return;
      quietUntil = Date.now() + 3000;
      at = i; P.load(at); const t = cur(); if (t) History.add("music", t.name, t.album || "");
      open = true; draw(); checkActivity();
      if (!best.playing) setTimeout(() => P.set(false), 1200);
      return;
    }
    apart = 0;
    if (Date.now() < quietUntil || !P.dur()) return; // still loading
    if (best.playing !== P.playing()){ quietUntil = Date.now() + 1500; P.set(best.playing); setTimeout(draw, 300); }
    if (Math.abs(target - P.pos()) > 2.5 && target < P.dur() - 1){ quietUntil = Date.now() + 2500; P.seek(target); }
  }
  setInterval(follow, 1000);
  // someone in a room is listening together: offer to join
  const dismissed = new Set();
  function checkInvites(){
    if (!S.started) return;
    let found = null;
    for (const r of visibleRooms()) for (const [c, p] of others(r)){
      if (together && room === r) continue;
      const k = r.id + "|" + c; if (dismissed.has(k)) continue;
      found = {r, p, k};
    }
    const bar = $("#listenBar");
    if (!found){ bar?.remove(); return; }
    if (bar && bar.dataset.k === found.k) return;
    bar?.remove();
    document.body.append(el("div", {class: "ring glass", id: "listenBar", "data-k": found.k}, "🎧",
      el("span", {}, el("b", {}, found.p.name), ` is listening to ${found.p.lt.title || "music"} together in ${found.r.title}`),
      el("button", {class: "btn primary", onclick: () => { $("#listenBar")?.remove(); join(found.r); }}, "Listen with them"),
      el("button", {class: "btn", onclick: () => { dismissed.add(found.k); $("#listenBar")?.remove(); }}, "Not now")));
  }
  setInterval(checkInvites, 2000);
  function join(r){ together = true; room = r; ctl = 0; leader = ""; qv = ""; open = true; draw(); follow(); }
  function listeners(){ return room ? [...new Set(others(room).map(([, p]) => p.name))] : []; }

  /* ---- the queue: what plays next (shared with everyone when listening together) */
  function queueChanged(){ if (native && queue.length) try { SolLightAndroid.musicReorder(nativeItems(), at); } catch {} mine(); shareQueue(); draw(); }
  function enqueue(tracks, nextUp){
    const add = tracks.map(slim);
    if (!queue.length){ playTracks(add, 0); return; }
    queue.splice(nextUp ? at + 1 : queue.length, 0, ...add); queueChanged();
    toast(nextUp ? "Plays next." : "Added to the queue.");
  }
  function queuePane(){
    if (!queue.length) return el("p", {class: "note"}, "Nothing in the queue. Play something, or use + beside a song to add it.");
    const move = (i, d) => { const j = i + d; if (j <= at || j >= queue.length || i <= at) return; [queue[i], queue[j]] = [queue[j], queue[i]]; queueChanged(); };
    return el("div", {},
      together ? el("p", {class: "note"}, `Everyone listening together in ${room.title} shares this queue: anyone can add, move or take out songs.`) : null,
      el("div", {class: "m-list"}, ...queue.map((t, i) => i < at ? null : el("div", {class: "m-line"},
        el("button", {class: "m-row" + (i === at ? " on" : ""), onclick: () => { mine(); go(i); }}, i === at ? "♪ " : `${i - at}. `, t.name, t.album ? el("small", {}, "  " + t.album) : null),
        i > at ? el("button", {class: "m-plus", title: "Move up", "aria-label": "Move up", disabled: i === at + 1, onclick: () => move(i, -1)}, "↑") : null,
        i > at ? el("button", {class: "m-plus", title: "Move down", "aria-label": "Move down", disabled: i === queue.length - 1, onclick: () => move(i, 1)}, "↓") : null,
        i > at ? el("button", {class: "m-plus", title: "Take out of the queue", "aria-label": "Remove", onclick: () => { queue.splice(i, 1); queueChanged(); }}, "✕") : null))));
  }

  /* ---- adding to playlists */
  function addMenu(tracks){
    const pls = Playlists.all();
    modal(tracks.length === 1 ? `Add “${tracks[0].name}” to…` : `Add ${tracks.length} songs to…`, body => {
      body.append(el("div", {class: "m-list"},
        el("button", {class: "m-row", onclick: () => { closeModal(); enqueue(tracks, true); }}, "⤴ Play next"),
        el("button", {class: "m-row", onclick: () => { closeModal(); enqueue(tracks, false); }}, "☰ Add to the queue" + (together ? " (everyone listening hears it)" : ""))));
      const add = p => { p.tracks.push(...tracks.map(t => ({lib: t.lib, path: t.path, name: t.name, album: t.album, art: t.art}))); Playlists.save(p); closeModal(); toast(`Added to ${p.name}.`); if (tab === "lists") draw(); };
      body.append(el("div", {class: "m-list"},
        ...pls.map(p => el("button", {class: "m-row", onclick: () => add(p)}, "♫ ", p.name, el("small", {}, `  ${p.tracks.length}`))),
        el("button", {class: "m-row dir", onclick: async () => { const n = await askText("New playlist", "", "Playlist name"); if (n) add(Playlists.create(n)); }}, "+ New playlist…")));
    });
  }
  const plusBtn = tracks => el("button", {class: "m-plus", title: "Add to a playlist", "aria-label": "Add to a playlist", onclick: e => { e.stopPropagation(); addMenu(tracks); }}, "+");

  /* ---- Music's own menus: made in the same organizer as Watch's and Read's (admins and managers) */
  let mm = {menus: [], canEdit: false, off: []}, mmAt = 0, mmBusy = false, mmOpen = null;
  function freshMM(){
    if (mmBusy || Date.now() - mmAt < 60000) return;
    mmBusy = true; const before = JSON.stringify(mm);
    Watch.musicMenus(!mmAt).then(x => { mm = x; }).catch(() => {}).finally(() => { mmBusy = false; mmAt = Date.now(); if (JSON.stringify(mm) !== before) draw(); });
  }
  const mmById = id => mm.menus.find(m => m.id === id);
  const mmKids = id => mm.menus.filter(m => (m.parent || "") === (id || ""));
  const isOffM = (l, p) => (mm.off || []).some(h => h.lib === l && (!h.path || p === h.path || (p || "").startsWith(h.path + "/")));
  const menuTrack = s => ({lib: s.lib, path: s.path, name: trackName(baseOf(s.path)), album: baseOf(dirOf(s.path)), art: s.art || ""});
  function menuPane(){
    const m = mmById(mmOpen); if (!m){ mmOpen = null; return libraryPane(); }
    const chain = []; for (let x = m, n = 0; x && n < 20; x = mmById(x.parent), n++) chain.unshift(x);
    const shown = (m.shown || []).filter(s => !s.missing), albums = shown.filter(s => s.dir), tracks = shown.filter(s => !s.dir).map(menuTrack);
    return el("div", {},
      el("nav", {class: "w-crumbs"}, el("button", {class: "wcrumb", onclick: () => { mmOpen = null; draw(); }}, "Music"),
        ...chain.flatMap(x => [el("span", {}, "›"), el("button", {class: "wcrumb", onclick: () => { mmOpen = x.id; draw(); }}, x.name)])),
      mm.canEdit ? el("div", {class: "setrow", style: "justify-content:flex-start;gap:6px;margin:6px 0;flex-wrap:wrap"},
        el("button", {class: "btn small", onclick: () => Watch.musicFill(m.id)}, "📂 Fill from a folder…"),
        el("button", {class: "btn small", onclick: () => (mini = true, draw(), Watch.musicOrganize(m.id))}, "🗂 Organize")) : null,
      tracks.length ? el("div", {class: "setrow", style: "justify-content:flex-start;gap:6px;margin:6px 0;flex-wrap:wrap"},
        el("button", {class: "btn", onclick: () => { shuffle = false; playTracks(tracks, 0); }}, "▶ Play all"),
        el("button", {class: "btn", onclick: () => { shuffle = true; playTracks(tracks, Math.random() * tracks.length | 0); }}, "⤮ Shuffle")) : null,
      el("div", {class: "m-list"},
        ...mmKids(m.id).map(k => el("button", {class: "m-row dir", onclick: () => { mmOpen = k.id; draw(); }}, "☰ ", k.name)),
        ...albums.map(a => el("button", {class: "m-row dir", onclick: () => { mmOpen = null; browse(a.lib, a.path); }}, "💿 ", a.name)),
        ...tracks.map((t, i) => { const playing = cur() && cur().path === t.path;
          return el("div", {class: "m-line"}, el("button", {class: "m-row" + (playing ? " on" : ""), onclick: () => playTracks(tracks, i)}, playing ? "♪ " : "", t.name, t.album ? el("small", {}, "  " + t.album) : null), plusBtn([t])); })),
      !mmKids(m.id).length && !shown.length ? el("p", {class: "note"}, mm.canEdit ? "Nothing in this menu yet. Press 📂 Fill from a folder… to choose where its music comes from." : "Nothing in this menu yet.") : null);
  }
  function libraryPane(){
    freshMM();
    if (mmOpen && !lib) return menuPane();
    const libs = MediaHub.kind("music").filter(l => !isOffM(l.id, ""));
    if (!libs.length && !mm.menus.length) return el("p", {class: "note"}, MediaHub.loaded ? "The server isn't sharing a music folder yet." : "Looking for the server's music…");
    const tops = mmKids("");
    if (!lib && !mmAt) return el("p", {class: "note"}, "Opening…"); // first see if there are menus
    if (!lib && libs.length === 1 && !tops.length && !mm.canEdit){ browse(libs[0].id, ""); return el("p", {class: "note"}, "Opening…"); }
    if (!lib) return el("div", {},
      tops.length || mm.canEdit ? el("div", {class: "setrow", style: "justify-content:space-between;margin:2px 0 6px"}, el("b", {}, tops.length ? "Menus" : ""),
        mm.canEdit ? el("button", {class: "btn small", onclick: () => (mini = true, draw(), Watch.musicOrganize(""))}, "🗂 Organize menus") : null) : null,
      tops.length ? el("div", {class: "m-list"}, ...tops.map(m => el("button", {class: "m-row dir", onclick: () => { mmOpen = m.id; draw(); }}, "☰ ", m.name))) : null,
      tops.length ? el("b", {style: "display:block;margin:8px 0 4px"}, "All folders") : null,
      el("div", {class: "m-list"}, ...libs.map(l => el("button", {class: "m-row", onclick: () => browse(l.id, "")}, "♪ ", l.name))));
    const parts = path ? path.split("/") : [];
    const home = libs.length > 1 || tops.length || mm.canEdit;
    const crumbs = el("nav", {class: "w-crumbs"},
      home ? el("button", {class: "wcrumb", onclick: () => { lib = ""; mmOpen = null; draw(); }}, "Music") : null, home ? el("span", {}, "›") : null,
      el("button", {class: "wcrumb", onclick: () => browse(lib, "")}, MediaHub.lib(lib)?.name || "Music"),
      ...parts.flatMap((x, i) => [el("span", {}, "›"), el("button", {class: "wcrumb", onclick: () => browse(lib, parts.slice(0, i + 1).join("/"))}, x)]));
    if (loading) return el("div", {}, crumbs, el("p", {class: "note"}, "Opening…"));
    if (err) return el("div", {}, crumbs, el("p", {class: "note"}, err), el("button", {class: "btn", onclick: () => browse(lib, path)}, "↻ Try again"));
    if (!list) return crumbs;
    const dirs = list.dirs.filter(d => !isOffM(lib, (path ? path + "/" : "") + d.name)).sort((a, b) => natural(a.name, b.name));
    const files = list.files.slice().sort((a, b) => natural(a.name, b.name));
    const tracks = files.map(f => track(lib, path, f, list.art));
    return el("div", {}, crumbs,
      MediaHub.uploadBar(lib, path, "songs", "audio/*,.mp3,.m4a,.flac,.ogg,.opus,.wav,.jpg,.png", p => browse(lib, p)),
      files.length ? el("div", {class: "setrow", style: "justify-content:flex-start;gap:6px;margin:6px 0;flex-wrap:wrap"},
        el("button", {class: "btn", onclick: () => { shuffle = false; playTracks(tracks, 0); }}, "▶ Play all"),
        el("button", {class: "btn", onclick: () => { shuffle = true; playTracks(tracks, Math.random() * tracks.length | 0); }}, "⤮ Shuffle"),
        el("button", {class: "btn", onclick: () => addMenu(tracks)}, "+ Playlist")) : null,
      el("div", {class: "m-list"},
        ...dirs.map(d => el("button", {class: "m-row dir", onclick: () => browse(lib, (path ? path + "/" : "") + d.name)}, "▸ ", d.name)),
        ...tracks.map((t, i) => { const playing = cur() && cur().path === t.path;
          return el("div", {class: "m-line"}, el("button", {class: "m-row" + (playing ? " on" : ""), onclick: () => playTracks(tracks, i)}, playing ? "♪ " : "", t.name), plusBtn([t])); })),
      !dirs.length && !files.length ? el("p", {class: "note"}, "No music in this folder.") : null);
  }
  function listsPane(){
    if (plOpen){
      const p = Playlists.get(plOpen); if (!p){ plOpen = null; return listsPane(); }
      const move = (i, d) => { const j = i + d; if (j < 0 || j >= p.tracks.length) return; [p.tracks[i], p.tracks[j]] = [p.tracks[j], p.tracks[i]]; Playlists.save(p); draw(); };
      return el("div", {},
        el("nav", {class: "w-crumbs"}, el("button", {class: "wcrumb", onclick: () => { plOpen = null; draw(); }}, "Playlists"), el("span", {}, "›"), el("b", {}, p.name)),
        el("div", {class: "setrow", style: "justify-content:flex-start;gap:6px;margin:6px 0;flex-wrap:wrap"},
          el("button", {class: "btn", disabled: !p.tracks.length, onclick: () => { shuffle = false; playTracks(p.tracks, 0); }}, "▶ Play"),
          el("button", {class: "btn", disabled: !p.tracks.length, onclick: () => { shuffle = true; playTracks(p.tracks, Math.random() * p.tracks.length | 0); }}, "⤮ Shuffle"),
          el("button", {class: "btn", onclick: async () => { const n = await askText("Rename playlist", p.name); if (n){ p.name = n; Playlists.save(p); draw(); } }}, "Rename"),
          el("button", {class: "btn danger", onclick: async () => { if (await ask(`Delete the playlist “${p.name}”? (The songs stay on the server.)`, "Delete")){ Playlists.remove(p.id); plOpen = null; draw(); } }}, "Delete")),
        p.tracks.length ? el("div", {class: "m-list"}, ...p.tracks.map((t, i) => { const playing = cur() && cur().path === t.path;
          return el("div", {class: "m-line"},
            el("button", {class: "m-row" + (playing ? " on" : ""), onclick: () => playTracks(p.tracks, i)}, playing ? "♪ " : "", t.name, t.album ? el("small", {}, "  " + t.album) : null),
            el("button", {class: "m-plus", title: "Move up", "aria-label": "Move up", disabled: i === 0, onclick: () => move(i, -1)}, "↑"),
            el("button", {class: "m-plus", title: "Move down", "aria-label": "Move down", disabled: i === p.tracks.length - 1, onclick: () => move(i, 1)}, "↓"),
            el("button", {class: "m-plus", title: "Take out of this playlist", "aria-label": "Remove", onclick: () => { p.tracks.splice(i, 1); Playlists.save(p); draw(); }}, "✕")); }))
          : el("p", {class: "note"}, "Empty for now. Use the + next to any song in Library to add it here."));
    }
    const pls = Playlists.all();
    return el("div", {},
      el("div", {class: "m-list"},
        ...pls.map(p => el("button", {class: "m-row dir", onclick: () => { plOpen = p.id; draw(); }}, "♫ ", p.name, el("small", {}, `  ${p.tracks.length} ${p.tracks.length === 1 ? "song" : "songs"}`))),
        el("button", {class: "m-row", onclick: async () => { const n = await askText("New playlist", "", "Playlist name"); if (n){ plOpen = Playlists.create(n).id; draw(); } }}, "+ New playlist…")),
      !Vault.room ? el("p", {class: "note", style: "margin-top:8px"}, "Playlists stay on this device. Start your journal (Journal tab) and they'll follow you to your other devices too.") : null);
  }

  /* narrow screens: in the page, so it takes its own room and never covers the box you type in (it
     used to lie right on top of it, large or small) */
  const narrow = () => innerWidth < 900;
  function dock(){
    const b = box(), d = $("#musicDock"); if (!b || !d) return;
    const to = narrow() ? d : document.body;
    if (b.parentNode !== to){ if (to === d) d.append(b); else $("#icBox").before(b); return true; }
  }
  addEventListener("resize", () => { if (dock()) draw(); });
  // writing something: the list folds away, to leave room for the chat and the keyboard
  document.addEventListener("focusin", e => {
    if (!open || mini || !narrow() || box().contains(e.target)) return;
    if (e.target.matches("textarea,[contenteditable=true],input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=color]):not([type=file])") && $("#app").contains(e.target)){ mini = true; draw(); }
  });
  function draw(){
    const b = box(); if (!b) return;
    dock();
    $("#musicBtn").hidden = !MediaHub.kind("music").length;
    $("#musicBtn").classList.toggle("on", open || (!!cur() && P.playing()));
    b.hidden = !open;
    if (!open) return;
    const t = cur();
    const playBtn = el("button", {class: "btn icon m-pp", title: P.playing() ? "Pause" : "Play", "aria-label": P.playing() ? "Pause" : "Play", disabled: !t, onclick: () => { mine(); P.toggle(); setTimeout(draw, 200); }}, P.playing() ? "❚❚" : "▶");
    const slim = mini && narrow(); // one line: the song, back, play, next
    const step = (label, sign, fn) => el("button", {class: "btn icon", title: label, "aria-label": label, disabled: !t, onclick: fn}, sign);
    const head = el("div", {class: "m-head"},
      t && t.art ? el("img", {class: "m-art", alt: "", src: MediaHub.src(t.lib, t.art)}) : el("div", {class: "m-art noart"}, "♪"),
      el("div", {class: "m-now"}, el("b", {}, t ? t.name : "Nothing playing"), el("small", {}, t ? t.album : "Pick something below")),
      slim ? [step("Previous", "⏮", prev), playBtn, step("Next", "⏭", next)] : t ? plusBtn([t]) : null,
      el("button", {class: "btn icon", title: mini ? "Show the list" : "Make smaller", "aria-label": mini ? "Show the list" : "Make smaller", onclick: () => { mini = !mini; draw(); }}, mini ? "▴" : "–"),
      el("button", {class: "btn icon", title: "Stop and hide", "aria-label": "Stop and hide", onclick: stop}, "✕"));
    const seek = el("input", {type: "range", id: "mSeek", min: 0, step: 1, max: P.dur() || 0, value: P.pos() || 0, "aria-label": "Position",
      oninput: e => { e.target.dragging = true; }, onchange: e => { mine(); P.seek(+e.target.value); e.target.dragging = false; }});
    const controls = slim ? null : el("div", {class: "m-ctl"},
      el("button", {class: "btn icon", title: "Previous", "aria-label": "Previous", disabled: !t, onclick: prev}, "⏮"),
      playBtn,
      el("button", {class: "btn icon", title: "Next", "aria-label": "Next", disabled: !t, onclick: next}, "⏭"),
      el("button", {class: "btn icon" + (shuffle ? " on" : ""), title: "Shuffle", "aria-label": "Shuffle", onclick: () => {
        shuffle = !shuffle;
        if (shuffle && queue.length > 1){ const c = queue.splice(at, 1)[0]; queue.sort(() => Math.random() - .5); queue.unshift(c); at = 0; if (native) try { SolLightAndroid.musicReorder(nativeItems(), 0); } catch {} mine(); shareQueue(); }
        draw(); }}, "⤮"),
      el("button", {class: "btn icon" + (repeat !== "off" ? " on" : ""), title: LOOP[repeat][1] + " (click to change)", "aria-label": LOOP[repeat][1], onclick: cycleLoop}, LOOP[repeat][0]),
      el("span", {id: "mTime", class: "m-time"}, t ? `${fmtDur(P.pos())} / ${fmtDur(P.dur())}` : ""),
      native ? null : el("input", {type: "range", class: "m-vol", min: 0, max: 1, step: .05, value: audio.volume, "aria-label": "Volume", title: "Volume", oninput: e => { P.volume(+e.target.value); try { localStorage.setItem("sl.vol", e.target.value); } catch {} }}));
    const tabs = el("div", {class: "m-tabs"},
      el("button", {class: "btn" + (tab === "library" ? " on" : ""), onclick: () => { tab = "library"; draw(); }}, "Library"),
      el("button", {class: "btn" + (tab === "lists" ? " on" : ""), onclick: () => { tab = "lists"; draw(); }}, "Playlists"),
      el("button", {class: "btn" + (tab === "queue" ? " on" : ""), onclick: () => { tab = "queue"; draw(); }}, "Queue"));
    const r = R(), who = listeners();
    const tog = together
      ? el("div", {class: "m-together on"}, el("span", {}, "🎧 Together in ", el("b", {}, room.title), who.length ? " with " + who.join(", ") : " (waiting for others)"),
          el("button", {class: "btn small", onclick: leave}, "Stop"))
      : r && !isVault(r) ? el("div", {class: "m-together"}, el("button", {class: "btn small", title: `Everyone in ${r.title} who joins hears the same song at the same moment`, onclick: () => start(r)}, `🎧 Listen together in ${r.title}`)) : null;
    b.classList.toggle("mini", mini);
    const scroll = b.querySelector(".m-browse")?.scrollTop || 0;
    b.replaceChildren(...[head, slim ? null : seek, controls, together || !mini ? tog : null, mini ? null : tabs, mini ? null : el("div", {class: "m-browse"}, tab === "library" ? libraryPane() : tab === "queue" ? queuePane() : listsPane())].filter(Boolean));
    requestAnimationFrame(() => document.documentElement.style.setProperty("--mb-h", (b.offsetHeight || 0) + "px")); // a small call sits above it
    const nb = b.querySelector(".m-browse"); if (nb) nb.scrollTop = scroll;
  }

  /* ---- the music player on top of the screen (Windows): shown while Sol Light isn't in front */
  let ovLast = "", ovSent = 0, artFor = "", artData = "";
  async function artOf(t){
    if (!t || !t.art) return "";
    const k = t.lib + "|" + t.art;
    if (k === artFor) return artData;
    artFor = k; artData = "";
    try {
      const img = await createImageBitmap(await (await fetch(MediaHub.src(t.lib, t.art), {cache: "no-store"})).blob());
      const c = document.createElement("canvas"); c.width = c.height = 128;
      const s = Math.min(img.width, img.height);
      c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128);
      if (artFor === k) artData = c.toDataURL("image/jpeg", 0.85);
    } catch (e){ console.warn("music art", e); }
    return artData;
  }
  async function ovSync(){
    if (!Device.desktop) return;
    const t = cur();
    const show = S.set.musicOverlay !== false && !!t && (document.hidden || !document.hasFocus());
    const art = show ? await artOf(t) : "";
    const st = {show, title: t ? t.name : "", album: t ? t.album : "", art, playing: P.playing(), pos: P.pos(), dur: P.dur(), loop: repeat};
    const key = JSON.stringify([st.show, st.title, st.playing, !!art, Math.round(st.dur), repeat]);
    if (key === ovLast && Date.now() - ovSent < 5000) return;
    if (!st.show && ovLast && JSON.parse(ovLast)[0] === false && key === ovLast) return;
    ovLast = key; ovSent = Date.now();
    fetch("/api/local/music-overlay", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify(st)}).catch(() => {});
  }
  async function ovCmds(){
    for (;;){
      try {
        const j = await (await fetch("/api/local/music-cmds", {credentials: "same-origin"})).json();
        for (const c of j.cmds || []){
          if (c === "toggle"){ if (cur()){ mine(); P.toggle(); } }
          else if (c === "next") next();
          else if (c === "prev") prev();
          else if (c === "loop") cycleLoop();
        }
        if ((j.cmds || []).length){ setTimeout(() => { ovLast = ""; draw(); ovSync(); }, 300); }
      } catch { await new Promise(r => setTimeout(r, 5000)); }
    }
  }

  return {
    init(){ $("#musicBtn").onclick = () => { if (open && mini) mini = false; else open = !open; draw(); }; draw();
      if (Device.desktop){ ovCmds(); setInterval(ovSync, 1000); addEventListener("blur", () => setTimeout(ovSync, 100)); addEventListener("focus", ovSync); } },
    overlaySync: () => { ovLast = ""; ovSync(); },
    libsChanged: () => draw(),
    presence(r){
      if (!together || r !== room) return {};
      if (!snap || Date.now() - snap.at > 30000) takeSnap();
      const t = cur();
      return {lt: {ctl, qv, i: at, path: t ? t.path : "", title: t ? t.name : "", pos: +snap.pos.toFixed(1), playing: snap.playing, at: snap.at}};
    },
    together: () => together,
    menusChanged(){ Watch.musicMenus(false).then(x => { mm = x; mmAt = Date.now(); draw(); }).catch(() => {}); },
    openMenu(id){ mmOpen = id || null; lib = ""; tab = "library"; open = true; mini = false; Watch.musicMenus(true).then(x => { mm = x; mmAt = Date.now(); draw(); }).catch(() => draw()); },
    activity(){ const t = cur(); return t && P.playing() && S.set.shareMusic !== false ? {kind: "music", title: t.name + (t.album ? " · " + t.album : "")} : null; },
  };
})();
