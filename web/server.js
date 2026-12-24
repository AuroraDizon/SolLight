"use strict";
/* Sol Light: your account on the server, the admin panel, friends and profiles,
   feedback, and the update check. */

const APP_VERSION = "1.0.2";
const APP_BUILD = "2026-12-24 13:39"; // set by tools/stamp.sh at each build, so two builds of 1.0.0 can be told apart
// the project's community chat, shown in Settings › Help and updates when set (forks: put your own, or "")
const COMMUNITY_URL = "https://discord.gg/v7X4qz9tAx";
// append, leaving out anything that's null or false
/* Admin › Server › Natural voices (voices.go): free voices the server downloads and speaks with */
// the voice list grouped by accent, men first in each
function voiceGroups(list){
  const order = ["British", "Scottish", "Irish", "American"], out = [];
  const accents = [...new Set(list.map(v => v.accent))].sort((a, b) => ((order.indexOf(a) + 99) % 99) - ((order.indexOf(b) + 99) % 99));
  for (const a of accents) for (const sex of ["man", "woman"]){
    const l = list.filter(v => v.accent === a && v.voice === sex);
    if (l.length) out.push([a, sex, l]);
  }
  return out;
}
function voicesSection(){
  const box = el("div", {class: "voices-admin"});
  let poll = 0;
  const draw = async () => {
    let j; try { j = await Server.api("/hub/voices"); } catch (e){ box.replaceChildren(el("p", {class: "note"}, e.message)); return; }
    const have = new Set((j.voices || []).map(v => v.id));
    box.replaceChildren(el("h3", {}, "Natural voices for reading aloud"),
      el("p", {class: "note"}, "Voices that sound like a person, made on this server for every phone and PC, so a book's text never leaves it. They come from Piper (free, MIT licence), downloaded from GitHub the first time (about 25 MB), plus each voice you add. Only voices anyone may use are listed. Read › Voice then offers them as 🌟."),
      j.busy ? el("p", {class: "note"}, `Downloading ${j.busy}… (this can take a few minutes)`) : null,
      j.error ? el("p", {class: "err"}, "Didn't work: " + j.error) : null,
      ...voiceGroups(j.catalog || []).map(([accent, sex, list]) => [
        el("h4", {class: "voice-group"}, `${accent} ${sex === "man" ? "men" : "women"}`),
        ...list.map(v => el("div", {class: "setrow"},
          el("label", {}, v.name, v.where ? el("span", {class: "note"}, ` · ${v.where}`) : null,
            el("small", {class: "note"}, `  ${v.license}` + (have.has(v.id) ? "" : " · ") + (have.has(v.id) ? "" : j.models && j.models[v.model || v.id] ? "ready to add, no download" : `${v.mb} MB to download` + (v.model ? " (shared with the other voices from the same set)" : "")))),
          have.has(v.id)
            ? el("span", {class: "setrow", style: "gap:6px"},
                el("button", {class: "btn small", onclick: () => { const was = Speak.prefs.voice; Speak.prefs.voice = "srv:" + v.id; setTimeout(() => { Speak.prefs.voice = was; }, 0); Speak.say([`Hello, I'm ${v.name}. This is how I read your books.`], 0, {start(){}, end(){}, error: m => toast(m)}); }}, "▶ Try"),
                el("button", {class: "btn small", onclick: async () => { if (!await ask(`Remove the voice ${v.name}?`, "Remove")) return; await Server.api("/hub/voices", {remove: v.id}).catch(e => toast(e.message)); draw(); }}, "Remove"))
            : el("button", {class: "btn small", disabled: !!j.busy, onclick: async () => { try { await Server.api("/hub/voices", {install: v.id}); } catch (e){ toast(e.message); } draw(); }}, "Add")))]).flat());
    clearTimeout(poll); if (j.busy && box.isConnected) poll = setTimeout(draw, 4000);
  };
  draw();
  return box;
}
function put(parent, ...kids){ parent.append(...kids.flat(Infinity).filter(k => k != null && k !== false)); return parent; }

const FEATURE_LABELS = {
  forum: "Forum", notebook: "Notebook", journal: "Journal", watch: "Watch (videos from the server)",
  read: "Read (comics and ebooks)", music: "Music", board: "Whiteboard",
  files: "Files tab", bookmarks: "Bookmarked messages", split: "Split screen", calls: "Video calls",
  voice: "Voice channels", friends: "Friends and friend codes", librarySharing: "Sharing libraries with friends",
  linkPreviews: "Link previews", feedback: "Send feedback",
  serverFiles: "Server files: a file manager for folders on the server, for renaming and tidying media (admins only)",
  terminal: "Terminal: SSH into the server's machine from the app (admins only)",
};
// the app's tab names, and the server switch each one follows
const SERVER_FEATURE = {forum: "forum", note: "notebook", diary: "journal", board: "board", watch: "watch", read: "read", files: "files"};

