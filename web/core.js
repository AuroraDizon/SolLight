"use strict";
/* Sol Light core: room keys, encryption, the local encrypted store, and syncing with the hub.
   Nothing readable ever leaves this device or touches its disk: records are sealed with the
   room's key before they're stored or sent, and opened only in memory. */

/* append, prepend and replaceChildren skip empty parts (null, undefined, false), like el() does,
   so "cond ? x : null" can be passed straight in */
for (const fn of ["append", "prepend", "replaceChildren"]){
  for (const proto of [Element.prototype, DocumentFragment.prototype]){
    const orig = proto[fn];
    proto[fn] = function(...kids){ return orig.apply(this, kids.filter(k => k !== null && k !== undefined && k !== false)); };
  }
}

const te = new TextEncoder(), td = new TextDecoder();
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, "0")).join("");
function b64(buf){ const a = new Uint8Array(buf); let s = ""; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(str){ const s = atob(str), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
function cat(...arrs){ const n = arrs.reduce((t, a) => t + a.length, 0), out = new Uint8Array(n); let o = 0; for (const a of arrs){ out.set(a, o); o += a.length; } return out; }
const normPhrase = p => String(p || "").toLowerCase().split(/\s+/).filter(Boolean).join(" ");
const randHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function sha(str){ return new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(str))); }
async function personId(name){ return hex(await sha("person:" + String(name).trim().toLowerCase())).slice(0, 16); }

/* Talking to the hub. In the Android app the native side makes the connection (browser engines
   block web pages from reaching home-network and Tailscale addresses); everywhere else it's plain fetch. */
const Net = {
  pend: new Map(), n: 0,
  native(){ return !!(window.SolLightAndroid && window.SolLightAndroid.request); },
  fetch(url, {method = "GET", headers = {}, body = null, signal = null, timeout = 60000} = {}){
    if (typeof Server !== "undefined" && Server.token && Server.isOurs(url) && !headers["X-SL-Session"]) headers = {...headers, "X-SL-Session": Server.token};
    if (!this.native()) return fetch(url, {method, headers, body, signal: signal || AbortSignal.timeout(timeout)});
    return new Promise((resolve, reject) => {
      const id = "r" + (++this.n);
      let b64body = "";
      if (body != null) b64body = typeof body === "string" ? b64(te.encode(body)) : b64(body instanceof Uint8Array ? body : new Uint8Array(body));
      this.pend.set(id, {resolve, reject});
      if (signal){ if (signal.aborted){ this.pend.delete(id); return reject(new DOMException("Aborted", "AbortError")); }
        signal.addEventListener("abort", () => { if (this.pend.delete(id)){ try { SolLightAndroid.cancel(id); } catch {} reject(new DOMException("Aborted", "AbortError")); } }); }
      SolLightAndroid.request(id, method, url, JSON.stringify(headers), b64body, timeout);
    });
  },
  _done(id, status, b64body, err){
    const p = this.pend.get(id); if (!p) return; this.pend.delete(id);
    if (!status) return p.reject(new TypeError(err || "Network error"));
    const bytes = () => unb64(b64body || "");
    p.resolve({ok: status >= 200 && status < 300, status,
      arrayBuffer: async () => bytes().buffer, text: async () => td.decode(bytes()), json: async () => JSON.parse(td.decode(bytes()))});
  },
};

const Crypt = {
  async pbkdf2(secret, salt, rounds = 600000){
    const base = await crypto.subtle.importKey("raw", te.encode(secret), "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({name: "PBKDF2", salt: te.encode(salt), iterations: rounds, hash: "SHA-256"}, base, 256));
  },
  /* One phrase gives three unrelated things: the room's name on the hub, the key that locks
     everything in it, and a token that lets the hub tell members from strangers. The hub
     only ever sees the first and a hash of the last. */
  async room(phrase){
    const master = await this.pbkdf2(normPhrase(phrase), "sollight/v1/room");
    const d = async label => new Uint8Array(await crypto.subtle.digest("SHA-256", cat(te.encode(label), master)));
    return {id: hex(await d("id")).slice(0, 32), keyRaw: await d("key"), token: hex(await d("token"))};
  },
  key(raw){ return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]); },
  async seal(key, data, aad){
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: te.encode(aad)}, key, data);
    return cat(iv, new Uint8Array(ct));
  },
  async open(key, sealed, aad){
    sealed = new Uint8Array(sealed);
    return new Uint8Array(await crypto.subtle.decrypt({name: "AES-GCM", iv: sealed.slice(0, 12), additionalData: te.encode(aad)}, key, sealed.slice(12)));
  },
  async sealJSON(key, obj, aad){ return b64(await this.seal(key, te.encode(JSON.stringify(obj)), aad)); },
  async openJSON(key, str, aad){ return JSON.parse(td.decode(await this.open(key, unb64(str), aad))); },
};

