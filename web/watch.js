"use strict";
/* Watch: videos from the folders the hub shares (TV Shows, Movies), with where-you-left-off,
   recently watched, and an optional "Watch together" that keeps everyone's player in step. */

/* ---- talking to the hub's media folders */
/* "en" or "eng" → "English", in this device's language */
function langName(code){
  if (!code) return "";
  const c = String(code).toLowerCase(), two = LANG3[c] || c;
  try { return new Intl.DisplayNames([navigator.language || "en"], {type: "language"}).of(two) || code; } catch { return code; }
}
const LANG3 = {eng: "en", spa: "es", fre: "fr", fra: "fr", ger: "de", deu: "de", ita: "it", por: "pt", jpn: "ja", kor: "ko", chi: "zh", zho: "zh", rus: "ru", dut: "nl", nld: "nl", swe: "sv", nor: "no", dan: "da", fin: "fi", pol: "pl", tur: "tr", ara: "ar", hin: "hi", heb: "he", gre: "el", ell: "el", cze: "cs", ces: "cs", hun: "hu", tha: "th", vie: "vi", ind: "id", ukr: "uk", rum: "ro", ron: "ro", tgl: "tl", fil: "tl"};
const langMatch = (code, two) => !!code && (LANG3[String(code).toLowerCase()] || String(code).toLowerCase()).slice(0, 2) === two;
/* the sound language someone wants: Settings › Videos, or this device's own language.
   "-" = whatever the file marks as its main track */
function wantedAudioLang(){ return localStorage.getItem("sl.alang") || (navigator.language || "en").slice(0, 2).toLowerCase(); }
// a track in that language: by its language tag, or (rips often leave the tag out) by its name, like "English 5.1"
function trackIs(a, two){
  if (a.lang) return langMatch(a.lang, two);
  const t = String(a.title || "").toLowerCase(); if (!t) return false;
  const names = new Set([two]);
  for (const ui of ["en", two]) try { const n = new Intl.DisplayNames([ui], {type: "language"}).of(two); if (n) names.add(n.toLowerCase()); } catch {}
  return [...names].some(n => n.length > 2 ? t.includes(n) : new RegExp("\\b" + n + "\\b").test(t));
}
// which sound track to play: the wanted language (not the commentary), else the file's main track, else the first
function chooseAudio(auds){
  if (!auds || auds.length < 2) return 0;
  const want = wantedAudioLang();
  let best = 0, bestScore = -1e9;
  auds.forEach((a, i) => {
    const score = (want !== "-" && trackIs(a, want) ? 100 : 0) + (a.default ? 10 : 0) - (/comment/i.test(a.title || "") ? 50 : 0) - i * 0.01;
    if (score > bestScore){ best = i; bestScore = score; }
  });
  return best;
}
// does the server have to pick the track out? Players left alone take the first track, or the one
// marked default, depending on the player, so only the first track (when nothing else is marked) is safe
const audioNeedsPick = (auds, i) => !!auds && auds.length > 1 && !(i === 0 && (auds[0].default || !auds.some(a => a.default)));
const FFMPEG_HELP = "The server's admin can fix this: on a Windows server, put ffmpeg.exe and ffprobe.exe in the same folder as SolLightServer.exe; on Ubuntu, run  sudo apt install ffmpeg . Then restart the server.";
const MediaHub = {
  libs: [], loaded: false, me: null,
  /* your sign-in: says who you are to the server (for videos, uploads and friends' libraries) */
  key(){ return Server.token; },
  owner(){ return !!(this.me && this.me.owner); },
  // the address of one of the hub's own actions (uploads, sharing), with room, token and key
  action(path, extra = {}){
    const r = this.room(); if (!r) return "";
    const k = this.key();
    return Sync.hubURL(path + "?" + new URLSearchParams({room: r.id, token: r.token, ...(k ? {key: k} : {}), ...extra}));
  },
  room(){ const r = R(); return r && !isVault(r) ? r : visibleRooms()[0] || Vault.room; },
  /* a library's big button: its banner picture, or the covers of the first folders inside (banner.go) */
  bannerV: 0,
  libTile(l, ico, onclick, redraw){
    const pics = l.banner ? [el("img", {class: "w-bpic", alt: "", loading: "lazy", src: this.srcOf("banner", {lib: l.id, ...(this.bannerV ? {v: this.bannerV} : {})})})]
      : (l.collage || []).map(p => el("img", {class: "w-bpic", alt: "", loading: "lazy", src: this.srcOf("file", {lib: l.id, path: p})}));
    const canEdit = !l.from && Server.manages();
    const choose = e => {
      e.stopPropagation();
      const inp = el("input", {type: "file", accept: "image/jpeg,image/png,image/webp", style: "display:none"});
      inp.onchange = async () => {
        const f = inp.files[0]; inp.remove(); if (!f) return;
        if (f.size > 30 * 1048576) return toast("That picture is too big (30 MB at most).");
        const r = await Net.fetch(this.action("/hub/media/banner", {lib: l.id}), {method: "POST", body: new Uint8Array(await f.arrayBuffer()), timeout: 120000}).catch(() => null);
        if (!r || !r.ok){ let why = ""; try { why = (await r.json()).error; } catch {} return toast(why || "Couldn't save the picture."); }
        this.bannerV = Date.now(); toast("Picture saved."); await this.load(); redraw && redraw();
      };
      document.body.append(inp); inp.click();
    };
    const remove = async e => {
      e.stopPropagation();
      const r = await Net.fetch(this.action("/hub/media/banner", {lib: l.id, remove: 1}), {method: "POST", body: "", timeout: 20000}).catch(() => null);
      if (!r || !r.ok) return toast("Couldn't remove it.");
      this.bannerV = Date.now(); await this.load(); redraw && redraw();
    };
    return el("div", {class: "w-bwrap"},
      el("button", {class: "w-lib w-banner" + (pics.length ? "" : " plain"), onclick, "aria-label": l.name},
        pics.length ? el("div", {class: "w-bpics n" + pics.length}, ...pics) : null,
        el("span", {class: "w-bname"}, ico, el("b", {}, l.name))),
      canEdit ? el("button", {class: "btn icon w-artbtn", title: "Choose a picture for " + l.name, "aria-label": "Choose a picture for " + l.name, onclick: choose}, "🖼") : null,
      canEdit && l.banner ? el("button", {class: "btn icon w-artbtn w-bdel", title: "Use the folders' covers instead", "aria-label": "Remove the picture", onclick: remove}, "✕") : null);
  },
  url(what, extra = {}){
    const r = this.room(); if (!r) return "";
    const k = this.key();
    return Sync.hubURL("/hub/media/" + what + "?" + new URLSearchParams({room: r.id, token: r.token, ...(k ? {key: k} : {}), ...extra}));
  },
  // a URL a <video> or <audio> can play (the Android app passes it through its own loader)
  src(lib, path){ return this.srcOf("file", {lib, path}); },
  /* videos on the phone: through the app's own loader by default. If a video won't play that way,
     the phone switches to loading straight from the server (and remembers that worked). */
  vsrc(what, extra){ return Net.native() && localStorage.getItem("sl.vdirect") === "1" ? this.url(what, extra) : this.srcOf(what, extra); },
  srcOf(what, extra){ const u = this.url(what, extra); return Net.native() ? "https://sollight.app/_hub/?u=" + encodeURIComponent(u) : u; },
  async json(what, extra, timeout = 20000){
    let r;
    const tag = `media ${what}${extra && extra.path != null ? " \"" + extra.path + "\"" : ""}`;
    try { r = await Net.fetch(this.url(what, extra), {timeout}); }
    catch (e){ console.warn(`${tag}: no answer (${e && e.message || e})`); throw new Error("The server didn't answer in time."); }
    if (r.ok){
      const j = await r.json();
      // a line for bug reports: what the server sent back
      if (what === "list") console.info(`${tag}: ${(j.dirs || []).length} folders, ${(j.files || []).length} files${j.nskipped ? `, ${j.nskipped} not shown (${(j.skipped || []).map(x => x.name + ": " + x.why).join("; ")})` : ""}${(j.lost || []).length ? `, ${j.lost.length} lost their ending` : ""}`);
      else if (what === "libs") console.info(`media libs: ${(j.libs || []).map(l => l.name + " (" + l.kind + ")").join(", ") || "none"}`);
      return j;
    }
    console.warn(`${tag}: the server answered ${r.status}`);
    let why = ""; try { why = (await r.json()).error || ""; } catch {}
    if (r.status === 404) throw new Error(why && why !== "Not found." ? why : "That isn't there any more.");
    if (r.status >= 500 && why) throw new Error("The server couldn't open this: " + why);
    throw new Error("The server's media folders can't be reached right now.");
  },
  async load(){
    if (!this.room()) return;
    let ok = true;
    try { const j = await this.json("libs"); this.libs = j.libs || []; this.me = j.me || null; } catch { ok = false; if (!this.loaded) this.libs = []; }
    this.loaded = true;
    // didn't answer (waking up, or the network was changing): try again soon instead of in 10 minutes
    clearTimeout(this.retryT);
    if (!ok) this.retryT = setTimeout(() => this.load(), 15000);
    Watch.libsChanged(); Music.libsChanged(); Read.libsChanged();
    return ok;
  },
  // the ↻ button: look at the server again, then redraw whatever is open
  refreshBtn(after){
    return el("button", {class: "btn icon w-refresh", title: "Refresh: look at the server again", "aria-label": "Refresh", onclick: async e => {
      const b = e.currentTarget; b.classList.add("spinning");
      await this.load(); await after?.();
      b.classList.remove("spinning");
    }}, "↻");
  },
  kind(k){ return this.libs.filter(l => l.kind === k); },
  lib(id){ return this.libs.find(l => l.id === id); },

  /* Download: anyone. The PC saves it to Downloads; the phone uses Android's own downloader. */
  download(lib, path){
    const name = path.split("/").pop(), u = this.url("file", {lib, path, dl: 1});
    if (window.SolLightAndroid?.downloadUrl) { try { SolLightAndroid.downloadUrl(u, name); } catch { toast("Couldn't start that download."); } return; }
    const a = el("a", {href: u, download: name}); document.body.append(a); a.click(); a.remove();
    toast(`Downloading ${name}…`);
  },
  /* Upload buttons for a folder, if this person's server key allows it */
  uploadBar(lib, path, what, accept, after){
    if (!this.lib(lib)?.upload) return null;
    return el("div", {class: "setrow w-upbar"},
      el("button", {class: "btn", onclick: () => this.upload(lib, path, accept, after)}, `⇪ Upload ${what} here`),
      el("button", {class: "btn", onclick: async () => {
        const n = await askText("New folder", "", "Folder name"); if (!n) return;
        const r = await Net.fetch(this.action("/hub/media/mkdir", {lib, path, name: n}), {method: "POST", timeout: 20000}).catch(() => null);
        if (r && r.ok) after((path ? path + "/" : "") + n); else toast("Couldn't make that folder.");
      }}, "+ New folder"));
  },
  upload(lib, path, accept, after){
    const inp = el("input", {type: "file", multiple: true, accept, style: "display:none"});
    inp.onchange = async () => {
      const files = [...inp.files]; inp.remove(); if (!files.length) return;
      let ok = 0; const bad = [];
      for (let i = 0; i < files.length; i++){
        const f = files[i], tag = files.length > 1 ? `${i + 1} of ${files.length}: ` : "";
        try {
          const why = await this.sendFile(f, this.action("/hub/media/upload", {lib, path, name: f.name, size: f.size}),
            pc => showProgress(`Uploading ${tag}${f.name}`, pc));
          if (!why) ok++; else bad.push(f.name + ` (${why})`);
        } catch { bad.push(f.name); }
      }
      showProgress("", -1);
      toast(bad.length ? `Uploaded ${ok}. Didn't go: ${bad.slice(0, 2).join(", ")}${bad.length > 2 ? "…" : ""}` : `Uploaded ${ok} ${ok === 1 ? "file" : "files"}.`, 6000);
      after(path);
    };
    document.body.append(inp); inp.click();
  },
  // sends one file; resolves "" when it went, or the reason it didn't
  sending: 0, // uploads going: the phone keeps the page awake for them
  async sendFile(f, url, prog){ this.sending++; try { return await this._sendFile(f, url, prog); } finally { this.sending--; } },
  async _sendFile(f, url, prog){
    if (Net.native()){ // the phone's bridge holds the whole file in memory, so keep it to a sensible size there
      if (f.size > 700 * 1048576) return "too big to send from the phone; use a PC";
      prog(0);
      const r = await Net.fetch(url, {method: "POST", body: new Uint8Array(await f.arrayBuffer()), timeout: 3600000});
      if (r.ok) return ""; let why = ""; try { why = (await r.json()).error; } catch {} return why || "the server said no";
    }
    return new Promise(res => {
      const x = new XMLHttpRequest(); x.open("POST", url);
      if (prog.stop) prog.stop.abort = () => x.abort(); // a Stop button: the server throws the half-sent file away
      x.onabort = () => res("stopped");
      x.upload.onprogress = e => { if (e.lengthComputable) prog(e.loaded / e.total); };
      x.onload = () => { if (x.status === 200) return res(""); let why = ""; try { why = JSON.parse(x.responseText).error; } catch {} res(why || "the server said no"); };
      x.onerror = () => res("the connection dropped");
      x.send(f);
    });
  },
};
/* a thin progress bar along the bottom, for uploads */
// stop: when given, a Stop button shows beside the text
function showProgress(text, frac, stop){
  let b = $("#upProg");
  if (frac < 0){ b?.remove(); return; }
  if (!b){ b = el("div", {id: "upProg"}, el("span", {}), el("i", {})); document.body.append(b); }
  b.firstChild.textContent = text + (frac > 0 ? ` · ${Math.round(frac * 100)}%` : "");
  b.querySelector("i").style.width = (frac * 100) + "%";
  let s = b.querySelector(".up-stop");
  if (stop && !s){ s = el("button", {class: "btn small up-stop"}, "■ Stop"); b.append(s); }
  if (s){ if (stop){ s.onclick = () => { s.disabled = true; s.textContent = "Stopping…"; stop(); }; } else s.remove(); }
}