const Server = {
  cfg: null, me: null, upd: null,
  get token(){ try { return localStorage.getItem("sl.session") || ""; } catch { return ""; } },
  set token(v){ try { v ? localStorage.setItem("sl.session", v) : localStorage.removeItem("sl.session"); } catch {} },
  on(f){ return !f || !this.cfg || !this.cfg.features || this.cfg.features[f] !== false; },
  get open(){ return this.cfg?.edition === "open"; },
  get editionName(){ return this.open ? "Sol Light" : "Sol Light Locked"; },
  isMod(){ return this.me && (this.me.role === "moderator" || this.me.role === "admin"); },
  isAdmin(){ return this.me && this.me.role === "admin"; },
  // admins and managers (who look after the media: move files, make folders, covers, Watch menus)
  manages(){ return this.me && (this.me.role === "manager" || this.me.role === "admin"); },
  isOurs(url){ url = String(url); return Device.hubs.some(h => url.startsWith(h + "/hub/")) || url.startsWith("/hub/") || (url.startsWith(location.origin + "/hub/")); },

  async api(path, body, {method} = {}){
    let r;
    try {
      r = await Net.fetch(Sync.hubURL(path), {method: method || (body !== undefined ? "POST" : "GET"),
        headers: body !== undefined ? {"Content-Type": "application/json"} : {}, body: body !== undefined ? JSON.stringify(body) : null, timeout: 20000});
    } catch { throw new Error("The server didn't answer. Check its address, and that it's running."); }
    let j = {}; try { j = await r.json(); } catch {}
    if (r.status === 401 && this.token && !path.startsWith("/hub/auth/")){ this.signedOut(); }
    if (!r.ok){ console.warn(`server ${path.split("?")[0]}: ${r.status} ${j.error || ""}`); throw new Error(j.error || "The server answered " + r.status); }
    return j;
  },
  async loadConfig(){
    let ok = false;
    try { this.cfg = await this.api("/hub/config"); localStorage.setItem("sl.cfg", JSON.stringify(this.cfg)); ok = true; }
    catch { try { this.cfg = JSON.parse(localStorage.getItem("sl.cfg")); } catch {} }
    try { placeGifBtn(); } catch {}
    return ok;
  },
  async refreshMe(){
    try { const j = await this.api("/hub/me"); this.me = j.me; this.address = j.server; return true; }
    catch (e){ return !/Sign in/.test(e.message) && !!this.token; } // offline: carry on with what we have
  },
  // the account's name and picture become the ones the rooms show
  async adoptMe(){
    if (!this.me) return;
    // the same id on every device: from the account, not the address this device uses for the server
    const acct = this.me.id || this.me.login;
    const pid = await personId("acct:" + acct);
    const changed = Me.name !== this.me.display || Me.pid !== pid || Me.acct !== acct || (this.me.avatar && Me.avatar !== this.me.avatar);
    Me.name = this.me.display; Me.pid = pid; Me.login = this.me.login; Me.acct = acct;
    if (this.me.avatar) Me.avatar = this.me.avatar;
    if (!Me.status) Me.status = {emoji: "", text: ""};
    if (changed){ await Me.save(); if (S.started) await Me.publishAll(); }
  },
  signedOut(){
    if (this._out) return; this._out = true;
    this.token = ""; this.me = null;
    toast("You've been signed out of the server.", 6000);
    setTimeout(() => location.reload(), 1500);
  },
  async signOut(){
    try { await this.api("/hub/auth/logout", {}); } catch {}
    this.token = ""; location.reload();
  },

  /* Sol Light edition: the server keeps the list of rooms you're in */
  async syncRooms(){
    if (!this.open || !this.token) return;
    let j; try { j = await this.api("/hub/rooms"); } catch { return; }
    if (!j.managed) return;
    const ids = new Set();
    for (const x of j.rooms || []){
      ids.add(x.id);
      if (!Rooms.byId(x.id)){ const {room} = await Rooms.add(x.phrase); room.name = x.name; await Rooms.save(); }
      const r = Rooms.byId(x.id); if (r) r.members = x.members, r.owner = x.owner;
    }
    for (const id of j.private || []) ids.add(id);
    for (const r of [...Rooms.list]) if (!ids.has(r.id) && !isVault(r)){ await Rooms.remove(r); }
    if (S.started) renderAll();
  },
  // Sol Light edition: tell the server about your own journal before it's used
  async claimPrivate(phrase){
    if (!this.open) return;
    const c = await Crypt.room(phrase);
    await this.api("/hub/rooms/private", {id: c.id});
  },
  async createRoom(name, features){
    const j = await this.api("/hub/rooms/create", {name});
    const {room} = await Rooms.add(j.room.phrase, {name, features});
    room.members = j.room.members; room.owner = j.room.owner;
    return room;
  },

  /* updates: the server checks GitHub (if its admin set the project's repository) */
  async checkUpdate(loud){
    let j; try { j = await this.api("/hub/update"); } catch (e){ if (loud) toast(e.message); return; }
    this.upd = j;
    const appNewer = j.latest && newerVersion(j.latest, APP_VERSION);
    if (appNewer){
      if (loud || localStorage.getItem("sl.updSeen") !== j.latest){
        localStorage.setItem("sl.updSeen", j.latest);
        const page = () => Links.open ? Links.open(j.url) : window.open(j.url, "_blank", "noopener");
        const one = Updater.can(j);
        modal("Sol Light " + j.latest + " is out", body => put(body,
          el("p", {}, `You have ${APP_VERSION}.`), j.notes ? el("pre", {class: "notes-pre"}, j.notes) : null,
          el("div", {class: "setrow", style: "justify-content:flex-end;gap:8px"},
            j.url ? el("button", {class: one ? "btn" : "btn primary", onclick: page}, one ? "See the release page" : "Get it") : null,
            one ? el("button", {class: "btn primary", onclick: e => Updater.run(j, e.currentTarget)}, "Update now") : null),
          one ? el("p", {class: "note"}, Device.app
            ? "Downloads the new app, then Android asks you to install it. Your rooms and settings stay."
            : "Downloads the new version and checks it's genuine. Then Sol Light closes, swaps itself for the new one and opens again. Your rooms and settings stay, and if the new version doesn't start, the old one comes back.") : null));
      }
    } else if (loud) toast(j.repo ? `Sol Light ${APP_VERSION} is the newest version.` : "Updates aren't set up on this server yet (Admin › Server › Project on GitHub).", 5000);
  },
};

/* one-click updates. The desktop app (Windows, Linux) downloads and checks the release's signed
   list itself (update.go). The Android app downloads the APK and hands it to Android's installer,
   which only accepts it if it's signed with the same key as the installed app. */
const Updater = {
  manifest(j){ try { return JSON.parse(j.manifest || ""); } catch { return null; } },
  can(j){
    const m = this.manifest(j); if (!m || !j.sig || !m.files) return false;
    const name = Device.info?.updateAsset;
    if (Device.desktop) return !!name && !!m.files[name] && !!(j.assets || {})[name];
    if (Device.app) return typeof SolLightAndroid !== "undefined" && !!SolLightAndroid.installUpdate && !!m.files["SolLight.apk"] && !!(j.assets || {})["SolLight.apk"];
    return false;
  },
  async run(j, btn){
    if (Device.app){
      const m = this.manifest(j);
      SolLightAndroid.installUpdate(j.assets["SolLight.apk"].url, m.files["SolLight.apk"], m.version);
      btn.disabled = true; btn.textContent = "Downloading…";
      return;
    }
    const post = (u, b) => fetch(u, {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify(b || {})})
      .then(async r => { const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(x.error || "Something went wrong."); return x; });
    btn.disabled = true; btn.textContent = "Downloading…";
    try { await post("/api/update/start", {manifest: j.manifest, sig: j.sig, assets: j.assets}); }
    catch (e){ btn.disabled = false; btn.textContent = "Update now"; toast(e.message, 8000); return; }
    const tick = async () => {
      let st; try { st = await (await fetch("/api/update/status", {credentials: "same-origin"})).json(); } catch { return setTimeout(tick, 1500); }
      if (st.stage === "download"){
        btn.textContent = st.total > 0 ? `Downloading… ${Math.round(st.done / st.total * 100)}%` : "Downloading…";
        return setTimeout(tick, 700);
      }
      if (st.stage === "error"){ btn.disabled = false; btn.textContent = "Update now"; toast(st.error, 9000); return; }
      if (st.stage === "ready"){
        btn.textContent = "Downloaded";
        if (await ask(`Sol Light ${st.version} is downloaded and checked. Install it now? Sol Light will close and open again in a few seconds.`, "Install now", "Later", "Install the update?")){
          try { await post("/api/update/apply"); toast("Installing… Sol Light will open again in a moment.", 10000); }
          catch (e){ toast(e.message, 9000); btn.disabled = false; btn.textContent = "Update now"; }
        } else { btn.disabled = false; btn.textContent = "Install now"; btn.onclick = async () => { btn.disabled = true; try { await post("/api/update/apply"); toast("Installing… Sol Light will open again in a moment.", 10000); } catch (e){ toast(e.message, 9000); btn.disabled = false; } }; }
      }
    };
    tick();
  },
  // after a restart: say how it went
  afterStart(){
    if (!Device.desktop) return;
    if (Device.info.updated) toast(`Updated to Sol Light ${Device.info.updated}.`, 6000);
    else if (Device.info.updateFailed) modal("The update didn't start", b => put(b, el("p", {}, `Sol Light ${Device.info.updateFailed} didn't open properly, so Sol Light went back to ${APP_VERSION}. Please report it (Settings › Help and updates), or get the new version from the release page.`)));
  },
};