/* ---------------------------------------------------------------- local store (IndexedDB) */
const DB = {
  db: null,
  open(){
    if (this.db) return Promise.resolve();
    return new Promise((res, rej) => {
      const r = indexedDB.open("sollight", 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore("kv");
        db.createObjectStore("recs", {keyPath: ["room", "k"]}).createIndex("room", "room");
        db.createObjectStore("outbox", {keyPath: ["room", "k"]});
        db.createObjectStore("blobs");
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn){
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode), s = t.objectStore(store);
      let out; const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  get(store, key){ return this.tx(store, "readonly", s => s.get(key)); },
  put(store, val, key){ return this.tx(store, "readwrite", s => key === undefined ? s.put(val) : s.put(val, key)); },
  del(store, key){ return this.tx(store, "readwrite", s => s.delete(key)); },
  all(store){ return this.tx(store, "readonly", s => s.getAll()); },
  byRoom(store, room){ return this.tx(store, "readonly", s => s.index("room").getAll(room)); },
  putMany(store, vals){ return this.tx(store, "readwrite", s => { for (const v of vals) s.put(v); }); },
  async delRoom(room){
    const recs = await this.byRoom("recs", room);
    await this.tx("recs", "readwrite", s => { for (const r of recs) s.delete([room, r.k]); });
    const ob = (await this.all("outbox")).filter(o => o.room === room);
    await this.tx("outbox", "readwrite", s => { for (const o of ob) s.delete([room, o.k]); });
  },
};

/* ---------------------------------------------------------------- this device */
const Device = {
  desktop: false, app: false, info: {}, key: null, hub: "", client: "",
  get multiHub(){ return this.desktop || this.app; },
  async init(){
    try {
      const r = await fetch("/api/local/info", {credentials: "same-origin"});
      if (r.status === 401) return "closed";
      if (r.ok){ this.desktop = true; this.info = await r.json(); }
    } catch {}
    // took over from the window in the other browser: start again so everything reads the carried data
    if (this.desktop && this.info.carry && await this.takeCarry().catch(e => console.warn("carry", e))){ location.reload(); return new Promise(() => {}); }
    this.app = location.hostname === "sollight.app";
    this.client = localStorage.getItem("sl.client") || randHex(12);
    localStorage.setItem("sl.client", this.client);
    // a popped-out tab is its own window to the server, so the two don't overwrite each other's presence
    { const pop = new URLSearchParams(location.search).get("pop") || ""; if (pop.startsWith("tab:")) this.client += "-" + pop.slice(4).replace(/\W/g, ""); }
    if (this.multiHub){
      let list = null; try { list = JSON.parse(localStorage.getItem("sl.hubs")); } catch {}
      this.hubs = Array.isArray(list) ? list : [localStorage.getItem("sl.hub")].filter(Boolean);
    } else this.hubs = [location.origin];
    this.hub = this.hubs[0] || "";
    await DB.open();
    return "ok";
  },
  hubs: [],
  /* Sol Light's window moving to another browser (Settings › This device): each browser keeps its
     own storage, so what this device keeps goes along. The kept data is already locked with this
     PC's key; messages and files come back from the server. */
  async carry(){
    await DB.open();
    const ls = {}; for (let i = 0; i < localStorage.length; i++){ const k = localStorage.key(i); ls[k] = localStorage.getItem(k); }
    const kv = [];
    await DB.tx("kv", "readonly", s => { s.openCursor().onsuccess = e => { const c = e.target.result; if (c){ kv.push([c.key, c.value]); c.continue(); } }; });
    return {v: 1, ls, kv, outbox: await DB.all("outbox")};
  },
  async takeCarry(){
    const r = await fetch("/api/local/carry", {credentials: "same-origin"}); if (!r.ok) return;
    const c = await r.json(); if (!c || c.v !== 1) return;
    await DB.open();
    await DB.tx("kv", "readwrite", s => { s.clear(); for (const [k, v] of c.kv || []) s.put(v, k); });
    await DB.tx("outbox", "readwrite", s => { s.clear(); for (const o of c.outbox || []) s.put(o); });
    await DB.tx("recs", "readwrite", s => { s.clear(); });
    localStorage.clear(); for (const [k, v] of Object.entries(c.ls || {})) localStorage.setItem(k, v);
    return true;
  },
  /* "192.168.1.50" becomes http://192.168.1.50:47901 (home network); a name becomes https:// (Tailscale) */
  normHub(url){
    url = String(url || "").trim().replace(/\/+$/, "").replace(/\/hub\/ping$/, "");
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)){
      const ipish = /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(url) || /:\d+$/.test(url) || /\.(local|lan|home)(:\d+)?$/i.test(url) || !url.includes(".");
      url = (ipish ? "http://" : "https://") + url;
    }
    if (/^http:\/\/[^/:]+$/i.test(url)) url += ":47901";
    return url;
  },
  setHubs(list){
    this.hubs = [...new Set(list.map(u => this.normHub(u)).filter(Boolean))];
    localStorage.setItem("sl.hubs", JSON.stringify(this.hubs));
    this.hub = this.hubs[0] || "";
  },
  async ping(url){
    try { const r = await Net.fetch(url + "/hub/ping", {timeout: 3000}); return (await r.json()).app === "sollight-server"; } catch { return false; }
  },
  /* use the first address that answers: home network first, Tailscale when away */
  async pickHub(){
    if (!this.multiHub || this.hubs.length < 2) return false;
    for (const h of this.hubs) if (await this.ping(h)){ if (this.hub !== h){ this.hub = h; return true; } return false; }
    return false;
  },
  /* The device key locks the room keys kept on this device. On a Windows PC it's protected by
     Windows itself (tied to your Windows login). On a phone it's either kept by the browser or
     made from a PIN you type each time. */
  async lockState(){
    if (this.desktop) return "open";
    const d = await DB.get("kv", "devicekey");
    if (!d) return "new";
    return d.mode === "pin" ? "pin" : "open";
  },
  async unlock(pin){
    if (this.desktop){
      const r = await fetch("/api/local/devicekey", {credentials: "same-origin"});
      if (!r.ok) throw new Error((await r.json()).error || "This computer's key couldn't be opened.");
      this.key = await Crypt.key(unb64((await r.json()).key));
      return;
    }
    let d = await DB.get("kv", "devicekey");
    if (!d){ d = {mode: "plain", key: b64(crypto.getRandomValues(new Uint8Array(32)))}; await DB.put("kv", d, "devicekey"); }
    if (d.mode === "plain"){ this.key = await Crypt.key(unb64(d.key)); return; }
    const raw = await Crypt.pbkdf2(normPhrase(pin), "sollight/v1/pin/" + d.salt, 400000);
    const k = await Crypt.key(raw);
    try { await Crypt.open(k, unb64(d.check), "pin-check"); } catch { await sleep(700); throw new Error("That PIN isn't right."); }
    this.key = k;
  },
  /* switch a phone between "kept by the browser" and "PIN"; everything locked with the old key is re-locked */
  async setPin(pin){
    const oldKey = this.key;
    let d, newKey;
    if (pin){
      const salt = randHex(8), raw = await Crypt.pbkdf2(normPhrase(pin), "sollight/v1/pin/" + salt, 400000);
      newKey = await Crypt.key(raw);
      d = {mode: "pin", salt, check: b64(await Crypt.seal(newKey, te.encode("ok"), "pin-check"))};
    } else {
      const raw = crypto.getRandomValues(new Uint8Array(32)); newKey = await Crypt.key(raw);
      d = {mode: "plain", key: b64(raw)};
    }
    for (const name of ["rooms", "me"]){
      const v = await DB.get("kv", name); if (!v) continue;
      const plain = await Crypt.openJSON(oldKey, v, "local:" + name);
      await DB.put("kv", await Crypt.sealJSON(newKey, plain, "local:" + name), name);
    }
    await DB.put("kv", d, "devicekey"); this.key = newKey;
  },
  async load(name, fallback){ const v = await DB.get("kv", name); if (!v) return fallback; return Crypt.openJSON(this.key, v, "local:" + name); },
  async store(name, val){ await DB.put("kv", await Crypt.sealJSON(this.key, val, "local:" + name), name); },
};

/* ---------------------------------------------------------------- rooms */
class Room {
  constructor(o){
    Object.assign(this, {id: o.id, token: o.token, phrase: o.phrase, keyRaw: o.keyRaw, name: o.name || "New room", added: o.added || Date.now()});
    this.recs = new Map(); this.since = 0; this.pres = {}; this.presSealed = ""; this.error = ""; this.loaded = false;
  }
  get(k){ return this.recs.get(k)?.d; }
  list(prefix){ const out = []; for (const [k, v] of this.recs) if (k.startsWith(prefix) && v.d) out.push(v.d); return out; }
  get meta(){ return this.get("meta") || {}; }
  get title(){ return this.meta.name || this.name; }
  feature(f){ const fe = this.meta.features; return fe ? !!fe[f] : f === "chat"; }
  /* everyone in the room, once each: the same person on several devices (or an older copy of
     their profile from before they signed in to an account) is merged into their newest profile,
     which lists every id they've used in pids */
  profiles(){
    const by = new Map();
    for (const p of this.list("u:")){
      if (!p || !p.pid) continue;
      const k = p.acct ? "a:" + p.acct : "n:" + String(p.name || "").trim().toLowerCase();
      const cur = by.get(k);
      if (!cur){ by.set(k, {...p, pids: [p.pid]}); continue; }
      const pids = [...cur.pids, p.pid];
      by.set(k, (p.mod || 0) > (cur.mod || 0) ? {...p, pids} : {...cur, pids});
    }
    // an account profile also takes over the older name-only profile with the same name
    for (const [k, p] of [...by]) if (k.startsWith("a:")){
      const old = by.get("n:" + String(p.name || "").trim().toLowerCase());
      if (old){ p.pids = [...p.pids, ...old.pids]; by.delete("n:" + String(p.name || "").trim().toLowerCase()); }
    }
    return [...by.values()];
  }
}

const Rooms = {
  list: [], current: null,
  byId(id){ return this.list.find(r => r.id === id); },
  async load(){
    const saved = await Device.load("rooms", []);
    this.list = [];
    for (const o of saved){
      const r = new Room({...o, keyRaw: unb64(o.keyRaw)});
      r.key = await Crypt.key(r.keyRaw);
      this.list.push(r);
    }
    await Promise.all(this.list.map(r => this.loadCached(r)));
  },
  async save(){
    await Device.store("rooms", this.list.map(r => ({id: r.id, token: r.token, phrase: r.phrase, keyRaw: b64(r.keyRaw), name: r.title, added: r.added})));
  },
  async loadCached(r){
    const recs = await DB.byRoom("recs", r.id); let since = 0;
    for (const x of recs){
      try { r.recs.set(x.k, {d: await Crypt.openJSON(r.key, x.s, r.id + "|" + x.k), q: x.q}); } catch {}
      if (x.q > since) since = x.q;
    }
    for (const o of (await DB.all("outbox")).filter(o => o.room === r.id)){
      try { const d = await Crypt.openJSON(r.key, o.s, r.id + "|" + o.k); r.recs.set(o.k, {d, q: r.recs.get(o.k)?.q || 0, pending: true}); } catch {}
    }
    r.since = (await DB.get("kv", "since:" + r.id)) || since; r.loaded = true;
  },
  async add(phrase, {name, features, extra} = {}){
    const c = await Crypt.room(phrase);
    let r = this.byId(c.id);
    if (r) return {room: r, existed: true};
    r = new Room({...c, phrase: normPhrase(phrase), name: name || "Room"});
    r.key = await Crypt.key(c.keyRaw);
    this.list.push(r); await this.save(); r.loaded = true;
    if (name) await Sync.put(r, "meta", {name, features: features || {chat: true}, ...(extra || {})});
    Sync.kick();
    return {room: r, existed: false};
  },
  async remove(r){
    this.list = this.list.filter(x => x !== r); await this.save(); await DB.delRoom(r.id);
    if (this.current === r) this.current = this.list[0] || null;
  },
};

/* ---------------------------------------------------------------- sync with the hub */
const Sync = {
  presV: 0, ctl: null, online: false, lastErr: "", flushing: false, flushAgain: false, listeners: [],
  on(fn){ this.listeners.push(fn); },
  emit(ev, ...a){ for (const fn of this.listeners) try { fn(ev, ...a); } catch (e){ console.error(e); } },
  hubURL(path){ return Device.hub + path; },
  setOnline(v, err = ""){ if (this.online !== v || this.lastErr !== err){ this.online = v; this.lastErr = err; this.emit("online", v); } },

  async start(){
    this.flush(); let lastPick = Date.now();
    for (;;){
      if (!Device.hub || !Rooms.list.length){ this.setOnline(false, Device.hub ? "" : "nohub"); await sleep(2500); continue; }
      if (Device.hubs.length > 1 && Device.hub !== Device.hubs[0] && Date.now() - lastPick > 120000){ lastPick = Date.now(); if (await Device.pickHub()) this.flush(); }
      try { await this.pollOnce(); }
      catch (e){
        if (e.name === "AbortError") continue;
        this.setOnline(false, e.message);
        if (await Device.pickHub()){ lastPick = Date.now(); this.flush(); continue; }
        await sleep(4000);
      }
    }
  },
  kick(){ if (this.ctl) this.ctl.abort(); },
  async pollOnce(){
    this.ctl = new AbortController();
    const timer = setTimeout(() => this.ctl.abort(), 40000);
    const body = {client: Device.client, wait: (typeof Media !== "undefined" && Media.active) ? 8 : 25, presV: this.presV, rooms: Rooms.list.map(r => ({id: r.id, token: r.token, since: r.since, pres: r.presSealed}))};
    let resp;
    try {
      const r = await Net.fetch(this.hubURL("/hub/poll"), {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body), signal: this.ctl.signal, timeout: 45000});
      if (r.status === 401){ Server.signedOut(); throw new Error("Signed out"); }
      if (!r.ok) throw new Error("The server answered " + r.status);
      resp = await r.json();
    } finally { clearTimeout(timer); }
    this.setOnline(true);
    this.presV = resp.presV;
    const changed = new Set();
    for (const [id, out] of Object.entries(resp.rooms || {})){
      const room = Rooms.byId(id); if (!room) continue;
      room.error = out.error || "";
      if (out.error) continue;
      const store = [];
      for (const x of out.recs){
        let d; try { d = await Crypt.openJSON(room.key, x.s, room.id + "|" + x.k); } catch { continue; }
        const local = room.recs.get(x.k);
        const prev = local?.d;
        if (local && local.pending && local.q >= x.q) continue;
        const ownEcho = local && local.d && local.d.mod === d.mod && local.d.by === d.by;
        room.recs.set(x.k, {d, q: x.q, pending: !!(local && local.pending && !ownEcho && (await DB.get("outbox", [room.id, x.k])))});
        store.push({room: room.id, k: x.k, s: x.s, q: x.q});
        this.emit("rec", room, x.k, d, prev);
      }
      if (store.length){ await DB.putMany("recs", store); changed.add(room); }
      if (out.seq > room.since){ room.since = out.seq; await DB.put("kv", room.since, "since:" + room.id); }
      for (const x of out.sig || []){ try { const m = await Crypt.openJSON(room.key, x.s, room.id + "|sig"); this.emit("signal", room, m.from, m); } catch {} }
      // _rx: when this device first saw each one, by its own clock, so time sums don't depend on
      // everyone's clocks agreeing (a PC a few seconds off used to make watching together keep jumping)
      const pres = {}, raw = room.presRaw || {}, newRaw = {};
      for (const [c, s] of Object.entries(out.pres || {})){
        newRaw[c] = s;
        if (raw[c] === s && room.pres?.[c]){ pres[c] = room.pres[c]; continue; }
        try { pres[c] = await Crypt.openJSON(room.key, s, room.id + "|pres"); pres[c]._rx = Date.now(); } catch {}
      }
      room.pres = pres; room.presRaw = newRaw;
      if (out.more) changed.add(room);
    }
    this.emit("synced", changed);
    if ([...Object.values(resp.rooms || {})].some(o => o.more)) return;
  },
  async signal(room, to, msg){
    const s = await Crypt.sealJSON(room.key, {...msg, from: Device.client}, room.id + "|sig");
    try {
      const r = await Net.fetch(this.hubURL("/hub/signal"), {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({room: room.id, token: room.token, from: Device.client, to, s}), timeout: 10000});
      if (r.status === 404 && !this.oldHubWarned){ this.oldHubWarned = true; toast("Calls need the newer server on your server. Update sollight-server there, then try again.", 9000); }
    } catch {}
  },
  /* Battery: a new sealed note (new IV, new time) reads to the server as a change, and every change
     wakes every other device's poll at once. So it's only sealed again when something in it changed,
     or every 25 s to say "still here" (others count a note as fresh for up to a minute). */
  async setPresence(room, p){
    const key = JSON.stringify(p);
    if (room.presKey === key && room.presSealed && Date.now() - (room.presAt || 0) < 25000) return;
    const s = await Crypt.sealJSON(room.key, {...p, at: Date.now()}, room.id + "|pres");
    room.presSealed = s; room.presAt = Date.now();
    // anything that changed (typing, joining a call) goes out now, not at the next check-in
    if (room.presKey !== key){ const first = room.presKey === undefined; room.presKey = key; if (!first) this.kick(); }
  },

  /* write a record: seal it, show it here straight away, queue it, send it */
  async put(room, k, obj, {base} = {}){
    obj = {...obj, mod: Date.now(), by: Me.pid};
    const s = await Crypt.sealJSON(room.key, obj, room.id + "|" + k);
    const cur = await DB.get("outbox", [room.id, k]);
    const entry = {room: room.id, k, s, base: cur ? cur.base : (base === undefined ? null : base), v: randHex(6)};
    await DB.put("outbox", entry);
    room.recs.set(k, {d: obj, q: room.recs.get(k)?.q || 0, pending: true});
    this.emit("rec", room, k, obj, null, true);
    this.flush();
    return obj;
  },
  /* a popped-out tab is a second window on the same outbox: only one of them sends at a time,
     so nothing goes out twice */
  flush(){
    if (navigator.locks) return navigator.locks.request("sl-outbox", () => this.flushNow());
    return this.flushNow();
  },
  async flushNow(){
    if (this.flushing){ this.flushAgain = true; return; }
    this.flushing = true;
    try {
      do {
        this.flushAgain = false;
        const all = await DB.all("outbox"); if (!all.length || !Device.hub) break;
        const groups = {};
        for (const o of all) (groups[o.room] ||= []).push(o);
        for (const [rid, items] of Object.entries(groups)){
          const room = Rooms.byId(rid);
          if (!room){ for (const o of items) await DB.del("outbox", [rid, o.k]); continue; }
          for (let i = 0; i < items.length; i += 100){
            const batch = items.slice(i, i + 100);
            const r = await Net.fetch(this.hubURL("/hub/push"), {method: "POST", headers: {"Content-Type": "application/json"},
              body: JSON.stringify({room: rid, token: room.token, recs: batch.map(o => ({k: o.k, s: o.s, base: o.base}))})});
            if (!r.ok) throw new Error("The server answered " + r.status);
            const res = await r.json();
            for (const st of res.stored || []){
              const sent = batch.find(o => o.k === st.k), now = await DB.get("outbox", [rid, st.k]);
              const rec = room.recs.get(st.k);
              if (now && now.v === sent.v){
                await DB.del("outbox", [rid, st.k]);
                if (rec){ rec.q = st.q; rec.pending = false; await DB.put("recs", {room: rid, k: st.k, s: sent.s, q: st.q}); }
              } else if (now){ if (now.base !== null) { now.base = st.q; await DB.put("outbox", now); } this.flushAgain = true; if (rec) rec.q = st.q; }
              this.emit("stored", room, st.k, st.q);
            }
            for (const c of res.conflicts || []){
              await DB.del("outbox", [rid, c.k]);
              let theirs = null;
              if (c.cur){ try { theirs = await Crypt.openJSON(room.key, c.cur.s, rid + "|" + c.k); } catch {} }
              const mine = room.recs.get(c.k)?.d;
              if (theirs){ room.recs.set(c.k, {d: theirs, q: c.cur.q}); await DB.put("recs", {room: rid, k: c.k, s: c.cur.s, q: c.cur.q}); }
              this.emit("conflict", room, c.k, mine, theirs, c.cur ? c.cur.q : 0);
            }
          }
        }
      } while (this.flushAgain);
    } catch (e){ this.setOnline(false, e.message); setTimeout(() => this.flush(), 5000); }
    finally { this.flushing = false; }
  },
  async pendingCount(){ return (await DB.all("outbox")).length; },

  /* files travel separately: sealed on this device, then stored on the hub */
  urls: new Map(),
  /* Big files go in pieces of 8 MB, each locked on its own (with its number and the count, so
     pieces can't be swapped or left out). Only one piece is in memory at a time, a dropped
     connection waits and carries on, and extra.signal stops it. Small files stay one piece, as
     before, so older apps can still open them. */
  PIECE: 8 * 1048576,
  pieceAAD: (room, id, i, n) => `${room.id}|file:${id}|${i}/${n}`,
  limitText(){ const mb = Server?.cfg?.maxMB; return mb > 0 ? (mb >= 1024 ? (mb / 1024).toFixed(mb % 1024 ? 1 : 0) + " GB" : mb + " MB") : ""; },
  async upload(room, file, onProgress, extra = {}){
    const mb = typeof Server !== "undefined" ? Server.cfg?.maxMB : 0;
    if (mb > 0 && file.size > mb * 1048576) throw new Error(`${file.name || "That file"} is bigger than this server allows (${this.limitText()}).`);
    if (file.size > this.PIECE) return this.uploadPieces(room, file, onProgress, extra);
    const kind = extra.blobKind || ""; extra = {...extra}; delete extra.blobKind; delete extra.signal;
    const id = randHex(8), data = new Uint8Array(await file.arrayBuffer());
    const sealed = await Crypt.seal(room.key, data, room.id + "|file:" + id);
    if (Net.native()){
      onProgress && onProgress(.3);
      const r = await Net.fetch(this.hubURL(`/hub/blob/${room.id}/${id}`), {method: "PUT", headers: {"X-Room-Token": room.token, ...(kind ? {"X-Blob-Kind": kind} : {})}, body: sealed, timeout: 300000});
      if (!r.ok) throw new Error(safeErr(await r.text()) || "Upload failed");
      onProgress && onProgress(1);
    } else await new Promise((res, rej) => {
      const x = new XMLHttpRequest(); x.open("PUT", this.hubURL(`/hub/blob/${room.id}/${id}`));
      x.setRequestHeader("X-Room-Token", room.token);
      if (Server.token) x.setRequestHeader("X-SL-Session", Server.token);
      if (kind) x.setRequestHeader("X-Blob-Kind", kind);
      x.upload.onprogress = e => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
      x.onload = () => x.status === 200 ? res() : rej(new Error(safeErr(x.responseText) || "Upload failed"));
      x.onerror = () => rej(new Error("Couldn't reach the server to share that."));
      x.send(sealed);
    });
    await DB.put("blobs", sealed, room.id + "/" + id);
    const meta = {id, name: (file.name || "picture.png").slice(0, 180), type: file.type || "application/octet-stream", size: data.length, author: Me.name, ts: Date.now() / 1000, ...extra};
    await this.put(room, "f:" + id, meta);
    return meta;
  },
  async putPiece(room, id, i, sealed, kind, onFrac, signal){
    const url = this.hubURL(`/hub/blob/${room.id}/${id}/${i}`);
    if (Net.native()){
      const r = await Net.fetch(url, {method: "PUT", headers: {"X-Room-Token": room.token, ...(kind ? {"X-Blob-Kind": kind} : {})}, body: sealed, signal, timeout: 300000});
      if (!r.ok){ const e = new Error(safeErr(await r.text()) || "Upload failed"); e.status = r.status; throw e; }
      return;
    }
    await new Promise((res, rej) => {
      const x = new XMLHttpRequest(); x.open("PUT", url);
      x.setRequestHeader("X-Room-Token", room.token);
      if (Server.token) x.setRequestHeader("X-SL-Session", Server.token);
      if (kind) x.setRequestHeader("X-Blob-Kind", kind);
      x.upload.onprogress = e => e.lengthComputable && onFrac(e.loaded / e.total);
      x.onload = () => { if (x.status === 200) return res(); const e = new Error(safeErr(x.responseText) || "Upload failed"); e.status = x.status; rej(e); };
      x.onerror = () => rej(new Error("Couldn't reach the server."));
      if (signal) signal.addEventListener("abort", () => { x.abort(); rej(new DOMException("Stopped", "AbortError")); }, {once: true});
      x.send(sealed);
    });
  },
  async uploadPieces(room, file, onProgress, extra){
    const kind = extra.blobKind || "", signal = extra.signal; extra = {...extra}; delete extra.blobKind; delete extra.signal;
    const id = randHex(8), n = Math.ceil(file.size / this.PIECE);
    const prog = f => onProgress && onProgress(Math.min(1, f));
    for (let i = 0; i < n; i++){
      let wait = 2000;
      for (;;){
        if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
        try {
          const plain = new Uint8Array(await file.slice(i * this.PIECE, (i + 1) * this.PIECE).arrayBuffer());
          const sealed = await Crypt.seal(room.key, plain, this.pieceAAD(room, id, i, n));
          await this.putPiece(room, id, i, sealed, kind, f => prog((i + f) / n), signal);
          break;
        } catch (e){
          if (e.name === "AbortError" || signal?.aborted || e.status && e.status !== 408 && e.status < 500 || e.status === 507){
            Net.fetch(this.hubURL(`/hub/blob/${room.id}/${id}`), {method: "DELETE", headers: {"X-Room-Token": room.token}}).catch(() => {}); // don't leave the pieces sent so far
          }
          if (e.name === "AbortError" || signal?.aborted) throw new DOMException("Stopped", "AbortError");
          if (e.status && e.status !== 408 && e.status < 500 || e.status === 507) throw e; // refused (too big, disk full, not allowed): trying again won't help
          onProgress && onProgress((i / n), "Waiting for the connection…");
          await sleep(wait); wait = Math.min(30000, wait * 2);
        }
      }
      prog((i + 1) / n);
    }
    const meta = {id, name: (file.name || "file").slice(0, 180), type: file.type || "application/octet-stream", size: file.size, pieces: n, psize: this.PIECE, author: Me.name, ts: Date.now() / 1000, ...extra};
    await this.put(room, "f:" + id, meta);
    return meta;
  },
  /* a big file's pieces, opened one at a time, in order */
  async eachPiece(room, meta, fn, {signal, onProgress} = {}){
    const n = meta.pieces;
    for (let i = 0; i < n; i++){
      let tries = 0, plain;
      for (;;){
        if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
        try {
          const r = await Net.fetch(this.hubURL(`/hub/blob/${room.id}/${meta.id}/${i}`), {headers: {"X-Room-Token": room.token}, signal, timeout: 300000});
          if (r.status === 410) throw Object.assign(new Error("This was cleared off the server."), {final: true});
          if (!r.ok) throw new Error("not yet");
          plain = await Crypt.open(room.key, new Uint8Array(await r.arrayBuffer()), this.pieceAAD(room, meta.id, i, n));
          break;
        } catch (e){
          if (e.name === "AbortError" || e.final || ++tries > 6) throw e;
          await sleep(1500 * tries);
        }
      }
      await fn(plain, i, n);
      onProgress && onProgress((i + 1) / n);
    }
  },
  /* Decrypted files live in memory as blob URLs. Only the most recent ones are kept (about 40 MB);
     older ones that nothing on screen is showing are let go, and come back from this device's store if needed. */
  sizes: new Map(), used: new Map(), keepMB: 40,
  inUse: u => !!document.querySelector(`[src="${u}"]`),
  remember(ck, p){
    this.urls.set(ck, p); this.used.set(ck, Date.now());
    p.then(u => { this.sizes.set(ck, this._size.get(u) || 0); this._size.delete(u); this.trim(); }, () => { this.urls.delete(ck); this.used.delete(ck); });
    return p;
  },
  _size: new Map(),
  blobURL(bytes, type){ const u = URL.createObjectURL(bytes instanceof Blob ? bytes : new Blob([bytes], {type})); this._size.set(u, bytes.byteLength || bytes.size || 0); return u; },
  touch(ck){ const p = this.urls.get(ck); this.urls.delete(ck); this.urls.set(ck, p); this.used.set(ck, Date.now()); return p; },
  async trim(){
    let total = 0; for (const n of this.sizes.values()) total += n;
    const cap = this.keepMB * 1048576; if (total <= cap) return;
    for (const [ck, p] of [...this.urls]){
      if (total <= cap) break;
      if (!this.sizes.has(ck) || Date.now() - (this.used.get(ck) || 0) < 60000) continue;
      const u = await p.catch(() => ""); if (!u || this.inUse(u)) continue;
      URL.revokeObjectURL(u); total -= this.sizes.get(ck); this.urls.delete(ck); this.sizes.delete(ck); this.used.delete(ck);
    }
  },
  async fileData(room, id){
    const ck = room.id + "/" + id, meta = room.get("f:" + id) || {};
    if (meta.pieces){ // a big file: put together as a Blob, which the browser can keep on disk
      let blob = new Blob([], {type: meta.type || "application/octet-stream"});
      const big = meta.size > 32 * 1048576, ac = new AbortController(), label = `Opening ${meta.name || "the file"}`;
      try {
        await this.eachPiece(room, meta, p => { blob = new Blob([blob, p], {type: blob.type}); }, {signal: ac.signal,
          onProgress: big && typeof showProgress === "function" ? f => showProgress(label, f, () => ac.abort()) : null});
      } finally { if (big && typeof showProgress === "function") showProgress("", -1); }
      return blob;
    }
    let sealed = await DB.get("blobs", ck);
    if (!sealed){
      const r = await Net.fetch(this.hubURL(`/hub/blob/${room.id}/${id}`), {headers: {"X-Room-Token": room.token}, timeout: 300000});
      if (!r.ok) throw new Error("not yet");
      sealed = new Uint8Array(await r.arrayBuffer());
      DB.put("blobs", sealed, ck);
    }
    return Crypt.open(room.key, sealed, room.id + "|file:" + id);
  },
  async fileURL(room, id){
    const ck = room.id + "/" + id;
    if (this.urls.has(ck)) return this.touch(ck);
    return this.remember(ck, (async () => {
      const data = await this.fileData(room, id);
      const meta = room.get("f:" + id) || {};
      return this.blobURL(data, meta.type || "application/octet-stream");
    })());
  },
  /* a small copy of a picture for chat and lists; the full picture only loads when it's opened */
  async thumbURL(room, id, max = 720){
    const ck = room.id + "/" + id + "@t" + max;
    if (this.urls.has(ck)) return this.touch(ck);
    const meta = room.get("f:" + id) || {};
    if (/gif|svg/.test(meta.type || "") || typeof createImageBitmap !== "function") return this.fileURL(room, id);
    return this.remember(ck, (async () => {
      const kept = await DB.get("blobs", ck).catch(() => null);
      if (kept) try { return this.blobURL(await Crypt.open(room.key, kept, room.id + "|thumb:" + id), "image/webp"); } catch {}
      const full = await this.fileData(room, id);
      let bmp; try { bmp = await createImageBitmap(new Blob([full], {type: meta.type || "image/jpeg"})); } catch { return this.blobURL(full, meta.type || "image/jpeg"); }
      const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
      if (k > .8 && full.length < 500000){ bmp.close(); return this.blobURL(full, meta.type); }
      const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
      const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
      const small = new Uint8Array(await (await new Promise(res => c.toBlob(res, "image/webp", .85))).arrayBuffer());
      c.width = c.height = 0;
      Crypt.seal(room.key, small, room.id + "|thumb:" + id).then(x => DB.put("blobs", x, ck)).catch(() => {});
      return this.blobURL(small, "image/webp");
    })());
  },
  async fileBytes(room, id){
    const url = await this.fileURL(room, id);
    return new Uint8Array(await (await fetch(url)).arrayBuffer());
  },
};
function safeErr(t){ try { return JSON.parse(t).error; } catch { return ""; } }

