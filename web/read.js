"use strict";
/* Read: comics (CBZ, CBR, CB7, PDF) and ebooks (EPUB, PDF, TXT) from the folders the hub shares.
   Remembers your page, privately, like Watch does. */
const ReadLog = {
  map: (() => { try { return JSON.parse(localStorage.getItem("sl.readlog") || "{}"); } catch { return {}; } })(),
  merge(){ const v = Vault.room; if (!v) return; for (const r of v.list("mr:")) if (r.k && (!this.map[r.k] || (r.at || 0) > (this.map[r.k].at || 0))) this.map[r.k] = r; },
  get(lib, path){ this.merge(); return this.map[hashKey("read|" + lib + "|" + path)]; },
  set(lib, path, data, push){
    const k = hashKey("read|" + lib + "|" + path);
    const rec = {...(this.map[k] || {}), ...data, k, lib, path, at: Date.now() / 1000};
    this.map[k] = rec;
    try { localStorage.setItem("sl.readlog", JSON.stringify(this.map)); } catch {}
    if (push && Vault.room) Sync.put(Vault.room, "mr:" + k, rec).catch(() => {});
    return rec;
  },
  recent(){ this.merge(); return Object.values(this.map).filter(r => { const l = MediaHub.lib(r.lib); return l && (l.kind === "comics" || l.kind === "books"); }).sort((a, b) => b.at - a.at); },
};