const natural = (a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: "base"});
// episodes in season/episode order even when the files are named differently; anything else by name
const byEpisode = (a, b) => { const x = niceName(a.name), y = niceName(b.name); return x.code && y.code && (x.season !== y.season || x.ep !== y.ep) ? (x.season - y.season) || (x.ep - y.ep) : natural(a.name, b.name); };
const fmtDur = s => { s = Math.max(0, Math.round(s || 0)); const h = s / 3600 | 0, m = (s % 3600) / 60 | 0, x = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };
const JUNK = /\b(dd\+?[25][ .][01]|ddp[25][ .][01]|[257][ .]1ch|480p|576p|720p|1080p|2160p|4k|uhd|x\.?264|x\.?265|h\.?264|h\.?265|hevc|avc|web[ .-]?dl|webrip|web|bluray|blu[ .-]?ray|brrip|bdrip|dvdrip|hdtv|hdrip|aac\d?(\.\d)?|ac3|eac3|dd\+?5\.1|dts|10bit|8bit|hdr|proper|repack|internal|amzn|nf|dsnp|hmax|atvp)\b.*$/i;
function niceName(file){
  const base = file.replace(/\.[^.]+$/, "");
  const m = /\b[Ss](\d{1,2})[ ._-]?[Ee](\d{1,3})\b/.exec(base) || /\b(\d{1,2})x(\d{2})\b/.exec(base);
  const clean = s => s.replace(/[._]+/g, " ").replace(JUNK, "").replace(/[\s\-–[(]+$/, "").replace(/\s{2,}/g, " ").trim();
  if (!m) return {title: clean(base), code: "", show: ""};
  const after = clean(base.slice(m.index + m[0].length)).replace(/^[-–\s]+/, "");
  return {title: after, code: `S${+m[1]} · E${+m[2]}`, ep: +m[2], season: +m[1], show: clean(base.slice(0, m.index))};
}
function hashKey(s){ let h1 = 0x811c9dc5, h2 = 0x1000193; for (let i = 0; i < s.length; i++){ h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619); h2 = Math.imul(h2 + s.charCodeAt(i), 2654435761); } return ((h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")); }

/* ---- where you left off: kept on this device, and in your private diary room (if you have one)
   so your other devices know it too. Nobody else sees it. */
const WatchLog = {
  map: (() => { try { return JSON.parse(localStorage.getItem("sl.watchlog") || "{}"); } catch { return {}; } })(),
  key: (lib, path) => hashKey(lib + "|" + path),
  merge(){
    const v = Vault.room; if (!v) return;
    for (const r of v.list("mw:")) if (r.k && (!this.map[r.k] || (r.at || 0) > (this.map[r.k].at || 0))) this.map[r.k] = r;
  },
  get(lib, path){ this.merge(); return this.map[this.key(lib, path)]; },
  set(lib, path, data, push){
    const k = this.key(lib, path);
    const rec = {...(this.map[k] || {}), ...data, k, lib, path, at: Date.now() / 1000};
    this.map[k] = rec;
    try { localStorage.setItem("sl.watchlog", JSON.stringify(this.trim())); } catch {}
    if (push && Vault.room) Sync.put(Vault.room, "mw:" + k, rec).catch(() => {});
    if (push) this.toServer(rec);
    return rec;
  },
  /* the server keeps it for your account too, so it follows you to your other devices */
  queue: [],
  toServer(rec){
    this.queue = this.queue.filter(r => r.k !== rec.k).concat([rec]);
    clearTimeout(this.qT); this.qT = setTimeout(() => this.flush(), 1500);
  },
  async flush(){
    if (!this.queue.length || !Server.token) return;
    const send = this.queue; this.queue = [];
    try { await Server.api("/hub/watchlog", send); } catch { this.queue = send.concat(this.queue); clearTimeout(this.qT); this.qT = setTimeout(() => this.flush(), 30000); }
  },
  async pull(){
    if (!Server.token || Date.now() - (this.pulled || 0) < 20000) return false;
    this.pulled = Date.now();
    let m; try { m = await Server.api("/hub/watchlog"); } catch { return false; }
    let changed = false;
    for (const r of Object.values(m || {})) if (r && r.k && (!this.map[r.k] || (r.at || 0) > (this.map[r.k].at || 0))){ this.map[r.k] = r; changed = true; }
    // anything only this device knows goes up
    const theirs = new Set(Object.keys(m || {}));
    for (const r of Object.values(this.map)) if (!theirs.has(r.k)) this.queue.push(r);
    if (this.queue.length){ clearTimeout(this.qT); this.qT = setTimeout(() => this.flush(), 2000); }
    if (changed) try { localStorage.setItem("sl.watchlog", JSON.stringify(this.trim())); } catch {}
    return changed;
  },
  trim(){ const all = Object.values(this.map).sort((a, b) => b.at - a.at); if (all.length > 800){ this.map = {}; for (const r of all.slice(0, 800)) this.map[r.k] = r; } return this.map; },
  recent(){ this.merge(); return Object.values(this.map).filter(r => !r.hidden && MediaHub.lib(r.lib)).sort((a, b) => b.at - a.at); },
};

/* ---- Watch playlists. Every playlist starts as yours alone (kept on this device and in your
   journal). You can share one in a room two ways:
   - to watch: people there can play it or save a copy, only you change it
   - as a watch party list (party: true): everyone in the room can add to it and change its order
   Any playlist can be played together ("🎉 Play together"), and the people watching follow it.
   Records "wl:<id>": {id, name, items: [{lib, path, by}], by, pid, party} */
const WatchLists = {
  map: (() => { try { return JSON.parse(localStorage.getItem("sl.wlists") || "{}"); } catch { return {}; } })(),
  mine(){
    const v = Vault.room;
    if (v) for (const r of v.list("wl:")) if (r.id && (!this.map[r.id] || (r.at || 0) > (this.map[r.id].at || 0))) this.map[r.id] = r;
    return Object.values(this.map).filter(p => !p.deleted).map(p => ({...p, room: ""}));
  },
  // (the old one-per-room "wl:party" list still shows, as a party list called "Watch party", until it's empty)
  shared(){ return visibleRooms().flatMap(r => r.list("wl:").filter(p => p.id && !p.deleted && (p.id !== "party" || (p.items || []).length))
    .map(p => ({items: [], ...p, ...(p.id === "party" ? {name: p.name || "Watch party", party: true} : {}), room: r.id}))); },
  mineOf(p){ return !p.room || (p.pid ? p.pid === Me.pid : p.by === Me.name); },
  canEdit(p){ return !!p && (p.party || this.mineOf(p)); },
  all(){ return [...this.mine(), ...this.shared()].sort((a, b) => a.name.localeCompare(b.name)); },
  get(id, room){ return this.all().find(p => p.id === id && p.room === (room || "")) || null; },
  async save(p){
    const {room, ...rec} = p; rec.at = Date.now() / 1000;
    if (!room){
      this.map[rec.id] = rec;
      try { localStorage.setItem("sl.wlists", JSON.stringify(this.map)); } catch {}
      if (Vault.room) Sync.put(Vault.room, "wl:" + rec.id, rec).catch(() => {});
    } else {
      const r = Rooms.byId(room); if (!r) throw new Error("That room isn't here any more.");
      await Sync.put(r, "wl:" + rec.id, rec);
    }
    return p;
  },
  create(name){ return this.save({id: randHex(8), name, items: [], by: Me.name, pid: Me.pid, room: ""}); },
  async remove(p){ await this.save({id: p.id, name: p.name, items: [], deleted: true, room: p.room}); },
  copy(p){ return this.save({id: randHex(8), name: p.name, items: p.items.map(x => ({lib: x.lib, path: x.path})), by: Me.name, pid: Me.pid, room: ""}); },
  // share in a room (or bring it back to just you): it moves, so there's only ever one copy to keep up to date
  async move(p, room, party = false){
    const moved = {...p, id: randHex(8), room, party: !!room && party};
    await this.save(moved); await this.remove(p);
    return moved;
  },
};

const Watch = (() => {
  let lib = "", path = "", list = null, err = "", loading = false;
  let now = null;          // {lib, path, name, info, subs, dir}
  let video = null, saveT = 0, pushT = 0;
  let together = false, sessRoom = null, ctl = 0, snap = null, following = 0;
  const dismissed = new Set();
  const view = () => $("#watchView");
  const visible = () => { const v = view(); return v && !v.hidden && v.offsetParent !== null; };
  const dirOf = p => p.split("/").slice(0, -1).join("/");
  const baseOf = p => p.split("/").pop();

  async function open(l, p){
    plOpen = null; menuOpen = null; lib = l; path = p || ""; list = null; err = ""; loading = true; draw();
    try { list = await MediaHub.json("list", {lib, path}); } catch (e){ err = e.message; }
    loading = false; draw();
  }
  function crumbs(){
    const L = MediaHub.lib(lib), parts = path ? path.split("/") : [];
    const out = [el("button", {class: "wcrumb", onclick: () => { lib = ""; path = ""; list = null; draw(); }}, "Home")];
    if (L) out.push(el("span", {}, "›"), el("button", {class: "wcrumb", onclick: () => open(lib, "")}, L.name));
    parts.forEach((x, i) => out.push(el("span", {}, "›"), el("button", {class: "wcrumb", onclick: () => open(lib, parts.slice(0, i + 1).join("/"))}, x)));
    out.push(MediaHub.refreshBtn(() => open(lib, path)));
    return el("nav", {class: "w-crumbs"}, ...out);
  }
  /* `full`: a picture's whole path in the library (a season with no cover of its own borrows the show's) */
  function art(l, p, name, cls, full){
    const letter = () => el("div", {class: cls + " noart"}, el("span", {}, (baseOf(p) || "?").slice(0, 1).toUpperCase()));
    const pic = name ? (p ? p + "/" : "") + name : full;
    if (pic) return el("img", {class: cls, loading: "lazy", alt: "", src: MediaHub.srcOf("file", {lib: l, path: pic, ...(artV ? {v: artV} : {})})});
    return thumbImg(l, p, cls, letter);
  }
  /* a video's picture: one chosen for it, its season's or show's cover, or else a frame from the
     video itself (made by the server, needs ffmpeg there); falls back to `none` */
  const noThumb = new Set(); // pictures the server didn't have: straight to the letter next time, so it doesn't blink
  function thumbImg(l, p, cls, none){
    const src = MediaHub.srcOf("thumb", {lib: l, path: p, ...(artV ? {v: artV} : {})});
    const fallback = () => none ? none() : el("span", {class: cls + " noart"});
    if (noThumb.has(src)) return fallback();
    const img = el("img", {class: cls, loading: "lazy", alt: "", src});
    img.addEventListener("error", () => { noThumb.add(src); img.replaceWith(fallback()); }, {once: true});
    return img;
  }
  function progressBar(rec){
    if (!rec || !rec.dur) return null;
    const pct = rec.done ? 100 : Math.min(100, rec.pos / rec.dur * 100);
    return el("div", {class: "w-prog"}, el("i", {style: `width:${pct}%`}));
  }
  function itemCard(rec){
    const info = niceName(baseOf(rec.path));
    const where = dirOf(rec.path).split("/").filter(Boolean);
    return el("button", {class: "w-card", onclick: () => play(rec.lib, rec.path)},
      thumbImg(rec.lib, rec.path, "w-cardpic", null),
      el("b", {}, info.show || where[0] || info.title),
      el("span", {}, info.code ? `${info.code}${info.title ? " · " + info.title : ""}` : (info.show ? info.title : where.slice(1).join(" › "))),
      el("small", {}, rec.done ? "Watched" : `${fmtDur(rec.pos)} of ${fmtDur(rec.dur)}`),
      progressBar(rec));
  }

  const linkBtn = () => el("button", {class: "btn", title: "YouTube, Vimeo, Twitch or a link to a video file", onclick: () => LinkPlay.ask()}, "🔗 Play from a link");
  function home(){
    const vids = MediaHub.kind("video").filter(l => !isOff(l.id, ""));
    const recent = WatchLog.recent().filter(r => MediaHub.lib(r.lib)?.kind === "video");
    const going = recent.filter(r => !r.done && r.pos > 20).slice(0, 8);
    const done = recent.filter(r => r.done || r.pos <= 20).slice(0, 12);
    freshMenus();
    const tops = kidsOf(""), onlyMenus = !!Server.cfg?.menusOnly;
    return [
      tops.length || canMenus ? el("div", {class: "w-homehead"}, tops.length ? el("h3", {}, "Menus") : el("span"),
        canMenus ? el("button", {class: "btn", onclick: () => orgOpen("")}, "🗂 Organize menus") : null) : null,
      tops.length ? menuTiles(tops) : null,
      // with menus, the raw folders fold away (so the same movies don't show twice on this page);
      // with "only the menus" (Admin › Server) people who don't arrange them don't see the folders at all
      onlyMenus && !canMenus ? (tops.length ? null : el("p", {class: "note"}, "Nothing to watch here yet: the server's admins haven't made the menus.")) :
      tops.length ? el("div", {class: "setrow w-upbar"}, el("button", {class: "btn", onclick: () => { foldersOpen = !foldersOpen; draw(); }}, foldersOpen ? "▾ All folders" : "▸ All folders"),
        el("button", {class: "btn", onclick: () => { plOpen = "all"; draw(); }}, "☰ Playlists"), linkBtn()) : null,
      onlyMenus && !canMenus ? el("div", {class: "setrow w-upbar"}, tops.length ? el("button", {class: "btn", onclick: () => { plOpen = "all"; draw(); }}, "☰ Playlists") : null, linkBtn()) :
      !tops.length || foldersOpen ? el("div", {class: "w-libs"}, ...vids.map(l => MediaHub.libTile(l, icon("video"), () => open(l.id, ""), draw)),
        tops.length ? null : el("button", {class: "w-lib w-pllib", onclick: () => { plOpen = "all"; draw(); }}, "☰", el("b", {}, "Playlists")),
        tops.length ? null : el("button", {class: "w-lib w-pllib", onclick: () => LinkPlay.ask()}, "🔗", el("b", {}, "Play from a link"))) : null,
      going.length ? el("h3", {}, "Continue watching") : null,
      going.length ? el("div", {class: "w-row"}, ...going.map(itemCard)) : null,
      done.length ? el("h3", {}, "Recently watched") : null,
      done.length ? el("div", {class: "w-row"}, ...done.map(itemCard)) : null,
      !going.length && !done.length && !tops.length && !onlyMenus ? el("p", {class: "note"}, "Pick a library to start. What you watch shows up here so you can carry on where you stopped.") : null,
    ];
  }
  /* ---- Watch menus (menus.go): categories and submenus the admins arrange by hand, picking which
     movies and shows go in each. Nothing moves on the disk. */
  let menus = [], offWatch = [], menusLoaded = false, canMenus = false, menuOpen = null, arranging = false, foldersOpen = false;
  // looked up again when Watch is opened after a minute or more, and soon after a failed try (the
  // phone app can draw Watch before it has reached the server)
  let menusAt = 0, menusBusy = false;
  /* the same menus and organizer serve Read too (books, comics: menuSet "read", kept apart on the
     server). Whichever tab uses them last switches them over. */
  let menuSet = "";
  const mq = () => menuSet ? "?for=" + menuSet : "";
  const orgLibs = () => menuSet === "read" ? MediaHub.libs.filter(l => !l.from && (l.kind === "comics" || l.kind === "books")) : menuSet === "music" ? MediaHub.libs.filter(l => !l.from && l.kind === "music") : MediaHub.kind("video");
  // the words and pictures for each set of menus
  const SETS = {"": {tab: "Watch", title: "Organize menus", pop: "menus", lib: "🎞", file: "▶", group: "📺", item: "🎬"},
    read: {tab: "Read", title: "Organize Read menus", pop: "rmenus", lib: "📚", file: "📕", group: "📚", item: "📕"},
    music: {tab: "Music", title: "Organize Music menus", pop: "mmenus", lib: "🎵", file: "🎵", group: "💿", item: "🎵"}};
  const SET = () => SETS[menuSet] || SETS[""];
  function useSet(set){
    if (menuSet === set) return false;
    menuSet = set; menus = []; offWatch = []; canMenus = false; menusAt = 0; menuOpen = null; Org.L.lib = ""; Org.L.path = ""; Org.R.menu = "";
    return true;
  }
  // after a change: redraw whichever tab the menus belong to
  const redrawSet = () => { if (menuSet === "read") Read.menusChanged?.(); else if (menuSet === "music") Music.menusChanged?.(); else draw(); };
  async function loadMenus(){
    if (menusBusy) return; menusBusy = true;
    try { const j = await Server.api("/hub/menus" + mq()); menus = j.menus || []; offWatch = j.hiddenFolders || []; canMenus = !!j.canEdit; menusAt = Date.now(); }
    catch { menusAt = Date.now() - 50000; } // try again in about 10 seconds
    menusBusy = false; menusLoaded = true;
  }
  function freshMenus(){
    if (menusBusy || Date.now() - menusAt < 60000) return;
    const before = JSON.stringify([menus, canMenus]);
    loadMenus().then(() => { if (!now && JSON.stringify([menus, canMenus]) !== before) draw(); });
  }
  // folders an admin kept off the front of Watch (still in Organize menus and Server files)
  const isOff = (l, p) => offWatch.some(h => h.lib === l && (!h.path || p === h.path || (p || "").startsWith(h.path + "/")));
  async function setOff(items, hide){
    try { const j = await Server.api("/hub/menus/hide" + mq(), {items, hide}); offWatch = j.hiddenFolders || []; await loadMenus(); }
    catch (e){ toast(e.message || "Couldn't change that."); }
  }
  const menuById = id => menus.find(m => m.id === id);
  const kidsOf = id => menus.filter(m => (m.parent || "") === (id || ""));
  const chainOf = m => { const out = []; for (let x = m, n = 0; x && n < 20; x = menuById(x.parent), n++) out.unshift(x); return out; };
  async function saveMenus(){
    const raw = menus.map(({id, name, parent, items, pic, sources, hidden, order}) => ({id, name, parent: parent || "", items: items || [], sources: sources || [], hidden: hidden || [], order: order || [], ...(pic ? {pic} : {})}));
    try { const j = await Server.api("/hub/menus" + mq(), raw); menus = j.menus || []; }
    catch (e){ toast(e.message || "Couldn't save the menus."); await loadMenus(); }
    redrawSet();
  }
  async function newMenu(parent){
    const n = await askText(parent ? "New submenu" : "New menu", "", "Name, like Marvel or Kids' shows"); if (!n) return null;
    const m = {id: randHex(6), name: n.trim().slice(0, 60), parent: parent || "", items: [], shown: []};
    menus.push(m); return m;
  }
  // pick a menu (to add to, or move to); `top` offers "the top" too, for moving a menu
  function pickMenu(title, done, {top = false, not = null} = {}){
    const rows = [];
    const walk = (id, depth) => { for (const m of kidsOf(id)){ if (m.id === not) continue; rows.push([m, depth]); walk(m.id, depth + 1); } };
    walk("", 0);
    modal(title, body => body.append(el("div", {class: "m-list"},
      top ? el("button", {class: "m-row dir", onclick: () => { closeModal(); done(null); }}, "⌂ The top (Watch's first page)") : null,
      ...rows.map(([m, d]) => el("button", {class: "m-row", style: `padding-left:${12 + d * 18}px`, onclick: () => { closeModal(); done(m); }}, "☰ ", m.name,
        el("small", {}, `  ${(m.items || []).length} ${(m.items || []).length === 1 ? "thing" : "things"}`))),
      el("button", {class: "m-row dir", onclick: async () => { closeModal(); const m = await newMenu(""); if (m) done(m); }}, "+ New menu…"))));
  }
  function addToMenu(items){
    pickMenu(items.length === 1 ? `Put “${baseOf(items[0].path)}” in…` : `Put ${items.length} things in…`, async m => {
      if (!m) return;
      const have = new Set((m.items || []).map(x => x.lib + "|" + x.path));
      const add = items.filter(x => !have.has(x.lib + "|" + x.path));
      m.items = [...(m.items || []), ...add];
      await saveMenus();
      toast(add.length ? `Added to ${m.name}.` : `Already in ${m.name}.`);
    });
  }
  const menuAddBtn = items => canMenus ? el("button", {class: "btn icon w-menuadd", title: "Put in a menu", "aria-label": "Put in a menu", onclick: e => { e.stopPropagation(); addToMenu(items); }}, "☰+") : null;
  // a menu's picture: the one chosen, or the first thing in it (or in its submenus) that has one
  function menuPic(m, depth = 0){
    const pic = s => s && !s.missing ? (s.art ? el("img", {class: "w-poster", loading: "lazy", alt: "", src: MediaHub.srcOf("file", {lib: s.lib, path: s.art})})
      : !s.dir ? thumbImg(s.lib, s.path, "w-poster", null) : null) : null;
    let p = pic(m.picAt); if (p) return p;
    for (const s of m.shown || []){ p = pic(s); if (p) return p; }
    if (depth < 3) for (const k of kidsOf(m.id)){ p = menuPic(k, depth + 1); if (p && p.tagName === "IMG") return p; }
    return el("div", {class: "w-poster noart"}, el("span", {}, (m.name || "?").slice(0, 1).toUpperCase()));
  }
  const moveIn = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; };
  function menuTiles(list){
    return el("div", {class: "w-grid"}, ...list.map((m, i) => el("div", {class: "w-fwrap"},
      el("button", {class: "w-folder w-menu", onclick: () => { menuOpen = m.id; draw(); }}, menuPic(m), el("b", {}, m.name),
        el("small", {}, [kidsOf(m.id).length ? `${kidsOf(m.id).length} ${kidsOf(m.id).length === 1 ? "menu" : "menus"}` : "", (m.shown || []).length ? `${m.shown.length} ${m.shown.length === 1 ? "thing" : "things"}` : ""].filter(Boolean).join(" · "))),
      arranging ? el("div", {class: "w-mbtns"},
        el("button", {class: "btn icon", title: "Move up", "aria-label": "Move " + m.name + " up", onclick: () => { const sib = list, a = menus.indexOf(m), b = menus.indexOf(sib[i - 1]); if (b < 0) return; [menus[a], menus[b]] = [menus[b], menus[a]]; saveMenus(); }}, "↑"),
        el("button", {class: "btn icon", title: "Move down", "aria-label": "Move " + m.name + " down", onclick: () => { const a = menus.indexOf(m), b = menus.indexOf(list[i + 1]); if (b < 0) return; [menus[a], menus[b]] = [menus[b], menus[a]]; saveMenus(); }}, "↓")) : null)));
  }
  function menuView(){
    const m = menuById(menuOpen); if (!m){ menuOpen = null; return home(); }
    const nav = [el("button", {class: "wcrumb", onclick: () => { menuOpen = null; arranging = false; draw(); }}, "Home")];
    for (const x of chainOf(m)) nav.push(el("span", {}, "›"), el("button", {class: "wcrumb", onclick: () => { menuOpen = x.id; draw(); }}, x.name));
    nav.push(MediaHub.refreshBtn(async () => { await loadMenus(); draw(); }));
    const out = [el("nav", {class: "w-crumbs"}, ...nav)];
    if (canMenus) out.push(el("div", {class: "setrow w-upbar w-arrange"},
      el("button", {class: "btn primary", onclick: () => fillDialog(m)}, "📂 Fill from a folder…"),
      el("button", {class: "btn", onclick: () => orgOpen(m.id)}, "🗂 Organize menus")));
    const subs = kidsOf(m.id);
    if (subs.length) out.push(menuTiles(subs));
    const shown = m.shown || [];
    if (shown.length) out.push(el("div", {class: "w-grid"}, ...shown.map((s, i) => {
      const go = () => {
        if (s.missing) return toast("That isn't on the server any more (moved or renamed?). Arrange › ✕ takes it out.");
        if (s.dir && s.play) return play(s.lib, s.path + "/" + s.play);
        if (s.dir){ arranging = false; return open(s.lib, s.path); }
        play(s.lib, s.path);
      };
      const vp = s.dir && s.play ? s.path + "/" + s.play : !s.dir ? s.path : "", rec = vp ? WatchLog.get(s.lib, vp) : null;
      const pic = s.missing ? el("div", {class: "w-poster noart"}, el("span", {}, "?")) : s.art ? el("img", {class: "w-poster", loading: "lazy", alt: "", src: MediaHub.srcOf("file", {lib: s.lib, path: s.art})}) : thumbImg(s.lib, s.path, "w-poster", () => el("div", {class: "w-poster noart"}, el("span", {}, (s.name || "?").slice(0, 1).toUpperCase())));
      return el("div", {class: "w-fwrap w-movie" + (rec?.done ? " seen" : "") + (s.missing ? " missing" : "")},
        el("button", {class: "w-folder", title: s.dir && !s.play ? "Open " + s.name : "Play " + s.name, onclick: go}, pic, el("b", {}, s.name),
          el("small", {}, s.missing ? "Not found on the server" : rec?.done ? "✓ Watched" : rec?.pos > 20 ? `${fmtDur(rec.pos)} of ${fmtDur(rec.dur)}` : s.dir && !s.play ? (s.show ? "Show" : "Folder") : ""),
          progressBar(rec)),
        arranging ? el("div", {class: "w-mbtns"},
          el("button", {class: "btn icon", title: "Move up", "aria-label": "Move " + s.name + " up", onclick: () => { if (moveIn(m.items, i, -1)) saveMenus(); }}, "↑"),
          el("button", {class: "btn icon", title: "Move down", "aria-label": "Move " + s.name + " down", onclick: () => { if (moveIn(m.items, i, 1)) saveMenus(); }}, "↓"),
          el("button", {class: "btn icon", title: "Move to another menu", "aria-label": "Move " + s.name + " to another menu", onclick: () => pickMenu(`Move “${s.name}” to…`, t => {
            if (!t || t === m) return; const [it] = m.items.splice(i, 1);
            if (!(t.items || []).some(x => x.lib === it.lib && x.path === it.path)) t.items = [...(t.items || []), it];
            saveMenus();
          })}, "⇄"),
          el("button", {class: "btn icon", title: "Use its picture for this menu", "aria-label": "Use the picture of " + s.name + " for this menu", onclick: () => { m.pic = {lib: s.lib, path: s.path}; saveMenus(); toast("This menu shows its picture now."); }}, "★"),
          el("button", {class: "btn icon", title: "Take it out of this menu (nothing is deleted)", "aria-label": "Take " + s.name + " out of this menu", onclick: () => { m.items.splice(i, 1); saveMenus(); }}, "✕"))
          : el("div", {class: "w-mbtns"}, vp ? el("button", {class: "btn icon", title: "Add to a playlist", "aria-label": "Add " + s.name + " to a playlist", onclick: () => addTo([{lib: s.lib, path: vp}])}, "+") : null));
    })));
    if (!subs.length && !shown.length) out.push(el("p", {class: "note"}, canMenus
      ? "Nothing in this menu yet. Press 📂 Fill from a folder… to choose where its videos come from."
      : "Nothing in this menu yet."));
    return out;
  }
  /* ---- Organize menus: two sides like Server files ("like Total Commander").
     Left: the server's video folders. Right: the menus. Pick things on the left and press
     "Put in this menu →" (F5); each thing lives in one menu only, so putting it somewhere moves it.
     Right side: open a menu with Enter or a double press, make one (F7), rename (F2), move (F6),
     take out (F8), and change the order with ↑ ↓ buttons (or Alt+↑ ↓). */
  const Org = {view: null, side: 0, L: {lib: "", path: "", list: null, sel: new Set(), cur: 0, err: "", unplaced: false}, R: {menu: "", sel: new Set(), cur: 0}};
  const placedIn = () => { const m = new Map(); for (const x of menus) for (const it of x.items || []) m.set(it.lib + "|" + it.path, x); return m; };
  // does a menu's source folder bring this in? (and it wasn't taken out)
  const covers = (src, lib, p) => src.lib === lib && (!src.path || p === src.path || p.startsWith(src.path + "/"));
  const hiddenIn = (m, lib, p) => (m.hidden || []).some(h => h.lib === lib && h.path === p);
  function whereOf(lib, p, placed = placedIn()){
    const hand = placed.get(lib + "|" + p); if (hand) return {menu: hand, how: "in"};
    for (const m of menus){
      const src = (m.sources || []).find(x => x.lib === lib && x.path === p); if (src) return {menu: m, how: "fills"};
      if ((m.sources || []).some(x => covers(x, lib, p)) && !hiddenIn(m, lib, p) && !isOff(lib, p)) return {menu: m, how: "in"};
    }
    return null;
  }
  const two = () => innerWidth >= 820;
  async function orgOpen(at){
    if (Org.view) return;
    Org.R.menu = at || ""; Org.R.sel.clear(); Org.L.sel.clear();
    Org.view = el("div", {id: "moView", class: "glass", role: "dialog", "aria-label": "Organize menus"});
    document.body.append(Org.view);
    document.addEventListener("keydown", orgKeys, true); addEventListener("resize", orgDraw);
    await loadMenus(); orgLeft(Org.L.lib, Org.L.path);
  }
  function orgClose(){
    if (POP) return popClosed();
    Org.view?.remove(); Org.view = null;
    document.removeEventListener("keydown", orgKeys, true); removeEventListener("resize", orgDraw);
    if (menuSet === "read"){ Read.openMenu?.(Org.R.menu || null); return; }
    if (menuSet === "music"){ Music.openMenu?.(Org.R.menu || null); return; }
    menuOpen = Org.R.menu || menuOpen; draw();
  }
  async function orgLeft(l, p){
    const L = Org.L; L.lib = l; L.path = p || ""; L.sel.clear(); L.cur = 0; L.err = ""; L.list = null; orgDraw();
    if (l) try { L.list = await MediaHub.json("list", {lib: l, path: L.path}); } catch (e){ L.err = e.message; }
    orgDraw();
  }
  // the rows on each side: {key, name, kind, ...}
  function leftRows(){
    const L = Org.L;
    if (!L.lib) return orgLibs().map(x => ({key: "lib:" + x.id, name: x.name, kind: "lib", lib: x.id, path: ""}));
    const rows = [{key: "..", name: "..", kind: "up"}];
    if (!L.list) return rows;
    const at = n => (L.path ? L.path + "/" : "") + n;
    const placed = L.unplaced ? placedIn() : null, skip = p => placed && !!whereOf(L.lib, p, placed);
    // plain folders always stay (marked if placed), so what's inside them can still be reached
    for (const d of L.list.dirs.slice().sort((a, b) => natural(a.name, b.name))) if (!d.play || !skip(at(d.name))) rows.push({key: at(d.name), name: d.name, kind: d.play ? "movie" : "dir", lib: L.lib, path: at(d.name), play: d.play, unreadable: d.unreadable});
    for (const f of L.list.files.slice().sort(byEpisode)) if (!skip(at(f.name))) rows.push({key: at(f.name), name: f.name, kind: "file", lib: L.lib, path: at(f.name)});
    return rows;
  }
  function rightRows(){
    const id = Org.R.menu, m = menuById(id), rows = [];
    if (id) rows.push({key: "..", name: "..", kind: "up"});
    for (const k of kidsOf(id)) rows.push({key: "m:" + k.id, name: k.name, kind: "menu", menu: k});
    if (m) for (const src of m.sources || []) rows.push({key: "s:" + src.lib + "|" + src.path, name: (MediaHub.lib(src.lib)?.name || "?") + (src.path ? " / " + src.path : "") + (src.keep ? " (subfolders kept)" : " (all in one list)"), kind: "source", src});
    if (m) (m.shown || []).forEach((s, i) => rows.push({key: "i:" + s.lib + "|" + s.path, name: s.name, kind: s.missing ? "missing" : s.dir && !s.play ? "dir" : "movie", i, s}));
    return rows;
  }
  function orgDraw(){
    if (!Org.view) return;
    const m = menuById(Org.R.menu), placed = placedIn();
    const tab = SET().tab;
    const top = el("div", {class: "fm-top"}, el("b", {}, SET().title),
      two() ? null : el("div", {class: "fm-sides"}, el("button", {class: "btn" + (Org.side === 0 ? " primary" : ""), onclick: () => { Org.side = 0; orgDraw(); }}, "◧ Folders"),
        el("button", {class: "btn" + (Org.side === 1 ? " primary" : ""), onclick: () => { Org.side = 1; orgDraw(); }}, "Menus ◨")),
      el("span", {style: "flex:1"}), popBtn(SET().pop, orgClose),
      el("button", {class: "btn icon", "aria-label": "Close", onclick: orgClose}, icon("x")));
    const pane = (i, title, crumbs, rows, rowEl, foot) => el("section", {class: "fm-pane" + (Org.side === i ? " active" : ""), onclick: () => { if (Org.side !== i){ Org.side = i; orgDraw(); } }},
      el("div", {class: "fm-head"}, el("b", {class: "mo-title"}, title), el("span", {style: "flex:1"}),
        i === 0 ? el("label", {class: "mo-filter", title: "Hide what's already in a menu"}, el("input", {type: "checkbox", checked: Org.L.unplaced, onchange: e => { Org.L.unplaced = e.target.checked; Org.L.sel.clear(); Org.L.cur = 0; orgDraw(); }}), "Only not placed yet") : null,
        el("button", {class: "btn small", title: "Tick everything in this list, or untick it all (Ctrl+A)", onclick: e => { e.stopPropagation(); Org.side = i; orgAll(i); }}, "☑ Select all")),
      el("div", {class: "fm-crumbs"}, ...crumbs),
      el("div", {class: "fm-list", "data-at": i, tabindex: "0"}, ...rows.map(rowEl)),
      el("div", {class: "fm-foot"}, foot));
    // left
    const L = Org.L, lrows = leftRows();
    const lc = [el("button", {class: "fm-crumb", onclick: () => orgLeft("", "")}, {read: "Book folders", music: "Music folders"}[menuSet] || "Video folders")];
    if (L.lib){ lc.push(el("span", {}, "/"), el("button", {class: "fm-crumb", onclick: () => orgLeft(L.lib, "")}, MediaHub.lib(L.lib)?.name || "?"));
      let acc = ""; for (const part of L.path ? L.path.split("/") : []){ acc = acc ? acc + "/" + part : part; const to = acc; lc.push(el("span", {}, "/"), el("button", {class: "fm-crumb", onclick: () => orgLeft(L.lib, to)}, part)); } }
    const lrow = (r, i) => {
      const where = r.lib && whereOf(r.lib, r.path, placed);
      const sel = L.sel.has(r.key);
      return el("div", {class: "fm-row" + (r.kind === "dir" || r.kind === "lib" ? " dir" : "") + (r.kind === "up" ? " up" : "") + (sel ? " sel" : "") + (Org.side === 0 && L.cur === i ? " cur" : ""),
        onclick: e => { e.stopPropagation(); Org.side = 0; L.cur = i; if (r.kind === "up" || r.kind === "lib") return orgEnter(r); if (r.kind === "dir" && e.detail >= 2) return orgEnter(r); toggleSel(L.sel, r.key); orgDraw(); },
        ondblclick: () => orgEnter(r)},
        r.kind === "up" ? el("span", {class: "fm-tick"}, "↑") : el("button", {class: "fm-tick", "aria-label": (sel ? "Unpick " : "Pick ") + r.name, onclick: e => { e.stopPropagation(); toggleSel(L.sel, r.key); orgDraw(); }}, sel ? "☑" : "☐"),
        el("span", {class: "fm-ico"}, r.kind === "movie" ? "🎬" : r.kind === "dir" ? "📁" : r.kind === "file" ? SET().file : r.kind === "lib" ? SET().lib : ""),
        el("span", {class: "fm-name"}, r.kind === "file" ? niceName(r.name).title || r.name : r.name),
        r.kind === "dir" || r.kind === "lib" || r.kind === "movie" ? el("button", {class: "btn small mo-open", title: "Open the folder", onclick: e => { e.stopPropagation(); orgEnter(r); }}, "Open ›") : null,
        r.unreadable ? el("small", {class: "mo-where", title: "The server isn't allowed to open this folder: see Admin › Server files for the command that lets it"}, "🔒 can't open") : null,
        r.lib && isOff(r.lib, r.path || "") ? el("small", {class: "mo-where", title: "Hidden from Watch: only admins see it here and in Server files"}, "🙈 hidden") : null,
        where ? el("small", {class: "mo-where", title: where.how === "fills" ? "This folder fills that menu" : "Already in that menu"}, (where.how === "fills" ? "📂 fills " : "✓ ") + where.menu.name) : null);
    };
    const lpicked = leftRows().filter(r => L.sel.has(r.key)).length;
    const left = pane(0, "Folders on the server", lc, lrows, lrow, L.err ? "⚠ " + L.err : !L.lib ? `Open a folder, pick ${{read: "books and series", music: "albums and songs"}[menuSet] || "movies and shows"} (☐), then put them in the menu on the right.` : `${lpicked ? lpicked + " picked · " : ""}✓ = already in a menu`);
    // right
    const R = Org.R, rrows = rightRows();
    const rc = [el("button", {class: "fm-crumb", onclick: () => orgRight("")}, "Menus")];
    for (const x of m ? chainOf(m) : []) rc.push(el("span", {}, "/"), el("button", {class: "fm-crumb", onclick: () => orgRight(x.id)}, x.name));
    const rrow = (r, i) => {
      const sel = R.sel.has(r.key), movable = r.kind === "menu" || !!r.s;
      const row = el("div", {class: "fm-row" + (r.kind === "menu" ? " dir" : "") + (r.kind === "up" ? " up" : "") + (r.kind === "missing" ? " mo-missing" : "") + (sel ? " sel" : "") + (Org.side === 1 && R.cur === i ? " cur" : ""),
        onclick: e => { e.stopPropagation(); Org.side = 1; R.cur = i; if (r.kind === "up") return orgEnterR(r); if (r.kind === "menu" && e.detail >= 2) return orgEnterR(r); toggleSel(R.sel, r.key); orgDraw(); },
        ondblclick: () => orgEnterR(r)},
        r.kind === "up" ? el("span", {class: "fm-tick"}, "↑") : el("button", {class: "fm-tick", "aria-label": (sel ? "Unpick " : "Pick ") + r.name, onclick: e => { e.stopPropagation(); toggleSel(R.sel, r.key); orgDraw(); }}, sel ? "☑" : "☐"),
        el("span", {class: "fm-ico"}, r.kind === "menu" ? "☰" : r.kind === "source" ? "📂" : r.kind === "missing" ? "⚠" : r.kind === "dir" ? SET().group : r.kind === "up" ? "" : SET().item),
        el("span", {class: "fm-name"}, (r.kind === "source" ? "Fills from: " : "") + r.name + (r.kind === "missing" ? " (not on the server any more)" : "")),
        r.s?.auto ? el("small", {class: "mo-where", title: "Comes from a folder this menu fills from"}, "📂") : null,
        r.kind === "menu" ? el("small", {class: "mo-where"}, `${(r.menu.items || []).length + kidsOf(r.menu.id).length}`) : null,
        r.kind === "menu" ? el("button", {class: "btn small mo-open", title: "Open the menu", onclick: e => { e.stopPropagation(); orgEnterR(r); }}, "Open ›") : null,
        movable ? el("button", {class: "btn icon mo-ud", title: "Move up", "aria-label": "Move " + r.name + " up", onclick: e => { e.stopPropagation(); orgOrder(-1, [r]); }}, "↑") : null,
        movable ? el("button", {class: "btn icon mo-ud", title: "Move down", "aria-label": "Move " + r.name + " down", onclick: e => { e.stopPropagation(); orgOrder(1, [r]); }}, "↓") : null,
        movable ? dragHandle(r) : null);
      row._row = r;
      return row;
    };
    const right = pane(1, m ? "Menu: " + m.name : `Menus (${SET().tab}'s first page)`, rc, rrows, rrow,
      !menus.length ? "No menus yet: press “+ New menu”." : !m ? "Open a menu to put things in it." : el("span", {}, `${(m.shown || []).length} ${(m.shown || []).length === 1 ? "thing" : "things"}, ${kidsOf(m.id).length} ${kidsOf(m.id).length === 1 ? "submenu" : "submenus"}`,
        (m.hidden || []).length ? el("button", {class: "btn small", style: "margin-left:8px", onclick: async () => { m.hidden = []; await saveMenus(); orgDraw(); }}, `Bring back ${m.hidden.length} taken out`) : null));
    const was = {}; for (const l of Org.view.querySelectorAll(".fm-list")) was[l.dataset.at] = l.scrollTop;
    const body = el("div", {class: "fm-panes" + (two() ? " two" : "")}, ...(two() ? [left, right] : [Org.side ? right : left]));
    const nl = leftRows().filter(r => L.sel.has(r.key)).length, nr = rightRows().filter(r => R.sel.has(r.key)).length;
    const b = (label, fn, on = true, title = "") => { const k = /^F\d+ /.exec(label); return el("button", {class: "btn", disabled: !on, title, onclick: fn}, k ? el("span", {class: "fkey"}, k[0]) : null, k ? label.slice(k[0].length) : label); };
    const bar = el("div", {class: "fm-bar"},
      b(`F5 Put in ${m ? "“" + m.name + "”" : "a menu"} →`, orgPut, nl > 0 && !!m, m ? "Puts the picked folders and videos in this menu (taking them out of any other menu)" : "Open a menu on the right first"),
      b("F9 📂 Fill from folders", orgFill, !!m && leftRows().some(r => L.sel.has(r.key) && (r.kind === "dir" || r.kind === "lib")), m ? "Like Plex: this menu shows everything in the ticked folders, and new files there too" : "Open a menu on the right first"),
      (() => { const t = leftRows().filter(r => L.sel.has(r.key) && (r.kind === "dir" || r.kind === "lib")), allOff = t.length && t.every(r => isOff(r.lib, r.path));
        return b(allOff ? "👁 Show on " + tab : "🙈 Hide from " + tab, async () => { await setOff(t.map(r => ({lib: r.lib, path: r.path})), !allOff); L.sel.clear(); orgDraw(); toast(allOff ? `Shown on ${tab} again.` : `Hidden from ${tab}. Admins and managers still find it here and in Server files.`); },
          t.length > 0, `Keeps the ticked folders off ${tab}'s pages for everyone (you can still sort them here)`); })(),
      b("F7 + New menu", orgNew, true, m ? "A submenu inside " + m.name : "A menu on Watch's first page"),
      b("F2 Rename", orgRename, nr === 1 && rightRows().some(r => R.sel.has(r.key) && r.kind === "menu")),
      b("F6 Move to…", orgMove, nr > 0),
      b("↑ Move up", () => orgOrder(-1), nr > 0, "Moves the ticked things up the list (Alt+↑)"), b("↓ Move down", () => orgOrder(1), nr > 0, "Moves the ticked things down the list (Alt+↓)"),
      b("★ Menu picture", orgPic, nr === 1 && !!m && rightRows().some(r => R.sel.has(r.key) && r.s)),
      b("F8 Take out", orgDel, nr > 0, "Takes things out of the menu, or deletes picked menus (nothing on the disk is touched)"));
    Org.view.replaceChildren(top, body, bar);
    for (const l of Org.view.querySelectorAll(".fm-list")) if (was[l.dataset.at] != null) l.scrollTop = was[l.dataset.at];
    Org.view.querySelector(".fm-row.cur")?.scrollIntoView({block: "nearest"});
  }
  // tick everything on one side (not the ".." row), or untick if all are ticked
  function orgAll(i){
    const set = i ? Org.R.sel : Org.L.sel, rows = (i ? rightRows() : leftRows()).filter(r => r.kind !== "up");
    if (rows.length && rows.every(r => set.has(r.key))) set.clear(); else for (const r of rows) set.add(r.key);
    orgDraw();
  }
  const toggleSel = (set, k) => { set.has(k) ? set.delete(k) : set.add(k); };
  function orgEnter(r){
    const L = Org.L;
    if (r.kind === "lib") return orgLeft(r.lib, "");
    if (r.kind === "up"){ if (!L.path) return orgLeft("", ""); return orgLeft(L.lib, L.path.includes("/") ? L.path.slice(0, L.path.lastIndexOf("/")) : ""); }
    if (r.kind === "dir" || r.kind === "movie") return orgLeft(L.lib, r.path);
    toggleSel(L.sel, r.key); orgDraw();
  }
  function orgRight(id){ Org.R.menu = id || ""; Org.R.sel.clear(); Org.R.cur = 0; orgDraw(); }
  function orgEnterR(r){
    if (r.kind === "up") return orgRight(menuById(Org.R.menu)?.parent || "");
    if (r.kind === "menu") return orgRight(r.menu.id);
    toggleSel(Org.R.sel, r.key); orgDraw();
  }
  const pickedR = () => rightRows().filter(r => Org.R.sel.has(r.key) && r.kind !== "up");
  // each thing lives in one menu: taking it out of the others first
  function placeIn(target, items){
    const keys = new Set(items.map(x => x.lib + "|" + x.path));
    for (const x of menus) if (x !== target){
      x.items = (x.items || []).filter(it => !keys.has(it.lib + "|" + it.path));
      for (const it of items) if ((x.sources || []).some(src => covers(src, it.lib, it.path)) && !hiddenIn(x, it.lib, it.path)) x.hidden = [...(x.hidden || []), {lib: it.lib, path: it.path}];
    }
    const have = new Set((target.items || []).map(it => it.lib + "|" + it.path));
    target.items = [...(target.items || []), ...items.filter(x => !have.has(x.lib + "|" + x.path)).map(x => ({lib: x.lib, path: x.path}))];
  }
  async function orgPut(){
    const m = menuById(Org.R.menu); if (!m) return toast("Open a menu on the right first (or make one with F7).");
    const picked = leftRows().filter(r => Org.L.sel.has(r.key) && r.lib && r.path);
    if (!picked.length) return;
    const moved = picked.filter(r => { const w = whereOf(r.lib, r.path); return w && w.menu !== m; }).length;
    placeIn(m, picked); Org.L.sel.clear();
    await saveMenus(); orgDraw();
    toast(`Put ${picked.length} in ${m.name}${moved ? ` (${moved} moved from another menu)` : ""}.`);
  }
  // a menu fills from a folder: keep=false → every video inside in one list; keep=true → its subfolders as they are
  function addSource(m, src){
    m.sources = (m.sources || []).filter(x => !(x.lib === src.lib && x.path === src.path));
    m.sources.push(src.keep ? {lib: src.lib, path: src.path, keep: true} : {lib: src.lib, path: src.path});
    m.items = (m.items || []).filter(it => !(it.lib === src.lib && it.path === src.path)); // filling replaces the folder put in by hand
  }
  function fillDialog(m){
    let lib = "", at = "", list = null, err = "";
    const go = async (l, p) => { lib = l; at = p || ""; list = null; err = ""; draw2();
      if (lib) try { list = await MediaHub.json("list", {lib, path: at}); } catch (e){ err = e.message; } draw2(); };
    const finish = async keep => {
      addSource(m, {lib, path: at, keep}); closeModal(); await saveMenus();
      toast(`${m.name} now fills from “${at ? baseOf(at) : MediaHub.lib(lib)?.name}”: ${(menuById(m.id)?.shown || []).length} things. New files there show up by themselves.`);
    };
    let body;
    const draw2 = () => {
      if (!body) return;
      const rows = [];
      if (!lib) for (const x of orgLibs()) rows.push(el("button", {class: "m-row dir", onclick: () => go(x.id, "")}, SET().lib + " ", x.name));
      else {
        rows.push(el("button", {class: "m-row dir", onclick: () => at ? go(lib, at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "") : go("", "")}, "↑ Back"));
        if (err) rows.push(el("p", {class: "note"}, err));
        else if (!list) rows.push(el("p", {class: "note"}, "Loading…"));
        else for (const d of list.dirs.slice().sort((a, b) => natural(a.name, b.name))) if (!d.play) rows.push(el("button", {class: "m-row dir", onclick: () => go(lib, (at ? at + "/" : "") + d.name)}, "📁 ", d.name));
      }
      const where = lib ? (MediaHub.lib(lib)?.name || "") + (at ? " / " + at : "") : "";
      body.replaceChildren(
        el("p", {class: "note", style: "margin-top:0"}, lib ? "Open the folder you want, then choose below." : "Pick a media folder, then open the folder you want."),
        el("div", {class: "m-list", style: "max-height:45vh;overflow:auto"}, ...rows),
        lib && list ? el("div", {style: "margin-top:12px"},
          el("b", {}, "Use “" + where + "”:"),
          el("div", {class: "setrow", style: "flex-wrap:wrap;gap:8px;margin-top:8px"},
            el("button", {class: "btn primary", onclick: () => finish(false)}, "All its videos in one list"),
            el("button", {class: "btn", onclick: () => finish(true)}, "Keep its subfolders")),
          el("small", {class: "note"}, "One list: every movie and show inside, however deep. Subfolders: each folder inside shows as its own tile. Either way new files show up by themselves.")) : null);
    };
    modal(`Fill “${m.name}” from a folder`, b => { body = b; draw2(); });
  }
  async function orgFill(){
    const m = menuById(Org.R.menu); if (!m) return toast("Open a menu on the right first (or make one with F7).");
    const picked = leftRows().filter(r => Org.L.sel.has(r.key) && (r.kind === "dir" || r.kind === "lib"));
    if (!picked.length) return toast("Tick one or more folders on the left first.");
    const have = new Set((m.sources || []).map(x => x.lib + "|" + x.path));
    for (const r of picked) if (!have.has(r.lib + "|" + r.path)) addSource(m, {lib: r.lib, path: r.path});
    Org.L.sel.clear(); await saveMenus(); orgDraw();
    toast(`${m.name} now fills from ${picked.length === 1 ? "“" + picked[0].name + "”" : picked.length + " folders"}: ${(menuById(m.id)?.shown || []).length} things.`);
  }
  async function orgNew(){
    const m = await newMenu(Org.R.menu); if (!m) return;
    await saveMenus(); orgDraw();
  }
  async function orgRename(){
    const r = pickedR().find(x => x.kind === "menu"); if (!r) return;
    const n = await askText("Rename the menu", r.menu.name, "Name"); if (!n || !n.trim()) return;
    r.menu.name = n.trim().slice(0, 60); await saveMenus(); orgDraw();
  }
  function orgMove(){
    const rs = pickedR(); if (!rs.length) return;
    const ids = new Set(rs.filter(r => r.kind === "menu").map(r => r.menu.id));
    pickMenu(`Move ${rs.length === 1 ? "“" + rs[0].name + "”" : rs.length + " things"} to…`, async t => {
      const items = rs.filter(r => r.s).map(r => ({lib: r.s.lib, path: r.s.path}));
      const srcs = rs.filter(r => r.kind === "source"), here = menuById(Org.R.menu);
      if (srcs.length && t && here){ const ks = new Set(srcs.map(r => r.key)); here.sources = here.sources.filter(x => !ks.has("s:" + x.lib + "|" + x.path)); t.sources = [...(t.sources || []), ...srcs.map(r => r.src)]; }
      if (items.length && !t) return toast("Movies and shows go inside a menu. Pick one.");
      for (const r of rs) if (r.kind === "menu"){ // not into itself or its own submenus
        let ok = true; for (let x = t; x; x = menuById(x.parent)) if (x.id === r.menu.id){ ok = false; break; }
        if (ok) r.menu.parent = t ? t.id : ""; else toast(`“${r.menu.name}” can't go inside itself.`);
      }
      if (items.length) placeIn(t, items);
      Org.R.sel.clear(); await saveMenus(); orgDraw();
    }, {top: ids.size > 0 && rs.every(r => r.kind === "menu")});
  }
  async function orgOrder(d, rs = pickedR()){
    if (!rs.length) return;
    const m = menuById(Org.R.menu);
    // menus: swap with the next sibling in the list; items: within the menu
    const sibs = kidsOf(Org.R.menu);
    const list = d < 0 ? rs : rs.slice().reverse();
    // things in the menu (put in by hand or filled from a folder): arranged as shown, and that order kept
    const order = m ? (m.shown || []).map(s => ({lib: s.lib, path: s.path})) : [];
    const same = (a, b) => a.lib === b.lib && a.path === b.path;
    for (const r of list){
      if (r.kind === "menu"){ const i = sibs.indexOf(r.menu), o = sibs[i + d]; if (!o || rs.some(x => x.menu === o)) continue; const a = menus.indexOf(r.menu), b = menus.indexOf(o); [menus[a], menus[b]] = [menus[b], menus[a]]; sibs[i] = o; sibs[i + d] = r.menu; }
      else if (m && r.s){ const i = order.findIndex(it => same(it, r.s)), j = i + d; if (i < 0 || j < 0 || j >= order.length) continue; const o = order[j]; if (rs.some(x => x.s && same(x.s, o))) continue; [order[i], order[j]] = [order[j], order[i]]; }
    }
    if (m && rs.some(r => r.s)){
      m.order = order;
      const pos = new Map(order.map((x, i) => [x.lib + "|" + x.path, i])); // shown in the new order right away
      m.shown = (m.shown || []).slice().sort((a, b) => (pos.get(a.lib + "|" + a.path) ?? 1e9) - (pos.get(b.lib + "|" + b.path) ?? 1e9));
    }
    await saveMenus(); orgDraw();
  }
  // drag and drop: put row r just before (or after) row t, in the same list
  async function orgDrop(r, t, after){
    if (!t || r.key === t.key) return;
    const m = menuById(Org.R.menu);
    if (r.kind === "menu" && t.kind === "menu"){
      const sibs = kidsOf(Org.R.menu), slots = sibs.map(x => menus.indexOf(x)).sort((a, b) => a - b);
      const order = sibs.filter(x => x !== r.menu); let j = order.indexOf(t.menu) + (after ? 1 : 0); order.splice(j, 0, r.menu);
      slots.forEach((slot, i) => { menus[slot] = order[i]; });
    } else if (m && r.s && t.s){
      const same = (a, b) => a.lib === b.lib && a.path === b.path;
      const order = (m.shown || []).map(s => ({lib: s.lib, path: s.path})).filter(x => !same(x, r.s));
      order.splice(order.findIndex(x => same(x, t.s)) + (after ? 1 : 0), 0, {lib: r.s.lib, path: r.s.path});
      m.order = order;
      const pos = new Map(order.map((x, i) => [x.lib + "|" + x.path, i]));
      m.shown = (m.shown || []).slice().sort((a, b) => (pos.get(a.lib + "|" + a.path) ?? 1e9) - (pos.get(b.lib + "|" + b.path) ?? 1e9));
    } else return toast("Menus and the things in a menu are kept apart: drop it beside one of its own kind.");
    await saveMenus(); orgDraw();
  }
  /* the ⠿ handle: press, drag up or down, let go (mouse, finger or pen) */
  function dragHandle(r){
    const h = el("span", {class: "mo-drag", title: "Drag to move it up or down", "aria-hidden": "true"}, "⠿");
    h.addEventListener("click", e => e.stopPropagation());
    h.addEventListener("pointerdown", e => {
      e.preventDefault(); e.stopPropagation();
      const row = h.closest(".fm-row"), list = row?.parentElement; if (!list) return;
      h.setPointerCapture(e.pointerId); row.classList.add("mo-dragging");
      let over = null, after = false, scrollT = 0;
      const mark = () => { for (const x of list.querySelectorAll(".mo-over-a,.mo-over-b")) x.classList.remove("mo-over-a", "mo-over-b"); if (over) over.classList.add(after ? "mo-over-b" : "mo-over-a"); };
      const move = ev => {
        const lr = list.getBoundingClientRect();
        clearInterval(scrollT); // near the top or bottom edge: scroll the list
        if (ev.clientY < lr.top + 30) scrollT = setInterval(() => list.scrollTop -= 12, 30); else if (ev.clientY > lr.bottom - 30) scrollT = setInterval(() => list.scrollTop += 12, 30);
        over = null;
        for (const x of list.children){ const b = x.getBoundingClientRect(); if (ev.clientY >= b.top && ev.clientY < b.bottom && x !== row && x._row && x._row.kind !== "up"){ over = x; after = ev.clientY > b.top + b.height / 2; } }
        mark();
      };
      const up = () => {
        clearInterval(scrollT); h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
        row.classList.remove("mo-dragging"); const t = over?._row; over = null; mark();
        if (t) orgDrop(r, t, after);
      };
      h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
    });
    return h;
  }
  async function orgPic(){
    const r = pickedR().find(x => x.s); const m = menuById(Org.R.menu); if (!r || !m) return;
    m.pic = {lib: r.s.lib, path: r.s.path}; await saveMenus(); orgDraw(); toast(`${m.name} shows the picture of ${r.name} now.`);
  }
  async function orgDel(){
    const rs = pickedR(); if (!rs.length) return;
    const ms = rs.filter(r => r.kind === "menu"), its = rs.filter(r => r.s);
    if (ms.length && !await ask(`Delete ${ms.length === 1 ? "the menu “" + ms[0].name + "”" : ms.length + " menus"}? What's in ${ms.length === 1 ? "it" : "them"} stays on the server, and submenus move up a level.`, "Delete")) return orgDraw();
    const m = menuById(Org.R.menu);
    if (m && its.length){
      const keys = new Set(its.map(r => r.s.lib + "|" + r.s.path)); m.items = m.items.filter(it => !keys.has(it.lib + "|" + it.path));
      for (const r of its) if (r.s.auto || (m.sources || []).some(src => covers(src, r.s.lib, r.s.path))) m.hidden = [...(m.hidden || []), {lib: r.s.lib, path: r.s.path}]; // from a folder: kept out from now on
    }
    const srcs = rs.filter(r => r.kind === "source");
    if (m && srcs.length){ const ks = new Set(srcs.map(r => r.key)); m.sources = (m.sources || []).filter(x => !ks.has("s:" + x.lib + "|" + x.path)); }
    for (const r of ms){ for (const k of kidsOf(r.menu.id)) k.parent = r.menu.parent || ""; menus = menus.filter(x => x !== r.menu); }
    Org.R.sel.clear(); await saveMenus(); orgDraw();
  }
  function orgKeys(e){
    if (!Org.view || document.querySelector(".scrim")) return;
    const k = e.key, side = Org.side, rows = side ? rightRows() : leftRows(), P = side ? Org.R : Org.L;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === "Escape"){ stop(); return orgClose(); }
    if (k === "Tab"){ stop(); Org.side = side ? 0 : 1; return orgDraw(); }
    if (k === "ArrowDown" || k === "ArrowUp"){
      stop();
      if (e.altKey && side) return orgOrder(k === "ArrowUp" ? -1 : 1);
      P.cur = Math.max(0, Math.min(rows.length - 1, P.cur + (k === "ArrowDown" ? 1 : -1))); return orgDraw();
    }
    if (k === "Enter"){ stop(); const r = rows[P.cur]; if (r) side ? orgEnterR(r) : orgEnter(r); return; }
    if (k === " " || k === "Insert"){ stop(); const r = rows[P.cur]; if (r && r.kind !== "up" && r.kind !== "lib"){ toggleSel(P.sel, r.key); P.cur = Math.min(rows.length - 1, P.cur + 1); } return orgDraw(); }
    if (k === "Backspace"){ stop(); return side ? orgEnterR({kind: "up"}) : orgEnter({kind: "up"}); }
    if (k === "F5"){ stop(); return orgPut(); }
    if (k === "F6"){ stop(); return orgMove(); }
    if (k === "F7"){ stop(); return orgNew(); }
    if (k === "F9"){ stop(); return orgFill(); }
    if ((e.ctrlKey || e.metaKey) && (k === "a" || k === "A") && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || "")){ stop(); return orgAll(Org.side); }
    if (k === "F2"){ stop(); return orgRename(); }
    if (k === "F8" || k === "Delete"){ stop(); return orgDel(); }
  }
  /* ---- playlists */
  let plOpen = null; // "all" (the list of playlists) or {id, room}
  const roomName = id => Rooms.byId(id)?.title || "a room";
  const itemName = it => { const n = niceName(baseOf(it.path)); return n.code ? `${n.show || baseOf(dirOf(it.path))} ${n.code}${n.title ? " · " + n.title : ""}` : n.title || baseOf(it.path); };
  const plLabel = p => (p.party ? "🎉 " : "") + p.name;
  const plWhere = p => !p.room ? "just you" : `${p.party ? "watch party in" : "shared in"} ${roomName(p.room)}${WatchLists.mineOf(p) ? "" : " by " + (p.by || "someone")}`;
  const newList = async () => { const n = await askText("New playlist", "", "Playlist name"); return n ? WatchLists.create(n) : null; };
  function addTo(items){
    const pls = WatchLists.all().filter(p => WatchLists.canEdit(p));
    modal(items.length === 1 ? `Add “${itemName(items[0])}” to…` : `Add ${items.length} videos to…`, body => {
      const add = async p => {
        try { p.items = [...p.items, ...items.map(x => ({lib: x.lib, path: x.path, ...(p.party ? {by: Me.name} : {})}))]; await WatchLists.save(p); closeModal(); toast(`Added to ${p.name}.`); draw(); }
        catch (e){ toast(e.message || "Couldn't save that."); }
      };
      body.append(el("div", {class: "m-list"},
        ...pls.map(p => el("button", {class: "m-row", onclick: () => add(p)}, p.party ? "" : "☰ ", plLabel(p), el("small", {}, `  ${p.items.length} · ${plWhere(p)}`))),
        el("button", {class: "m-row dir", onclick: async () => { const p = await newList(); if (p) add(p); }}, "+ New playlist…")));
    });
  }
  /* play a list: by yourself, or together (in the room it's shared in, else the room you're in) */
  function playList(p, i = 0, withOthers = false){
    const it = p.items[i]; if (!it) return;
    const pl = {id: p.id, room: p.room, i};
    if (withOthers){
      const room = (p.room && Rooms.byId(p.room)) || (R() && !isVault(R()) ? R() : visibleRooms()[0]); if (!room) return;
      if (room !== R()) selectRoom(room);
      together = true; sessRoom = room;
      play(it.lib, it.path, {keepTogether: true, pl}).then(tick);
      return;
    }
    play(it.lib, it.path, {pl});
  }
  function shareMenu(p){
    const rooms = visibleRooms();
    modal(`Share “${p.name}”`, body => {
      const go = async (room, party) => { try { const m = await WatchLists.move(p, room, party); plOpen = {id: m.id, room: m.room}; closeModal(); toast(!room ? "Only you can see it now." : party ? `Now a watch party list in ${roomName(room)}.` : `Shared in ${roomName(room)}.`); draw(); } catch (e){ toast(e.message || "Couldn't do that."); } };
      body.append(
        el("p", {class: "note"}, "To watch: people in the room can play it or save their own copy, and only you change it. As a watch party list: everyone in the room can add videos and change the order too."),
        el("div", {class: "m-list"},
          ...rooms.flatMap(r => [
            r.id === p.room && !p.party ? null : el("button", {class: "m-row", onclick: () => go(r.id, false)}, "Share in ", el("b", {}, r.title), " to watch"),
            r.id === p.room && p.party ? null : el("button", {class: "m-row", onclick: () => go(r.id, true)}, "🎉 Make it a watch party list in ", el("b", {}, r.title))]),
          p.room ? el("button", {class: "m-row dir", onclick: () => go("", false)}, "Stop sharing (keep it just for me)") : null));
    });
  }
  // a small browser of the video libraries, for adding to a list without leaving it (or the video)
  function pickVideos(p){
    let at = {lib: "", path: ""};
    modal(`Add to ${p.name}`, async body => {
      const box = el("div", {class: "m-list"}); body.append(box);
      const show = async () => {
        box.replaceChildren(el("p", {class: "note"}, "Opening…"));
        if (!at.lib){ box.replaceChildren(...MediaHub.kind("video").map(l => el("button", {class: "m-row dir", onclick: () => { at = {lib: l.id, path: ""}; show(); }}, "▸ ", l.name))); return; }
        let ls; try { ls = await MediaHub.json("list", at); } catch (e){ box.replaceChildren(el("p", {class: "note"}, e.message)); return; }
        const up = at.path ? at.path.split("/").slice(0, -1).join("/") : null;
        box.replaceChildren(
          el("button", {class: "m-row", onclick: () => { at = up === null ? {lib: "", path: ""} : {lib: at.lib, path: up}; show(); }}, "‹ Back"),
          ...ls.dirs.slice().sort((a, b) => natural(a.name, b.name)).map(d => el("button", {class: "m-row dir", onclick: () => { at = {lib: at.lib, path: (at.path ? at.path + "/" : "") + d.name}; show(); }}, "▸ ", d.name)),
          ...ls.files.slice().sort(byEpisode).map(f => { const it = {lib: at.lib, path: (at.path ? at.path + "/" : "") + f.name};
            return el("button", {class: "m-row", onclick: async e => {
              const b = e.currentTarget; const cur = WatchLists.get(p.id, p.room) || p;
              cur.items = [...cur.items, {...it, ...(cur.party ? {by: Me.name} : {})}];
              try { await WatchLists.save(cur); b.disabled = true; b.prepend("✓ "); draw(); } catch (x){ toast(x.message || "Couldn't save that."); }
            }}, "+ ", itemName(it)); }));
      };
      show();
    });
  }
  function playlistsView(){
    const top = el("nav", {class: "w-crumbs"}, el("button", {class: "wcrumb", onclick: () => { plOpen = null; draw(); }}, "Home"), el("span", {}, "›"),
      el("button", {class: "wcrumb", onclick: () => { plOpen = "all"; draw(); }}, "Playlists"));
    if (plOpen !== "all"){
      const p = WatchLists.get(plOpen.id, plOpen.room);
      if (!p){ plOpen = "all"; return playlistsView(); }
      top.append(el("span", {}, "›"), el("b", {}, plLabel(p)));
      return [top, ...listBody(p, true)];
    }
    const all = WatchLists.all(), mine = all.filter(p => WatchLists.mineOf(p)), others = all.filter(p => !WatchLists.mineOf(p));
    const row = p => el("button", {class: "m-row dir", onclick: () => { plOpen = {id: p.id, room: p.room}; draw(); }}, p.party ? "" : "☰ ", plLabel(p),
      el("small", {}, `  ${p.items.length} ${p.items.length === 1 ? "video" : "videos"} · ${plWhere(p)}`));
    return [top,
      el("h3", {}, "Your playlists"),
      el("div", {class: "m-list"},
        ...mine.map(row),
        el("button", {class: "m-row", onclick: async () => { const p = await newList(); if (p){ plOpen = {id: p.id, room: ""}; draw(); } }}, "+ New playlist…")),
      el("p", {class: "note", style: "margin-top:8px"}, "Playlists are yours alone until you share one. Share it in a room to watch (others can play it or save a copy), or as a 🎉 watch party list everyone there can add to." + (!Vault.room ? " (Start your journal and your own playlists follow you to your other devices too.)" : "")),
      others.length ? el("h3", {}, "Shared with you") : null,
      others.length ? el("div", {class: "m-list"}, ...others.map(row)) : null];
  }
  // the list itself: in Playlists, and under the video while it plays (full = with the header buttons)
  function listBody(p, full){
    const edit = WatchLists.canEdit(p), mine = WatchLists.mineOf(p);
    const save = async () => { try { await WatchLists.save(p); } catch (e){ toast(e.message); } draw(); };
    const move = (i, d) => { const j = i + d; if (j < 0 || j >= p.items.length) return; [p.items[i], p.items[j]] = [p.items[j], p.items[i]]; save(); };
    const owner = mine || Server.isMod(); // sharing and deleting: its maker, or a moderator
    const playingIdx = now ? p.items.findIndex(x => x.lib === now.lib && x.path === now.path) : -1;
    return [
      full ? el("p", {class: "note"}, !p.room ? "Only you can see this one."
        : p.party ? `A watch party list in ${roomName(p.room)}${mine ? "" : ", made by " + (p.by || "someone")}: everyone there can add videos and change the order.`
        : mine ? `Shared in ${roomName(p.room)}. People there can play it or save a copy; only you change it.` : `Shared in ${roomName(p.room)} by ${p.by || "someone"}. Save a copy to make your own changes.`) : null,
      el("div", {class: "setrow w-upbar"},
        full ? el("button", {class: "btn primary", disabled: !p.items.length, onclick: () => playList(p, 0)}, "▶ Play") : null,
        full ? el("button", {class: "btn", disabled: !p.items.length, title: p.room ? `Watch it together in ${roomName(p.room)}` : "Watch it together in the room you're in", onclick: () => playList(p, 0, true)}, "🎉 Play together") : null,
        edit ? el("button", {class: "btn", onclick: () => pickVideos(p)}, "+ Add videos") : null,
        full && mine ? el("button", {class: "btn", onclick: async () => { const n = await askText("Rename playlist", p.name); if (n){ p.name = n; save(); } }}, "Rename") : null,
        full && owner ? el("button", {class: "btn", onclick: () => shareMenu(p)}, p.room ? "Sharing…" : "Share…") : null,
        full && !mine ? el("button", {class: "btn", onclick: async () => { const c = await WatchLists.copy(p); plOpen = {id: c.id, room: ""}; toast("Saved a copy in your playlists."); draw(); }}, "Save a copy") : null,
        full && owner ? el("button", {class: "btn danger", onclick: async () => { if (await ask(`Delete the playlist “${p.name}”? (The videos stay on the server.)`, "Delete")){ await WatchLists.remove(p).catch(() => {}); plOpen = "all"; draw(); } }}, "Delete") : null),
      p.items.length ? el("div", {class: "w-files"}, ...p.items.map((it, i) => {
        const rec = WatchLog.get(it.lib, it.path), gone = !MediaHub.lib(it.lib);
        return el("div", {class: "w-file" + (rec?.done ? " seen" : "") + (i === playingIdx ? " now" : "")},
          el("button", {class: "w-play", disabled: gone, onclick: () => playList(p, i, together && !!now)},
            gone ? el("span", {class: "w-epic-none"}) : thumbImg(it.lib, it.path, "w-epic", () => el("span", {class: "w-epic-none"})),
            el("span", {class: "w-code"}, i === playingIdx ? "▶" : String(i + 1)),
            el("span", {class: "w-name"}, itemName(it), gone ? el("small", {class: "warn"}, " · this library isn't shared with you") : null, p.party && it.by ? el("small", {}, ` · added by ${it.by}`) : null),
            el("small", {}, rec?.done ? "✓ Watched" : rec?.pos > 20 ? `${fmtDur(rec.pos)} of ${fmtDur(rec.dur)}` : ""),
            progressBar(rec)),
          edit ? el("button", {class: "btn icon", title: "Move up", "aria-label": "Move up", disabled: i === 0, onclick: () => move(i, -1)}, "↑") : null,
          edit ? el("button", {class: "btn icon", title: "Move down", "aria-label": "Move down", disabled: i === p.items.length - 1, onclick: () => move(i, 1)}, "↓") : null,
          edit ? el("button", {class: "btn icon", title: "Take out of this list", "aria-label": "Take out of this list", onclick: () => { p.items.splice(i, 1); save(); }}, "✕") : null);
      })) : el("p", {class: "note"}, edit ? "Empty for now. Press “+ Add videos”, or + beside any video." : "Empty for now.")];
  }
  // "☰ Marathon · 3 of 10" above the video while a playlist plays (press it to see the list)
  function plNote(){
    const pl = curList(); if (!pl) return null;
    const p = WatchLists.get(pl.id, pl.room); if (!p) return null;
    const i = p.items.findIndex(x => x.lib === now.lib && x.path === now.path);
    return el("button", {class: "btn w-plnote" + (partyOpen ? " on" : ""), title: "Show the list under the video", onclick: () => { partyOpen = !partyOpen; draw(); }},
      `${p.party ? "🎉 " : "☰ "}${p.name}${i >= 0 ? ` · ${i + 1} of ${p.items.length}` : ""}`);
  }
  /* which list this video belongs to: the one it was started from, or the one the person you're
     watching with is playing */
  function curList(){
    if (!now) return null;
    if (now.pl && WatchLists.get(now.pl.id, now.pl.room)) return now.pl;
    return null;
  }
  let partyOpen = false;
  // the list under the video, so everyone at a watch party can add or reorder
  function partyPanel(){
    const pl = curList(); if (!pl || !partyOpen) return null;
    const p = WatchLists.get(pl.id, pl.room); if (!p) return null;
    return el("div", {class: "w-party"}, el("h3", {}, plLabel(p)), ...listBody(p, false));
  }

  /* 🖼: choose a cover picture for a folder (a show or a season) or one video, or take it off again.
     Seasons and episodes without their own picture show the nearest cover above them. */
  let artV = 0;
  function artBtn(l, p, name, has){
    return el("button", {class: "btn icon w-artbtn", title: "Cover picture", "aria-label": "Cover picture for " + name, onclick: e => {
      e.stopPropagation();
      if (!has) return chooseArt(l, p);
      const at = e.currentTarget.getBoundingClientRect();
      const m = el("div", {class: "w-artmenu", style: `top:${Math.round(at.bottom + 4)}px;left:${Math.round(Math.max(8, Math.min(innerWidth - 230, at.right - 220)))}px`},
        el("button", {onclick: () => { close(); chooseArt(l, p); }}, "🖼 Choose a new picture…"),
        el("button", {onclick: () => { close(); sendArt(l, p, null); }}, "✕ Remove this picture"));
      const close = () => { m.remove(); removeEventListener("pointerdown", away, true); };
      const away = ev => { if (!m.contains(ev.target)) close(); };
      document.body.append(m); setTimeout(() => addEventListener("pointerdown", away, true));
    }}, "🖼");
  }
  function chooseArt(l, p){
    const inp = el("input", {type: "file", accept: "image/jpeg,image/png,image/webp", style: "display:none"});
    inp.onchange = () => { const f = inp.files[0]; inp.remove(); if (f) sendArt(l, p, f); };
    document.body.append(inp); inp.click();
  }
  async function sendArt(l, p, f){
    if (f && f.size > 30 * 1048576) return toast("That picture is too big (30 MB at most).");
    const r = await Net.fetch(MediaHub.action("/hub/media/setart", {lib: l, path: p, ...(f ? {} : {remove: 1})}),
      {method: "POST", body: f ? new Uint8Array(await f.arrayBuffer()) : "", timeout: 120000}).catch(() => null);
    if (!r || !r.ok){ let why = ""; try { why = (await r.json()).error; } catch {} return toast(why || "Couldn't change the picture."); }
    artV = Date.now(); toast(f ? "Cover picture saved." : "Cover picture removed.");
    open(lib, path);
  }
  function folder(){
    if (loading) return [el("p", {class: "note"}, "Opening…")];
    if (err) return [el("p", {class: "note"}, err), el("button", {class: "btn", onclick: () => open(lib, path)}, "↻ Try again")];
    if (!list) return [];
    const dirs = list.dirs.filter(d => !isOff(lib, (path ? path + "/" : "") + d.name)).sort((a, b) => natural(a.name, b.name));
    const base = n => n.split("/").pop();
    const files = list.files.slice().sort((a, b) => byEpisode({name: base(a.name)}, {name: base(b.name)}));
    const out = [MediaHub.uploadBar(lib, path, "videos", "video/*,.mkv,.avi,.mov,.m4v,.webm,.srt,.vtt,.jpg,.png", p => open(lib, p)),
      files.length + dirs.filter(d => d.play).length > 1 ? el("div", {class: "setrow w-upbar"}, el("button", {class: "btn", onclick: () => addTo([...files.map(f => ({lib, path: (path ? path + "/" : "") + f.name})), ...dirs.filter(d => d.play).map(d => ({lib, path: (path ? path + "/" : "") + d.name + "/" + d.play}))])}, "+ Add all to a playlist")) : null];
    const canArt = Server.manages(); // admins and managers look after the pictures
    freshMenus();
    if (canMenus) out.push(el("div", {class: "setrow w-upbar"}, el("button", {class: "btn", onclick: () => { Org.L.lib = lib; Org.L.path = path; orgOpen(""); }}, "🗂 Organize menus")));
    // folders (collections, shows) first, then movies: a folder holding one movie is its poster and
    // plays it; the movies further down in collections are here too (movies.go)
    const shelves = dirs.filter(d => !d.play), movies = dirs.filter(d => d.play).sort((a, b) => natural(base(a.name), base(b.name)));
    if (shelves.length) out.push(el("div", {class: "w-grid"}, ...shelves.map(d => {
      const dp = (path ? path + "/" : "") + d.name;
      return el("div", {class: "w-fwrap"},
        el("button", {class: "w-folder", onclick: () => open(lib, dp)},
          art(lib, dp, d.art, "w-poster", d.cover || list.cover),
          el("b", {}, d.name), el("small", {}, d.unreadable ? "The server isn't allowed to open this folder" : d.count ? `${d.count} ${d.count === 1 ? "item" : "items"}` : "")),
        canArt ? artBtn(lib, dp, d.name, !!d.art && /^poster\./i.test(d.art)) : null,
        null);
    })));
    if (movies.length) out.push(el("div", {class: "w-grid"}, ...movies.map(d => {
      const dp = (path ? path + "/" : "") + d.name, vp = dp + "/" + d.play, rec = WatchLog.get(lib, vp);
      return el("div", {class: "w-fwrap w-movie" + (rec?.done ? " seen" : "")},
        el("button", {class: "w-folder", title: "Play " + base(d.name), onclick: () => play(lib, vp, {from: path})},
          art(lib, dp, d.art, "w-poster", d.cover || list.cover),
          el("b", {}, base(d.name)),
          // the folders it's in always show, so two movies with the same name can be told apart
          d.in ? el("small", {class: "w-in"}, "in " + d.in.split("/").join(" › ")) : null,
          el("small", {}, rec?.done ? "✓ Watched" : rec?.pos > 20 ? `${fmtDur(rec.pos)} of ${fmtDur(rec.dur)}` : ""),
          progressBar(rec)),
        el("div", {class: "w-mbtns"},
          el("button", {class: "btn icon", title: "Open the folder", "aria-label": "Open the folder " + base(d.name), onclick: () => open(lib, dp)}, "📁"),
          el("button", {class: "btn icon", title: "Add to a playlist", "aria-label": "Add " + base(d.name) + " to a playlist", onclick: () => addTo([{lib, path: vp}])}, "+"),
          canArt ? artBtn(lib, dp, base(d.name), !!d.art && /^poster\./i.test(d.art)) : null));
    })));
    if (files.length) out.push(el("div", {class: "w-files"}, ...files.map(f => {
      const p = (path ? path + "/" : "") + f.name, rec = WatchLog.get(lib, p), info = niceName(base(f.name));
      return el("div", {class: "w-file" + (rec?.done ? " seen" : "")},
        el("button", {class: "w-play", onclick: () => play(lib, p)},
          thumbImg(lib, p, "w-epic", () => el("span", {class: "w-epic-none"})),
          el("span", {class: "w-code"}, info.code ? `E${info.ep}` : "▶"),
          el("span", {class: "w-name"}, info.code ? (info.title || `Episode ${info.ep}`) : info.title,
            f.iffy ? el("small", {class: "warn"}, " · needs ffmpeg on the server") : null,
            f.in ? el("small", {class: "w-in"}, " · in " + f.in.split("/").join(" › ")) : null),
          el("small", {}, rec?.done ? "✓ Watched" : rec?.pos > 20 ? `${fmtDur(rec.pos)} of ${fmtDur(rec.dur)}` : ""),
          progressBar(rec)),
        el("button", {class: "btn icon", title: rec?.done ? "Mark as not watched" : "Mark as watched", "aria-label": rec?.done ? "Mark as not watched" : "Mark as watched",
          onclick: () => { WatchLog.set(lib, p, {done: !rec?.done, pos: rec?.done ? 0 : (rec?.pos || 0), dur: rec?.dur || 0}, true); draw(); }}, rec?.done ? "↺" : "✓"),
        el("button", {class: "btn icon", title: "Add to a playlist", "aria-label": "Add " + f.name + " to a playlist", onclick: () => addTo([{lib, path: p}])}, "+"),
        canArt ? artBtn(lib, p, f.name, !!f.art && /-poster\.[a-z]+$/i.test(f.art)) : null,
        el("button", {class: "btn icon", title: "Download", "aria-label": "Download " + f.name, onclick: () => MediaHub.download(lib, p)}, "⇩"));
    })));
    if (list.more) out.push(el("p", {class: "note"}, "This shows the first 3,000 movies. Open a folder above to see the rest."));
    if ((list.lost || []).length) out.push(el("p", {class: "note warn"},
      `${list.lost.length === 1 ? `“${list.lost[0]}” is a video that has` : `${list.lost.length} videos here have`} lost the ending of ${list.lost.length === 1 ? "its" : "their"} name (like .mkv or .mp4), so ${list.lost.length === 1 ? "it can't" : "they can't"} play. `,
      Server.isAdmin() && typeof ServerFiles !== "undefined" && Server.on("serverFiles") ? el("button", {class: "btn", onclick: () => ServerFiles.open && ServerFiles.open()}, "Open Server files") : null,
      Server.isAdmin() ? " Open the folder in Server files and press 🩹 Fix extensions." : " Ask an admin to press 🩹 Fix extensions for this folder in Server files."));
    if (!dirs.length && !files.length && !(list.lost || []).length) out.push(el("p", {class: "note"}, "Nothing playable in this folder. (Watch shows videos: .mp4, .mkv, .avi, .mov, .webm, .ts, .wmv, .mpg and the like.)"),
      list.nskipped ? el("p", {class: "note"}, `The server sees ${list.nskipped} ${list.nskipped === 1 ? "thing" : "things"} here that ${list.nskipped === 1 ? "isn't" : "aren't"} shown: `,
        (list.skipped || []).map(x => `“${x.name}” (${x.why})`).join(", ") + (list.nskipped > (list.skipped || []).length ? "…" : "") + ".") : null);
    return out.filter(Boolean);
  }

  /* ---- the player
     "direct": the browser plays the file as it is, with its own controls.
     "fixed":  the server converts the sound (or the whole file) as it streams. The stream always
               starts at 0, so `offset` remembers where in the real video it began, and moving the
               time means asking the server to start again from there. */
  let mode = "direct", offset = 0, probe = null, theater = false, wakeT = 0, x264 = false, small = false, aac = false;
  /* Sol Light's own play/pause/seek (restarting a converted stream, following someone, switching to a
     converted picture) must not count as you taking control, or the others get paused or pulled back. */
  let quietUntil = 0, stalls = [];
  const quiet = ms => { quietUntil = Math.max(quietUntil, Date.now() + ms); };
  // can this device show this kind of picture? (HEVC/H.265 needs a decoder many PCs don't have)
  const CODEC_TYPES = {hevc: ['video/mp4; codecs="hvc1.1.6.L93.B0"', 'video/mp4; codecs="hev1.1.6.L93.B0"'], av1: ['video/mp4; codecs="av01.0.08M.08"'], vp9: ['video/webm; codecs="vp9"', 'video/mp4; codecs="vp09.00.40.08"']};
  function canShow(codec){
    const ts = CODEC_TYPES[codec]; if (!ts) return true;
    const v = document.createElement("video");
    return ts.some(t => v.canPlayType(t) === "probably" || (window.MediaSource && MediaSource.isTypeSupported && MediaSource.isTypeSupported(t)));
  }
  const T = () => { if (!video) return 0; const t = (mode === "fixed" ? offset : 0) + (video.currentTime || 0), d = D(); return d > 0 ? Math.min(t, d) : t; };
  const D = () => !video ? 0 : mode === "fixed" ? (probe && probe.duration) || 0 : (isFinite(video.duration) ? video.duration : 0);
  function seekTo(t, play){
    if (!video) return;
    t = Math.max(0, Math.min(t, (D() || 1e9) - 1));
    if (mode !== "fixed"){ video.currentTime = t; if (play) video.play().catch(() => {}); return; }
    startStream(t, play ?? !video.paused);
  }
  // a converted stream begins at the keyframe at or before the time asked for; ask the server
  // where that is so the clock stays right
  let streamSeq = 0;
  async function startStream(t, playIt){
    const seq = ++streamSeq, v = video;
    let at = t;
    if (probe && probe.mode === "remux" && !x264 && t > 0) try { at = (await MediaHub.json("seekpoint", {lib: now.lib, path: now.path, start: t.toFixed(2)})).at; } catch {}
    if (seq !== streamSeq || v !== video || native) return;
    offset = Math.max(0, at);
    quiet(20000);
    video.addEventListener("playing", () => { quietUntil = Date.now() + 800; }, {once: true});
    video.src = MediaHub.vsrc("stream", {lib: now.lib, path: now.path, start: offset.toFixed(3), ...(x264 ? {v: "x264"} : {}), ...(small ? {h: "720"} : {}), ...(aac ? {a: "aac"} : {}), ...(audioPick ? {at: audioTrack} : {})});
    if (playIt) video.play().catch(() => {});
    reloadSubs(); updateBar();
  }
  async function play(l, p, opts = {}){
    if (LinkPlay.on()) LinkPlay.close();
    clearInterval(nextT);
    const name = baseOf(p);
    now = {lib: l, path: p, name, info: niceName(name), subs: [], pl: opts.pl || null};
    { const t = now.info; History.add("watch", t.show || (t.code ? baseOf(dirOf(dirOf(p))) || baseOf(dirOf(p)) : t.title), t.show || t.code ? `${t.code || ""}${t.title ? " · " + t.title : ""}`.replace(/^ · /, "") : ""); } triedConvert = false; audioTrack = 0; audioPick = false; subPick = -1;
    lib = l; path = opts.from != null ? opts.from : dirOf(p); // Back goes to where it was started from
    try { const ls = await MediaHub.json("list", {lib: l, path: dirOf(p)}); now.dir = ls; now.subs = (ls.files.find(f => f.name === name) || {}).subs || []; } catch {}
    probe = null;
    // a big file on a slow disk can take a while to check the first time; try twice before guessing
    for (let i = 0; i < 2 && !probe; i++) try { probe = await MediaHub.json("probe", {lib: l, path: p}, 45000); } catch {}
    small = false; stalls = []; aac = false;
    // subtitles inside the file go after any .srt/.vtt files beside it
    for (const s of (probe && probe.subs) || []) now.subs.push(`#${s.n}#${s.lang || ""}#${s.title || ""}`);
    // the sound track in the language wanted (Settings › Videos), picked out by the server when needed
    const auds = (probe && probe.audios) || [];
    audioTrack = chooseAudio(auds); audioPick = audioNeedsPick(auds, audioTrack);
    x264 = !!(probe && probe.video && probe.mode !== "noffmpeg" && probe.mode !== "transcode" && !canShow(probe.video));
    mode = x264 || (probe && (probe.mode === "remux" || probe.mode === "transcode")) ? "fixed" : "direct";
    if (audioPick && !probe.noFFmpeg && probe.mode !== "noffmpeg") mode = "fixed"; // the server picks the track out
    else if (probe && (probe.noFFmpeg || probe.mode === "noffmpeg")){ audioTrack = 0; audioPick = false; }
    // surround sound: browsers fold it down to two speakers by dropping the bass and quieting the
    // voices (that's the tinny sound), so the server folds it down properly instead
    if (mode === "direct" && probe && probe.channels > 2 && probe.mode !== "noffmpeg"){ aac = true; mode = "fixed"; }
    if (!opts.keepTogether && !opts.joining){ together = false; sessRoom = R(); }
    ctl = opts.joining ? 0 : Date.now();
    native = false;
    buildPlayer(opts.at);
    if (phonePlayer()) nativeGo(startFor(opts.at));
    draw();
    checkActivity();
  }
  /* ---- the phone's own player. The in-app player can't play videos on some phones, so there
     videos open in Android's player by default ("Play inside Sol Light" switches back). */
  let native = false;
  const phonePlayer = () => Net.native() && !!window.SolLightAndroid?.playVideo && localStorage.getItem("sl.vnative") !== "0";
  function startFor(at){ const rec = WatchLog.get(now.lib, now.path); return at != null ? at : rec && !rec.done && rec.pos > 20 ? rec.pos - 3 : 0; }
  function nativeGo(start){
    if (!now) return;
    native = true;
    if (video){ video.pause(); video.removeAttribute("src"); video.load(); }
    const base = {lib: now.lib, path: now.path, via: "phone", ...(audioPick ? {at: audioTrack} : {})};
    const st = Math.max(0, start || 0).toFixed(3);
    // what the phone's player tries, in order: the file as it is (it plays most MKVs and MP4s),
    // then the server converting the sound only, then the sound and picture (smaller), both as MPEG-TS
    const soundOnly = {url: MediaHub.url("stream", {...base, start: st, a: "aac", f: "hls"}), base: +st, seek: 0};
    const tries = audioPick ? [] : [{url: MediaHub.url("file", base), base: 0, seek: +st}]; // another language: the server picks it out
    if (audioPick) tries.push(soundOnly);
    else if (probe && probe.channels > 2) tries.unshift(soundOnly); // surround: the server's mix-down sounds better than the phone's
    else if (probe && probe.video === "h264") tries.push(soundOnly);
    tries.push({url: MediaHub.url("stream", {...base, start: st, v: "x264", h: "720", a: "aac", f: "hls"}), base: +st, seek: 0});
    extBase = 0;
    if (playerChoice().startsWith("x:")){ otherApp(+st); return; }
    try { SolLightAndroid.playVideo(JSON.stringify({tries, title: now.name, dur: (probe && probe.duration) || 0, lib: now.lib, path: now.path, thumb: probe && !probe.noFFmpeg ? MediaHub.url("thumb", {lib: now.lib, path: now.path}) : ""})); } catch { native = false; }
  }
  // another video app on the phone: it gets a link to just this file, without the sign-in key
  async function otherApp(start){
    const v = now;
    try {
      // another sound track: the app gets the server's conversion with that track, since it can't choose one itself
      const r = await MediaHub.json("link", {lib: v.lib, path: v.path, ...(audioPick ? {at: audioTrack, start: Math.max(0, start).toFixed(1)} : {})});
      extBase = audioPick ? Math.max(0, start) : 0; // the conversion starts there, so the app counts from there
      SolLightAndroid.playIn(localStorage.getItem("sl.vapp") || "", Sync.hubURL(r.url), v.name, audioPick ? 0 : start, v.lib, v.path, (probe && probe.duration) || 0);
    } catch (e) { native = false; toast("Couldn't hand the video to the other app: " + (e.message || e)); draw(); }
  }
  // the phone's player closed: remember how far it got
  let extBase = 0;
  function nativeDone(sec, ended, vlib, vpath, vdur){
    if (extBase){ sec += extBase; extBase = 0; }
    const mine = now && native && (!vpath || (now.lib === vlib && now.path === vpath));
    if (!mine && !vpath) return;
    const L = mine ? now.lib : vlib, P = mine ? now.path : vpath;
    const dur = (mine && probe && probe.duration) || vdur || 0;
    const fin = !!ended || (dur > 60 && sec > dur - Math.min(30, dur * 0.03)); // the credits count as finished
    WatchLog.set(L, P, {done: fin, pos: fin ? 0 : Math.max(0, sec), dur}, true);
    if (!mine){ if (!now) draw(); return; }
    nativeAt = sec; draw();
    if (ended && autoNext()) nextCountdown();
  }
  let nativeAt = 0;
  function nativePanel(){
    const rec = now && WatchLog.get(now.lib, now.path);
    return el("div", {class: "w-native"},
      el("p", {}, rec && rec.done ? "Finished." : playerChoice().startsWith("x:") ? "Playing in another app." : "Playing in Sol Light's phone player."),
      el("div", {class: "setrow"},
        el("button", {class: "btn primary", onclick: () => nativeGo(rec && rec.done ? 0 : startFor(null))}, rec && !rec.done && rec.pos > 20 ? "▶ Carry on" : "▶ Play"),
        el("button", {class: "btn", onclick: () => { localStorage.setItem("sl.vnative", "0"); native = false; buildPlayer(startFor(null)); draw(); }}, "Play inside Sol Light instead")),
      el("div", {class: "setrow"}, el("label", {}, "Play videos in"), playerPicker(v => { if (v === "app"){ native = false; buildPlayer(startFor(null)); } draw(); })),
      el("p", {class: "note"}, "Watching together and the chat bubbles only work in Sol Light's in-app player. You can change this in Settings › Videos too."));
  }
  function buildPlayer(at){
    if (video){ video.pause(); video.removeAttribute("src"); video.load(); }
    quiet(8000);
    video = el("video", {autoplay: true, playsinline: true, preload: "auto", class: "w-video"});
    retries = 0; filling = 0; phoneSwitched = false;
    if (mode === "direct") video.addEventListener("playing", () => { quietUntil = Date.now() + 800; }, {once: true});
    if (mode === "direct"){ video.controls = true; video.setAttribute("controlslist", "nofullscreen"); }
    const rec = WatchLog.get(now.lib, now.path);
    const start = at != null ? at : rec && !rec.done && rec.pos > 20 ? rec.pos - 3 : 0;
    if (mode === "fixed") startStream(Math.max(0, start), true);
    else {
      video.src = MediaHub.vsrc("file", {lib: now.lib, path: now.path});
      video.addEventListener("loadedmetadata", () => { if (start > 0 && start < video.duration - 5) video.currentTime = start; }, {once: true});
    }
    video.addEventListener("error", () => {
      // the connection dropped: pick up from the same spot by itself, a few times, before giving up
      const v = video, code = v.error ? v.error.code : 0;
      if (Net.native() && !phoneSwitched){ // the phone: try the other way of loading before anything else
        phoneSwitched = true;
        localStorage.setItem("sl.vdirect", localStorage.getItem("sl.vdirect") === "1" ? "0" : "1");
        reconnect(); return;
      }
      // this device can't open the file as it is: have the server convert it (needs ffmpeg there)
      if (mode === "direct" && !triedConvert && probe && probe.video && !probe.noFFmpeg && probe.mode !== "noffmpeg"){
        triedConvert = true; x264 = true; mode = "fixed";
        const e = $("#wErr"); if (e){ e.hidden = false; e.textContent = "This device can't play this file as it is, so the server is converting it…"; }
        buildPlayer(T()); draw(); return;
      }
      if (Net.native() && window.SolLightAndroid?.playVideo){ // the in-app player can't do it here: the phone's player can
        localStorage.setItem("sl.vnative", "1"); nativeGo(T()); draw(); return;
      }
      if (code !== 4 && retries < 6 && !(probe && probe.mode === "noffmpeg")){ reconnect(); return; }
      const e = $("#wErr"); if (!e) return;
      e.hidden = false;
      e.textContent = probe && probe.mode === "noffmpeg" ? "This video needs converting to play here, and the server doesn't have ffmpeg yet. " + FFMPEG_HELP
        : probe && probe.noFFmpeg ? `This video can't be played as it is, and the server doesn't have ffmpeg to convert it. ${FFMPEG_HELP} [${code}]`
        : `This video couldn't be played (the server may be busy or unreachable). [${code}${v.error && v.error.message ? ": " + v.error.message : ""} · ${mode}${probe ? " · " + [probe.mode, probe.video, probe.audio].filter(Boolean).join("/") : " · no file check"}]`;
    });
    video.addEventListener("timeupdate", () => { if (Date.now() - saveT > 10000){ saveT = Date.now(); remember(false); } updateBar(); });
    video.addEventListener("pause", () => { remember(true); userCtl(); checkActivity(); updateBar(); });
    video.addEventListener("play", () => { userCtl(); checkActivity(); updateBar(); });
    if (mode === "direct") video.addEventListener("seeked", () => userCtl());
    video.addEventListener("playing", () => { const v = video; setTimeout(() => { if (v === video && !v.paused) retries = 0; }, 30000); });
    // ran out partway: wait until there's a good stretch ready before carrying on, instead of stop-start-stop
    video.addEventListener("seeking", () => { seekAt = Date.now(); });
    video.addEventListener("waiting", () => { if (mode === "direct") fill(); });
    // a converted stream that keeps running dry: the server can't convert it fast enough, so ask for a smaller picture
    video.addEventListener("waiting", () => {
      if (mode !== "fixed" || small || !(x264 || (probe && probe.mode === "transcode")) || Date.now() < quietUntil) return;
      stalls = stalls.filter(t => Date.now() - t < 120000); stalls.push(Date.now());
      if (stalls.length >= 2){ small = true; const was = !video.paused; startStream(T(), was); draw(); toast("The server couldn't convert this fast enough, so it's sending a smaller picture to keep it smooth."); }
    });
    video.addEventListener("ended", () => { remember(true, true); checkActivity(); const nb = $("#wNext"); if (nb) nb.classList.add("glowing"); if (autoNext() && (!together || curList())) nextCountdown(); });
    video.addEventListener("click", () => { if (mode === "fixed"){ video.paused ? video.play() : video.pause(); userCtl(true); } });
    // sound but no picture after a few seconds: this device can't show it, so have the server convert the picture
    if (!x264 && probe && probe.video && probe.mode !== "noffmpeg") video.addEventListener("playing", () => watchForPicture(video), {once: true});
    if (mode === "direct" && (!probe || probe.audio) && (!probe || probe.mode !== "noffmpeg")) video.addEventListener("playing", () => watchForSound(video), {once: true});
    if (mode === "direct") now.subs.forEach((s, i) => loadSub(s, i));
  }
  /* ---- keeping it going: a bigger buffer, and getting back on after a dropped connection */
  let retries = 0, filling = 0, lastT = 0, stuckSince = 0, seekAt = 0, phoneSwitched = false, triedConvert = false, audioTrack = 0, audioPick = false, subPick = -1;
  const FILL = 12; // seconds to have ready before carrying on after running out
  function ahead(){
    if (!video) return 0;
    const b = video.buffered, t = video.currentTime;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) > t) return b.end(i) - t;
    return 0;
  }
  function fill(){
    const v = video;
    if (!v || filling || v.paused || mode !== "direct" || !isFinite(v.duration)) return;
    if (v.seeking || Date.now() - seekAt < 4000 || v.currentTime < 1) return; // just jumped or just started: the browser fills up by itself
    filling = Date.now(); quiet(15000); v.pause(); updateBar();
    const check = () => {
      if (v !== video || !filling) return;
      const enough = ahead() >= FILL || v.currentTime + ahead() >= v.duration - 0.5 || Date.now() - filling > 12000;
      if (!enough) return void setTimeout(check, 300);
      filling = 0; quiet(1500); v.play().catch(() => {}); updateBar();
    };
    setTimeout(check, 300);
  }
  function reconnect(){
    if (!video || !now) return;
    retries++;
    const at = T(), was = !video.paused || filling, v = video;
    filling = 0;
    const e = $("#wErr"); if (e){ e.hidden = false; e.textContent = "Lost the connection to the server for a moment. Picking up where it stopped…"; }
    setTimeout(() => {
      if (v !== video || !now) return;
      quiet(8000);
      if (mode === "fixed") startStream(at, was);
      else {
        video.addEventListener("loadedmetadata", () => { video.currentTime = at; if (was) video.play().catch(() => {}); }, {once: true});
        video.src = MediaHub.vsrc("file", {lib: now.lib, path: now.path}); video.load();
      }
      video.addEventListener("playing", () => { const e = $("#wErr"); if (e) e.hidden = true; }, {once: true});
    }, Math.min(10000, 1000 * retries));
  }
  // playing but nothing has moved for a long while (no error, just stuck): start the connection again
  setInterval(() => {
    if (!video || !now || video.paused || filling || video.seeking){ stuckSince = 0; return; }
    const t = video.currentTime;
    if (t !== lastT){ lastT = t; stuckSince = 0; return; }
    if (!stuckSince){ stuckSince = Date.now(); return; }
    if (Date.now() - stuckSince > 25000 && retries < 6){
      stuckSince = 0;
      if (Net.native() && !phoneSwitched){ phoneSwitched = true; localStorage.setItem("sl.vdirect", localStorage.getItem("sl.vdirect") === "1" ? "0" : "1"); }
      reconnect();
    }
  }, 2000);

  /* Some PCs say they can play a format and then show only black (Edge with HEVC and no decoder).
     A frame that is really drawn calls requestVideoFrameCallback; if the time moves on and none
     comes, switch to the server's converted picture. */
  function watchForPicture(v){
    let frames = 0;
    const count = () => { frames++; if (frames < 3 && v === video) v.requestVideoFrameCallback(count); };
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(count);
    const t0 = v.currentTime;
    setTimeout(() => {
      if (v !== video || x264 || v.paused || v.currentTime - t0 < 1.5) return;
      const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
      const noPicture = v.requestVideoFrameCallback ? frames === 0 : (v.videoWidth === 0 || (q && q.totalVideoFrames === 0));
      if (noPicture) convertPicture();
    }, 4000);
  }
  /* Playing, but no sound has been decoded at all: the sound is in a format this device can't play. */
  function watchForSound(v){
    if (typeof v.webkitAudioDecodedByteCount !== "number") return;
    const t0 = v.currentTime;
    setTimeout(() => {
      if (v !== video || mode !== "direct" || v.paused || v.currentTime - t0 < 1.5) return;
      if (v.webkitAudioDecodedByteCount === 0) convertSound();
    }, 4000);
  }
  async function convertSound(){
    if (!video || !now || mode === "fixed") return;
    if (!probe){ const n = now; try { probe = await MediaHub.json("probe", {lib: n.lib, path: n.path}, 60000); } catch {} if (n !== now) return; }
    if (!probe || !probe.duration) return toast("The server couldn't check this video, so it can't convert the sound right now.");
    const t = T(), was = !video.paused;
    aac = true; mode = "fixed"; quiet(20000);
    buildPlayer(t); draw();
    if (!was) video.pause();
  }
  /* Sound running ahead of the picture: this computer can't decode the picture fast enough (big
     HEVC files on an older PC). Have the server send a smaller, easy picture instead. */
  let qLast = null;
  setInterval(() => {
    if (!video || !now || video.paused || video.readyState < 3 || !video.getVideoPlaybackQuality || Date.now() < quietUntil){ qLast = null; return; }
    const q = video.getVideoPlaybackQuality();
    if (qLast){
      const tot = q.totalVideoFrames - qLast.totalVideoFrames, drop = q.droppedVideoFrames - qLast.droppedVideoFrames;
      if (tot > 40 && drop / tot > 0.2 && !small && probe && probe.video && probe.mode !== "noffmpeg"){ qLast = null; easier(true); return; }
    }
    qLast = {totalVideoFrames: q.totalVideoFrames, droppedVideoFrames: q.droppedVideoFrames};
  }, 6000);
  function easier(auto){
    if (!video || !now) return;
    const t = T(), was = !video.paused;
    x264 = true; small = true; mode = "fixed"; quiet(20000);
    buildPlayer(t); draw();
    if (!was) video.pause();
    toast(auto ? "This computer was struggling to keep the picture up with the sound, so the server is sending a lighter version." : "The server is sending a lighter version that's easier to keep in sync.");
  }
  function convertPicture(){
    if (!video || !now || x264) return;
    const t = T(), was = !video.paused;
    x264 = true; mode = "fixed"; quiet(20000);
    buildPlayer(t); draw();
    if (!was) video.pause();
  }
  async function loadSub(name, i){
    try {
      const inside = name.startsWith("#"), [, n, ilang, ititle] = inside ? name.split("#") : [];
      const shift = mode === "fixed" ? offset.toFixed(2) : "0";
      const r = await Net.fetch(inside ? MediaHub.url("subtrack", {lib: now.lib, path: now.path, n, shift}) : MediaHub.url("sub", {lib: now.lib, path: dirOf(now.path) + "/" + name, shift}), {timeout: 90000});
      if (!r.ok || !video) return;
      const url = URL.createObjectURL(new Blob([await r.text()], {type: "text/vtt"}));
      const lang = inside ? ilang : (/\.([a-z]{2,3})\.(srt|vtt)$/i.exec(name) || [])[1] || "";
      const tr = el("track", {kind: "subtitles", src: url, label: subLabel(name, i), srclang: lang || "und"});
      tr.dataset.i = i;
      video.append(tr);
      if (subPick === i) setTimeout(() => showSub(i), 50);
    } catch {}
  }
  function subLabel(name, i){
    if (name.startsWith("#")){ const [, , l, t] = name.split("#"); return [langName(l), t].filter(Boolean).join(" · ") || "Subtitles " + (i + 1); }
    const l = (/\.([a-z]{2,3})\.(srt|vtt)$/i.exec(name) || [])[1]; return l ? langName(l) : name.replace(/\.(srt|vtt)$/i, "");
  }
  function showSub(i){ subPick = i; if (!video) return; for (const t of video.querySelectorAll("track")) if (t.track) t.track.mode = +t.dataset.i === i ? "showing" : "hidden"; }
  function reloadSubs(){ if (!video) return; video.querySelectorAll("track").forEach(t => t.remove()); now.subs.forEach((s, i) => loadSub(s, i)); }
  function remember(push, ended){
    if (!video || !now || !D()) return;
    const done = ended || T() / D() > 0.92;
    WatchLog.set(now.lib, now.path, {pos: Math.round(T()), dur: Math.round(D()), done}, push || Date.now() - pushT > 60000);
    if (push || Date.now() - pushT > 60000) pushT = Date.now();
  }
  function close(){
    if (video){ remember(true); if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {}); video.pause(); video.removeAttribute("src"); video.load(); }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    const back = now?.pl; partyOpen = false;
    video = null; now = null; together = false; sessRoom = null; snap = null; theater = false; document.body.classList.remove("w-theater");
    if (back){ plOpen = back; lib = ""; draw(); } else if (path) open(lib, path); else draw();
    tick(); checkActivity();
  }
  async function nextFile(step = 1){
    const pl = curList();
    if (pl){ // playing a playlist (or a watch party's): its next one, wherever it is
      const p = WatchLists.get(pl.id, pl.room), items = p ? p.items : [];
      let i = items.findIndex((x, j) => j >= (pl.i || 0) && x.lib === now.lib && x.path === now.path);
      if (i < 0) i = items.findIndex(x => x.lib === now.lib && x.path === now.path);
      const it = i >= 0 ? items[i + step] : null;
      return it ? {lib: it.lib, path: it.path, pl: {...pl, i: i + step}} : null;
    }
    if (!now || !now.dir) return null;
    const files = now.dir.files.slice().sort(byEpisode);
    const i = files.findIndex(f => f.name === now.name);
    const f = files[i + step];
    if (f) return {lib: now.lib, path: dirOf(now.path) + "/" + f.name};
    const parent = dirOf(dirOf(now.path));
    try {
      const up = await MediaHub.json("list", {lib: now.lib, path: parent});
      const dirs = up.dirs.map(d => d.name).sort(natural);
      const j = dirs.indexOf(baseOf(dirOf(now.path)));
      const d = dirs[j + step]; if (!d) return null;
      const dl = await MediaHub.json("list", {lib: now.lib, path: (parent ? parent + "/" : "") + d});
      const fs = dl.files.slice().sort(byEpisode);
      const g = step > 0 ? fs[0] : fs[fs.length - 1];
      return g ? {lib: now.lib, path: (parent ? parent + "/" : "") + d + "/" + g.name} : null;
    } catch { return null; }
  }
  /* playing the next one by itself, after a few seconds to change your mind */
  const autoNext = () => localStorage.getItem("sl.autonext") !== "0";
  let nextT = 0;
  async function nextCountdown(){
    clearInterval(nextT);
    const p = await nextFile(1); if (!p || !now) return;
    let n = 8; const was = now.path;
    const go = () => play(p.lib, p.path, {keepTogether: true, pl: p.pl});
    const e = $("#wErr"), show = () => { if (e){ e.hidden = false; e.replaceChildren(`Next: ${niceName(baseOf(p.path)).title || baseOf(p.path)} in ${n}…  `, el("button", {class: "btn", onclick: () => { clearInterval(nextT); e.hidden = true; }}, "Stay here"), " ", el("button", {class: "btn primary", onclick: () => { clearInterval(nextT); go(); }}, "Play now")); } };
    show();
    nextT = setInterval(() => {
      if (!now || now.path !== was){ clearInterval(nextT); return; }
      if (--n <= 0){ clearInterval(nextT); go(); return; }
      show();
    }, 1000);
  }
  async function goNext(step){
    const p = await nextFile(step);
    if (!p) return toast(step > 0 ? (now?.pl ? "That was the last one in the playlist." : "That was the last one.") : "This is the first one.");
    play(p.lib, p.path, {keepTogether: true, pl: p.pl});
  }

  /* our own controls, for converted videos (the browser's can't seek those) */
  let barEls = null;
  function controls(){
    const pp = el("button", {class: "btn icon", "aria-label": "Play or pause", onclick: () => { video.paused ? video.play() : video.pause(); userCtl(true); }}, "▶");
    const seek = el("input", {type: "range", class: "w-seek", min: 0, max: Math.max(1, D()), step: 1, value: T(), "aria-label": "Position"});
    const peek = el("div", {class: "w-peek", hidden: true}, el("img", {alt: ""}), el("span", {}));
    let peekT = 0, peekAt = -1;
    const showPeek = () => {
      const t = +seek.value, d = D() || 1, r = seek.getBoundingClientRect(), pr = seek.parentElement.getBoundingClientRect();
      peek.hidden = false; peek.style.left = Math.max(70, Math.min(pr.width - 70, r.left - pr.left + r.width * t / d)) + "px";
      peek.lastChild.textContent = fmtDur(t);
      const at = Math.floor(t / 10) * 10; if (at === peekAt) return;
      clearTimeout(peekT); peekT = setTimeout(() => { peekAt = at; const im = peek.firstChild; im.hidden = false; im.onerror = () => { im.hidden = true; }; im.src = MediaHub.srcOf("thumb", {lib: now.lib, path: now.path, t: at}); }, 120);
    };
    seek.addEventListener("input", () => { seek.dragging = true; time.textContent = `${fmtDur(+seek.value)} / ${fmtDur(D())}`; showPeek(); });
    seek.addEventListener("change", () => { seek.dragging = false; peek.hidden = true; seekTo(+seek.value); userCtl(true); });
    const time = el("span", {class: "w-time"});
    const vol = el("input", {type: "range", class: "m-vol", min: 0, max: 1, step: .05, value: video.volume, "aria-label": "Volume", oninput: e => { video.volume = +e.target.value; video.muted = false; }});
    barEls = {pp, seek, time};
    updateBar();
    return el("div", {class: "w-ctl"}, pp, el("button", {class: "btn icon", "aria-label": "Back 10 seconds", title: "Back 10 seconds", onclick: () => { seekTo(T() - 10); userCtl(true); }}, "↺"),
      el("button", {class: "btn icon", "aria-label": "Forward 30 seconds", title: "Forward 30 seconds", onclick: () => { seekTo(T() + 30); userCtl(true); }}, "↻"),
      seek, time, vol, peek);
  }
  // the big play/pause in the middle of the picture
  function bigPlay(){
    return el("button", {class: "w-bigpp", "aria-label": "Play or pause", title: "Play or pause (Space)", onclick: e => {
      e.stopPropagation(); if (!video) return;
      video.paused ? video.play().catch(() => {}) : video.pause();
      userCtl(true); wake();
    }}, el("span", {class: "w-bigpp-i"}));
  }
  function updateBar(){
    const st = video && video.closest && video.closest(".w-stage");
    if (st){ st.classList.toggle("paused", video.paused && !filling); st.classList.toggle("filling", !!filling); const b = st.querySelector(".w-bigpp"); if (b) b.setAttribute("aria-label", video.paused ? "Play" : "Pause"); }
    if (!barEls || !video || !barEls.pp.isConnected) return;
    barEls.pp.textContent = video.paused ? "▶" : "❚❚";
    if (!barEls.seek.dragging){ barEls.seek.max = Math.max(1, D()); barEls.seek.value = T(); barEls.time.textContent = `${fmtDur(T())} / ${fmtDur(D())}`; }
  }
  function bigScreen(on){
    theater = on;
    const w = view().querySelector(".w-wrap"); if (!w) return;
    w.classList.toggle("theater", on);
    document.body.classList.toggle("w-theater", on); // lets the big screen escape its panel
    if (on) wake();
    draw();
  }
  function fullscreen(){
    const w = view().querySelector(".w-wrap"); if (!w) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else w.requestFullscreen?.().catch(() => {});
  }
  function wake(){ const w = view().querySelector(".w-wrap"); if (!w) return; w.classList.add("awake"); clearTimeout(wakeT); wakeT = setTimeout(() => w.classList.remove("awake"), 2800); }
  addEventListener("keydown", e => {
    if (!video || !now) return;
    if (e.key === "Escape" && theater && !document.fullscreenElement){ bigScreen(false); return; }
    if (e.key !== " " || e.repeat) return;
    if (!theater && !document.fullscreenElement && !visible()) return; // only when the Watch tab is showing
    const t = e.target;
    if (t.closest && t.closest("input:not([type=range]):not([type=checkbox]),textarea,select,[contenteditable=true],.modal-back")) return; // typing
    if (t === video) return; // the browser's own controls already handle it
    e.preventDefault();
    if (t.closest && t.closest("button,input")) t.blur(); // don't press the button that has focus as well
    video.paused ? video.play().catch(() => {}) : video.pause();
    userCtl(true);
  });
  document.addEventListener("fullscreenchange", () => { if (now) draw(); });

  function player(full){
    const t = now.info;
    const label = t.code ? `${t.show ? t.show + " · " : ""}${t.code}${t.title ? " · " + t.title : ""}` : t.title;
    const r = sessRoom || R();
    const fixedNote = mode === "fixed" ? el("span", {class: "note w-fix", title: x264 ? `This device can't show this video's picture (${probe.video}), so the server converts it as it plays.` : aac ? (probe && probe.channels > 2 ? "Surround sound, so the server mixes it down to two speakers properly (keeping the bass and the voices) as it plays." : "This device played it with no sound, so the server converts the sound as it plays.") : probe.why === "sound" ? `This file's sound (${probe.audio}) doesn't play in browsers, so the server converts it as it plays.` : "The server converts this file as it plays."},
      x264 || (probe && probe.mode === "transcode") ? (small ? "Converted by the server (smaller picture)" : "Converted by the server") : "Sound converted by the server") : null;
    const noSound = mode === "direct" && (!probe || probe.mode !== "noffmpeg")
      ? el("button", {class: "btn", onclick: convertSound, title: "Picture but no sound? The server converts the sound for this device."}, "No sound?") : null;
    const noPic = !x264 && probe && probe.video && probe.mode !== "noffmpeg" && probe.mode !== "transcode"
      ? el("button", {class: "btn", onclick: convertPicture, title: "Sound but a black picture? The server converts the picture for this device."}, "No picture?") : null;
    return [
      el("div", {class: "w-head"},
        el("button", {class: "btn", onclick: close}, "‹ Back"),
        el("b", {class: "w-title"}, label), plNote(), fixedNote),
      full && native ? nativePanel() : null,
      full && !native ? el("div", {class: "w-stage" + (video.paused ? " paused" : "")}, video, bigPlay(), chatOver() ? el("div", {class: "w-bubbles"}) : null, chatOver() ? saybox() : null) : null, // the video is only ever placed once
      full ? el("p", {class: "note", id: "wErr", hidden: true}) : null,
      el("div", {class: "w-bar"},
        mode === "fixed" ? controls() : null,
        el("div", {class: "w-buttons"},
          el("button", {class: "btn", onclick: () => goNext(-1), title: "Previous episode"}, "⏮", el("span", {class: "wide"}, "Previous")),
          el("button", {class: "btn", id: "wNext", onclick: () => goNext(1), title: "Next episode"}, el("span", {class: "wide"}, "Next"), "⏭"),
          el("button", {class: "btn", title: "Add this video to a playlist", onclick: () => addTo([{lib: now.lib, path: now.path}])}, "+", el("span", {class: "wide"}, "Playlist")),
          el("button", {class: "btn" + (theater ? " on" : ""), onclick: () => bigScreen(!theater), title: "Fill the whole window (Esc to leave)"}, "⛶", el("span", {class: "wide"}, theater ? "Leave big screen" : "Big screen")),
          el("button", {class: "btn", onclick: fullscreen, title: "Full screen (chat bubbles still show)"}, "⤢", el("span", {class: "wide"}, "Full screen")),
          noPic, noSound, langPicker(), subPicker(),
          Net.native() && window.SolLightAndroid?.playVideo && !native ? el("button", {class: "btn", title: "Play it in the phone's own player (you can switch back in Settings › Videos)", onclick: () => { localStorage.setItem("sl.vnative", "1"); nativeGo(T()); draw(); }}, "📱 Phone player") : null,
          el("label", {class: "w-pick", title: "New chat messages float over the video in big screen and full screen, with a box to answer"}, el("input", {type: "checkbox", class: "switch", checked: chatOver(), onchange: e => setChatOver(e.target.checked)}), "Chat over video"),
          el("label", {class: "w-pick", title: "Play the next one in the folder when this one ends"}, el("input", {type: "checkbox", class: "switch", checked: autoNext(), onchange: e => localStorage.setItem("sl.autonext", e.target.checked ? "1" : "0")}), "Autoplay next"),
          probe && probe.video && probe.mode !== "noffmpeg" && !small ? el("button", {class: "btn", onclick: () => easier(false), title: "Sound and picture out of step? The server sends a lighter picture that's easier to play."}, "Out of sync?") : null,
          r && !isVault(r) ? el("label", {class: "w-together", title: `Keeps everyone in ${r.title} who joins on the same moment`},
            el("input", {type: "checkbox", class: "switch", checked: together, onchange: e => { together = e.target.checked; sessRoom = R(); ctl = Date.now(); takeSnap(); tick(); draw(); }}),
            `Watch together in ${r.title}`) : null,
          together ? el("span", {class: "note w-who", style: "margin:0"}, watchers()) : null,
          curList() ? el("button", {class: "btn" + (partyOpen ? " on" : ""), title: "The playlist: what plays next" + (together ? ". Everyone here can follow it." : ""), onclick: () => { partyOpen = !partyOpen; draw(); }}, "☰", el("span", {class: "wide"}, " Playlist")) : null),
          partyPanel()),
    ];
  }
  /* other languages: the file's sound tracks, and its subtitles */
  function langPicker(){
    const auds = (probe && probe.audios) || [];
    if (auds.length < 2 || probe.noFFmpeg) return null;
    return el("label", {class: "w-pick", title: "Sound track (language)"}, "🔊",
      el("select", {class: "field", "aria-label": "Sound track", onchange: e => {
        audioTrack = +e.target.value; audioPick = audioNeedsPick(auds, audioTrack); const at = T(), was = video && !video.paused;
        if (native){ nativeGo(at); return; }
        if (audioPick) mode = "fixed"; else if (!x264 && !aac && probe.mode === "direct") mode = "direct";
        buildPlayer(at); draw(); if (was) video?.play().catch(() => {});
      }}, ...auds.map((a, i) => el("option", {value: i, selected: i === audioTrack}, [langName(a.lang) || "Track " + (i + 1), a.title, a.channels > 2 ? (a.channels === 6 ? "5.1" : a.channels === 8 ? "7.1" : a.channels + " ch") : ""].filter(Boolean).join(" · ")))));
  }
  function subPicker(){
    if (!now || !now.subs.length || native) return null;
    return el("label", {class: "w-pick", title: "Subtitles"}, "CC",
      el("select", {class: "field", "aria-label": "Subtitles", onchange: e => showSub(+e.target.value)},
        el("option", {value: -1, selected: subPick < 0}, "Off"), ...now.subs.map((s, i) => el("option", {value: i, selected: i === subPick}, subLabel(s, i)))));
  }

  /* chat over the video (bubbles and the answer box): off unless turned on, on this device */
  // on phones it's on unless turned off; on PCs off unless turned on
  const chatOver = () => { const v = localStorage.getItem("sl.wchat"); return v === "1" || (v === null && Net.native()); };
  function setChatOver(on){
    localStorage.setItem("sl.wchat", on ? "1" : "0");
    const w = view()?.querySelector(".w-wrap");
    if (!on) w?.querySelectorAll(".w-bubbles, .w-say-row").forEach(x => x.remove());
    else if (w && video){ const st = w.querySelector(".w-stage"); if (st && !st.querySelector(".w-bubbles")) st.append(el("div", {class: "w-bubbles"}), saybox() || ""); }
    w?.querySelectorAll(".w-pick input.switch").forEach(x => { if (x.closest("label")?.textContent.includes("Chat over video")) x.checked = on; });
  }
  /* type a message without leaving the big screen */
  function saybox(){
    const r = sessRoom || R(); if (!r || isVault(r)) return null;
    const inp = el("input", {class: "w-say", placeholder: `Say something in ${r.title}…`, maxlength: 2000, "aria-label": "Message"});
    const shut = el("button", {class: "w-say-x", title: "Hide the chat over the video (turn it back on with “Chat over video” under the player)", "aria-label": "Hide the chat over the video",
      onclick: e => { e.stopPropagation(); setChatOver(false); toast("Chat over the video is off. Turn it back on with “Chat over video” under the player."); }}, "×");
    inp.addEventListener("keydown", async e => {
      if (e.key === "Escape"){ inp.blur(); return; }
      e.stopPropagation();
      if (e.key !== "Enter" || !inp.value.trim()) return;
      const text = inp.value.trim(); inp.value = "";
      const uid = randHex(12);
      await Sync.put(r, "m:" + uid, {uid, author: Me.name, text, attachments: [], ts: Date.now() / 1000});
      Links.attach(r, uid);
      if (r === R()) renderMessages({bottom: true});
    });
    return el("div", {class: "w-say-row"}, inp, shut);
  }
  function watchers(){
    const r = sessRoom; if (!r || !now) return "";
    const names = Object.entries(r.pres).filter(([c, p]) => c !== Device.client && p.wt && p.wt.together && p.wt.path === now.path && Date.now() - p.at < 60000).map(([, p]) => p.name);
    return names.length ? `Watching with ${[...new Set(names)].join(", ")}` : "Waiting for others to join…";
  }

  /* ---- chat bubbles over the video: new messages float up and fade away */
  function bubble(room, m){
    if (!now || !chatOver()) return;
    const r = sessRoom || R(); if (room !== r) return;
    if (native){ // the phone's own player: it shows the bubble itself
      const t = m.text || (m.attachments?.length ? "sent something" : "");
      if (t && m.author !== Me.name) try { SolLightAndroid.videoBubble(m.author, t.length > 220 ? t.slice(0, 220) + "…" : t); } catch {}
      return;
    }
    if (!video) return;
    const w = view().querySelector(".w-wrap");
    const showing = w && (w.classList.contains("theater") || document.fullscreenElement === w || Layout.chatHidden() || innerWidth < 900);
    if (!showing) return;
    const box = w.querySelector(".w-bubbles"); if (!box) return;
    const prof = room.profiles().find(x => x.name === m.author);
    const text = (m.text || (m.gif ? "GIF" : m.attachments?.length ? "sent something" : ""));
    if (!text) return;
    const b = el("div", {class: "w-bubble" + (m.author === Me.name ? " mine" : "")}, avatarEl(prof || {name: m.author}, {size: "sm"}),
      el("div", {}, el("b", {}, m.author === Me.name ? "You" : m.author), el("span", {}, text.length > 220 ? text.slice(0, 220) + "…" : text)));
    box.append(b);
    while (box.children.length > 5) box.firstElementChild.remove();
    setTimeout(() => b.classList.add("going"), 9000);
    setTimeout(() => b.remove(), 10500);
  }

  /* ---- watching together: everyone shares where they are; whoever last pressed play, pause
     or moved the time is followed by the rest */
  function takeSnap(){ if (video) snap = {pos: T(), playing: !video.paused, at: Date.now()}; }
  function userCtl(byHand){
    if (!byHand && (Date.now() < following || Date.now() < quietUntil)) return; // that change was Sol Light, not you
    ctl = Date.now(); takeSnap();
    if (together) tick();
  }
  function presence(room){
    if (!now || room !== sessRoom) return {};
    if (!snap || Date.now() - snap.at > 15000) takeSnap();
    return {wt: {lib: now.lib, path: now.path, title: shortTitle(), together, ctl, ...(now.pl ? {pl: now.pl} : {}), pos: snap ? +snap.pos.toFixed(2) : 0, playing: snap ? snap.playing : false, at: snap ? snap.at : Date.now()}};
  }
  const shortTitle = () => { const t = now.info; return t.code ? `${t.show || dirOf(now.path).split("/")[0] || ""} ${t.code.replace(" · ", "")}`.trim() : t.title; };
  function follow(){
    if (!together || !sessRoom || !video) return;
    // who pressed something last, with their times put on this device's clock
    let lead = null, from = null, leadCtl = 0;
    for (const [c, p] of Object.entries(sessRoom.pres)){
      if (c === Device.client || !p.wt || !p.wt.together || Date.now() - (p._rx || p.at) > 60000) continue;
      const pc = localTime(p.wt.ctl, p);
      if (pc > ctl + 300 && (!lead || pc > leadCtl)){ lead = p.wt; from = p; leadCtl = pc; }
    }
    if (!lead){ if (video.playbackRate !== 1) video.playbackRate = 1; return; }
    if (lead.path !== now.path || lead.lib !== now.lib){ ctl = leadCtl; play(lead.lib, lead.path, {keepTogether: true, joining: true, at: projected(lead, from), pl: lead.pl || null}); return; }
    const target = projected(lead, from), off = target - T();
    following = Date.now() + (mode === "fixed" ? 2500 : 1500);
    const loading = !video.paused && video.readyState < 3; // still filling up: give it a moment instead of jumping again
    /* A little apart: play a touch faster or slower until level, which never stops the picture.
       Only a long way apart (someone skipped ahead) jumps, because every jump has to buffer again.
       A converted stream can only restart at a keyframe, so it gets more slack still. */
    const far = mode === "fixed" ? 15 : 10;
    if (!loading && Date.now() > quietUntil && Math.abs(off) > far){
      video.playbackRate = 1;
      quiet(mode === "fixed" ? 20000 : 6000);
      if (mode !== "fixed") video.addEventListener("seeked", () => { quietUntil = Date.now() + 600; }, {once: true});
      seekTo(target, lead.playing);
    } else if (lead.playing && !loading){
      const want = Math.abs(off) < 0.6 ? 1 : off > 0 ? (off > 3 ? 1.15 : 1.07) : (off < -3 ? 0.87 : 0.93);
      if (video.playbackRate !== want) video.playbackRate = want;
    } else if (video.playbackRate !== 1) video.playbackRate = 1;
    if (lead.playing && video.paused && !filling) video.play().catch(() => {});
    if (!lead.playing && !video.paused) video.pause();
    if (!lead.playing && filling) filling = 0;
    ctl = leadCtl; takeSnap();
  }
  // where the leader is now: their position, plus the time since they noted it (on this device's clock)
  const localTime = (t, p) => p && p._rx ? t + (p._rx - p.at) : t;
  const projected = (w, p) => w.pos + (w.playing ? Math.max(0, Date.now() - localTime(w.at, p)) / 1000 : 0);
  setInterval(follow, 1000);

  // someone in a room started watching together: offer to join
  function checkInvites(){
    if (!S.started) return;
    let found = null;
    for (const r of visibleRooms()) for (const [c, p] of Object.entries(r.pres)){
      if (c === Device.client || !p.wt || !p.wt.together || Date.now() - (p._rx || p.at) > 45000) continue;
      if (now && together && sessRoom === r && now.path === p.wt.path) continue;
      const k = r.id + "|" + p.wt.path; if (dismissed.has(k)) continue;
      found = {r, p, k};
    }
    const bar = $("#watchBar");
    if (!found){ bar?.remove(); return; }
    if (bar && bar.dataset.k === found.k) return;
    bar?.remove();
    document.body.append(el("div", {class: "ring glass", id: "watchBar", "data-k": found.k}, icon("video"),
      el("span", {}, el("b", {}, found.p.name), ` is watching ${found.p.wt.title} together in ${found.r.title}`),
      el("button", {class: "btn primary", onclick: () => join(found.r, found.p.wt, found.p)}, "Watch with them"),
      el("button", {class: "btn", onclick: () => { dismissed.add(found.k); $("#watchBar")?.remove(); }}, "Not now")));
  }
  setInterval(checkInvites, 2000);
  async function join(room, wt, p){
    $("#watchBar")?.remove();
    if (room !== R()) selectRoom(room);
    if (innerWidth >= 900) setSide("watch"); else setView("watch");
    together = true; sessRoom = room;
    await play(wt.lib, wt.path, {keepTogether: true, joining: true, at: projected(wt, p), pl: wt.pl || null});
    tick();
  }

  function draw(){
    const v = view(); if (!v) return;
    // a video from a link (linkplay.js) holds Watch while it's open; never redrawn, so it keeps playing
    if (LinkPlay.on() && !now){ if (LinkPlay.inWatch()){ const n = LinkPlay.node(); if (n.parentNode !== v || v.childElementCount !== 1) v.replaceChildren(n); } else if (v.querySelector("#lkView") == null && !v.querySelector(".lk-hold")) v.replaceChildren(el("div", {class: "lk-hold note"}, "The video from the link is playing in a corner (or over everything). ", el("button", {class: "btn small", onclick: () => { LinkPlay.close(); }}, "Close it"))); return; }
    if (!visible() && !now) return;
    if (menuSet && !Org.view && useSet("")){ loadMenus().then(draw); }
    let body;
    if (now && video) body = v.contains(video) ? player(false) : player(true);
    else if (!MediaHub.kind("video").length) body = [el("nav", {class: "w-crumbs"}, MediaHub.refreshBtn()), el("p", {class: "note"}, MediaHub.loaded ? "The server's video folders can't be seen right now. Press ↻ to look again. (If this keeps happening, check the server is running.)" : "Looking for the server's video folders…")];
    else if (plOpen) body = playlistsView();
    else if (menuOpen) body = menuView();
    else if (!lib) body = [el("nav", {class: "w-crumbs"}, MediaHub.refreshBtn(async () => { await loadMenus(); draw(); })), ...home()];
    else body = [crumbs(), ...folder()];
    if (now && video && v.contains(video)){ // don't disturb a playing video: only redraw around it
      const head = body.find(x => x?.classList?.contains("w-head")), bar = body.find(x => x?.classList?.contains("w-bar"));
      if (head) v.querySelector(".w-head")?.replaceWith(head); if (bar) v.querySelector(".w-bar")?.replaceWith(bar);
      return;
    }
    const wrap = el("div", {class: "w-wrap" + (now && theater ? " theater" : "")}, ...body.filter(Boolean));
    // the app redraws often (people coming and going, messages): only swap the page when it looks
    // different, or every picture and line flickers (seen on Android)
    const old = v.firstElementChild;
    if (old && !now && old.outerHTML === wrap.outerHTML) return;
    wrap.addEventListener("mousemove", () => { if (theater || document.fullscreenElement === wrap) wake(); });
    v.replaceChildren(wrap);
  }

  return { pos: () => T(), mode: () => mode, nativeDone, organize: () => orgOpen(""),
    // Read's menus, through the same code: load them, open the organizer, fill one from a folder
    async readMenus(fresh){ if (Org.view && menuSet !== "read") throw new Error("busy"); useSet("read"); if (fresh || !menusAt || Date.now() - menusAt > 60000) await loadMenus(); return {menus, canEdit: canMenus, off: offWatch}; },
    async readOrganize(at){ if (Org.view) return; useSet("read"); await loadMenus(); orgOpen(at || ""); },
    async readFill(id){ useSet("read"); await loadMenus(); const m = menuById(id); if (m) fillDialog(m); },
    async musicMenus(fresh){ if (Org.view && menuSet !== "music") throw new Error("busy"); useSet("music"); if (fresh || !menusAt || Date.now() - menusAt > 60000) await loadMenus(); return {menus, canEdit: canMenus, off: offWatch}; },
    async musicOrganize(at){ if (Org.view) return; useSet("music"); await loadMenus(); orgOpen(at || ""); },
    async musicFill(id){ useSet("music"); await loadMenus(); const m = menuById(id); if (m) fillDialog(m); },
    render(){ if (!now && !lib) WatchLog.pull().then(ch => { if (ch && !now && !lib) draw(); }); if (!now || !video) draw(); else { const s = $(".w-who"); if (s && together) s.textContent = watchers(); if (partyOpen) draw(); } },
    bubble,
    libsChanged(){ if (R()) roomLayout(R()); draw(); },
    save(){ remember(true); },
    hidden(){ if (video && !video.paused && document.pictureInPictureElement !== video && !together) video.pause(); },
    presence,
    activity(){ return now && video && !video.paused ? {kind: "media", title: shortTitle()} : null; },
    play,
  };
})();

/* time left, from how fast it has gone so far: "about 25 min left" */
function timeLeft(sec){
  if (!(sec > 0)) return "";
  if (sec < 60) return "less than a minute left";
  const m = Math.round(sec / 60);
  if (m < 60) return `about ${m} min left`;
  const h = Math.floor(m / 60), r = m % 60;
  return `about ${h} h${r ? " " + r + " min" : ""} left` + (sec > 6 * 3600 ? ` (done around ${new Date(Date.now() + sec * 1000).toLocaleTimeString([], {weekday: "short", hour: "numeric", minute: "2-digit"})})` : "");
}
// speed over the last half minute or so; a time only once 10 seconds have gone by
function etaMeter(){
  const pts = [];
  return (done, total) => {
    const now = Date.now(); pts.push([now, done]);
    while (pts.length > 2 && now - pts[1][0] > 30000) pts.shift();
    const [t0, d0] = pts[0];
    if (now - t0 < 10000 || done <= d0 || !(total > done)) return "";
    return timeLeft((total - done) / ((done - d0) / ((now - t0) / 1000)));
  };
}