/* ---------------------------------------------------------------- me */
const Me = {
  name: "", pid: "", avatar: "", status: {emoji: "", text: ""}, activity: {kind: "", title: ""},
  async load(){ const m = await Device.load("me", null); if (m){ Object.assign(this, m); if (!this.pid) this.pid = await personId(this.name); } return !!m; },
  async save(){ await Device.store("me", {name: this.name, avatar: this.avatar, status: this.status, pid: this.pid, login: this.login, acct: this.acct}); },
  profile(){ return {pid: this.pid, acct: this.acct || "", name: this.name, avatar: this.avatar, status: this.status, activity: this.activity}; },
  async publish(room){
    const cur = room.get("u:" + this.pid), mine = this.profile();
    if (cur && cur.name === mine.name && cur.avatar === mine.avatar && JSON.stringify(cur.status) === JSON.stringify(mine.status) && JSON.stringify(cur.activity || {}) === JSON.stringify(mine.activity)) return;
    await Sync.put(room, "u:" + this.pid, mine);
  },
  async publishAll(){ for (const r of Rooms.list) await this.publish(r); },
};

/* ---------------------------------------------------------------- word attribution */
const Words = {
  split(text){ return (String(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) || []); },
  expand(runs){ const out = []; for (const [who, n] of runs || []) for (let i = 0; i < n; i++) out.push(who); return out; },
  compress(arr){ const runs = []; for (const w of arr){ const last = runs[runs.length - 1]; if (last && last[0] === w) last[1]++; else runs.push([w, 1]); } return runs; },
  /* who wrote each word: keep the owners of words that survived, give new words to the writer */
  attribute(oldWords, oldOwners, newWords, writer){
    let a = 0; const n = oldWords.length, m = newWords.length;
    while (a < n && a < m && oldWords[a] === newWords[a]) a++;
    let b = 0;
    while (b < n - a && b < m - a && oldWords[n - 1 - b] === newWords[m - 1 - b]) b++;
    const owners = new Array(m).fill(writer);
    for (let i = 0; i < a; i++) owners[i] = oldOwners[i] ?? "";
    for (let i = 0; i < b; i++) owners[m - 1 - i] = oldOwners[n - 1 - i] ?? "";
    const os = oldWords.slice(a, n - b), ns = newWords.slice(a, m - b);
    if (os.length && ns.length && os.length * ns.length <= 4e6){
      const W = ns.length + 1, L = new Uint32Array((os.length + 1) * W);
      for (let i = os.length - 1; i >= 0; i--) for (let j = ns.length - 1; j >= 0; j--)
        L[i*W + j] = os[i] === ns[j] ? L[(i+1)*W + j + 1] + 1 : Math.max(L[(i+1)*W + j], L[i*W + j + 1]);
      let i = 0, j = 0;
      while (i < os.length && j < ns.length){
        if (os[i] === ns[j]){ owners[a + j] = oldOwners[a + i] ?? ""; i++; j++; }
        else if (L[(i+1)*W + j] >= L[i*W + j + 1]) i++; else j++;
      }
    }
    return owners;
  },
  tally(owners){ const t = {}; for (const w of owners) t[w] = (t[w] || 0) + 1; return t; },
};