function newerVersion(a, b){
  const pa = String(a).split(".").map(n => parseInt(n) || 0), pb = String(b).split(".").map(n => parseInt(n) || 0);
  for (let i = 0; i < 3; i++){ if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

/* ================================================================ first run: the server's address, then sign in */
function showServerAddress(after){
  const b = gate("Which server do you use?");
  const main = el("input", {class: "field", id: "sAddr", placeholder: "https://chat.example.com or 192.168.1.50", value: Device.hubs[0] || ""});
  const alt = el("input", {class: "field", id: "sAlt", placeholder: "optional", value: Device.hubs[1] || ""});
  const err = formErr(), go = el("button", {class: "btn primary", style: "padding:12px;margin-top:6px"}, "Continue");
  put(b, [el("label", {class: "lab", for: "sAddr"}, "Server address"), main,
    el("label", {class: "lab", for: "sAlt"}, "Second address for the same server"), alt,
    el("p", {class: "note", style: "margin:0"}, "The second one is for servers you reach two ways, like a home address and a Tailscale address. Sol Light uses whichever answers."),
    go, err].filter(Boolean));
  go.onclick = async () => {
    err.textContent = "";
    if (!main.value.trim()) return err.textContent = "Type the server's address.";
    const done = busy(go, "Looking for it…");
    Device.setHubs([main.value, alt.value]);
    await Device.pickHub();
    if (!await Server.loadConfig()){ done(); return err.textContent = "No Sol Light server answered at that address."; }
    after();
  };
  for (const f of [main, alt]) f.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); go.click(); } });
  main.focus();
}

function showSignIn(after, mode){
  const c = Server.cfg || {};
  mode = mode || (c.firstRun ? "new" : "in");
  const b = gate(c.firstRun ? `Set up ${c.name || "this server"}. The first account becomes its admin.` : `Sign in to ${c.name || "your Sol Light server"}.`);
  const login = el("input", {class: "field", id: "aLogin", maxlength: 32, autocomplete: "username", placeholder: "user name", autocapitalize: "none", spellcheck: "false"});
  const pw = passField("aPass", mode === "new" ? "at least 8 characters" : "");
  pw.inp.autocomplete = mode === "new" ? "new-password" : "current-password";
  const display = el("input", {class: "field", id: "aName", maxlength: 40, placeholder: "the name people see"});
  const invite = el("input", {class: "field", id: "aInv", maxlength: 20, placeholder: "ABCD-EFGH", autocapitalize: "characters"});
  const pin = el("input", {type: "checkbox"});
  const err = formErr(), go = el("button", {class: "btn primary", style: "padding:12px;margin-top:6px"}, mode === "new" ? "Create my account" : "Sign in");
  const needInvite = mode === "new" && (c.firstRun ? !!c.setupCode : c.registration === "invite");
  put(b, [
    el("label", {class: "lab", for: "aLogin"}, "User name"), login,
    el("label", {class: "lab", for: "aPass"}, "Password"), pw.row,
    mode === "new" ? el("label", {class: "lab", for: "aName"}, "Your name") : null, mode === "new" ? display : null,
    needInvite ? el("label", {class: "lab", for: "aInv"}, c.firstRun ? "Setup code" : "Invite code") : null, needInvite ? invite : null,
    needInvite ? el("p", {class: "note", style: "margin:0"}, c.firstRun ? "The server shows it when it starts (and keeps it in setup-code.txt in its data folder). It's only needed for the very first account." : "Ask someone on this server for one.") : null,
    !Device.desktop ? el("label", {class: "chk"}, pin, el("span", {}, "Lock this phone's copy with a PIN")) : null,
    go, err,
    c.firstRun ? null : mode === "new"
      ? el("button", {class: "btn linkish", onclick: () => showSignIn(after, "in")}, "I already have an account")
      : c.registration !== "closed" ? el("button", {class: "btn linkish", onclick: () => showSignIn(after, "new")}, "Make a new account") : el("p", {class: "note"}, "This server isn't taking new accounts."),
    Device.multiHub ? el("button", {class: "btn linkish", onclick: () => showServerAddress(() => showSignIn(after))}, "Change the server's address") : null].filter(Boolean));
  go.onclick = async () => {
    err.textContent = "";
    const done = busy(go, "One moment…");
    try {
      const j = await Server.api(mode === "new" ? "/hub/auth/register" : "/hub/auth/login",
        {login: login.value.trim(), password: pw.inp.value, display: display.value.trim(), invite: invite.value.trim(), device: navigator.userAgent.slice(0, 120)});
      if (!Device.desktop && pin.checked){
        const p = prompt("Choose a PIN (at least 4 characters):");
        if (p && p.trim().length >= 4) await Device.setPin(p);
      }
      Server.token = j.token; Server.me = j.me;
      await Server.loadConfig(); await Server.adoptMe();
      after();
    } catch (e){ err.textContent = e.message; done(); }
  };
  for (const f of [login, pw.inp, display, invite]) f.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); go.click(); } });
  login.focus();
}

/* ================================================================ profile */
function openProfile(){
  modal("Your profile", body => {
    const m = Server.me || {};
    const name = el("input", {class: "field", value: m.display || Me.name, maxlength: 40});
    const about = el("textarea", {class: "field", rows: 4, maxlength: 600, placeholder: "A few words about you (friends can see this)"}); about.value = m.about || "";
    let avatar = m.avatar || Me.avatar || "";
    const av = el("div", {class: "setrow", style: "justify-content:flex-start;gap:14px"});
    const drawAv = () => av.replaceChildren(avatarEl({name: name.value, avatar}, {size: "lg"}),
      el("button", {class: "btn", onclick: () => pickImage(async f => { avatar = await squareImage(f, 256); drawAv(); })}, "Change picture"),
      avatar ? el("button", {class: "btn", onclick: () => { avatar = ""; drawAv(); }}, "Remove") : "");
    drawAv();
    const stNow = [Me.status?.emoji, Me.status?.text].filter(Boolean).join(" ");
    const ed = Profiles.editor({...m, status: m.status || stNow});
    const err = formErr();
    const cur = passField("pCur", "current password"), nw = passField("pNew", "new password");
    put(body, m.id ? el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn", onclick: () => { closeModal(); Profiles.open(m.id); }}, "See how others see it")) : null,
      av, el("label", {class: "lab"}, "Name"), name, el("label", {class: "lab"}, "About you"), about, ...ed.nodes,
      el("p", {class: "note"}, `Your friend code: `, el("b", {class: "codebox"}, m.code || "…"), m.role && m.role !== "member" ? ` · ${m.role}` : ""),
      el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn primary", onclick: async e => {
        const done = busy(e.currentTarget, "Saving…"); err.textContent = "";
        try {
          const v = ed.values();
          const j = await Server.api("/hub/me", {display: name.value.trim(), about: about.value, avatar, ...v});
          if (v.status !== (m.status || stNow)) Me.status = {emoji: "", text: v.status.slice(0, 80)};
          Profiles.forget(j.me?.id || m.id);
          Server.me = j.me; Me.avatar = avatar; await Server.adoptMe(); await Me.save(); await Me.publishAll(); renderAll(); toast("Saved."); closeModal();
        } catch (x){ err.textContent = x.message; done(); }
      }}, "Save")), err,
      el("section", {}, el("h3", {}, "Password"), cur.row, nw.row,
        el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn", onclick: async e => {
          const done = busy(e.currentTarget, "Changing…");
          try { await Server.api("/hub/me", {password: cur.inp.value, newPassword: nw.inp.value}); toast("Password changed."); cur.inp.value = nw.inp.value = ""; }
          catch (x){ toast(x.message, 5000); }
          done();
        }}, "Change password"))),
      el("section", {}, el("div", {class: "setrow"}, el("span", {}, `Signed in as ${m.login || ""}`), el("button", {class: "btn danger", onclick: () => Server.signOut()}, "Sign out"))));
  });
}

