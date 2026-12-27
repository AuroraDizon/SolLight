"use strict";
/* Server files: a two-pane file manager for folders on the server (like Total Commander or WinSCP),
   on the PC and the phone. Only for the server's admins, only while Admin › Features › Server files
   is on, and only inside the folders added in Admin › Server files.
   Made for tidying the libraries: renaming is quick (tap ✎, or F2; Enter saves and Tab goes on to
   the next file), and Batch rename does a whole season at once with a preview, and can be undone.
   Keys on the PC: ↑ ↓ move, Enter opens, Space selects, Backspace goes up, Tab swaps sides,
   F2 rename, F5 copy, F6 move, F7 new folder, F8 or Delete deletes, Ctrl+A selects all. */

const ServerFiles = (() => {
  let roots = [], media = [], places = [], allowed = false, admin = false, srvOK = false;
  // this PC's own folders, in the Windows app (pcfiles.go): keys "pc0", "pc1", …
  let pcRoots = [], pcMedia = [];
  const isPC = k => typeof k === "string" && k.startsWith("pc");
  const pcIdx = k => +String(k).slice(2);
  // every folder that can be opened (keys 0, 1, … on the server; "pc0", … on this PC)
  const rootOf = k => places.find(x => x.key === k);
  function makePlaces(){ places = [...pcRoots.map((r, i) => ({key: "pc" + i, name: "💻 " + r.name, path: r.path, write: true, pc: true})), ...(srvOK ? roots.map((r, i) => ({key: i, name: r.name, path: r.path, write: r.write})) : [])]; }
  let view = null, active = 0, undo = null, editing = false, opened = false;
  const panes = [0, 1].map(i => ({i, root: 0, path: "", entries: [], sel: new Set(), cur: 0, filter: "", sort: "name", desc: false, err: "", free: 0, loading: false, seq: 0, nav: 0}));

  const url = (what, q = {}) => {
    if (isPC(q.root)) return "/api/local/files/" + what + "?" + new URLSearchParams({...q, root: pcIdx(q.root)});
    const p = new URLSearchParams(q), k = MediaHub.key?.();
    if (k) p.set("key", k);
    return Sync.hubURL("/hub/files/" + what + "?" + p);
  };
  async function api(what, q = {}, body = null, timeout = 30000){
    let r;
    if (isPC(q.root) || q.pc){
      const u = q.pc ? "/api/local/files/" + what + (q.id ? "?id=" + q.id : "") : url(what, q);
      try { r = await fetch(u, {method: body ? "POST" : "GET", credentials: "same-origin", headers: body ? {"Content-Type": "application/json"} : {}, body: body ? JSON.stringify(body) : null}); }
      catch { throw new Error("Sol Light on this PC didn't answer."); }
      let j = {}; try { j = await r.json(); } catch {}
      if (!r.ok) throw Object.assign(new Error(j.error || "This PC answered " + r.status), {status: r.status});
      return j;
    }
    try { r = await Net.fetch(url(what, q), {method: body ? "POST" : "GET", headers: body ? {"Content-Type": "application/json"} : {}, body: body ? JSON.stringify(body) : null, timeout}); }
    catch { throw new Error("The server didn't answer."); }
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw Object.assign(new Error(j.error || "The server answered " + r.status), {status: r.status});
    return j;
  }
  function op(b, timeout = 6 * 3600000){
    const cross = (b.action === "copy" || b.action === "move") && isPC(b.root) !== isPC(b.to);
    if (cross) return transfer(b);
    const job = b.action === "copy" || b.action === "move";
    const verb = b.action === "move" ? "Moving" : "Copying";
    if (isPC(b.root)) return api("op", {root: b.root}, {...b, job, root: pcIdx(b.root), ...(b.to != null ? {to: pcIdx(b.to)} : {})}).then(j => j.job ? follow({pc: 1}, j.job, verb) : j);
    return api("op", {root: b.root}, {...b, job}, timeout).then(j => j.job ? follow({root: b.root}, j.job, verb) : j);
  }
  /* between this PC and the server: the app on this PC copies straight to or from the server */
  async function transfer(b){
    const up = isPC(b.root), pc = up ? b.root : b.to, srv = up ? b.to : b.root;
    const j = await api("transfer", {pc: 1}, {up, move: b.action === "move", replace: !!b.replace, names: b.names,
      pcRoot: pcIdx(pc), pcPath: up ? b.path : b.toPath, srvRoot: srv, srvPath: up ? b.toPath : b.path, hub: Device.hub, session: Server.token});
    return follow({pc: 1}, j.id, (b.action === "move" ? "Moving" : "Copying") + (up ? " to the server" : " to this PC"), true);
  }
  /* a copy or move running as a job: progress, and a Stop button. q says where it runs ({pc: 1} or a server root).
     files: the job counts files (between PC and server) rather than the items picked */
  async function follow(q, id, verb, files = false){
    const where = q.pc ? {pc: 1, id} : {root: q.root, id};
    const stop = () => api("cancel", where, {}).catch(() => {});
    const eta = etaMeter();
    for (;;){
      await sleep(700);
      const s = await api("job", where);
      const frac = s.total ? s.bytes / s.total : 0;
      const left = eta(s.bytes, s.total);
      showProgress(`${verb}: ${s.count > 1 ? `${Math.min(s.n + 1, s.count)} of ${s.count} · ` : ""}${s.file || "…"} (${fmtSize(s.bytes)} of ${fmtSize(s.total)}${left ? " · " + left : ""})`, frac, s.done ? null : stop);
      if (s.done){ if (s.error) throw Object.assign(new Error(s.error), {n: s.n, count: s.count, files}); return {stopped: s.stopped, n: s.n, count: s.count, files}; }
    }
  }

  /* is this person allowed? (shows Server files in the › menu) */
  const onlyAdmins = () => toast("Only the server's admins can do that. Managers can move things and make folders.");
  async function check(){
    admin = Server.isAdmin();
    if (!Device.hub || !Server.manages() || !Server.on("serverFiles")) srvOK = false;
    else try { const j = await api("roots"); roots = j.roots || []; media = j.media || []; srvOK = true; }
    catch { srvOK = false; }
    if (Device.desktop) try { const j = await api("roots", {pc: 1}); pcRoots = j.roots || []; pcMedia = j.media || []; } catch { pcRoots = []; }
    makePlaces();
    allowed = srvOK || (Device.desktop && Server.manages());
    const b = $("#sfilesBtn"); if (b) b.hidden = !allowed;
  }

  const fmtSize = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + " MB" : (n / 1073741824).toFixed(2) + " GB";
  const fmtDate = s => { const d = new Date(s * 1000); return d.toLocaleDateString([], {year: "2-digit", month: "short", day: "numeric"}) + " " + d.toLocaleTimeString([], {hour: "numeric", minute: "2-digit"}); };
  const join = (a, b) => a ? a + "/" + b : b;
  const other = p => panes[1 - p.i];
  const twoUp = () => innerWidth >= 820 && !(matchMedia("(pointer: coarse)").matches && innerWidth < 1100); // phones (even sideways): one side at a time
  const badChars = /[\/\\\x00]/;
  // extensions that are really extensions (so "Dr. Who" or "Vol.2 Eng Subs" aren't mistaken for one)
  const KNOWN = new Set(("mkv mp4 m4v avi mov wmv webm ts m2ts mts mpg mpeg vob flv 3gp ogv divx rmvb " +
    "srt ass ssa vtt sub idx sup smi " + "mp3 m4a m4b aac flac ogg opus wav wma alac " +
    "jpg jpeg png gif webp heic avif bmp tif tiff svg " + "nfo txt md pdf epub mobi azw3 cbz cbr doc docx odt rtf xls xlsx csv " +
    "zip rar 7z gz tar xz iso exe msi apk json xml html htm js css log ini cfg conf sh bat ps1 py go torrent part").split(" "));
  const realExt = n => { const d = n.lastIndexOf("."); const x = d > 0 ? n.slice(d + 1).toLowerCase() : ""; return KNOWN.has(x) ? n.slice(d) : ""; };
  const needsExt = e => !e.dir && !realExt(e.name);

  function shown(p){
    let list = p.entries;
    if (p.filter){ const f = p.filter.toLowerCase(); list = list.filter(e => e.name.toLowerCase().includes(f)); }
    const by = {name: (a, b) => natural(a.name, b.name), size: (a, b) => a.size - b.size || natural(a.name, b.name), mod: (a, b) => a.mod - b.mod || natural(a.name, b.name)}[p.sort];
    return list.slice().sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : by(a, b) * (p.desc ? -1 : 1)));
  }
  // what an action works on: the ticked items, else the one under the cursor
  function targets(p){
    const list = shown(p);
    const t = list.filter(e => p.sel.has(e.name));
    return t.length ? t : list[p.cur] ? [list[p.cur]] : [];
  }

  async function load(p, keepCur){
    const curName = keepCur ? shown(p)[p.cur]?.name : null;
    const seq = ++p.seq; // only the newest answer counts, whatever order they come in
    p.loading = true; p.err = "";
    if (!keepCur){
      // going somewhere else: the old folder's list is no longer what's here, so nothing may act on it
      p.nav++; p.entries = []; p.sel.clear(); p.cur = 0;
      setTimeout(() => { if (p.seq === seq && p.loading) draw(); }, 150); // "Loading…", unless it's there right away
    }
    if (!places.length){ p.entries = []; p.loading = false; return draw(); }
    if (!rootOf(p.root)) p.root = places[0].key;
    try { const j = await api("list", {root: p.root, path: p.path}); if (p.seq !== seq) return; p.entries = j.entries || []; p.free = j.free || 0; p.ro = j.write === false; p.os = j.os || ""; p.pcro = !!j.pc; }
    catch (e){
      if (p.seq !== seq) return;
      // landed on a file (a double tap on a folder that holds a file of the same name): step back
      if (e.message === "notdir" && p.path){ p.path = p.path.includes("/") ? p.path.slice(0, p.path.lastIndexOf("/")) : ""; p.loading = false; return load(p, keepCur); }
      p.entries = []; p.err = e.message;
    }
    p.loading = false;
    if (!keepCur){ p.cur = 0; p.sel.clear(); }
    else if (curName){ const i = shown(p).findIndex(e => e.name === curName); if (i >= 0) p.cur = i; } // the same item stays picked when others come and go
    for (const n of [...p.sel]) if (!p.entries.some(e => e.name === n)) p.sel.delete(n);
    p.cur = Math.min(p.cur, Math.max(0, shown(p).length - 1));
    draw();
  }
  const reloadBoth = () => { shrinkCheck(); return Promise.all(panes.map(p => load(p, true))); };

  function open(){
    if (view) return;
    view = el("div", {id: "fmView", class: "glass", role: "dialog", "aria-label": "Server files"});
    document.body.append(view);
    document.addEventListener("keydown", keys, true);
    addEventListener("resize", draw);
    Shrink.changed = () => view && reloadBoth();
    Shrink.closed = () => view && shrinkCheck();
    check().then(() => {
      shrinkCheck();
      for (const p of panes) if (!rootOf(p.root)) p.root = places[0]?.key ?? 0;
      if (places.length > 1 && panes[0].root === panes[1].root && !panes[1].path) panes[1].root = places[1].key;
      // this PC on the left and the server on the right, the first time
      if (!opened && pcRoots.length && srvOK){ panes[0].root = "pc0"; panes[0].path = ""; panes[1].root = 0; panes[1].path = ""; }
      opened = true;
      reloadBoth();
    });
    draw();
  }
  function close(){
    if (POP) return popClosed();
    view?.remove(); view = null;
    document.removeEventListener("keydown", keys, true);
    removeEventListener("resize", draw);
  }

  let reveal = false; // bring the picked row into view on the next draw (arrow keys, going up a folder)
  let shrinkAt = []; // where conversions are listed (for the 🗜 Conversions button)
  const shrinkCheck = () => Shrink.any().then(l => { if (l.join() !== shrinkAt.join()){ shrinkAt = l; draw(); } }).catch(() => {});
  function draw(){
    if (!view || editing) return;
    const top = el("div", {class: "fm-top"},
      el("b", {}, "Server files"),
      twoUp() ? null : el("div", {class: "fm-sides"}, ...panes.map(p => el("button", {class: "btn" + (p.i === active ? " primary" : ""), onclick: () => { active = p.i; draw(); }}, p.i ? "Right ◨" : "◧ Left"))),
      el("span", {style: "flex:1"}), popBtn("files", close),
      undo ? el("button", {class: "btn", title: "Put the names back as they were", onclick: doUndo}, "↶ Undo rename") : null,
      admin && srvOK ? el("button", {class: "btn", onclick: () => openAdmin("sfolders")}, "Server folders…") : null,
      Device.desktop ? el("button", {class: "btn", title: "Pick which folders on this PC show here (only you, on this PC)", onclick: pcFolders}, "💻 This PC's folders…") : null,
      Device.desktop && Device.info.elevated && Device.info.os === "windows" ? el("span", {class: "fm-admin", title: "Sol Light is running with administrator rights on this PC"}, "🛡 Administrator") : null,
      admin && srvOK || Device.desktop && Device.info?.os !== "windows" && places.some(x => isPC(x.root)) ? el("button", {class: "btn", title: "Deleted files: put them back within 30 days", onclick: trash}, "🗑 Trash") : null,
      shrinkAt.length ? el("button", {class: "btn", title: "Videos being made smaller, or waiting for your choice", onclick: () => Shrink.panel(shrinkAt[0])}, "🗜 Conversions") : null,
      typeof BugReport !== "undefined" ? el("button", {class: "btn", title: "Report a bug (Ctrl+Shift+B)", onclick: () => BugReport.open()}, "🐞 Report a bug") : null,
      el("button", {class: "btn icon", "aria-label": "Close", onclick: close}, icon("x")));
    if (!places.length){
      view.replaceChildren(top, el("div", {class: "fm-empty"},
        el("p", {}, "No folders are set up for this yet."),
        srvOK && admin ? el("button", {class: "btn primary", onclick: () => openAdmin("sfolders")}, "Pick the server's folders") : null,
        Device.desktop ? el("button", {class: "btn primary", onclick: pcFolders}, "💻 Pick this PC's folders") : null));
      return;
    }
    /* the lists stay scrolled where they were after any change (a new folder, a rename, a copy...);
       only moving with the arrow keys brings the picked row into view */
    const was = {}; for (const l of view.querySelectorAll(".fm-list")) was[l.dataset.at] = l.scrollTop;
    const body = el("div", {class: "fm-panes" + (twoUp() ? " two" : "")}, ...panes.filter(p => twoUp() || p.i === active).map(paneEl));
    view.replaceChildren(top, body, bar());
    for (const l of view.querySelectorAll(".fm-list")) if (was[l.dataset.at] != null) l.scrollTop = was[l.dataset.at];
    if (reveal){ reveal = false; view.querySelector(".fm-row.cur")?.scrollIntoView({block: "nearest"}); }
  }

  function paneEl(p){
    const list = shown(p);
    const crumbs = [el("button", {class: "fm-crumb", onclick: () => go(p, "")}, rootOf(p.root)?.name || "?")];
    let acc = "";
    for (const part of p.path ? p.path.split("/") : []){ acc = join(acc, part); const to = acc; crumbs.push(el("span", {}, "/"), el("button", {class: "fm-crumb", onclick: () => go(p, to)}, part)); }
    const sortBtn = (k, label) => el("button", {class: "fm-sort" + (p.sort === k ? " on" : ""), onclick: () => { if (p.sort === k) p.desc = !p.desc; else { p.sort = k; p.desc = k !== "name"; } draw(); }}, label + (p.sort === k ? (p.desc ? " ↓" : " ↑") : ""));
    const rows = el("div", {class: "fm-list", tabindex: "-1", "data-at": `${p.i}|${p.root}|${p.path}`});
    // Clicks on a list whose folder is already being left do nothing. (They used to open "Season 4/Season 4/…".)
    // They also hold off the next one, so that quick clicking doesn't go on into the new folder.
    const nav = p.nav, stale = ev => { if (p.nav === nav) return; ev.stopPropagation(); ev.preventDefault(); if (ev.type === "click") p.wentAt = Date.now(); };
    rows.addEventListener("click", stale, true); rows.addEventListener("contextmenu", stale, true);
    if (p.path) rows.append(el("div", {class: "fm-row up", onclick: () => up(p)}, el("span", {class: "fm-ic"}, "↰"), el("span", {class: "fm-name"}, ".. (up)")));
    if (p.loading && !p.entries.length) rows.append(el("p", {class: "note fm-msg"}, "Loading…"));
    if (p.err) rows.append(el("p", {class: "err fm-msg"}, p.err));
    if (!p.loading && !p.err && !list.length) rows.append(el("p", {class: "note fm-msg"}, p.filter ? "Nothing matches." : "This folder is empty."));
    list.forEach((e, i) => {
      const on = p.sel.has(e.name);
      const row = el("div", {class: "fm-row" + (on ? " sel" : "") + (i === p.cur && p.i === active ? " cur" : "") + (e.dir ? " dir" : ""), "data-name": e.name},
        el("button", {class: "fm-tick", "aria-label": (on ? "Untick " : "Tick ") + e.name, onclick: ev => { ev.stopPropagation(); active = p.i; p.cur = i; toggle(p, e.name); }}, on ? "☑" : "☐"),
        el("span", {class: "fm-ic"}, e.dir ? "📁" : fileIcon(e.name)),
        el("span", {class: "fm-name", title: e.name}, e.name + (e.link ? " ↗" : "")),
        el("span", {class: "fm-size"}, e.dir ? "" : fmtSize(e.size)),
        el("span", {class: "fm-date"}, fmtDate(e.mod)),
        !admin ? null : el("button", {class: "fm-ren", title: "Rename (F2)", "aria-label": "Rename " + e.name, onclick: ev => { ev.stopPropagation(); active = p.i; p.cur = i; renameInline(p, i); }}, "✎"),
        el("button", {class: "fm-more", "aria-label": "More for " + e.name, onclick: ev => { ev.stopPropagation(); active = p.i; p.cur = i; menu(p, e); }}, "⋯"));
      row.onclick = () => {
        if (Date.now() - (p.wentAt || 0) < 500) return; // the second half of a double tap that opened this folder
        const was = active === p.i && p.cur === i; active = p.i; p.cur = i;
        if (e.dir) return go(p, join(p.path, e.name));
        if (p.sel.size) return toggle(p, e.name);
        if (was && !Device.app) return renameInline(p, i); // click a file twice (slowly) to rename it, as on Windows
        draw();
      };
      row.oncontextmenu = ev => { ev.preventDefault(); active = p.i; p.cur = i; menu(p, e); };
      let t; row.addEventListener("touchstart", () => { t = setTimeout(() => { t = null; active = p.i; p.cur = i; toggle(p, e.name); navigator.vibrate?.(15); }, 500); }, {passive: true});
      row.addEventListener("touchend", ev => { if (t) clearTimeout(t); else if (t === null){ ev.preventDefault(); t = undefined; } });
      row.addEventListener("touchmove", () => t && clearTimeout(t), {passive: true});
      rows.append(row);
    });
    const filter = el("input", {class: "field fm-filter", placeholder: "Filter…", value: p.filter, oninput: e => { p.filter = e.target.value; p.cur = 0; const pos = e.target.selectionStart; draw(); const f = view.querySelectorAll(".fm-filter")[twoUp() ? p.i : 0]; f?.focus(); f?.setSelectionRange(pos, pos); }});
    const nfiles = p.entries.filter(e => !e.dir).length, ndirs = p.entries.length - nfiles;
    const selSize = [...p.sel].reduce((s, n) => s + (p.entries.find(e => e.name === n)?.size || 0), 0);
    return el("section", {class: "fm-pane" + (p.i === active ? " active" : ""), onclick: () => { if (active !== p.i){ active = p.i; draw(); } }},
      el("div", {class: "fm-head"},
        el("select", {class: "field fm-root", "aria-label": "Folder", onchange: ev => { const v = ev.target.value; p.root = isPC(v) ? v : +v; p.path = ""; load(p); }}, ...places.map(r => el("option", {value: r.key, selected: r.key === p.root}, r.name + (r.write ? "" : " (read only)")))),
        el("button", {class: "btn icon", title: "Up", "aria-label": "Up a folder", disabled: !p.path, onclick: () => up(p)}, "↑"),
        el("button", {class: "btn icon", title: "Refresh", "aria-label": "Refresh", onclick: () => load(p, true)}, "↻")),
      el("div", {class: "fm-crumbs"}, ...crumbs),
      el("div", {class: "fm-cols"}, el("span", {class: "fm-tick"}), sortBtn("name", "Name"), sortBtn("size", "Size"), sortBtn("mod", "Changed"), filter),
      rows,
      p.ro ? roBar(p) : null,
      el("div", {class: "fm-foot"}, p.sel.size ? `${p.sel.size} selected${selSize ? " · " + fmtSize(selSize) : ""}` : `${ndirs} folder${ndirs === 1 ? "" : "s"}, ${nfiles} file${nfiles === 1 ? "" : "s"}`, p.free ? ` · ${fmtSize(p.free)} free` : ""));
  }
  /* read only here: say why, and how to fix it once on the server */
  function roBar(p){
    const root = rootOf(p.root)?.path || "";
    if (p.pcro && p.os === "windows" && Device.info.elevated) return el("div", {class: "fm-ro"}, "🔒 Read only, even with administrator rights: Windows keeps this folder locked for itself (it belongs to Windows or its updates). Copying from here still works.");
    if (p.pcro && p.os === "windows") return el("div", {class: "fm-ro"}, "🔒 Read only: Windows protects this folder. Your own folders further in (Users › your name › Desktop, Videos…) and other drives can be changed. To change protected folders too, open Sol Light with administrator rights:",
      el("button", {class: "btn small", onclick: elevate}, "🛡 Open as administrator"));
    if (p.pcro) return el("div", {class: "fm-ro"}, "🔒 Read only: this computer doesn't let Sol Light change this folder. Copying from here still works.");
    if (p.os !== "linux") return el("div", {class: "fm-ro"}, "🔒 Read only: the server's account isn't allowed to change files here. On Windows, start the server with “Run at startup” (it then runs as the SYSTEM account), or give its account write access to this folder.");
    const cmd = `sudo sollight --allow-write "${root}"`;
    return el("div", {class: "fm-ro"}, "🔒 Read only: the server isn't allowed to change files here yet. Run this once in a terminal on the server, then press ↻:",
      el("code", {}, cmd),
      el("button", {class: "btn small", onclick: async () => { if (await copyText(cmd)) toast("Copied."); else toast(cmd, 9000); }}, "Copy"));
  }
  async function elevate(){
    if (!await ask("Windows will ask you to allow it. Sol Light then closes and opens again with the rights to change any folder on this PC, including Windows' own, so be careful what you rename or delete there. It lasts until Sol Light closes; the next normal start is without them.", "Open as administrator", "Not now", "Open with administrator rights?")) return;
    try {
      const r = await fetch("/api/local/elevate", {method: "POST", credentials: "same-origin"});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return toast(j.error || "That didn't work.", 6000);
      toast("Opening again as administrator…", 4000);
      setTimeout(() => { try { window.close(); } catch {} }, 1500);
    } catch (e){ toast(e.message, 6000); }
  }
  function fileIcon(n){
    const x = n.split(".").pop().toLowerCase();
    return /^(mkv|mp4|avi|mov|m4v|webm|ts|wmv)$/.test(x) ? "🎞" : /^(mp3|flac|m4a|ogg|opus|wav|aac)$/.test(x) ? "🎵" : /^(jpe?g|png|gif|webp|heic|bmp)$/.test(x) ? "🖼" : /^(srt|ass|vtt|sub|txt|nfo|md)$/.test(x) ? "📝" : /^(cbz|cbr|cb7|epub|pdf|mobi)$/.test(x) ? "📖" : /^(zip|7z|rar|tar|gz)$/.test(x) ? "🗜" : "📄";
  }
  function toggle(p, name){ p.sel.has(name) ? p.sel.delete(name) : p.sel.add(name); draw(); }
  // a quick double tap or double click opens a folder once, not the folder and then whatever is under the finger
  function go(p, path){ const now = Date.now(); if (now - (p.wentAt || 0) < 500) return; p.wentAt = now; p.path = path; p.filter = ""; load(p); }
  function up(p){ if (!p.path) return; const was = p.path.split("/").pop(); p.path = p.path.includes("/") ? p.path.slice(0, p.path.lastIndexOf("/")) : ""; p.filter = ""; load(p).then(() => { const i = shown(p).findIndex(e => e.name === was); if (i >= 0){ p.cur = i; reveal = true; draw(); } }); }

  function bar(){
    const p = panes[active], o = other(p), t = targets(p), there = (rootOf(o.root)?.name || "") + (o.path ? "/" + o.path : "");
    const b = (label, fn, opts = {}) => el("button", {class: "btn" + (opts.cls ? " " + opts.cls : ""), title: opts.title || "", disabled: !!opts.off, onclick: fn}, label);
    return el("div", {class: "fm-bar"},
      admin ? b("✎ Rename", () => renameInline(p, p.cur), {title: "F2", off: !t.length}) : null,
      admin ? b("✎✎ Batch rename", () => batchRename(p), {title: "Rename many at once, with a preview"}) : null,
      !admin ? null : b("🩹 Fix extensions", () => fixExts(p), p.entries.some(needsExt)
        ? {cls: "warn", title: "Some files here have lost the .mkv / .mp4 / .srt on the end. This finds what they are and puts it back."}
        : {title: "Puts back a lost .mkv / .mp4 / .srt ending. Nothing here needs it right now."}),
      admin ? b("⧉ Copy →", () => copyMove(p, "copy"), {title: "F5 · to " + there, off: !t.length}) : null,
      b("➜ Move →", () => copyMove(p, "move"), {title: "F6 · to " + there, off: !t.length}),
      b("+ Folder", () => mkdir(p), {title: "F7"}),
      admin ? b("⇪ Upload", () => upload(p)) : null,
      b("⇩ Download", () => download(p), {off: !t.some(e => !e.dir)}),
      b(p.sel.size ? "Select none" : "Select all", () => { if (p.sel.size) p.sel.clear(); else for (const e of shown(p)) p.sel.add(e.name); draw(); }),
      admin ? b("🗑 Delete", () => del(p), {cls: "danger", title: "F8", off: !t.length}) : null,
      admin || isPC(p.root) ? b("🗜 Make smaller / convert…", () => Shrink.open({pc: isPC(p.root), root: isPC(p.root) ? pcIdx(p.root) : p.root, path: p.path, entries: t}),
        {title: "Save videos again in a format that takes less space (or one every device plays)", off: !t.some(Shrink.isVideo)}) : null,
      twoUp() ? null : el("span", {class: "note", style: "flex-basis:100%;margin:2px 0 0"}, (admin ? "Copy and Move go" : "Move goes") + " to the other side: " + there));
  }

  /* ---- renaming */
  // "Movie.mkv" → ["Movie", ".mkv"]. Only a short run of letters and digits counts, so "Dr. Strange" has none
  function splitExt(n, dir){ const m = dir ? null : /^(.+?)(\.[A-Za-z0-9]{1,5})$/.exec(n); return m ? [m[1], m[2]] : [n, ""]; }
  function renameInline(p, i){ if (!admin && !isPC(p.root)) return onlyAdmins();
    const list = shown(p), e = list[i]; if (!e) return;
    active = p.i; p.cur = i; editing = false; draw();
    const row = [...view.querySelectorAll(".fm-pane.active .fm-row")].find(r => r.dataset.name === e.name); if (!row) return;
    const name = row.querySelector(".fm-name");
    const inp = el("input", {class: "field fm-edit", value: e.name, spellcheck: "false", "aria-label": "New name for " + e.name});
    // buttons for the phone, where there's no Tab key: save, or save and go on to rename the next one
    const btn = (label, title, move) => { const b = el("button", {class: "fm-ren", title, "aria-label": title}, label); b.addEventListener("pointerdown", ev => ev.preventDefault()); b.addEventListener("click", ev => { ev.stopPropagation(); finish(move); }); return b; };
    name.replaceWith(inp); editing = true;
    row.querySelector(".fm-ren")?.replaceWith(btn("✓", "Save the name", 0));
    row.querySelector(".fm-more")?.replaceWith(btn("↓", "Save, then rename the next one", 1));
    row.querySelector(".fm-date")?.remove(); row.querySelector(".fm-size")?.remove();
    inp.focus(); inp.setSelectionRange(0, splitExt(e.name, e.dir)[0].length);
    let done = false;
    const finish = async (move) => {
      if (done) return; done = true;
      let v = inp.value.trim();
      // the extension was deleted by mistake (without it, videos won't play): put it back
      const oldExt = splitExt(e.name, e.dir)[1];
      if (v && oldExt && !splitExt(v, e.dir)[1]) v += oldExt;
      if (v && v !== e.name){
        if (badChars.test(v)){ toast("A name can't have / or \\ in it."); editing = false; return draw(); }
        try {
          await op({action: "rename", root: p.root, path: p.path, names: [e.name], name: v});
          undo = {root: p.root, path: p.path, pairs: [[v, e.name]]};
          if (p.sel.delete(e.name)) p.sel.add(v); e.name = v;
        } catch (err){ toast(err.status === 409 ? err.message : "Couldn't rename it: " + err.message, 6000); editing = false; draw(); return; }
      }
      editing = false;
      if (move){ const n = i + move; if (n >= 0 && n < list.length) return renameInline(p, n); }
      draw();
    };
    inp.addEventListener("keydown", ev => {
      ev.stopPropagation();
      if (ev.key === "Enter"){ ev.preventDefault(); finish(0); }
      else if (ev.key === "Escape"){ ev.preventDefault(); done = true; editing = false; draw(); }
      else if (ev.key === "Tab" || ev.key === "ArrowDown" || ev.key === "ArrowUp"){ ev.preventDefault(); finish(ev.key === "ArrowUp" || (ev.key === "Tab" && ev.shiftKey) ? -1 : 1); }
    });
    inp.addEventListener("blur", () => setTimeout(() => finish(0), 0));
    inp.addEventListener("click", ev => ev.stopPropagation());
  }
  async function doUndo(){
    const u = undo; if (!u) return;
    try { await op({action: "renames", root: u.root, path: u.path, pairs: u.pairs}); undo = null; toast("Names put back."); }
    catch (e){ toast("Couldn't undo: " + e.message, 6000); }
    reloadBoth();
  }

  /* Batch rename: a pattern for the new names, find and replace, tidying, with a live preview */
  function batchRename(p){ if (!admin && !isPC(p.root)) return onlyAdmins();
    // everything in the folder is listed; the ticked ones (or all, if none are) start selected
    const all = shown(p);
    if (!all.length) return toast("There's nothing here to rename.");
    const pick = new Set(all.some(e => p.sel.has(e.name)) ? all.filter(e => p.sel.has(e.name)).map(e => e.name) : all.map(e => e.name));
    const folder = p.path ? p.path.split("/").pop() : (rootOf(p.root)?.name || "");
    const st = {pattern: "{name}", find: "", repl: "", regex: false, caseIns: true, tidy: false, kase: "", start: 1};
    modal("Batch rename", body => {
      const field = (k, attrs = {}) => { const i = el("input", {class: "field", value: st[k], spellcheck: "false", ...attrs}); i.addEventListener("input", () => { st[k] = attrs.type === "number" ? +i.value || 0 : i.value; preview(); }); return i; };
      const tick = (k, label) => { const c = el("input", {type: "checkbox", checked: st[k]}); c.onchange = () => { st[k] = c.checked; preview(); }; return el("label", {class: "chk"}, c, el("span", {}, label)); };
      const pat = field("pattern", {"aria-label": "New name pattern"});
      const presets = [
        ["Show S01E01", "{show} S{s:2}E{e:2}"],
        ["Show - S01E01 - Title", "{show} - S{s:2}E{e:2} - {title}"],
        ["Folder name + S01E01", "{folder} S{s:2}E{e:2}"],
        ["Number them", "{n:2} {name}"],
        ["Keep the name", "{name}"],
      ];
      const kase = el("select", {class: "field", style: "width:auto", onchange: e => { st.kase = e.target.value; preview(); }},
        ...[["", "Leave letters as they are"], ["title", "Title Case"], ["lower", "lower case"], ["upper", "UPPER CASE"]].map(([v, n]) => el("option", {value: v}, n)));
      const prev = el("div", {class: "fm-preview"});
      const selBar = el("div", {class: "fm-presets", style: "align-items:center"});
      const go = el("button", {class: "btn primary"}, "Rename");
      const err = el("p", {class: "err", style: "margin:6px 0 0"});
      body.append(
        el("label", {class: "lab"}, "New name"), pat,
        el("div", {class: "fm-presets"}, ...presets.map(([n, v]) => el("button", {class: "btn", onclick: () => { pat.value = st.pattern = v; preview(); }}, n))),
        el("p", {class: "note", style: "margin:4px 0 10px"}, "{name} the old name · {show} {s} {e} {title} the show, season, episode and title found in the name · {folder} this folder's name · {n} counts up from Start. Add :2 for two digits, like {e:2} for 03. Type the show's own name in place of {show} if it isn't in the file names."),
        el("div", {class: "setrow", style: "gap:10px;flex-wrap:wrap;justify-content:flex-start"},
          el("label", {class: "lab", style: "margin:0"}, "Find"), field("find", {style: "flex:1 1 140px", placeholder: "e.g. ."}),
          el("label", {class: "lab", style: "margin:0"}, "Replace with"), field("repl", {style: "flex:1 1 140px", placeholder: "e.g. a space"})),
        el("div", {class: "setrow", style: "gap:14px;flex-wrap:wrap;justify-content:flex-start"},
          tick("caseIns", "Find ignores capitals"), tick("regex", "Find is a pattern (regex)"),
          tick("tidy", "Tidy up: dots and underscores to spaces, drop tags like 1080p WEB-DL x264")),
        el("div", {class: "setrow", style: "gap:10px;flex-wrap:wrap;justify-content:flex-start"}, kase,
          el("label", {class: "lab", style: "margin:0"}, "Start {n} at"), field("start", {type: "number", style: "width:80px"})),
        selBar, prev, err,
        el("div", {class: "setrow", style: "justify-content:flex-end;margin-top:10px"},
          el("button", {class: "btn" + (all.some(needsExt) ? " warn" : ""), style: "margin-right:auto", title: "Put back missing extensions (.mkv, .mp4, .srt…) by looking inside the files", onclick: () => { closeModal(); fixExts(p); }}, "🩹 Fix extensions" + (all.some(needsExt) ? ` (${all.filter(needsExt).length} missing)` : "")),
          el("button", {class: "btn", onclick: closeModal}, "Cancel"), go));
      let pairs = [];
      function preview(){
        err.textContent = "";
        let rx = null;
        if (st.find && st.regex){ try { rx = new RegExp(st.find, "g" + (st.caseIns ? "i" : "")); } catch { err.textContent = "That Find pattern isn't a working regex."; } }
        const list = all.filter(e => pick.has(e.name));
        const rows = [], seen = new Map(), names = new Set(list.map(e => e.name.toLowerCase()));
        const others = new Set(p.entries.filter(e => !names.has(e.name.toLowerCase())).map(e => e.name.toLowerCase()));
        let bad = 0;
        list.forEach((e, i) => {
          const [base, ext] = splitExt(e.name, e.dir);
          const nn = niceName(base + ".x");
          let miss = false;
          let out = st.pattern.replace(/\{(name|n|s|e|show|title|folder|ext)(?::(\d))?\}/g, (m, k, pad) => {
            let v = {name: base, n: st.start + i, s: nn.season, e: nn.ep, show: nn.show, title: nn.title, folder, ext: ext.slice(1)}[k];
            if ((k === "s" || k === "e") && v == null){ miss = true; v = ""; }
            v = String(v ?? "");
            return pad && v ? v.padStart(+pad, "0") : v;
          });
          if (st.find){
            if (rx) out = out.replace(rx, st.repl);
            else if (!st.regex) out = out.replace(new RegExp(st.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g" + (st.caseIns ? "i" : "")), () => st.repl);
          }
          if (st.tidy) out = out.replace(/[._]+/g, " ").replace(JUNK, "");
          out = out.replace(/\s{2,}/g, " ").replace(/^[\s\-–]+|[\s\-–]+$/g, "").trim();
          if (st.kase === "lower") out = out.toLowerCase();
          else if (st.kase === "upper") out = out.toUpperCase();
          else if (st.kase === "title") out = out.toLowerCase().replace(/(^|[\s\-(\[])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\bs(\d+)e(\d+)\b/gi, (m, a, b) => `S${a}E${b}`);
          out += ext; // extensions always stay: without them videos won't play
          let why = "";
          if (miss) { why = "no season or episode number found"; out = e.name; }
          else if (!out || out === ext) why = "the name would be empty";
          else if (badChars.test(out)) why = "has / or \\ in it";
          else if (seen.has(out.toLowerCase())) why = "same as another new name";
          else if (others.has(out.toLowerCase())) why = "something else here already has that name";
          seen.set(out.toLowerCase(), true);
          const bad1 = why && !miss; if (bad1) bad++;
          rows.push({e, out, why, bad: bad1, same: out === e.name});
        });
        pairs = rows.filter(r => !r.bad && !r.same).map(r => [r.e.name, r.out]);
        const byName = new Map(rows.map(r => [r.e.name, r]));
        const box = e => { const c = el("input", {type: "checkbox", checked: pick.has(e.name), "aria-label": "Rename " + e.name}); c.onchange = () => { c.checked ? pick.add(e.name) : pick.delete(e.name); preview(); }; return c; };
        const selBtn = (label, fn) => el("button", {class: "btn", onclick: () => { fn(); preview(); }}, label);
        selBar.replaceChildren(el("span", {class: "note"}, `${pick.size} of ${all.length} selected`),
          selBtn("Select all", () => all.forEach(e => pick.add(e.name))),
          selBtn("Select none", () => pick.clear()),
          selBtn("Files only", () => { pick.clear(); all.forEach(e => !e.dir && pick.add(e.name)); }),
          selBtn("Videos only", () => { pick.clear(); all.forEach(e => /\.(mkv|mp4|avi|mov|m4v|webm|ts|wmv)$/i.test(e.name) && pick.add(e.name)); }),
          selBtn("Subtitles only", () => { pick.clear(); all.forEach(e => /\.(srt|ass|vtt|sub|ssa)$/i.test(e.name) && pick.add(e.name)); }));
        prev.replaceChildren(el("div", {class: "fm-prow head"}, el("span", {}), el("span", {}, "Now"), el("span", {}, "Becomes")),
          ...all.map(e => { const r = byName.get(e.name);
            return el("label", {class: "fm-prow" + (!r ? " off" : r.bad ? " bad" : r.same ? " same" : "")}, box(e), el("span", {title: e.name}, e.name),
              r ? el("span", {title: r.out}, r.same && !r.why ? "(no change)" : r.out, r.why ? el("em", {}, " · " + r.why) : null) : el("span", {}, "(left as it is)")); }));
        go.disabled = !!bad || !pairs.length || !!err.textContent;
        go.textContent = bad ? `Fix the ${bad} in red first` : `Rename ${pairs.length}`;
      }
      go.onclick = async () => {
        const fin = busy(go, "Renaming…");
        try {
          await op({action: "renames", root: p.root, path: p.path, pairs});
          undo = {root: p.root, path: p.path, pairs: pairs.map(([a, b]) => [b, a])};
          closeModal(); toast(`Renamed ${pairs.length}. Undo rename puts them back.`, 6000);
          p.sel.clear(); load(p, true);
        } catch (e){ err.textContent = e.message; fin(); }
      };
      preview(); setTimeout(() => { pat.focus(); pat.select(); }, 30);
    }, {wide: true});
  }

  /* Fix missing extensions: the server reads the start of each file to see what it really is */
  async function fixExts(p){ if (!admin && !isPC(p.root)) return onlyAdmins();
    const cands = shown(p).filter(needsExt);
    if (!cands.length) return toast("Nothing to fix: every file in this folder already has its ending (.mkv, .srt…).", 5000);
    modal("Fix missing extensions", async body => {
      body.append(el("p", {class: "note"}, `Looking inside ${cands.length} file${cands.length > 1 ? "s" : ""}…`));
      let exts = {}, why = {};
      try { const j = await op({action: "sniff", root: p.root, path: p.path, names: cands.map(e => e.name)}, 120000); exts = j.exts || {}; why = j.why || {}; }
      catch (e){ body.replaceChildren(el("p", {class: "err"}, e.status === 400 || e.status === 404 ? "This needs the new server version." : e.message)); return; }
      const opts = [".mkv", ".mp4", ".avi", ".m4v", ".mov", ".wmv", ".webm", ".ts", ".srt", ".ass", ".ssa", ".vtt", ".sub", ".idx", ".mp3", ".m4a", ".flac", ".jpg", ".png", ".nfo", ".txt", ".pdf", ".epub", ".zip"];
      // when a file can't be told, suggest what the other files here use (a big file next to .mp4s is
      // most likely an .mp4 too; a small one next to .srt files most likely a subtitle)
      const VID = /^\.(mkv|mp4|m4v|avi|mov|wmv|webm|ts|m2ts|mpg|mpeg|flv|rmvb|divx)$/i, SUB = /^\.(srt|ass|ssa|vtt|sub)$/i;
      const most = re => { const c = {}; for (const x of p.entries) { const k = !x.dir && realExt(x.name).toLowerCase(); if (k && re.test(k)) c[k] = (c[k] || 0) + 1; } return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || ""; };
      const guessFor = e => why[e.name] ? "" : e.size > 20e6 ? most(VID) : e.size < 2e6 ? most(SUB) : "";
      const rows = cands.map(e => { const g = exts[e.name] ? "" : guessFor(e); return {e, ext: exts[e.name] || g, guess: !!g, on: !!exts[e.name]}; });
      const go = el("button", {class: "btn primary"}, "Put them back");
      const err = el("p", {class: "err", style: "margin:6px 0 0"});
      const list = el("div", {class: "fm-preview"});
      const count = () => { const n = rows.filter(r => r.on && r.ext).length; go.disabled = !n; go.textContent = n ? `Put back ${n}` : "Nothing picked"; };
      const unknown = rows.filter(r => !r.ext || r.guess).length;
      list.append(el("div", {class: "fm-prow head"}, el("span", {}), el("span", {}, "File"), el("span", {}, "Ending")),
        ...rows.map(r => {
          const c = el("input", {type: "checkbox", checked: r.on, "aria-label": "Fix " + r.e.name}); c.onchange = () => { r.on = c.checked; count(); };
          const sel = el("select", {class: "field", style: "width:auto;padding:4px 8px"},
            el("option", {value: ""}, "can't tell, pick one"), ...[...new Set([r.ext, ...opts].filter(Boolean))].map(x => el("option", {value: x, selected: x === r.ext}, x)));
          sel.onchange = () => { r.ext = sel.value; r.guess = false; r.on = c.checked = !!r.ext; count(); };
          const note = why[r.e.name] ? el("em", {class: "err", style: "display:block;font-size:12px;white-space:normal"}, "Couldn't tell: " + why[r.e.name] + ".")
            : r.guess ? el("em", {class: "note", style: "display:block;font-size:12px;white-space:normal"}, `Couldn't tell from inside. A guess from the other files here; tick it to use ${r.ext}.`)
            : !r.ext ? el("em", {class: "note", style: "display:block;font-size:12px;white-space:normal"}, "Couldn't tell from inside.") : null;
          return el("label", {class: "fm-prow" + (r.ext && !r.guess ? "" : " off")}, c, el("span", {title: r.e.name}, r.e.name, note), el("span", {}, sel));
        }));
      body.replaceChildren(
        el("p", {class: "note"}, "These files have lost their ending (.mkv, .mp4, .srt…), so players don't know what they are. Sol Light looked inside each one; check the endings and press Put them back." + (unknown ? ` ${unknown} couldn't be worked out: pick one, or leave ${unknown > 1 ? "them" : "it"} unticked. If a file starts with blank space it may not have finished copying; playing it will tell.` : "")),
        list, err,
        el("div", {class: "setrow", style: "justify-content:flex-end;margin-top:10px"}, el("button", {class: "btn", onclick: closeModal}, "Cancel"), go));
      count();
      go.onclick = async () => {
        const names = new Set(p.entries.map(x => x.name.toLowerCase()));
        const pairs = rows.filter(r => r.on && r.ext).map(r => [r.e.name, r.e.name + r.ext]);
        const clash = pairs.find(([, n]) => names.has(n.toLowerCase()));
        if (clash) return err.textContent = `Something called "${clash[1]}" is already here. Untick that one or rename it first.`;
        const fin = busy(go, "Fixing…");
        try {
          await op({action: "renames", root: p.root, path: p.path, pairs});
          undo = {root: p.root, path: p.path, pairs: pairs.map(([a, b]) => [b, a])};
          closeModal(); toast(`Fixed ${pairs.length}. Undo rename takes it back.`, 6000);
          reloadBoth();
        } catch (e){ err.textContent = e.message; fin(); }
      };
    }, {wide: true});
  }

  /* ---- the other actions */
  async function copyMove(p, what){ if (!admin && what !== "move" && !(isPC(p.root) && isPC(other(p).root))) return onlyAdmins();
    const o = other(p), t = targets(p); if (!t.length) return;
    if (o.root === p.root && o.path === p.path) return toast("Both sides show the same folder. Open the folder to " + what + " to on the other side first.", 6000);
    const there = (rootOf(o.root)?.name || "") + (o.path ? "/" + o.path : "");
    const what1 = t.length === 1 ? `"${t[0].name}"` : `${t.length} items`;
    if (!await ask(`${what === "copy" ? "Copy" : "Move"} ${what1} to ${there}?`, what === "copy" ? "Copy" : "Move", "Cancel", what === "copy" ? "Copy" : "Move")) return;
    const send = replace => op({action: what, root: p.root, path: p.path, names: t.map(e => e.name), to: o.root, toPath: o.path, replace});
    showProgress((what === "copy" ? "Copying " : "Moving ") + what1 + "…", 0);
    let res;
    // what was done, said plainly: n of count finished; the rest weren't touched
    const said = (r, how) => {
      const unit = r.files ? (r.count === 1 ? "file" : "files") : (r.count === 1 ? "item" : "items");
      const done = what === "copy" ? "copied" : "moved";
      return `${how} ${r.n} of ${r.count} ${unit} ${r.n === 1 && r.count === 1 ? "was" : "were"} ${done}` +
        (r.n < r.count ? `. The rest ${what === "move" ? "are still where they were" : "weren't copied"}, and nothing half-copied was left behind${what === "move" ? "" : ""}.` : ".");
    };
    try { res = await send(false); }
    catch (e){
      if (e.status === 409 && e.message.startsWith("exists:")){
        showProgress("", -1);
        if (!await ask(`"${e.message.slice(7)}" is already in ${there}. Replace what's there with these?`, "Replace", "Cancel")) return reloadBoth();
        showProgress((what === "copy" ? "Copying " : "Moving ") + what1 + "…", 0);
        try { res = await send(true); } catch (e2){ showProgress("", -1); toast(e2.count ? e2.message + " · " + said(e2, "Before that,") : e2.message, 9000); return reloadBoth(); }
      } else { showProgress("", -1); toast(e.count ? e.message + " · " + said(e, "Before that,") : e.message, 9000); return reloadBoth(); }
    }
    showProgress("", -1);
    if (res && res.stopped) toast("Stopped. " + said(res, ""), 10000);
    else toast(what === "copy" ? "Copied." : "Moved.");
    p.sel.clear(); reloadBoth();
  }
  /* ---- 🗑 Trash: what was deleted on the server (and, outside Windows, on this PC), for 30 days */
  async function trash(){
    const stores = [];
    if (admin && srvOK) stores.push({name: "On the server", q: {}});
    if (Device.desktop && Device.info?.os !== "windows" && places.some(x => isPC(x.root))) stores.push({name: "On this PC", q: {pc: 1}});
    modal("Trash", async body => {
      const fill = async () => {
        const parts = [];
        for (const st of stores){
          let j; try { j = await api("trash", st.q); } catch (e){ parts.push(el("p", {class: "note"}, st.name + ": " + e.message)); continue; }
          const items = j.items || [], picked = new Set();
          const act = async (action, ids) => {
            try {
              const r = await api("trash", st.q, {action, ids});
              if (r.failed?.length) toast(r.failed.join("\n"), 9000);
              else toast(action === "restore" ? "Put back: " + r.done.join(", ") : "Deleted for good.");
            } catch (e){ toast(e.message, 6000); }
            reloadBoth(); fill();
          };
          const left = x => { const d = Math.max(0, Math.ceil((x.expire - Date.now() / 1000) / 86400)); return d <= 1 ? "goes for good within a day" : `goes for good in ${d} days`; };
          parts.push(el("section", {},
            stores.length > 1 ? el("h3", {}, st.name) : null,
            items.length ? el("p", {class: "note"}, `${items.length} ${items.length === 1 ? "thing" : "things"}, ${fmtSize(j.total || 0)}. Things stay here ${j.days || 30} days, then go for good.`) : el("p", {class: "note"}, "Nothing in the Trash."),
            ...items.map(x => el("div", {class: "trash-row"},
              el("input", {type: "checkbox", "aria-label": "Pick " + x.name, onchange: e => { e.target.checked ? picked.add(x.id) : picked.delete(x.id); }}),
              el("span", {class: "trash-what"}, el("b", {}, (x.dir ? "📁 " : "") + x.name),
                el("small", {class: "note", title: x.from}, ` from ${x.root || "?"} · ${x.dir ? "" : fmtSize(x.size) + " · "}deleted ${new Date(x.at * 1000).toLocaleString()} · ${left(x)}`)),
              el("button", {class: "btn", onclick: () => act("restore", [x.id])}, "↶ Put back"))),
            items.length ? el("div", {class: "setrow", style: "gap:8px;flex-wrap:wrap"},
              el("button", {class: "btn", onclick: () => picked.size ? act("restore", [...picked]) : toast("Tick some first.")}, "↶ Put back the ticked ones"),
              el("button", {class: "btn danger", onclick: async () => { if (!picked.size) return toast("Tick some first."); if (await ask(`Delete ${picked.size} for good? That can't be undone.`, "Delete for good", "Keep", "Delete for good")) act("delete", [...picked]); }}, "Delete the ticked ones for good"),
              el("button", {class: "btn danger", onclick: async () => { if (await ask(`Empty the Trash? All ${items.length} go for good, which frees ${fmtSize(j.total || 0)}. That can't be undone.`, "Empty it", "Keep", "Empty it")) act("empty", []); }}, "Empty the Trash")) : null));
        }
        if (Device.desktop && Device.info?.os === "windows") parts.push(el("p", {class: "note"}, "Things deleted from this PC's folders are in the Windows Recycle Bin."));
        body.replaceChildren(...parts);
      };
      body.replaceChildren(el("p", {class: "note"}, "One moment…"));
      fill();
    }, {wide: true});
  }
  async function mkdir(p){
    const n = await askText("New folder", "", "Folder name"); if (!n) return;
    try { await op({action: "mkdir", root: p.root, path: p.path, name: n}); } catch (e){ toast(e.message, 6000); }
    await load(p, true);
  }
  async function del(p){ if (!admin && !isPC(p.root)) return onlyAdmins();
    const t = targets(p); if (!t.length) return;
    const dirs = t.filter(e => e.dir).length;
    const what = t.length === 1 ? `"${t[0].name}"${dirs ? " and everything inside it" : ""}` : `these ${t.length} items${dirs ? " (folders with everything inside them)" : ""}`;
    const bin = isPC(p.root) && Device.info?.os === "windows" ? "the Recycle Bin" : "the Trash";
    const back = isPC(p.root) && Device.info?.os === "windows" ? "You can put it back from the Recycle Bin on this PC." : "You can put it back from 🗑 Trash (at the top) for 30 days.";
    if (!await ask(`Move ${what} to ${bin}? ${back}`, "Delete", "Keep", "Delete")) return;
    const b = {action: "delete", root: p.root, path: p.path, names: t.map(e => e.name)};
    try { const j = await op(b); toast(j.where === "recycle" ? "Moved to the Recycle Bin." : "Moved to the Trash. 🗑 Trash puts it back."); }
    catch (e){
      if (/^notrash:/.test(e.message)){
        if (await ask(`"${e.message.slice(8)}" couldn't go to the Trash here. Delete it for good instead? That can't be undone.`, "Delete for good", "Keep", "Delete for good"))
          try { await op({...b, forever: true}); toast("Deleted for good."); } catch (e2){ toast(e2.message, 6000); }
      } else toast(e.message, 6000);
    }
    p.sel.clear(); reloadBoth();
  }
  function upload(p){ if (!admin && !isPC(p.root)) return onlyAdmins();
    const inp = el("input", {type: "file", multiple: true, style: "display:none"});
    inp.onchange = async () => {
      const files = [...inp.files]; inp.remove(); if (!files.length) return;
      const send = async (list, replace) => {
        const clash = [], bad = []; let ok = 0;
        const st = {abort: null, stopped: false};
        const stop = () => { st.stopped = true; st.abort?.(); };
        const eta = etaMeter(), all = list.reduce((n, f) => n + f.size, 0); let before = 0;
        for (let i = 0; i < list.length && !st.stopped; i++){
          const f = list[i], tag = list.length > 1 ? `${i + 1} of ${list.length}: ` : "";
          const prog = pc => { const left = eta(before + pc * f.size, all); showProgress(`Uploading ${tag}${f.name}${left ? " · " + left : ""}`, pc, stop); }; prog.stop = st;
          prog(0);
          const why = await MediaHub.sendFile(f, url("put", {root: p.root, path: p.path, name: f.name, size: f.size, mod: f.lastModified || 0, ...(replace ? {replace: 1} : {})}), prog).catch(() => "the connection dropped");
          if (why === "stopped") break;
          before += f.size;
          if (!why) ok++; else if (why === "exists") clash.push(f); else bad.push(f.name + " (" + why + ")");
        }
        showProgress("", -1);
        return {ok, clash, bad, stopped: st.stopped, total: list.length};
      };
      let r = await send(files, false), ok = r.ok;
      if (r.stopped){ toast(`Stopped. ${ok} of ${files.length} ${files.length === 1 ? "file was" : "files were"} uploaded; the one being sent was thrown away and the rest weren't sent.`, 9000); return load(p, true); }
      if (r.clash.length && await ask(`${r.clash.length === 1 ? `"${r.clash[0].name}" is` : r.clash.length + " of these are"} already there. Replace ${r.clash.length === 1 ? "it" : "them"}?`, "Replace", "Skip")){
        const r2 = await send(r.clash, true); ok += r2.ok; r.bad.push(...r2.bad);
      }
      toast(r.bad.length ? `Uploaded ${ok}. Didn't go: ${r.bad.slice(0, 2).join(", ")}${r.bad.length > 2 ? "…" : ""}` : `Uploaded ${ok} ${ok === 1 ? "file" : "files"}.`, 6000);
      load(p, true);
    };
    document.body.append(inp); inp.click();
  }
  function download(p){
    const t = targets(p).filter(e => !e.dir); if (!t.length) return toast("Pick files (folders can't be downloaded in one go).");
    for (const e of t){
      const u = url("get", {root: p.root, path: join(p.path, e.name)});
      if (window.SolLightAndroid?.downloadUrl){ try { SolLightAndroid.downloadUrl(u, e.name); } catch { toast("Couldn't start that download."); } continue; }
      const a = el("a", {href: u, download: e.name}); document.body.append(a); a.click(); a.remove();
    }
    toast(t.length === 1 ? `Downloading ${t[0].name}…` : `Downloading ${t.length} files…`);
  }
  function menu(p, e){
    const full = join(p.path, e.name), i = shown(p).indexOf(e);
    modal(e.name, body => {
      const b = (label, fn, cls = "") => el("button", {class: "btn " + cls, style: "justify-content:flex-start", onclick: () => { closeModal(); fn(); }}, label);
      body.append(el("p", {class: "note", style: "margin:0 0 10px;word-break:break-all"}, `${rootOf(p.root)?.path || ""}/${full}${e.dir ? "" : " · " + fmtSize(e.size)} · changed ${fmtDate(e.mod)} · ${e.mode}`),
        el("div", {class: "fm-menu"},
          e.dir ? b("📂 Open", () => go(p, full)) : null,
          admin ? b("✎ Rename", () => renameInline(p, i)) : null,
          b(p.sel.has(e.name) ? "☐ Untick" : "☑ Tick", () => toggle(p, e.name)),
          admin ? b("⧉ Copy to the other side", () => { p.sel.clear(); p.cur = i; copyMove(p, "copy"); }) : null,
          b("➜ Move to the other side", () => { p.sel.clear(); p.cur = i; copyMove(p, "move"); }),
          e.dir ? null : b("⇩ Download", () => { p.sel.clear(); p.cur = i; download(p); }),
          !e.dir && !isPC(p.root) && /\.(jpe?g|png|webp)$/i.test(e.name) ? b("🖼 Make it the cover…", () => makeCover(p, e)) : null,
          b("📋 Copy the name", async () => toast(await copyText(e.name) ? "Copied." : e.name, 6000)),
          admin ? b("🗑 Delete", () => { p.sel.clear(); p.cur = i; del(p); }, "danger") : null));
    });
  }

  /* A picture already on the server becomes the cover Watch shows: for the folder it's in (copied
     to poster.jpg) or for one video beside it (copied to "<video name>-poster.jpg"). The picture stays. */
  function makeCover(p, e){
    const vids = p.entries.filter(x => !x.dir && /\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|ts|m2ts|mpg|mpeg|ogv|3gp|rmvb)$/i.test(x.name)).sort((a, b) => natural(a.name, b.name));
    const set = async name => {
      try {
        await op({action: "cover", root: p.root, path: p.path, names: [e.name], name});
        toast(name ? `Now the cover for ${name}.` : "Now this folder's cover. Folders and episodes inside it use it too, unless they have their own.", 6000);
        load(p, true);
      } catch (x){ toast(x.message || String(x), 7000); }
    };
    if (!vids.length) return set("");
    modal("Make it the cover", body => {
      const b = (label, fn) => el("button", {class: "btn", style: "justify-content:flex-start;text-align:left", onclick: () => { closeModal(); fn(); }}, label);
      body.append(el("p", {class: "note", style: "margin-top:0"}, `Use ${e.name} as the cover for…`),
        el("div", {class: "fm-menu"}, b("📁 This whole folder (and the episodes in it)", () => set("")), ...vids.map(v => b("🎬 " + v.name, () => set(v.name)))));
    });
  }

  /* keys on the PC */
  function keys(ev){
    if (!view || editing || $("#overlay").firstChild) return;
    const tag = ev.target.tagName;
    if ((tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") && !/^F\d$/.test(ev.key) && ev.key !== "Escape") return;
    const p = panes[active], n = shown(p).length, e = shown(p)[p.cur];
    const k = ev.key, stop = () => { ev.preventDefault(); ev.stopPropagation(); };
    if (k === "Escape"){ stop(); if (p.sel.size){ p.sel.clear(); draw(); } else close(); }
    else if (k === "ArrowDown"){ stop(); reveal = true; p.cur = Math.min(n - 1, p.cur + 1); draw(); }
    else if (k === "ArrowUp"){ stop(); reveal = true; p.cur = Math.max(0, p.cur - 1); draw(); }
    else if (k === "Home"){ stop(); reveal = true; p.cur = 0; draw(); }
    else if (k === "End"){ stop(); reveal = true; p.cur = Math.max(0, n - 1); draw(); }
    else if (k === "Enter" && e){ stop(); if (e.dir) go(p, join(p.path, e.name)); else renameInline(p, p.cur); }
    else if (k === "Backspace"){ stop(); up(p); }
    else if (k === " " && e){ stop(); toggle(p, e.name); p.cur = Math.min(n - 1, p.cur + 1); reveal = true; draw(); }
    else if (k === "Insert" && e){ stop(); toggle(p, e.name); p.cur = Math.min(n - 1, p.cur + 1); reveal = true; draw(); }
    else if (k === "Tab"){ stop(); active = 1 - active; draw(); }
    else if (k === "F2"){ stop(); renameInline(p, p.cur); }
    else if (k === "F5"){ stop(); copyMove(p, "copy"); }
    else if (k === "F6"){ stop(); copyMove(p, "move"); }
    else if (k === "F7"){ stop(); mkdir(p); }
    else if (k === "F8" || k === "Delete"){ stop(); del(p); }
    else if ((ev.ctrlKey || ev.metaKey) && k.toLowerCase() === "a"){ stop(); for (const x of shown(p)) p.sel.add(x.name); draw(); }
    else if ((ev.ctrlKey || ev.metaKey) && k.toLowerCase() === "r"){ stop(); load(p, true); }
  }

  /* which folders on this PC show in Server files (kept by the app on this PC; nobody else sees them) */
  async function pcFolders(){
    let j; try { j = await api("roots", {pc: 1}); } catch (e){ return toast(e.message); }
    const post = async b => { try { j = await api("roots", {pc: 1}, b); pcRoots = j.roots || []; makePlaces(); draw(); fill(); } catch (e){ toast(e.message, 7000); } };
    let body;
    const fill = () => {
      const have = new Set((j.roots || []).map(r => r.path));
      const inp = el("input", {class: "field", placeholder: "C:\\Users\\you\\Videos  or  D:\\"});
      body.replaceChildren(
        el("p", {class: "note", style: "margin-top:0"}, "Folders on this PC to arrange in Server files, beside the server's. Only you see them, only here on this PC. You can rename, move, copy and delete in them, and copy or move to and from the server."),
        ...(j.roots || []).map(r => el("div", {class: "friend adminrow"}, el("div", {class: "who"}, el("b", {}, "💻 " + r.name), el("small", {}, r.path + (r.ok ? "" : " · can't be opened"))),
          el("button", {class: "btn small", onclick: () => post({action: "remove", path: r.path})}, "Take off"))),
        (j.media || []).some(m => !have.has(m.path)) ? el("label", {class: "lab"}, "Add one of these") : null,
        el("div", {class: "setrow", style: "justify-content:flex-start;flex-wrap:wrap;gap:6px"}, ...(j.media || []).filter(m => !have.has(m.path)).map(m => el("button", {class: "btn small", title: m.path, onclick: () => post({action: "add", path: m.path, name: m.name})}, "+ " + m.name))),
        el("label", {class: "lab"}, "Or type a folder's full path"),
        el("div", {class: "setrow", style: "gap:6px"}, inp, el("button", {class: "btn primary", onclick: () => inp.value.trim() && post({action: "add", path: inp.value.trim()})}, "Add")));
    };
    modal("This PC's folders", b => { body = b; fill(); });
    S.onModalClose = () => { if (view){ for (const p of panes) if (!rootOf(p.root)) p.root = places[0]?.key ?? 0; reloadBoth(); } };
  }

  /* Admin › Folders: which server folders can be managed here */
  async function adminFolders(sec){
    const post = async b => { try { const j = await api("roots", {}, b); roots = j.roots || []; return true; } catch (e){ toast(e.message, 7000); return false; } };
    let j; try { j = await api("roots"); } catch (e){ sec.replaceChildren(el("p", {class: "err"}, e.message)); return; }
    roots = j.roots || []; media = j.media || [];
    const name = el("input", {class: "field", placeholder: "name to show (e.g. Movies)", maxlength: 40, style: "flex:1 1 140px"});
    const path = el("input", {class: "field", placeholder: "full path, like /srv/media or D:\\Media", spellcheck: "false", style: "flex:2 1 220px"});
    const add = el("button", {class: "btn primary", onclick: async () => { if (!path.value.trim()) return toast("Type the folder's full path on the server."); if (await post({action: "add", name: name.value, path: path.value})){ toast("Added."); adminFolders(sec); check(); } }}, "+ Add");
    sec.replaceChildren(
      el("p", {class: "note"}, "The server folders that can be managed in Server files (in the › menu at the top). The server's admins can browse, rename, move, copy, upload, download and delete inside these, and nowhere else."),
      el("div", {class: "setrow", style: "gap:8px;flex-wrap:wrap"}, name, path, add));
    const notYet = media.filter(m => !roots.some(r => r.path === m.path));
    if (notYet.length) sec.append(el("div", {class: "setrow", style: "justify-content:flex-start;flex-wrap:wrap;gap:8px"}, el("span", {class: "note"}, "Quick add:"),
      ...notYet.map(m => el("button", {class: "btn", onclick: async () => { if (await post({action: "add", name: m.name, path: m.path})){ adminFolders(sec); check(); } }}, "+ " + m.name))));
    if (!roots.length) sec.append(el("p", {class: "note"}, "No folders yet."));
    for (const r of roots) sec.append(el("div", {class: "friend adminrow"},
      el("div", {class: "who"}, el("b", {}, r.name), el("span", {}, `${r.path} · ${!r.ok ? "can't be opened: " + r.why : r.write ? "can change files" : "read only (the server's account can't write here)"}${r.fixed ? " · set on the server's command line" : ""}`)),
      el("div", {class: "rowacts"}, r.fixed ? null : el("button", {class: "btn", onclick: async () => { if (!await ask(`Take ${r.name} off the list? Nothing in it is deleted.`, "Take it off")) return openAdmin("sfolders"); await post({action: "remove", path: r.path}); openAdmin("sfolders"); check(); }}, "Remove"))));
    sec.append(el("p", {class: "note", style: "margin-top:12px"}, "The server can only open and change what its own account may. A folder it can't change needs a one-time step on a Linux server: sudo sollight --allow-write \"/the/folder\" (see \"Server files\" in the guide). Any folder on the server can be added here, not only media folders."));
  }

  return {check, open, close, adminFolders, get allowed(){ return allowed; }};
})();

$("#sfilesBtn")?.addEventListener("click", () => ServerFiles.open());
{ // look again whenever the app talks to the server about its libraries (after sign-in, a new room…)
  const load = MediaHub.load;
  MediaHub.load = async function(...a){ const r = await load.apply(this, a); ServerFiles.check(); return r; };
}
setTimeout(() => ServerFiles.check(), 4000);