const Read = (() => {
  let lib = "", path = "", list = null, err = "", loading = false;
  let book = null; // the open reader: {lib, path, name, kind, ...}
  let pushT = 0;
  /* reading together: the one who turned the page last leads; everyone else follows */
  let together = false, sessRoom = null, ctl = 0, following = 0;
  const dismissed = new Set();
  function byHand(){ if (Date.now() < following) return; ctl = Date.now(); if (together) tick(); }
  const view = () => $("#readView");
  const visible = () => { const v = view(); return v && !v.hidden && v.offsetParent !== null; };
  const baseOf = p => p.split("/").pop();
  const dirOf = p => p.split("/").slice(0, -1).join("/");
  const extOf = p => (/\.[^.]+$/.exec(p) || [""])[0].toLowerCase();
  const titleOf = n => n.replace(/\.[^.]+$/, "").replace(/[._]+/g, " ").trim();
  const kindOf = p => { const e = extOf(p); return e === ".epub" ? "epub" : e === ".pdf" ? "pdf" : e === ".txt" ? "txt" : "comic"; };

  async function open(l, p){
    lib = l; path = p || ""; list = null; err = ""; loading = true; draw();
    try { list = await MediaHub.json("list", {lib, path}); } catch (e){ err = e.message; }
    loading = false; draw();
  }
  const noCover = new Set(); // no picture on the server: the letter straight away next time
  let artV = 0; // goes up when a picture is changed, so the new one shows
  // admins and managers choose pictures: a book's goes beside it ("<book>-poster.jpg"), a folder's in it (poster.jpg)
  function artBtn(l, p, name, has){
    if (!Server.manages()) return null;
    return el("button", {class: "btn icon w-artbtn", title: "Cover picture", "aria-label": "Cover picture for " + name, onclick: e => {
      e.stopPropagation();
      const pick = () => { const inp = el("input", {type: "file", accept: "image/jpeg,image/png,image/webp", style: "display:none"}); inp.onchange = () => { const f = inp.files[0]; inp.remove(); if (f) sendArt(l, p, f); }; document.body.append(inp); inp.click(); };
      if (!has) return pick();
      const at = e.currentTarget.getBoundingClientRect();
      const m = el("div", {class: "w-artmenu", style: `top:${Math.round(at.bottom + 4)}px;left:${Math.round(Math.max(8, Math.min(innerWidth - 230, at.right - 220)))}px`},
        el("button", {onclick: () => { close(); pick(); }}, "🖼 Choose a new picture…"),
        el("button", {onclick: () => { close(); sendArt(l, p, null); }}, "✕ Remove this picture"));
      const close = () => { m.remove(); removeEventListener("pointerdown", away, true); };
      const away = ev => { if (!m.contains(ev.target)) close(); };
      document.body.append(m); setTimeout(() => addEventListener("pointerdown", away, true));
    }}, "🖼");
  }
  async function sendArt(l, p, f){
    if (f && f.size > 30 * 1048576) return toast("That picture is too big (30 MB at most).");
    const r = await Net.fetch(MediaHub.action("/hub/media/setart", {lib: l, path: p, ...(f ? {} : {remove: 1})}),
      {method: "POST", body: f ? new Uint8Array(await f.arrayBuffer()) : "", timeout: 120000}).catch(() => null);
    if (!r || !r.ok){ let why = ""; try { why = (await r.json()).error; } catch {} return toast(why || "Couldn't change the picture."); }
    artV = Date.now(); noCover.clear(); toast(f ? "Cover picture saved." : "Cover picture removed.");
    open(lib, path);
  }
  function cover(l, p, cls, art){
    if (art) return el("img", {class: cls, loading: "lazy", alt: "", src: MediaHub.srcOf("file", {lib: l, path: art, ...(artV ? {v: artV} : {})})});
    const fallback = () => el("div", {class: cls + " noart"}, el("span", {}, titleOf(baseOf(p)).slice(0, 1).toUpperCase() || "?"));
    const k = kindOf(p);
    if (k === "txt" || k === "pdf") return fallback();
    const src = MediaHub.srcOf("cover", {lib: l, path: p, ...(artV ? {v: artV} : {})});
    if (noCover.has(src)) return fallback();
    const img = el("img", {class: cls, loading: "lazy", alt: "", src});
    img.onerror = () => { noCover.add(src); img.replaceWith(fallback()); };
    return img;
  }
  function pct(rec){ return rec ? rec.done ? 100 : Math.round((rec.pct || (rec.pages ? (rec.page + 1) / rec.pages : 0)) * 100) : 0; }
  function shelfItem(l, p, rec, f){
    const n = pct(rec), dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "";
    return el("div", {class: "r-itemwrap"},
      el("button", {class: "r-item", onclick: () => openBook(l, p)},
        cover(l, p, "r-cover", f?.art ? dir + f.art : ""),
        el("b", {}, titleOf(baseOf(p))),
        rec ? el("small", {}, rec.done ? "Finished" : `${n}%`) : null,
        rec ? el("div", {class: "w-prog"}, el("i", {style: `width:${n}%`})) : null),
      el("button", {class: "r-dl", title: "Download", "aria-label": "Download " + baseOf(p), onclick: () => MediaHub.download(l, p)}, "⇩"),
      f ? artBtn(l, p, baseOf(p), !!f.art && /-poster\.[a-z]+$/i.test(f.art)) : null);
  }
  function crumbs(){
    const L = MediaHub.lib(lib), parts = path ? path.split("/") : [];
    return el("nav", {class: "w-crumbs"},
      el("button", {class: "wcrumb", onclick: () => { lib = ""; path = ""; list = null; draw(); }}, "Home"),
      ...(L ? [el("span", {}, "›"), el("button", {class: "wcrumb", onclick: () => open(lib, "")}, L.name)] : []),
      ...parts.flatMap((x, i) => [el("span", {}, "›"), el("button", {class: "wcrumb", onclick: () => open(lib, parts.slice(0, i + 1).join("/"))}, x)]),
      MediaHub.refreshBtn(() => open(lib, path)));
  }
  /* ---- Read's own menus (arranged in the same organizer as Watch's, kept apart on the server) */
  let rm = {menus: [], canEdit: false, off: []}, rmAt = 0, rmBusy = false, rmOpen = null, shelvesOpen = false;
  function freshRM(){
    if (rmBusy || Date.now() - rmAt < 60000) return;
    rmBusy = true;
    const before = JSON.stringify([rm.menus, rm.canEdit, rm.off]);
    Watch.readMenus(!rmAt).then(x => { rm = x; }).catch(() => {}).finally(() => { rmBusy = false; rmAt = Date.now(); if (!book && JSON.stringify([rm.menus, rm.canEdit, rm.off]) !== before) draw(); });
  }
  const rmById = id => rm.menus.find(m => m.id === id);
  const rmKids = id => rm.menus.filter(m => (m.parent || "") === (id || ""));
  const isOffR = (l, p) => (rm.off || []).some(h => h.lib === l && (!h.path || p === h.path || (p || "").startsWith(h.path + "/")));
  const letterPic = n => el("div", {class: "w-poster noart"}, el("span", {}, (n || "?").slice(0, 1).toUpperCase()));
  function shownPic(s){
    if (!s || s.missing) return null;
    if (s.art) return el("img", {class: "w-poster", loading: "lazy", alt: "", src: MediaHub.srcOf("file", {lib: s.lib, path: s.art, ...(artV ? {v: artV} : {})})});
    const bp = s.dir ? s.book : s.path; if (!bp) return null;
    const src = MediaHub.srcOf("cover", {lib: s.lib, path: bp, ...(artV ? {v: artV} : {})}); if (noCover.has(src)) return null;
    const img = el("img", {class: "w-poster", loading: "lazy", alt: "", src}); img.onerror = () => { noCover.add(src); img.replaceWith(letterPic(s.name)); }; return img;
  }
  function rmPic(m, depth = 0){
    let p = shownPic(m.picAt); if (p) return p;
    for (const s of m.shown || []){ p = shownPic(s); if (p) return p; }
    if (depth < 3) for (const k of rmKids(m.id)){ p = rmPic(k, depth + 1); if (p.tagName === "IMG") return p; }
    return letterPic(m.name);
  }
  const rmTiles = list => el("div", {class: "w-grid"}, ...list.map(m => el("div", {class: "w-fwrap"},
    el("button", {class: "w-folder w-menu", onclick: () => { rmOpen = m.id; lib = ""; draw(); }}, rmPic(m), el("b", {}, m.name),
      el("small", {}, [rmKids(m.id).length ? `${rmKids(m.id).length} ${rmKids(m.id).length === 1 ? "menu" : "menus"}` : "", (m.shown || []).length ? `${m.shown.length} ${m.shown.length === 1 ? "thing" : "things"}` : ""].filter(Boolean).join(" · "))))));
  function menuPage(){
    const m = rmById(rmOpen); if (!m){ rmOpen = null; return home(); }
    const chain = []; for (let x = m, n = 0; x && n < 20; x = rmById(x.parent), n++) chain.unshift(x);
    const out = [el("nav", {class: "w-crumbs"}, el("button", {class: "wcrumb", onclick: () => { rmOpen = null; draw(); }}, "Home"),
      ...chain.flatMap(x => [el("span", {}, "›"), el("button", {class: "wcrumb", onclick: () => { rmOpen = x.id; draw(); }}, x.name)]),
      MediaHub.refreshBtn(async () => { rmAt = 0; rm = await Watch.readMenus(true); draw(); }))];
    if (rm.canEdit) out.push(el("div", {class: "setrow w-upbar"},
      el("button", {class: "btn primary", onclick: () => Watch.readFill(m.id)}, "📂 Fill from a folder…"),
      el("button", {class: "btn", onclick: () => Watch.readOrganize(m.id)}, "🗂 Organize menus")));
    const subs = rmKids(m.id); if (subs.length) out.push(rmTiles(subs));
    const shown = m.shown || [], dirs = shown.filter(s => s.dir), books = shown.filter(s => !s.dir);
    if (dirs.length) out.push(el("div", {class: "w-grid"}, ...dirs.map(s => el("div", {class: "w-fwrap"},
      el("button", {class: "w-folder", onclick: () => s.missing ? toast("That isn't on the server any more (moved or renamed?).") : open(s.lib, s.path)}, shownPic(s) || letterPic(s.name), el("b", {}, s.name), el("small", {}, s.missing ? "Not found on the server" : ""))))));
    if (books.length) out.push(el("div", {class: "r-shelf"}, ...books.map(s => shelfItem(s.lib, s.path, ReadLog.get(s.lib, s.path), {art: s.art ? baseOf(s.art) : ""}))));
    if (!subs.length && !shown.length) out.push(el("p", {class: "note"}, rm.canEdit ? "Nothing in this menu yet. Press 📂 Fill from a folder… to choose where its books come from." : "Nothing in this menu yet."));
    return out;
  }
  function home(){
    freshRM();
    const libs = MediaHub.libs.filter(l => (l.kind === "comics" || l.kind === "books") && !isOffR(l.id, ""));
    const going = ReadLog.recent().filter(r => !r.done).slice(0, 10);
    const tops = rmKids("");
    return [
      tops.length || rm.canEdit ? el("div", {class: "w-homehead"}, tops.length ? el("h3", {}, "Menus") : el("span"),
        rm.canEdit ? el("button", {class: "btn", onclick: () => Watch.readOrganize("")}, "🗂 Organize menus") : null) : null,
      tops.length ? rmTiles(tops) : null,
      tops.length ? el("div", {class: "setrow w-upbar"}, el("button", {class: "btn", onclick: () => { shelvesOpen = !shelvesOpen; draw(); }}, shelvesOpen ? "▾ All shelves" : "▸ All shelves")) : null,
      !tops.length || shelvesOpen ? el("div", {class: "w-libs"}, ...libs.map(l => MediaHub.libTile(l, l.kind === "comics" ? "🗯" : "📖", () => open(l.id, ""), draw))) : null,
      going.length ? el("h3", {}, "Continue reading") : null,
      going.length ? el("div", {class: "r-shelf"}, ...going.map(r => shelfItem(r.lib, r.path, r))) : null,
      !going.length ? el("p", {class: "note"}, "Pick a shelf. Whatever you open shows up here so you can carry on from your page.") : null,
    ];
  }
  function folder(){
    if (loading) return [el("p", {class: "note"}, "Opening…")];
    if (err) return [el("p", {class: "note"}, err), el("button", {class: "btn", onclick: () => open(lib, path)}, "↻ Try again")];
    if (!list) return [];
    const dirs = list.dirs.filter(d => !isOffR(lib, (path ? path + "/" : "") + d.name)).sort((a, b) => natural(a.name, b.name));
    const files = list.files.slice().sort((a, b) => natural(a.name, b.name));
    const comics = MediaHub.lib(lib)?.kind === "comics";
    const out = [MediaHub.uploadBar(lib, path, comics ? "comics" : "books", comics ? ".cbz,.cbr,.cb7,.pdf,.jpg,.png" : ".epub,.pdf,.txt,.jpg,.png", p => open(lib, p))];
    // a folder shows its own picture, else (comics, series) the cover of the first book inside it
    const letter = d => el("div", {class: "w-poster noart"}, el("span", {}, d.name.slice(0, 1).toUpperCase()));
    const folderPic = (d, dp) => d.art ? el("img", {class: "w-poster", loading: "lazy", alt: "", src: MediaHub.srcOf("file", {lib, path: dp + "/" + d.art, ...(artV ? {v: artV} : {})})})
      : d.cover ? el("img", {class: "w-poster", loading: "lazy", alt: "", src: MediaHub.src(lib, d.cover)})
      : d.book ? (() => { const src = MediaHub.srcOf("cover", {lib, path: d.book, ...(artV ? {v: artV} : {})}); if (noCover.has(src)) return letter(d); const img = el("img", {class: "w-poster", loading: "lazy", alt: "", src}); img.onerror = () => { noCover.add(src); img.replaceWith(letter(d)); }; return img; })()
      : letter(d);
    if (dirs.length) out.push(el("div", {class: "w-grid"}, ...dirs.map(d => { const dp = (path ? path + "/" : "") + d.name; return el("div", {class: "w-fwrap"},
      el("button", {class: "w-folder", onclick: () => open(lib, dp)}, folderPic(d, dp),
        el("b", {}, d.name), el("small", {}, d.count ? `${d.count} ${d.count === 1 ? "item" : "items"}` : "")),
      artBtn(lib, dp, d.name, !!d.art && /^poster\./i.test(d.art))); })));
    if (files.length) out.push(el("div", {class: "r-shelf"}, ...files.map(f => { const p = (path ? path + "/" : "") + f.name; return shelfItem(lib, p, ReadLog.get(lib, p), f); })));
    if (!dirs.length && !files.length) out.push(el("p", {class: "note"}, "Nothing to read in this folder."));
    return out.filter(Boolean);
  }

  /* ---- opening a book */
  async function openBook(l, p, opts = {}){
    if (!opts.keepTogether && !(together && opts.joining)){ together = false; sessRoom = R(); }
    closeBook(true);
    const kind = kindOf(p), rec = ReadLog.get(l, p) || {};
    book = {lib: l, path: p, name: titleOf(baseOf(p)), kind, page: opts.page != null ? opts.page : rec.page || 0, pages: 0, two: localStorage.getItem("sl.read.two") === "1" && innerWidth >= 900, fit: localStorage.getItem("sl.read.fit") || "height"};
    lib = l; path = dirOf(p);
    History.add("read", book.name, dirOf(p).split("/").pop() || "");
    draw(true);
    const stage = view().querySelector(".r-stage");
    try {
      if (kind === "comic"){
        const slow = setTimeout(() => status("Opening… the first time, the server unpacks the comic, which can take a little while for a big one."), 2500);
        let r; try { r = await MediaHub.json("pages", {lib: l, path: p}, 240000); } finally { clearTimeout(slow); }
        book.pages = r.pages;
        if (!book.pages) throw new Error("No pages found in this comic.");
        showPage();
      } else if (kind === "pdf"){
        status("Opening…");
        const pdfjs = await import("/vendor/pdf.min.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
        const data = await fetchBytes(l, p);
        book.pdf = await pdfjs.getDocument({data}).promise;
        book.pages = book.pdf.numPages;
        showPage();
      } else if (kind === "epub"){
        status("Opening…");
        const data = await fetchBytes(l, p);
        await openEpub(stage, data, opts.cfi ? {...rec, cfi: opts.cfi} : rec);
      } else {
        const r = await fetch(MediaHub.srcOf("file", {lib: l, path: p}));
        const text = await r.text();
        const div = el("div", {class: "r-text"}, ...text.split(/\n\s*\n/).map(par => el("p", {}, par)));
        txtFont(div);
        stage.replaceChildren(div);
        setTimeout(() => { div.scrollTop = (rec.pct || 0) * (div.scrollHeight - div.clientHeight); }, 50);
        div.addEventListener("scroll", () => { clearTimeout(div.t); div.t = setTimeout(() => save({pct: div.scrollTop / Math.max(1, div.scrollHeight - div.clientHeight)}), 600); });
      }
    } catch (e){
      const s = view().querySelector(".r-stage");
      if (s && book && book.path === p) s.replaceChildren(el("div", {class: "r-msg"}, el("p", {class: "note"}, e.message || "Couldn't open this one."),
        el("button", {class: "btn", onclick: () => openBook(l, p)}, "↻ Try again")));
    }
  }
  async function fetchBytes(l, p){
    // on the phone this goes through the app's own loader, which streams it (no size limit)
    const r = await fetch(MediaHub.srcOf("file", {lib: l, path: p}));
    if (!r.ok) throw new Error("Couldn't load the file from the server.");
    return new Uint8Array(await r.arrayBuffer());
  }
  function status(t){ const s = view().querySelector(".r-stage"); if (s) s.replaceChildren(el("p", {class: "note r-msg"}, t)); }
  function save(extra, push){
    if (!book) return;
    const rec = {pages: book.pages, page: book.page, ...extra};
    if (rec.pct == null && book.pages) rec.pct = (book.page + 1) / book.pages;
    rec.done = rec.pct >= 0.995;
    ReadLog.set(book.lib, book.path, rec, push || Date.now() - pushT > 30000);
    if (push || Date.now() - pushT > 30000) pushT = Date.now();
  }

  /* comics and PDFs: one page, or two side by side */
  const pageURL = n => MediaHub.srcOf("page", {lib: book.lib, path: book.path, n, ...(innerWidth < 900 ? {w: Math.min(1600, Math.round(innerWidth * (devicePixelRatio || 1)))} : {})});
  async function pageNode(n){
    if (book.kind === "comic"){
      const img = el("img", {class: "r-page", alt: `Page ${n + 1}`, src: pageURL(n), draggable: false});
      return img;
    }
    const pg = await book.pdf.getPage(n + 1);
    const box = view().querySelector(".r-stage").getBoundingClientRect();
    const base = pg.getViewport({scale: 1});
    const per = book.two ? 2 : 1;
    const scale = Math.max(0.5, Math.min((box.width / per) / base.width, book.fit === "width" ? 99 : box.height / base.height)) * (devicePixelRatio || 1);
    const vp = pg.getViewport({scale});
    const c = el("canvas", {class: "r-page"}); c.width = vp.width; c.height = vp.height;
    c.style.width = vp.width / (devicePixelRatio || 1) + "px";
    await pg.render({canvasContext: c.getContext("2d"), viewport: vp}).promise;
    return c;
  }
  let showing = 0;
  async function showPage(){
    if (!book || !book.pages) return;
    book.page = Math.max(0, Math.min(book.page, book.pages - 1));
    const seq = ++showing;
    const stage = view().querySelector(".r-stage"); if (!stage) return;
    const first = book.page, second = book.two && first > 0 && first + 1 < book.pages ? first + 1 : -1; // covers stand alone
    const nodes = [await pageNode(first)];
    if (second >= 0) nodes.push(await pageNode(second));
    if (seq !== showing) return;
    stage.className = "r-stage pages fit-" + book.fit + (nodes.length > 1 ? " two" : "");
    stage.replaceChildren(...nodes);
    stage.scrollTop = 0;
    const s = view().querySelector(".r-slider"); if (s){ s.max = book.pages - 1; s.value = book.page; }
    const t = view().querySelector(".r-count"); if (t) t.textContent = `${first + 1}${second >= 0 ? "–" + (second + 1) : ""} of ${book.pages}`;
    save({page: book.page, pct: (Math.max(first, second) + 1) / book.pages}, false);
    if (together && Date.now() >= following) tick();
    if (book.kind === "comic") for (const n of [first + 1, first + 2, first + 3]) if (n < book.pages){ const i = new Image(); i.src = pageURL(n); } // load ahead
  }
  function turn(d){
    if (!book) return;
    byHand();
    if (ra){ Speak.stop(); ra.restart = true; if (book.kind !== "epub") setTimeout(() => { if (ra?.restart){ ra.restart = false; raFromHere(); } }, 700); }
    if (book.kind === "epub"){ d > 0 ? book.rendition.next() : book.rendition.prev(); return; }
    if (book.kind === "txt"){ const t = view().querySelector(".r-text"); if (t) t.scrollBy({top: d * t.clientHeight * 0.9, behavior: "smooth"}); return; }
    const step = book.two ? (d > 0 ? (book.page === 0 ? 1 : 2) : (book.page <= 1 ? 1 : 2)) : 1;
    const next = book.page + d * step;
    if (next < 0 || next >= book.pages){ if (next >= book.pages){ save({pct: 1}, true); toast("That's the end."); } return; }
    book.page = next; showPage();
  }

  /* EPUB, with epub.js */
  function loadScripts(list){
    return list.reduce((p, src) => p.then(() => document.querySelector(`script[src="${src}"]`) ? null : new Promise((res, rej) => document.head.append(el("script", {src, onload: res, onerror: () => rej(new Error("The ebook reader didn't load."))})))), Promise.resolve());
  }
  async function openEpub(stage, data, rec){
    await loadScripts(["/vendor/jszip.min.js", "/vendor/epub.min.js"]); // only loaded when a book is opened
    const ePubLib = window.ePub; if (!ePubLib) throw new Error("The ebook reader didn't load.");
    const b = ePubLib(data.buffer);
    book.epub = b;
    stage.replaceChildren();
    stage.className = "r-stage epub";
    const size = +(localStorage.getItem("sl.read.size") || 110);
    const r = b.renderTo(stage, {width: "100%", height: "100%", flow: "paginated", spread: innerWidth >= 1100 ? "auto" : "none", allowScriptedContent: false});
    book.rendition = r;
    for (const [name, t] of Object.entries(PAPER))
      r.themes.register(name, {html: {background: t.bg + " !important"}, body: {color: t.fg + " !important", background: t.bg + " !important", "line-height": "1.55 !important"},
        "p, span, div, li, h1, h2, h3, h4": {color: t.fg + " !important"}, a: {color: t.link + " !important"}});
    r.themes.select(paper());
    stage.style.background = PAPER[paper()].bg;
    r.themes.fontSize(size + "%");
    // the book's own fonts can't be reached from inside its frame, so bring ours in
    // web links inside a book open in your own browser, not a stray Edge window
    r.hooks.content.register(contents => contents.document.addEventListener("click", e => {
      const a = e.target.closest && e.target.closest("a[href]"); if (!a) return;
      const href = a.getAttribute("href") || "";
      if (/^(https?:|mailto:)/i.test(href)){ e.preventDefault(); e.stopPropagation(); Links.open(href); }
    }, true));
    r.hooks.content.register(contents => bookFont(contents.document));
    await r.display(rec.cfi || undefined);
    r.on("relocated", loc => {
      book.cfi = loc.start.cfi;
      const p = b.locations.length() ? b.locations.percentageFromCfi(loc.start.cfi) : (loc.start.percentage || 0);
      const t = view().querySelector(".r-count"); if (t) t.textContent = b.locations.length() ? `${Math.round(p * 100)}%` : "";
      save({cfi: loc.start.cfi, pct: p, page: 0, pages: 0}, false);
      if (ra?.restart){ ra.restart = false; setTimeout(raFromHere, 200); }
      if (together && Date.now() >= following) tick();
    });
    r.on("keyup", e => key(e));
    // swipe inside the book's frame on phones
    r.on("touchstart", e => { book.tx = e.changedTouches[0].screenX; });
    r.on("touchend", e => { const dx = e.changedTouches[0].screenX - (book.tx || 0); if (Math.abs(dx) > 50) turn(dx < 0 ? 1 : -1); });
    b.ready.then(() => b.locations.generate(1600)).then(() => { if (book && book.epub === b && book.cfi){ const p = b.locations.percentageFromCfi(book.cfi); const t = view().querySelector(".r-count"); if (t) t.textContent = `${Math.round(p * 100)}%`; } }).catch(() => {});
    b.loaded.navigation.then(nav => { book.toc = nav.toc || []; draw(); }).catch(() => {});
  }
  const PAPER = {night: {bg: "#17121c", fg: "#e8e0d4", link: "#c9a6ff", label: "Night"}, sepia: {bg: "#f1e5cf", fg: "#3b2f22", link: "#7a4a12", label: "Sepia"}, day: {bg: "#fbfaf7", fg: "#1d1b18", link: "#4a3aa8", label: "Day"}};
  const paper = () => PAPER[localStorage.getItem("sl.read.paper")] ? localStorage.getItem("sl.read.paper") : "night";
  function nextPaper(){
    const ks = Object.keys(PAPER), k = ks[(ks.indexOf(paper()) + 1) % ks.length];
    localStorage.setItem("sl.read.paper", k);
    book.rendition?.themes.select(k);
    const st = view().querySelector(".r-stage"); if (st) st.style.background = PAPER[k].bg;
    draw();
  }
  function tocMenu(){
    const items = [];
    const walk = (list, depth) => { for (const t of list || []){ items.push({t, depth}); walk(t.subitems, depth + 1); } };
    walk(book.toc, 0);
    modal("Contents", body => body.append(el("div", {class: "m-list"}, ...items.map(({t, depth}) =>
      el("button", {class: "m-row", style: `padding-left:${8 + depth * 16}px`, onclick: () => { closeModal(); byHand(); book.rendition.display(t.href); }}, t.label.trim())))));
  }

  /* ---- reading out loud. ra: what's being read (null when it isn't) */
  let ra = null;
  function raStart(){
    if (!Speak.available()) return toast("This device can't read aloud.");
    ra = {docs: new Set()}; draw(); raFromHere();
  }
  function raStop(){ Speak.stop(); clearHL(); ra = null; draw(); }
  function raFromHere(){
    if (!ra || !book) return;
    if (book.kind === "epub") raEpub(false);
    else if (book.kind === "pdf") raPdf(0);
    else if (book.kind === "txt") raTxt();
  }
  // say these pieces; onPiece(i) as each starts; then onDone()
  function run(items, onPiece, onDone){
    ra.items = items; ra.onPiece = onPiece; ra.onDone = onDone; ra.at = 0;
    const r = ra;
    Speak.say(items.map(x => x.t), 0, {
      start: i => { if (ra !== r) return; ra.at = i; onPiece?.(i); },
      end: () => { if (ra === r) onDone(); },
      error: msg => { if (ra !== r) return; toast(msg, 6000); raStop(); },
    });
  }
  function raAgain(){ // voice or speed changed: carry on from the same sentence with the new one
    if (!ra?.items) return;
    const r = ra;
    Speak.say(ra.items.map(x => x.t), ra.at, {start: i => { if (ra === r){ ra.at = i; ra.onPiece?.(i); } }, end: () => { if (ra === r) ra.onDone(); }, error: m => { if (ra === r){ toast(m, 6000); raStop(); } }});
  }
  const BLOCKS = "p,h1,h2,h3,h4,h5,h6,li,blockquote,dt,dd,figcaption,pre,td,th";
  function blocksOf(root){
    let bs = [...root.querySelectorAll(BLOCKS)].filter(b => !b.querySelector(BLOCKS) && b.textContent.trim());
    if (!bs.length) bs = [...root.querySelectorAll("div")].filter(b => !b.querySelector("div") && b.textContent.trim());
    if (!bs.length && root.textContent.trim()) bs = [root];
    return bs;
  }
  function itemsOf(blocks, doc){
    const out = [];
    for (const b of blocks) for (const c of Speak.split(b.textContent)) out.push({t: c.t, a: c.a, b: c.b, block: b, doc});
    return out;
  }
  // the words of one piece, as a Range in its page
  function rangeOf(it){
    const w = it.doc.createTreeWalker(it.block, NodeFilter.SHOW_TEXT);
    const r = it.doc.createRange(); let pos = 0, n, started = false;
    while ((n = w.nextNode())){
      const len = n.data.length;
      if (!started && it.a <= pos + len){ r.setStart(n, Math.max(0, it.a - pos)); started = true; }
      if (started && it.b <= pos + len){ r.setEnd(n, Math.max(0, it.b - pos)); return r; }
      pos += len;
    }
    if (started) r.setEndAfter(it.block.lastChild || it.block);
    else r.selectNodeContents(it.block);
    return r;
  }
  function highlight(doc, range){
    const w = doc.defaultView; if (!w || !w.CSS || !w.CSS.highlights || !w.Highlight) return;
    if (!doc.getElementById("hl-tts-style")){ const st = doc.createElement("style"); st.id = "hl-tts-style"; st.textContent = "::highlight(hl-tts){background-color:rgba(201,160,99,.4)}"; (doc.head || doc.documentElement).append(st); }
    w.CSS.highlights.set("hl-tts", new w.Highlight(range));
    ra?.docs.add(doc);
  }
  function clearHL(){ for (const d of ra?.docs || []) try { d.defaultView.CSS.highlights.delete("hl-tts"); } catch {} }
  /* EPUB: the chapter that's open, from the page that's showing; the page follows the voice */
  function raEpub(fromTop){
    const r = book.rendition, loc = r.currentLocation();
    const all = r.getContents(), contents = all.find(c => c.sectionIndex === loc?.start?.index) || all[0];
    if (!contents) return void setTimeout(() => ra && raEpub(fromTop), 400);
    const doc = contents.document, blocks = blocksOf(doc.body);
    let from = 0;
    if (!fromTop && loc?.start?.cfi) try {
      const n = contents.range(loc.start.cfi).startContainer;
      from = blocks.findIndex(b => b.contains(n) || (n.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (from < 0) from = 0;
    } catch {}
    const items = itemsOf(blocks.slice(from), doc);
    const CFI = window.ePub && ePub.CFI ? new ePub.CFI() : null;
    run(items, i => {
      const rg = rangeOf(items[i]); highlight(doc, rg);
      try { // turn the page if the voice has gone past it
        const at = r.currentLocation(), start = rg.cloneRange(); start.collapse(true);
        const cfi = contents.cfiFromRange(start);
        if (CFI && at?.end?.cfi && (CFI.compare(cfi, at.end.cfi) > 0 || CFI.compare(cfi, at.start.cfi) < 0)) r.display(cfi);
      } catch {}
    }, async () => {
      const at = r.currentLocation(), next = book.epub.spine.get((at?.start?.index ?? -1) + 1);
      if (!next){ raStop(); toast("That's the end of the book."); return; }
      try { await r.display(next.href); } catch {}
      if (ra) raEpub(true);
    });
  }
  /* PDF: page by page, turning as it goes */
  async function raPdf(blanks){
    const n = book.page, me = ra;
    let text = "";
    try {
      const tc = await (await book.pdf.getPage(n + 1)).getTextContent();
      for (const it of tc.items) text += (it.str || "") + (it.hasEOL ? "\n" : "");
    } catch {}
    if (ra !== me || !book) return;
    text = text.replace(/-\n(?=\p{Ll})/gu, "").replace(/\s*\n\s*/g, " ");
    const items = Speak.split(text).map(c => ({t: c.t}));
    const onward = () => {
      if (!ra || !book) return;
      if (book.page + 1 >= book.pages){ raStop(); toast("That's the end."); return; }
      book.page++; showPage(); raPdf(items.length ? 0 : blanks + 1);
    };
    if (!items.length){
      if (blanks >= 3){ raStop(); toast("These pages are pictures of text, so there are no words in them to read.", 6000); return; }
      return onward();
    }
    run(items, null, onward);
  }
  /* plain text: from the paragraph at the top, scrolling along */
  function raTxt(){
    const div = view().querySelector(".r-text"); if (!div) return;
    const ps = [...div.querySelectorAll("p")], top = div.getBoundingClientRect().top;
    let from = ps.findIndex(p => p.getBoundingClientRect().bottom > top + 8); if (from < 0) from = 0;
    const items = itemsOf(ps.slice(from), document);
    let lastBlock = null;
    run(items, i => {
      const it = items[i]; highlight(document, rangeOf(it));
      if (it.block !== lastBlock){ lastBlock = it.block; it.block.scrollIntoView({block: "center", behavior: "smooth"}); }
    }, () => { raStop(); toast("That's the end."); });
  }
  function voiceMenu(){
    modal("Reading aloud", body => {
      const draw2 = () => {
        const vs = Speak.voices(), cur = Speak.prefs.voice || Speak.defaultVoice();
        body.replaceChildren(
          el("label", {class: "field"}, el("span", {}, "Voice"),
            vs.length ? el("select", {onchange: e => { Speak.prefs.voice = e.target.value; raAgain(); }},
              ...vs.map(v => el("option", {value: v.name, selected: v.name === cur}, v.label)))
            : el("p", {class: "note"}, Net.native() ? "The phone's own voice (change it in Android's text-to-speech settings)." : "Loading the voices…")),
          el("label", {class: "field"}, el("span", {}, `Speed: ${Speak.prefs.rate.toFixed(2).replace(/0$/, "")}×`),
            el("input", {type: "range", min: 0.6, max: 2, step: 0.05, value: Speak.prefs.rate,
              oninput: e => { e.target.previousSibling.textContent = `Speed: ${(+e.target.value).toFixed(2).replace(/0$/, "")}×`; },
              onchange: e => { Speak.prefs.rate = +e.target.value; raAgain(); }})),
          el("p", {class: "note"}, "🌟 voices are made by your own Sol Light server (the book never leaves it); admins add them in Admin › Server › Natural voices. " + (Net.native() ? "Keeps reading with the screen off to the end of the chapter." : "Others marked “natural” come from this device's maker and need the internet.")),
          el("div", {class: "setrow"}, el("button", {class: "btn", onclick: () => { Speak.say(["This is how I sound."], 0, {start(){}, end(){}}); }}, "Try it"), el("button", {class: "btn primary", onclick: closeModal}, "Done")));
      };
      draw2(); Speak.onvoices = draw2;
      if (Net.native() && !Speak.voices().length) setTimeout(draw2, 1500); // the phone's voice engine takes a moment to start
    });
  }

  /* Android: the page fills the whole phone (the app's bars and the phone's own hidden); the phone's
     Back, or the ✕ in the corner, comes out again. (The app's WebView can't do the browser kind.) */
  let phoneIsFull = false;
  function phoneFull(on){
    phoneIsFull = !!on && !!book;
    try { SolLightAndroid.immersive(phoneIsFull); } catch {}
    const w = view()?.querySelector(".r-wrap.reading");
    if (w){ w.classList.toggle("r-phonefull", phoneIsFull); w.querySelector(".r-fullx")?.remove();
      if (phoneIsFull) w.append(el("button", {class: "r-fullx", "aria-label": "Leave full screen", onclick: () => phoneFull(false)}, "✕")); }
    setTimeout(() => { if (book && book.kind !== "epub") showPage(); else try { book?.rendition?.resize(); } catch {} }, 250);
  }
  window.hlBack = () => { if (phoneIsFull){ phoneFull(false); return true; } return false; };
  function closeBook(quiet){
    if (!book) return;
    if (phoneIsFull) phoneFull(false);
    if (ra){ Speak.stop(); clearHL(); ra = null; }
    save({}, true);
    try { book.epub && book.epub.destroy(); } catch {}
    try { book.pdf && book.pdf.destroy(); } catch {}
    book = null;
    if (!quiet){ together = false; tick(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); open(lib, path); }
  }
  function key(e){
    if (!book || !visible() || document.querySelector(".modal-back:not([hidden])")) return;
    if (e.target && e.target.closest && e.target.closest("input,textarea,[contenteditable=true]")) return;
    if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " "){ e.preventDefault?.(); turn(1); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp"){ e.preventDefault?.(); turn(-1); }
  }
  addEventListener("keydown", key);

  function reader(){
    const k = book.kind;
    const stage = el("div", {class: "r-stage"}, el("p", {class: "note r-msg"}, "Opening…"));
    // tap the left or right side to turn the page (comics and PDFs)
    if (k === "comic" || k === "pdf"){
      stage.addEventListener("click", e => { const r = stage.getBoundingClientRect(); turn(e.clientX - r.left < r.width * 0.35 ? -1 : 1); });
      let x0 = null;
      stage.addEventListener("touchstart", e => { x0 = e.touches[0].clientX; }, {passive: true});
      stage.addEventListener("touchend", e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 60){ e.preventDefault(); turn(dx < 0 ? 1 : -1); } x0 = null; });
    }
    const btn = (label, fn, title) => el("button", {class: "btn", onclick: fn, title: title || label}, label);
    const bar = el("div", {class: "r-bar"},
      el("button", {class: "btn icon", "aria-label": "Previous page", title: "Previous page", onclick: () => turn(-1)}, "‹"),
      k === "comic" || k === "pdf" ? el("input", {type: "range", class: "r-slider", min: 0, max: Math.max(0, book.pages - 1), value: book.page, "aria-label": "Page",
        onchange: e => { book.page = +e.target.value; byHand(); showPage(); }}) : el("span", {class: "r-fill"}),
      el("span", {class: "r-count"}),
      el("button", {class: "btn icon", "aria-label": "Next page", title: "Next page", onclick: () => turn(1)}, "›"));
    const tools = el("div", {class: "r-tools"},
      k !== "comic" && Speak.available() ? el("button", {class: "btn" + (ra ? " on" : ""), title: ra ? "Stop reading aloud" : "Read it out loud from this page", onclick: () => ra ? raStop() : raStart()}, ra ? "⏹ Stop reading" : "🔊 Read aloud") : null,
      k !== "comic" && Speak.available() ? el("button", {class: "btn", title: "Voice and speed", onclick: voiceMenu}, "Voice") : null,
      k === "epub" && book.toc && book.toc.length ? btn("Contents", tocMenu) : null,
      k === "epub" || k === "txt" ? btn("Aa", fontMenu, "Lettering") : null,
      k === "epub" ? btn("A−", () => fontSize(-10), "Smaller text") : null,
      k === "epub" ? btn("A+", () => fontSize(10), "Bigger text") : null,
      k === "epub" ? btn(PAPER[paper()].label, nextPaper, "Page colour: Night, Sepia or Day") : null,
      (k === "comic" || k === "pdf") && innerWidth >= 900 ? el("button", {class: "btn" + (book.two ? " on" : ""), title: "Two pages side by side", onclick: () => { book.two = !book.two; localStorage.setItem("sl.read.two", book.two ? "1" : "0"); draw(); showPage(); }}, "Two pages") : null,
      k === "comic" || k === "pdf" ? el("button", {class: "btn", title: "Fit the page to the width or the height", onclick: () => { book.fit = book.fit === "width" ? "height" : "width"; localStorage.setItem("sl.read.fit", book.fit); showPage(); draw(); }}, book.fit === "width" ? "Fit height" : "Fit width") : null,
      (() => { const r = sessRoom || R(); return r && !isVault(r) ? el("label", {class: "w-together r-together", title: `Everyone in ${r.title} who joins sees the same page as you`},
        el("input", {type: "checkbox", class: "switch", checked: together, onchange: e => { together = e.target.checked; sessRoom = R(); ctl = Date.now(); tick(); draw(); }}),
        el("span", {}, together ? readers() : `Read together in ${r.title}`)) : null; })(),
      btn("Full screen", () => { if (window.SolLightAndroid?.immersive) return phoneFull(!phoneIsFull); const w = view().querySelector(".r-wrap"); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else w.requestFullscreen?.().catch(() => {}); }));
    return [
      el("div", {class: "w-head"}, el("button", {class: "btn", onclick: () => closeBook(false)}, "‹ Back"), el("b", {class: "w-title"}, book.name), tools),
      stage, bar,
    ];
  }
  /* the book's lettering: the app's, the book's own, one of ours or any font on this device */
  const OUR_FONTS = [["EB Garamond", "eb-garamond"], ["Inter", "inter"], ["Literata", "literata"], ["Atkinson Hyperlegible", "atkinson-hyperlegible"], ["Lexend", "lexend"], ["OpenDyslexic", "opendyslexic"]];
  const readFont = () => localStorage.getItem("sl.read.font") || "app";
  function bookFont(doc){
    let st = doc.getElementById("sl-font");
    if (!st){ st = doc.createElement("style"); st.id = "sl-font"; (doc.head || doc.documentElement).append(st); }
    const k = readFont();
    // the book's frame can't see the app's fonts, so bring them in
    let css = OUR_FONTS.map(([f, file]) => `@font-face{font-family:'${f}';font-weight:400;src:url(${location.origin}/fonts/${file}-latin-400-normal.woff2) format('woff2')}`
      + (file === "eb-garamond" || file === "inter" ? "" : `@font-face{font-family:'${f}';font-weight:700;src:url(${location.origin}/fonts/${file}-latin-700-normal.woff2) format('woff2')}`)).join("");
    if (k !== "book"){
      const stack = fontStack(k === "app" ? S.set.font : k).replace("var(--f-serif)", "'EB Garamond',Georgia,serif").replace("var(--f-sans)", "'Inter',system-ui,sans-serif");
      css += `body, body p, body div, body span, body li, body h1, body h2, body h3, body h4, body blockquote{font-family:${stack} !important}`;
    }
    st.textContent = css;
  }
  function txtFont(div){ const k = readFont(); div.style.fontFamily = k === "book" || k === "app" ? "" : fontStack(k); }
  function fontMenu(){
    modal("Lettering in books", body => {
      body.append(
        fontPicker(readFont(), v => { localStorage.setItem("sl.read.font", v); for (const c of book?.rendition?.getContents?.() || []) bookFont(c.document); const t = view()?.querySelector(".r-text"); if (t) txtFont(t); },
          [["app", "Same as the rest of Sol Light"], ["book", "The book's own lettering"]]),
        el("p", {class: "note"}, "OpenDyslexic, Atkinson Hyperlegible and Lexend are made to be easier to read. A font on this device: type its name, or on a computer press “List my fonts”."),
        el("div", {class: "setrow"}, el("button", {class: "btn primary", onclick: closeModal}, "Done")));
    });
  }
  function fontSize(d){
    const s = Math.max(70, Math.min(220, +(localStorage.getItem("sl.read.size") || 110) + d));
    localStorage.setItem("sl.read.size", s);
    book.rendition?.themes.fontSize(s + "%");
  }

  function draw(full){
    const v = view(); if (!v) return;
    if (!visible() && !book) return;
    if (!full && book && v.querySelector(".r-wrap.reading") && v.querySelector(".r-stage")){
      // keep the page that's showing; redraw only the head and bar
      const [head, , bar] = reader();
      v.querySelector(".r-wrap .w-head")?.replaceWith(head);
      v.querySelector(".r-wrap .r-bar")?.replaceWith(bar);
      if (book.pages){ const t = v.querySelector(".r-count"); if (t && book.kind !== "epub") t.textContent = `${book.page + 1} of ${book.pages}`; }
      return;
    }
    let body;
    if (book) body = reader();
    else if (!MediaHub.libs.some(l => l.kind === "comics" || l.kind === "books")) body = [el("nav", {class: "w-crumbs"}, MediaHub.refreshBtn()), el("p", {class: "note"}, MediaHub.loaded ? "The server's comics and ebooks can't be seen right now. Press ↻ to look again." : "Looking for the server's shelves…")];
    else if (!lib && rmOpen) body = menuPage();
    else if (!lib) body = [el("nav", {class: "w-crumbs"}, MediaHub.refreshBtn(async () => { rmAt = 0; rm = await Watch.readMenus(true); draw(); })), ...home()];
    else body = [crumbs(), ...folder()];
    const wrap = el("div", {class: "w-wrap r-wrap" + (book ? " reading" : "") + (book && phoneIsFull ? " r-phonefull" : "")}, ...body.filter(Boolean), book && phoneIsFull ? el("button", {class: "r-fullx", "aria-label": "Leave full screen", onclick: () => phoneFull(false)}, "✕") : null);
    if (!book && v.firstElementChild?.outerHTML === wrap.outerHTML) return; // unchanged: don't make the shelves flicker
    v.replaceChildren(wrap);
  }
  addEventListener("resize", () => { clearTimeout(Read.rt); Read.rt = setTimeout(() => { if (book && (book.kind === "pdf")) showPage(); }, 300); });

  function readers(){
    const r = sessRoom; if (!r || !book) return "";
    const names = Object.entries(r.pres).filter(([c, p]) => c !== Device.client && p.rd && p.rd.together && p.rd.path === book.path && Date.now() - p.at < 60000).map(([, p]) => p.name);
    return names.length ? `Reading with ${[...new Set(names)].join(", ")}` : "Waiting for others to join…";
  }
  function presence(room){
    if (!book || room !== sessRoom) return {};
    return {rd: {lib: book.lib, path: book.path, title: book.name, kind: book.kind, together, ctl, page: book.page, cfi: book.cfi || ""}};
  }
  function follow(){
    if (!together || !sessRoom || !book) return;
    const lab = view()?.querySelector(".r-together span"); if (lab) lab.textContent = readers();
    let lead = null;
    for (const [c, p] of Object.entries(sessRoom.pres)){
      if (c === Device.client || !p.rd || !p.rd.together || Date.now() - p.at > 60000) continue;
      if (p.rd.ctl > ctl && (!lead || p.rd.ctl > lead.ctl)) lead = p.rd;
    }
    if (!lead) return;
    if (lead.path !== book.path || lead.lib !== book.lib){ ctl = lead.ctl; following = Date.now() + 3000; openBook(lead.lib, lead.path, {keepTogether: true, joining: true, page: lead.page, cfi: lead.cfi}); return; }
    // still opening: try again on the next round rather than missing the page
    if (book.kind === "epub"){ if (!book.rendition || !book.cfi) return; if (lead.cfi && lead.cfi !== book.cfi) book.rendition.display(lead.cfi); }
    else if (book.kind === "comic" || book.kind === "pdf"){ if (!book.pages) return; if (lead.page !== book.page){ book.page = lead.page; showPage(); } }
    ctl = lead.ctl; following = Date.now() + 1500;
  }
  setInterval(follow, 700);
  function checkInvites(){
    if (!S.started) return;
    let found = null;
    for (const r of visibleRooms()) for (const [c, p] of Object.entries(r.pres)){
      if (c === Device.client || !p.rd || !p.rd.together || Date.now() - p.at > 45000) continue;
      if (book && together && sessRoom === r && book.path === p.rd.path) continue;
      const k = r.id + "|" + p.rd.path; if (dismissed.has(k)) continue;
      found = {r, p, k};
    }
    const bar = $("#readBar");
    if (!found){ bar?.remove(); return; }
    if (bar && bar.dataset.k === found.k) return;
    bar?.remove();
    document.body.append(el("div", {class: "ring glass", id: "readBar", "data-k": found.k}, icon("book"),
      el("span", {}, el("b", {}, found.p.name), ` is reading ${found.p.rd.title} in ${found.r.title}`),
      el("button", {class: "btn primary", onclick: () => join(found.r, found.p.rd)}, "Read along"),
      el("button", {class: "btn", onclick: () => { dismissed.add(found.k); $("#readBar")?.remove(); }}, "Not now")));
  }
  setInterval(checkInvites, 2000);
  async function join(room, rd){
    $("#readBar")?.remove();
    if (room !== R()) selectRoom(room);
    if (innerWidth >= 900) setSide("read"); else setView("read");
    together = true; sessRoom = room; ctl = rd.ctl; following = Date.now() + 3000;
    await openBook(rd.lib, rd.path, {keepTogether: true, joining: true, page: rd.page, cfi: rd.cfi});
    tick();
  }

  return {
    presence,
    render(){ if (!book) draw(); },
    // the organizer changed Read's menus: take them as they are now (no new look-up)
    menusChanged(){ Watch.readMenus(false).then(x => { rm = x; rmAt = Date.now(); if (!book) draw(); }).catch(() => {}); },
    openMenu(id){ rmOpen = id || null; lib = ""; path = ""; list = null; Read.menusChanged(); },
    libsChanged(){ draw(); },
    hidden(){ if (book) save({}, true); },
    get speaking(){ return !!ra; },
  };
})();