/* ================================================================ friends */
async function openFriends(){
  if (!Server.on("friends")) return toast("Friends are switched off on this server.");
  let data;
  try { data = await Server.api("/hub/friends"); } catch (e){ return toast(e.message, 5000); }
  modal("Friends", body => {
    const add = el("input", {class: "field", placeholder: "Friend code, like K7QM-2XPA (or K7QM-2XPA@https://their.server)", style: "flex:1 1 260px"});
    const copy = async (t) => { if (await copyText(t)) toast("Copied."); else toast(t, 8000); };
    const refresh = () => { closeModal(); openFriends(); };
    const act = (path, b) => async e => { const done = busy(e.currentTarget, "…"); try { await Server.api("/hub/friends/" + path, b); refresh(); } catch (x){ toast(x.message, 6000); done(); } };
    const fs = data.friends || [];
    const row = f => el("div", {class: "friend"},
      avatarEl({name: f.display || f.name, avatar: f.avatar}),
      el("div", {class: "who"}, el("b", {}, f.display || f.name || f.code), el("span", {}, f.code + (f.server ? " @ " + f.server.replace(/^https?:\/\//, "") : ""))),
      el("div", {class: "rowacts"},
        f.state === "incoming" ? [el("button", {class: "btn primary", onclick: act("answer", {code: f.code, server: f.server, accept: true})}, "Accept"),
                                  el("button", {class: "btn", onclick: act("answer", {code: f.code, server: f.server, accept: false})}, "Decline")]
        : f.state === "outgoing" ? [el("span", {class: "note", style: "margin:0"}, "Waiting for them"), el("button", {class: "btn", onclick: act("remove", {code: f.code, server: f.server})}, "Cancel")]
        : [el("button", {class: "btn", onclick: () => showFriendProfile(f)}, "Profile"),
           Server.on("librarySharing") && (Server.isAdmin() || Server.cfg?.membersShare) && MediaHub.libs.some(l => !l.from) ? el("button", {class: "btn", onclick: () => shareLibs(f)}, f.sharedLibs?.length ? `Sharing ${f.sharedLibs.length}` : "Share libraries") : null,
           el("button", {class: "btn danger", onclick: async e => { if (await ask(`Remove ${f.display || f.name} from your friends?`, "Remove")) act("remove", {code: f.code, server: f.server})(e); }}, "Remove")]));
    put(body, 
      el("section", {}, el("h3", {}, "Your friend code"),
        el("div", {class: "setrow"}, el("span", {class: "phrase", style: "margin:0"}, data.code), el("button", {class: "btn", onclick: () => copy(data.code)}, "Copy")),
        el("p", {class: "note"}, "People on this server add you with the code alone. People on another server need the long version: ",
          el("span", {class: "codebox"}, data.address), " ", el("button", {class: "btn", style: "padding:2px 8px;font-size:12px", onclick: () => copy(data.address)}, "Copy")),
        data.privateAddress ? el("p", {class: "note"}, "This address only works for people on the same home network or Tailscale as this server. " + (Server.isAdmin() ? "If friends elsewhere reach it another way (a domain name, or your Tailscale https address), put that in Admin › Server › This server's address." : "The server's admin can set the address friends elsewhere should use.")) : null),
      el("section", {}, el("h3", {}, "Add a friend"),
        el("div", {class: "setrow"}, add, el("button", {class: "btn primary", onclick: async e => {
          if (!add.value.trim()) return;
          const done = busy(e.currentTarget, "Asking…");
          try { await Server.api("/hub/friends/add", {address: add.value.trim()}); toast("Friend request sent."); refresh(); } catch (x){ toast(x.message, 6000); done(); }
        }}, "Add"))),
      fs.some(f => f.state === "incoming") ? el("section", {}, el("h3", {}, "Asking to be your friend"), ...fs.filter(f => f.state === "incoming").map(row)) : null,
      el("section", {}, el("h3", {}, "Friends"), ...(fs.filter(f => f.state === "friends").map(row)), fs.some(f => f.state === "friends") ? null : el("p", {class: "note"}, "No friends yet. Give someone your code.")),
      fs.some(f => f.state === "outgoing") ? el("section", {}, el("h3", {}, "Waiting"), ...fs.filter(f => f.state === "outgoing").map(row)) : null,
      (data.shared || []).length ? el("section", {}, el("h3", {}, "Libraries friends share with you"),
        el("p", {class: "note"}, (data.shared || []).map(s => `${s.fromName}: ${s.libs.length} ${s.libs.length === 1 ? "library" : "libraries"}`).join(" · "), ". They show up in Watch, Read and Music.")) : null);
  }, {wide: true});
}
async function showFriendProfile(f){
  let p; try { p = await Server.api(`/hub/profile?code=${encodeURIComponent(f.code)}&server=${encodeURIComponent(f.server || "")}`); } catch (e){ return toast(e.message, 5000); }
  modal(p.display || f.name, (body, box) => { box.classList.add("ppage-modal"); put(body, Profiles.page(p, {sub: f.server ? "@ " + f.server.replace(/^https?:\/\//, "") : ""})); }, {wide: true});
}
function shareLibs(f){
  const own = MediaHub.libs.filter(l => !l.from);
  const picked = new Set(f.sharedLibs || []);
  modal("Share with " + (f.display || f.name), body => {
    put(body, el("p", {class: "note"}, "They'll see these in their Watch, Read and Music tabs, played from this server. They can't change or delete anything."),
      ...own.map(l => el("label", {class: "chk"}, el("input", {type: "checkbox", checked: picked.has(l.id), onchange: e => e.target.checked ? picked.add(l.id) : picked.delete(l.id)}), el("span", {}, `${l.name} (${l.kind})`))),
      el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn primary", onclick: async e => {
        const done = busy(e.currentTarget, "Sharing…");
        try { await Server.api("/hub/friends/share", {code: f.code, server: f.server, libs: [...picked]}); toast(picked.size ? "Shared." : "Stopped sharing."); closeModal(); openFriends(); }
        catch (x){ toast(x.message, 6000); done(); }
      }}, "Save")));
  });
}

/* ================================================================ history
   What you watched, listened to and read, which your friends see on your profile (titles only).
   Settings › Your account switches it off; then nothing is recorded at all. */
const History = {
  last: "",
  add(kind, title, detail = ""){
    if (!title || !Server.token || Server.me?.hideHistory) return;
    const k = kind + "|" + title + "|" + detail; if (k === this.last) return; this.last = k;
    Server.api("/hub/history", {kind, title: String(title).slice(0, 120), detail: String(detail).slice(0, /^https?:/.test(detail) ? 400 : 120)}).catch(() => {});
  },
  // the profile section: "Watching", "Listening to", "Reading"
  section(items){
    if (!items || !items.length) return null;
    const KIND = [["watch", "Watching"], ["music", "Listening to"], ["read", "Reading"]];
    const ago = t => { const d = Date.now() / 1000 - t; return d < 3600 ? `${Math.max(1, d / 60 | 0)} min ago` : d < 86400 ? `${d / 3600 | 0} h ago` : d < 7 * 86400 ? `${d / 86400 | 0} d ago` : new Date(t * 1000).toLocaleDateString(); };
    return el("section", {class: "hist"}, ...KIND.map(([k, label]) => {
      const xs = items.filter(x => x.kind === k).slice(0, 6);
      return xs.length ? el("div", {}, el("h3", {}, label), ...xs.map(x => el("div", {class: "hist-row"}, x.url && /^https?:\/\//.test(x.url) ? el("b", {class: "hist-link", title: "Play it", onclick: () => { try { Profiles.hideCard?.(); closeModal(); } catch {} LinkPlay.open(x.url); }}, x.title) : el("b", {}, x.title), x.detail ? el("span", {}, " · " + x.detail) : null, el("small", {class: "note"}, "  " + ago(x.at))))) : null;
    }).filter(Boolean));
  },
};

/* ================================================================ feedback */
function openFeedback(){
  if (!Server.on("feedback")) return toast("Feedback is switched off on this server.");
  modal("Report a problem or suggest something", body => {
    let kind = "problem";
    const kinds = el("div", {class: "setrow", style: "justify-content:flex-start"});
    const drawKinds = () => kinds.replaceChildren(...[["problem", "Something's wrong"], ["idea", "An idea"]].map(([k, l]) => el("button", {class: "btn", "aria-pressed": kind === k, onclick: () => { kind = k; drawKinds(); }}, l)));
    drawKinds();
    const text = el("textarea", {class: "field", rows: 7, maxlength: 5000, placeholder: "What happened, or what would you like? For a problem: what you were doing, and what you expected."});
    const err = formErr();
    put(body, kinds, text,
      el("p", {class: "note"}, "This goes to the admins of your server, with your name, the app's version and what kind of device this is. Nothing else."),
      Server.cfg?.updateRepo ? el("p", {class: "note"}, "For problems with Sol Light itself, you can also open an issue on ",
        el("a", {href: `https://github.com/${Server.cfg.updateRepo}/issues`, target: "_blank", rel: "noopener noreferrer"}, "GitHub"), ".") : null,
      el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn primary", onclick: async e => {
        if (!text.value.trim()) return err.textContent = "Write something first.";
        const done = busy(e.currentTarget, "Sending…");
        const platform = (Device.desktop ? "Desktop app" : Device.app ? "Android app" : "Browser") + " · " + navigator.userAgent.slice(0, 160);
        try { await Server.api("/hub/feedback", {kind, text: text.value, version: APP_VERSION, platform}); toast("Sent. Thank you."); closeModal(); }
        catch (x){ err.textContent = x.message; done(); }
      }}, "Send")), err);
  });
}

/* ================================================================ admin: where the data lives */
function dataDirSection(){
  const box = el("div", {}, el("p", {class: "note"}, "Looking…"));
  const draw = async (st) => {
    if (!st) try { st = await Server.api("/hub/admin/datadir"); } catch (x){ box.replaceChildren(el("p", {class: "note"}, x.message)); return; }
    const path = el("input", {class: "field", placeholder: "D:\\Sol Light data", style: "flex:1;min-width:160px"});
    const picker = el("div", {class: "dirpick", hidden: true});
    const browse = async where => {
      picker.hidden = false;
      let r; try { r = await Server.api("/hub/admin/libs", {action: "browse", path: where}); } catch (x){ toast(x.message); picker.hidden = true; return; }
      picker.replaceChildren(
        el("div", {class: "setrow"}, el("b", {style: "flex:1;word-break:break-all"}, r.path || "This computer"),
          r.path ? el("button", {class: "btn primary", onclick: () => { path.value = r.path; picker.hidden = true; }}, "Use this folder") : null,
          el("button", {class: "btn", onclick: () => picker.hidden = true}, "Close")),
        r.error ? el("p", {class: "note"}, r.error) : null,
        el("div", {class: "dirlist"},
          r.path && r.parent !== "-" ? el("button", {class: "btn", onclick: () => browse(r.parent)}, "⬑ Up") : null,
          ...(r.dirs || []).map(d => el("button", {class: "btn", onclick: () => browse(d)}, "📁 " + (d.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || d)))));
    };
    box.replaceChildren(
      el("p", {class: "note"}, "Accounts, rooms, chat pictures and files are kept in:"),
      el("div", {class: "codebox", style: "word-break:break-all"}, st.current),
      ...(st.fromFlag ? [el("p", {class: "note"}, "This was set with the --data start-up option, so change it there (in the .bat or .service file). Stop the server and copy the folder's contents to the new place first.")]
      : st.pending ? [el("p", {class: "note"}, "It will move to " + st.pending + " the next time the server starts. Restart the server to do it now. The old folder stays as a backup you can delete afterwards."),
          el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn", onclick: async () => { try { draw(await Server.api("/hub/admin/datadir", {action: "cancel"})); } catch (x){ toast(x.message); } }}, "Don't move it"))]
      : [el("p", {class: "note"}, "To keep it somewhere else (another drive, say), pick an empty folder. The server copies everything there the next time it starts, and keeps the old folder as a backup."),
         el("div", {class: "setrow"}, path, el("button", {class: "btn", onclick: () => browse(path.value.trim())}, "Browse…")), picker,
         el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn primary", onclick: async () => { try { draw(await Server.api("/hub/admin/datadir", {action: "move", path: path.value.trim()})); toast("Restart the server to move its data there."); } catch (x){ toast(x.message, 7000); } }}, "Move the data here"))]));
  };
  draw();
  return el("section", {}, el("h3", {}, "Where the server keeps its data"), box);
}

/* ================================================================ admin: media folders */
const LIB_KINDS = [["video", "Videos (Watch tab)"], ["music", "Music"], ["comics", "Comics (Read tab)"], ["books", "Ebooks (Read tab)"]];
function libsTab(sec, m){
  const call = async (body, btn) => {
    const done = btn ? busy(btn, "Saving…") : () => {};
    try { const r = await Server.api("/hub/admin/libs", body); done(); MediaHub.load(); return r; } catch (x){ done(); toast(x.message, 7000); return null; }
  };
  const draw = m => {
    sec.replaceChildren();
    put(sec, el("div", {class: "setrow"}, el("label", {}, m.ffmpeg ? "✓ ffmpeg found: every video can be played" : "⚠ ffmpeg not found: MKV files and videos with Dolby or DTS sound won't play"),
      m.ffmpeg ? null : el("a", {class: "btn", href: "https://github.com/AuroraDizon/SolLight/blob/main/docs/GUIDE.md#which-videos-need-ffmpeg", target: "_blank", rel: "noopener"}, "How to fix")),
      m.ffmpeg ? null : el("p", {class: "note"}, m.os === "windows" ? "Download the \"release essentials\" zip from gyan.dev/ffmpeg/builds, and copy ffmpeg.exe and ffprobe.exe from its bin folder into the same folder as SolLightServer.exe. Then restart the server." : "On the server run:  sudo apt install ffmpeg   then restart the server."));
    put(sec, el("p", {class: "note"}, "Folders on the server's computer that people can watch, listen to and read. Pick a folder, say what's in it, and it shows up in the Watch, Read or Music tab for everyone. Subfolders inside it show up as folders too."));
    const kindSel = (v, on) => el("select", {class: "field", style: "width:auto", onchange: e => on(e.target.value)}, ...LIB_KINDS.map(([k, l]) => el("option", {value: k, selected: k === v}, l)));
    if ((m.fixed || []).length){
      put(sec, el("label", {class: "lab"}, "Set when the server was started"));
      for (const l of m.fixed) put(sec, el("div", {class: "friend"}, el("div", {class: "who"}, el("b", {}, l.name), el("span", {}, `${(LIB_KINDS.find(k => k[0] === l.kind) || [, l.kind])[1]} · ${l.path}`))));
      put(sec, el("p", {class: "note"}, "These come from the server's start-up options (--video, --music and so on). Change them there, or remove them there and add them here instead."));
    }
    put(sec, el("label", {class: "lab"}, "Your media folders"));
    if (!(m.added || []).length) put(sec, el("p", {class: "note"}, "None yet. Add one below."));
    for (const l of m.added || []){
      const e = {id: l.id, name: l.name, kind: l.kind, path: l.path, upload: !!l.upload};
      const name = el("input", {class: "field", value: l.name, maxlength: 60, style: "flex:1;min-width:120px"}); name.oninput = () => e.name = name.value;
      const up = el("input", {type: "checkbox", class: "switch", checked: e.upload, onchange: ev => e.upload = ev.target.checked});
      put(sec, el("div", {class: "libedit" + (l.missing ? " off" : "")},
        el("div", {class: "setrow"}, name, kindSel(e.kind, v => e.kind = v)),
        el("div", {class: "note"}, l.path + (l.missing ? "  (the server can't find this folder right now, so it's hidden)" : "")),
        el("div", {class: "setrow"}, el("label", {}, "People with upload rights may add files here"), up),
        el("div", {class: "setrow", style: "justify-content:flex-end"},
          el("button", {class: "btn", onclick: async () => { if (await ask(`Stop sharing "${l.name}"? The files stay on the computer.`, "Remove", "Keep it")) { const r = await call({action: "remove", id: l.id}); if (r) draw(r); } }}, "Remove"),
          el("button", {class: "btn primary", onclick: async ev => { const r = await call({action: "edit", ...e}, ev.currentTarget); if (r){ toast("Saved."); draw(r); } }}, "Save"))));
    }
    // add a folder
    const n = {name: "", kind: "video", path: "", upload: false};
    const path = el("input", {class: "field", placeholder: m.sep === "\\" ? "D:\\Movies" : "/srv/media/Movies", style: "flex:1;min-width:160px"}); path.oninput = () => n.path = path.value;
    const name = el("input", {class: "field", placeholder: "Name people see, like Movies", maxlength: 60}); name.oninput = () => n.name = name.value;
    const picker = el("div", {class: "dirpick", hidden: true});
    const browse = async where => {
      picker.hidden = false; picker.replaceChildren(el("p", {class: "note"}, "Looking…"));
      const r = await call({action: "browse", path: where});
      if (!r) { picker.hidden = true; return; }
      picker.replaceChildren(
        el("div", {class: "setrow"}, el("b", {style: "flex:1;word-break:break-all"}, r.path || "This computer"),
          r.path ? el("button", {class: "btn primary", onclick: () => { path.value = n.path = r.path; if (!name.value){ const b = r.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop(); name.value = n.name = b; } picker.hidden = true; }}, "Use this folder") : null,
          el("button", {class: "btn", onclick: () => picker.hidden = true}, "Close")),
        r.error ? el("p", {class: "note"}, r.error) : null,
        el("div", {class: "dirlist"},
          r.path && r.parent !== "-" ? el("button", {class: "btn", onclick: () => browse(r.parent)}, "⬑ Up") : null,
          ...(r.dirs || []).map(d => el("button", {class: "btn", onclick: () => browse(d)}, "📁 " + (d.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || d))),
          !(r.dirs || []).length && !r.error ? el("p", {class: "note"}, "No folders in here.") : null));
    };
    put(sec, el("label", {class: "lab"}, "Add a folder"),
      el("div", {class: "setrow"}, path, el("button", {class: "btn", onclick: () => browse(path.value.trim())}, "Browse…")),
      picker, name,
      el("div", {class: "setrow"}, el("label", {}, "What's in it"), kindSel(n.kind, v => n.kind = v)),
      el("div", {class: "setrow"}, el("label", {}, "People with upload rights may add files here"), el("input", {type: "checkbox", class: "switch", onchange: e => n.upload = e.target.checked})),
      el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn primary", onclick: async ev => { const r = await call({action: "add", ...n}, ev.currentTarget); if (r){ toast("Added. It's in the " + (n.kind === "video" ? "Watch" : n.kind === "music" ? "Music" : "Read") + " tab now."); draw(r); } }}, "Add folder")));
  };
  draw(m || {fixed: [], added: []});
}

/* ================================================================ admin panel */
async function openAdmin(tab = "server"){
  if (!Server.isMod()) return;
  let st;
  try { st = await Server.api("/hub/admin/state"); } catch (e){ return toast(e.message, 5000); }
  const admin = st.you === "admin";
  const tabs = admin ? [["server", "Server"], ["features", "Features"], ["libs", "Media folders"], ["media", "Chat media"], ["people", "People"], ["invites", "Invites"], ["rooms", "Rooms"], ["feedback", "Feedback"], ["bugs", "Bug reports"], ...(st.settings.features.serverFiles ? [["sfolders", "Server files"]] : [])]
    : [["people", "People"], ["invites", "Invites"], ["feedback", "Feedback"]];
  if (!tabs.some(t => t[0] === tab)) tab = tabs[0][0];
  const s = JSON.parse(JSON.stringify(st.settings));
  const save = async (btn, msg = "Saved.") => {
    const done = btn ? busy(btn, "Saving…") : () => {};
    try { await Server.api("/hub/admin/settings", s); await Server.loadConfig(); toast(msg); if (R()) roomLayout(R()); renderAll(); } catch (x){ toast(x.message, 6000); }
    done();
  };
  const reopen = t => { closeModal(); openAdmin(t || tab); };
  modal("Admin", body => {
    put(body, el("div", {class: "side-tabs admin-tabs"}, ...tabs.map(([k, l]) => el("button", {class: "btn", "aria-pressed": k === tab, onclick: () => reopen(k)}, l))));
    const sec = el("section", {}); put(body, sec);
    const field = (label, val, on, attrs = {}) => { const i = el("input", {class: "field", value: val ?? "", ...attrs}); i.oninput = () => on(i.value); return [el("label", {class: "lab"}, label), i]; };
    const sw = (label, val, on) => el("div", {class: "setrow"}, el("label", {}, label), el("input", {type: "checkbox", class: "switch", checked: !!val, onchange: e => on(e.target.checked)}));
    const saveBtn = () => el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn primary", onclick: e => save(e.currentTarget)}, "Save"));
    if (tab === "server"){
      put(sec, el("p", {class: "note"}, `${st.edition === "open" ? "Sol Light" : "Sol Light Locked"} ${st.version} · ${st.users.length} ${st.users.length === 1 ? "account" : "accounts"} · ${st.storedMB} MB of chat files stored`),
        ...field("Server name", s.name, v => s.name = v, {maxlength: 60}),
        ...field("Message everyone sees when they sign in (optional)", s.motd, v => s.motd = v, {maxlength: 500}),
        el("label", {class: "lab"}, "New accounts"),
        el("select", {class: "field", onchange: e => s.registration = e.target.value},
          ...[["invite", "Only with an invite code"], ["open", "Anyone who can reach the server"], ["closed", "Nobody (closed)"]].map(([v, l]) => el("option", {value: v, selected: s.registration === v}, l))),
        ...field("This server's address, for friends on other servers", s.publicURL, v => s.publicURL = v, {placeholder: st.edition === "open" ? "https://chat.example.com" : "https://yourserver.your-tailnet.ts.net"}),
        el("p", {class: "note"}, "Friend codes from other servers send requests here. Leave it empty to use the address people sign in with."),
        ...field("Project on GitHub, for the update check", s.updateRepo, v => s.updateRepo = v, {placeholder: "owner/sol-light"}),
        ...(() => {
          let keep = s.maxMB > 0 ? s.maxMB : 1024;
          const f = field("Largest file people can send in rooms, in MB (1024 MB is 1 GB)", s.maxMB > 0 ? s.maxMB : "", v => { keep = Math.max(1, Math.round(+v) || 1024); s.maxMB = keep; }, {type: "number", min: 1, max: 1048576, disabled: s.maxMB < 0 || null});
          const none = sw("No limit (big files go in pieces; the server keeps 2 GB of its disk free and turns files away when it's that full)", s.maxMB < 0, v => { s.maxMB = v ? -1 : keep; f[1].disabled = v; if (!v) f[1].value = keep; });
          return [...f, none];
        })(),
        st.edition === "open" ? sw("Members may start rooms (otherwise only moderators and admins)", s.membersRooms, v => s.membersRooms = v) : null,
        sw("Members may share this server's libraries with their friends (admins always can)", s.membersShare, v => s.membersShare = v),
        sw("Watch shows only the menus: people see just what admins and moderators put in them (Watch › 🗂 Organize menus), not the plain folders", s.menusOnly, v => s.menusOnly = v),
        el("label", {class: "lab"}, "Voice channels (one per line)"),
        (() => { const t = el("textarea", {class: "field", rows: 4}); t.value = (s.voiceChannels || []).join("\n"); t.oninput = () => s.voiceChannels = t.value.split("\n").map(x => x.trim()).filter(Boolean); return t; })(),
        el("h3", {style: "margin-top:18px"}, "GIFs"),
        el("p", {class: "note"}, "A GIF button in chat, forum posts and comments, with GIFs from GIPHY. It needs this server's own GIPHY key: make one free at ",
          el("a", {href: "https://developers.giphy.com/dashboard/", target: "_blank", rel: "noopener noreferrer"}, "developers.giphy.com"),
          " (an \"API\" key). A free key allows about 100 searches an hour for the whole server. Leave it empty to keep GIFs off."),
        el("p", {class: "note"}, st.edition === "open"
          ? "Privacy: searches go from each device straight to GIPHY, and every GIF shown is loaded from GIPHY, so GIPHY sees people's internet addresses and what they search for."
          : "Privacy: GIFs come from GIPHY, outside your home network, even in Sol Light Locked. Searches go from each device straight to GIPHY, and every GIF shown loads from GIPHY as soon as it appears, so GIPHY sees what's searched and people's internet addresses (not the messages). Anyone can make GIFs wait for a click in Settings › Chat › \"Show GIFs straight away\". Leave the key empty to keep GIPHY out entirely."),
        ...field("GIPHY API key", s.gifKey, v => s.gifKey = v.trim(), {maxlength: 100, placeholder: "empty: GIFs off", autocomplete: "off", spellcheck: "false"}),
        el("div", {class: "setrow"}, el("label", {}, "Most a GIF may be rated"), el("select", {onchange: e => s.gifRating = e.target.value},
          ...[["g", "G (everyone)"], ["pg", "PG"], ["pg-13", "PG-13"], ["r", "R"]].map(([v, l]) => el("option", {value: v, selected: (s.gifRating || "pg-13") === v}, l)))),
        saveBtn(),
        el("div", {class: "setrow"}, el("button", {class: "btn", onclick: () => Server.checkUpdate(true)}, "Check for updates")),
        voicesSection(),
        dataDirSection());
    } else if (tab === "features"){
      put(sec, el("p", {class: "note"}, "Switch parts of Sol Light on or off for everyone on this server. Rooms can still switch their own tabs off."),
        ...st.allFeatures.map(f => sw(FEATURE_LABELS[f] || f, s.features[f] !== false, v => s.features[f] = v)), saveBtn());
    } else if (tab === "sfolders"){
      ServerFiles.adminFolders(sec);
    } else if (tab === "libs"){
      libsTab(sec, st.media);
    } else if (tab === "media"){
      const days = (label, k) => el("div", {class: "setrow"}, el("label", {}, label), el("select", {onchange: e => s[k] = +e.target.value},
        ...[[0, "Keep them"], [1, "1 day"], [3, "3 days"], [7, "1 week"], [14, "2 weeks"], [30, "30 days"], [90, "90 days"], [365, "1 year"]].map(([v, l]) => el("option", {value: v, selected: (s[k] || 0) === v}, l))));
      put(sec, el("p", {class: "note"}, "Videos can't be sent in chat; use the Watch libraries for those. Pictures and files sent in chat can be cleared off the server after a while to save space. Notebook pictures, profile pictures and forum posts are always kept."),
        days("Clear chat pictures after", "pruneImagesDays"), days("Clear other chat files after", "pruneFilesDays"),
        el("p", {class: "note"}, `Stored now: ${st.storedMB} MB.`),
        el("div", {class: "setrow", style: "justify-content:flex-end"},
          el("button", {class: "btn", onclick: async e => { await save(e.currentTarget, "Saved."); try { await Server.api("/hub/admin/prune", {}); toast("Clearing old files now."); } catch (x){ toast(x.message); } }}, "Save and clear old ones now"),
          el("button", {class: "btn primary", onclick: e => save(e.currentTarget)}, "Save")));
    } else if (tab === "people"){
      for (const u of st.users){
        const role = el("select", {class: "field", style: "width:auto", disabled: !admin, onchange: async e => { try { await Server.api("/hub/admin/user", {id: u.id, role: e.target.value}); toast("Changed."); } catch (x){ toast(x.message, 6000); reopen(); } }},
          ...["member", "moderator", "manager", "admin"].map(r => el("option", {value: r, selected: u.role === r, title: r === "manager" ? "Moves files and makes folders in Server files, chooses cover pictures, arranges the Watch menus" : ""}, r)));
        const libs = st.libs.filter(l => l.upload);
        put(sec, el("div", {class: "friend" + (u.disabled ? " off" : "")},
          avatarEl({name: u.display, avatar: u.avatar}),
          el("div", {class: "who"}, el("b", {}, u.display), el("span", {}, `${u.login} · ${u.code} · ${u.lastSeen ? "seen " + agoText(Date.now() / 1000 - u.lastSeen) : "never seen"}${u.disabled ? " · switched off" : ""}`)),
          el("div", {class: "rowacts"}, role,
            (admin || u.role === "member") ? el("button", {class: "btn", onclick: async () => { try { await Server.api("/hub/admin/user", {id: u.id, disabled: !u.disabled}); reopen(); } catch (x){ toast(x.message, 6000); } }}, u.disabled ? "Switch on" : "Switch off") : null,
            admin ? el("button", {class: "btn", onclick: async () => { const p = await askText(`New password for ${u.display}`, "", `New password for ${u.login} (at least 8 characters). Tell it to them, and they can change it in Settings.`); if (p){ try { await Server.api("/hub/admin/user", {id: u.id, password: p}); toast("Password changed. They're signed out everywhere, and can sign in with the new one.", 6000); } catch (x){ toast(x.message, 6000); } } reopen("people"); }}, "Password") : null,
            admin && libs.length ? el("button", {class: "btn", onclick: () => uploadRights(u, libs, reopen)}, "Uploads") : null,
            admin ? el("button", {class: "btn danger", onclick: async () => { if (!await ask(`Delete ${u.display}'s account? Their messages stay in the rooms.`, "Delete")) return; try { await Server.api("/hub/admin/user", {id: u.id, delete: true}); reopen(); } catch (x){ toast(x.message, 6000); } }}, "Delete") : null)));
      }
    } else if (tab === "invites"){
      const uses = el("select", {class: "field", style: "width:auto"}, ...[[1, "Once"], [5, "5 times"], [25, "25 times"], [0, "Any number of times"]].map(([v, l]) => el("option", {value: v}, l)));
      const dd = el("select", {class: "field", style: "width:auto"}, ...[[1, "for a day"], [7, "for a week"], [30, "for a month"], [0, "until deleted"]].map(([v, l]) => el("option", {value: v, selected: v === 7}, l)));
      const mod = el("input", {type: "checkbox"});
      put(sec, el("p", {class: "note"}, s.registration === "invite" ? "New people need one of these codes to make an account." : s.registration === "open" ? "Anyone can make an account right now, so invites aren't needed (Server tab)." : "New accounts are closed right now (Server tab)."),
        el("div", {class: "setrow", style: "justify-content:flex-start;flex-wrap:wrap"}, el("span", {}, "Works"), uses, dd,
          admin ? el("label", {class: "chk", style: "margin:0"}, mod, el("span", {}, "makes a moderator")) : null,
          el("button", {class: "btn primary", onclick: async () => { try { await Server.api("/hub/admin/invite", {maxUses: +uses.value, days: +dd.value, role: mod.checked ? "moderator" : ""}); reopen(); } catch (x){ toast(x.message); } }}, "Make an invite")),
        ...(st.invites || []).map(i => el("div", {class: "friend"}, el("div", {class: "who"}, el("b", {class: "codebox"}, i.code),
          el("span", {}, `by ${i.by} · used ${i.uses}${i.maxUses ? " of " + i.maxUses : ""}${i.expires ? " · until " + new Date(i.expires * 1000).toLocaleDateString() : ""}${i.role === "moderator" ? " · moderator" : ""}`)),
          el("div", {class: "rowacts"}, el("button", {class: "btn", onclick: async () => toast(await copyText(i.code) ? "Copied." : "Couldn't copy.")}, "Copy"),
            el("button", {class: "btn danger", onclick: async () => { await Server.api("/hub/admin/invite", {delete: i.code}); reopen(); }}, "Delete")))));
    } else if (tab === "rooms"){
      put(sec, el("p", {class: "note"}, st.edition === "open" ? "Every room on this server. You can step into any of them." : "Rooms on this server. In Sol Light Locked the server can't see their names or what's in them, only that they exist."),
        ...st.rooms.sort((a, b) => b.made - a.made).map(r => el("div", {class: "friend"}, el("div", {class: "who"}, el("b", {}, r.name || "A locked room"), el("span", {}, `${r.members} ${r.members === 1 ? "person" : "people"} · started ${new Date(r.made * 1000).toLocaleDateString()}`)),
          st.edition === "open" && !Rooms.byId(r.id) ? el("div", {class: "rowacts"}, el("button", {class: "btn", onclick: async () => { try { await Server.api("/hub/rooms/join", {id: r.id}); await Server.syncRooms(); toast("You're in."); reopen(); } catch (x){ toast(x.message); } }}, "Join")) : null)));
    } else if (tab === "bugs"){
      BugReport.adminTab(sec);
    } else if (tab === "feedback"){
      const fb = st.feedback || [];
      put(sec, fb.length ? null : el("p", {class: "note"}, "Nothing yet."),
        ...fb.map(f => el("div", {class: "feedback" + (f.done ? " done" : "")},
          el("div", {class: "fb-h"}, el("b", {}, f.kind === "idea" ? "💡 Idea" : "⚠ Problem"), ` from ${f.name} · ${new Date(f.at * 1000).toLocaleString()} · version ${f.version || "?"}`),
          el("p", {style: "white-space:pre-wrap;margin:6px 0"}, f.text), el("p", {class: "note", style: "margin:0"}, f.platform),
          el("div", {class: "setrow", style: "justify-content:flex-end"},
            el("button", {class: "btn", onclick: async () => { await Server.api("/hub/admin/feedback", {id: f.id, done: !f.done}); reopen(); }}, f.done ? "Not done" : "Mark done"),
            admin ? el("button", {class: "btn danger", onclick: async () => { await Server.api("/hub/admin/feedback", {id: f.id, delete: true}); reopen(); }}, "Delete") : null))));
    }
  }, {wide: true});
}
function uploadRights(u, libs, reopen){
  const picked = new Set(u.upload || []);
  modal(`What ${u.display} may upload to`, body => put(body, 
    ...libs.map(l => el("label", {class: "chk"}, el("input", {type: "checkbox", checked: picked.has(l.name) || picked.has("*"), onchange: e => e.target.checked ? picked.add(l.name) : picked.delete(l.name)}), el("span", {}, `${l.name} (${l.kind})`))),
    el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn primary", onclick: async () => {
      picked.delete("*");
      try { await Server.api("/hub/admin/user", {id: u.id, upload: [...picked]}); toast("Saved."); reopen("people"); } catch (x){ toast(x.message); }
    }}, "Save"))));
}

/* ================================================================ room members (Sol Light edition) */
async function roomMembersSection(r){
  if (!Server.open || isVault(r)) return null;
  const sec = el("section", {}, el("h3", {}, "People in this room"));
  const list = el("div", {});
  const draw = () => list.replaceChildren(...(r.members || []).map(m => el("div", {class: "friend"}, avatarEl({name: m.display, avatar: m.avatar}),
    el("div", {class: "who"}, el("b", {}, m.display), el("span", {}, m.id === r.owner ? "started the room" : "")),
    (r.owner === Server.me?.id || Server.isMod()) && m.id !== Server.me?.id ? el("div", {class: "rowacts"}, el("button", {class: "btn", onclick: async () => {
      if (!await ask(`Take ${m.display} out of “${r.title}”?`, "Take them out")) return;
      try { await Server.api("/hub/rooms/remove", {id: r.id, user: m.id}); await Server.syncRooms(); closeModal(); openSettings(); } catch (x){ toast(x.message); }
    }}, "Remove")) : null)));
  draw();
  let people = [];
  try { people = (await Server.api("/hub/people")).people || []; } catch {}
  const pick = el("select", {class: "field", style: "flex:1 1 200px"}, el("option", {value: ""}, "Add someone from this server…"),
    ...people.filter(p => !(r.members || []).some(m => m.id === p.id)).map(p => el("option", {value: p.id}, `${p.display} (${p.login})`)));
  put(sec, list, el("div", {class: "setrow"}, pick, el("button", {class: "btn primary", onclick: async () => {
    if (!pick.value) return;
    try { await Server.api("/hub/rooms/invite", {id: r.id, user: pick.value}); await Server.syncRooms(); toast("Added."); closeModal(); openSettings(); } catch (x){ toast(x.message); }
  }}, "Add")));
  return sec;
}

/* header buttons */
function serverButtons(){
  $("#friendsBtn").hidden = !Server.on("friends");
  $("#adminBtn").hidden = !Server.isMod();
  if (typeof ServerFiles !== "undefined") ServerFiles.check(); // also shows or hides the Terminal button
  $("#voiceBtn").hidden = !Server.on("voice");
  $("#callBtn").hidden = !Server.on("calls");
  $("#bmBtn").hidden = !Server.on("bookmarks");
  $("#splitBtn").hidden = !Server.on("split");
}
$("#friendsBtn").onclick = () => openFriends();
$("#adminBtn").onclick = () => openAdmin();
