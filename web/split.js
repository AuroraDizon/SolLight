"use strict";
/* Focus mode (chat tucked away) and split screen (a second notebook page, the board, Watch or Read
   cards beside the notebook). Desktop-sized windows only; phones already show one thing at a time. */
const Layout = (() => {
  const L = () => $("#layout");
  const wide = () => innerWidth >= 900;
  let focus = localStorage.getItem("sl.focus") === "1";
  let peek = false, unread = 0;
  let split = null; // "page" | "board" | "watch" | "read"
  const homes = {}; // where moved views go back to

  function apply(){
    const on = wide() && (focus || !!split);
    L().classList.toggle("focus", on);
    L().classList.toggle("split", wide() && !!split);
    L().classList.toggle("peek", on && peek);
    $("#splitPane").hidden = !(wide() && split);
    $("#chatPeek").hidden = !on || peek;
    $("#chatPeek").classList.toggle("glowing", unread > 0);
    $("#chatPeekN").textContent = unread ? String(unread) : "";
    $("#chatPeekN").hidden = !unread;
    $("#chatClose").hidden = !(on && peek);
    $("#focusBtn").classList.toggle("on", focus);
    $("#focusBtn").title = focus ? "Show the chat again" : "Focus: hide the chat";
    $("#splitBtn").classList.toggle("on", !!split);
    // a view that's open in the split isn't offered as a tab too
    for (const v of ["board", "watch", "read"]){
      const t = $(`#sideTabs [data-side=${v}]`); if (!t) continue;
      if (split === v && wide()){ if (!t.hidden){ t.hidden = true; t.dataset.splitHid = "1"; } }
      else if (t.dataset.splitHid){ delete t.dataset.splitHid; t.hidden = false; }
    }
  }
  function setFocus(on){ focus = on; peek = false; if (!on) unread = 0; localStorage.setItem("sl.focus", on ? "1" : "0"); apply(); }
  function openPeek(){ peek = true; unread = 0; apply(); setTimeout(() => $("#input").focus(), 30); }
  function closePeek(){ peek = false; apply(); }
  const chatHidden = () => wide() && (focus || !!split) && !peek;

  /* ---- split screen */
  function moveView(kind, into){
    const v = $({board: "#boardView", watch: "#watchView", read: "#readView"}[kind]);
    if (into){ if (!homes[kind]) homes[kind] = {parent: v.parentNode, next: v.nextSibling}; $("#splitBody").replaceChildren(v); v.hidden = false; }
    else if (homes[kind]){ homes[kind].parent.insertBefore(v, homes[kind].next); v.hidden = S.side !== kind; delete homes[kind]; if (kind === "watch" && S.side !== "watch") Watch.hidden(); }
  }
  function setSplit(kind){
    if (["board", "watch", "read"].includes(split)) moveView(split, false);
    if (split === "page") SplitPage.close();
    split = kind || null;
    if (split && S.side === split) setSide("note");
    if (["board", "watch", "read"].includes(split)){ moveView(split, true); if (split === "board") Board.show(); else if (split === "watch") Watch.render(); else Read.render(); }
    if (split === "page"){ $("#splitBody").replaceChildren(SplitPage.node()); SplitPage.open(); }
    $("#splitKind").value = split || "page";
    apply();
    LinkPlay.layoutChanged();
  }
  function chooser(){
    modal("Split screen", body => {
      const pick = k => { closeModal(); setSplit(k); };
      body.append(el("p", {class: "note"}, "The notebook stays on one side. What goes on the other?"),
        el("div", {class: "setrow", style: "justify-content:flex-start;flex-wrap:wrap;gap:8px"},
          el("button", {class: "btn", onclick: () => pick("page")}, icon("page"), "Another page"),
          R() && R().feature("board") ? el("button", {class: "btn", onclick: () => pick("board")}, icon("board"), "The whiteboard") : null,
          MediaHub.kind("video").length || LinkPlay.on() ? el("button", {class: "btn", onclick: () => pick("watch")}, icon("tv"), "Watch") : null,
          MediaHub.libs.some(l => l.kind === "comics" || l.kind === "books") ? el("button", {class: "btn", onclick: () => pick("read")}, icon("book"), "Read") : null),
        split ? el("button", {class: "btn", style: "margin-top:10px", onclick: () => pick(null)}, "Close the split") : null);
    });
  }

  addEventListener("resize", () => apply());
  return {
    init(){
      $("#focusBtn").onclick = () => setFocus(!focus);
      $("#splitBtn").onclick = chooser;
      $("#chatPeek").onclick = openPeek;
      $("#chatClose").onclick = closePeek;
      $("#splitClose").onclick = () => setSplit(null);
      $("#splitKind").onchange = e => setSplit(e.target.value);
      addEventListener("keydown", e => {
        if (e.key === "Escape" && peek && !document.querySelector(".modal-back:not([hidden])")) closePeek();
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f"){ e.preventDefault(); setFocus(!focus); }
      });
      apply();
    },
    apply, chatHidden, chooser, isSplit: k => split === k && wide(),
    get split(){ return split; },
    arrived(room){ if (chatHidden() && room === R()){ unread++; apply(); } },
    roomChanged(){ if (split === "page") SplitPage.open(); apply(); },
    sideChanged(s){ if (split && s === split) setSplit(null); },
    render(){ if (!split) return; if (split === "board") Board.render(); else if (split === "watch") Watch.render(); else if (split === "read") Read.render(); },
  };
})();

/* A second notebook page, with its own little editor. Saving and word attribution work the same
   as the main page. */
const SplitPage = (() => {
  const st = {room: null, id: null, words: [], owners: [], baseQ: 0, lastMod: 0, dirty: false, saving: false, again: false, seq: 0, t: 0};
  let node = null, sel, title, ed, status, words, banner;
  function build(){
    sel = el("select", {class: "field", "aria-label": "Page on this side", onchange: e => { if (e.target.value) pick(e.target.value); }});
    title = el("input", {class: "field split-title", placeholder: "Page title", "aria-label": "Page title"});
    ed = el("div", {class: "paper split-editor", contenteditable: "true", spellcheck: "true", "data-ph": "Write here."});
    status = el("span"); words = el("div", {class: "wordcount"}); banner = el("div", {class: "banner", hidden: true});
    const tb = el("div", {class: "toolbar"},
      ...[["bold", "<b>B</b>", "Bold"], ["italic", "<i>I</i>", "Italic"], ["underline", "<u>U</u>", "Underline"]].map(([c, h, t]) => { const b = el("button", {"data-cmd": c, title: t}); b.innerHTML = h; return b; }),
      el("span", {class: "sep"}),
      ...[["H1", "H1", "Heading"], ["H2", "H2", "Subheading"], ["P", "¶", "Normal text"], ["BLOCKQUOTE", "❝", "Quote"]].map(([c, h, t]) => el("button", {"data-block": c, title: t}, h)),
      el("span", {class: "sep"}),
      el("button", {"data-cmd": "insertHorizontalRule", title: "Divider"}, "—"),
      el("button", {"data-cmd": "undo", title: "Undo"}, icon("undo")));
    tb.addEventListener("mousedown", e => { if (e.target.closest("button")) e.preventDefault(); });
    tb.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b || !st.id) return;
      ed.focus();
      if (b.dataset.cmd) document.execCommand(b.dataset.cmd, false, null);
      if (b.dataset.block){ const cur = (document.queryCommandValue("formatBlock") || "").toUpperCase(); document.execCommand("formatBlock", false, cur === b.dataset.block ? "P" : b.dataset.block); }
      dirty();
    });
    ed.addEventListener("input", dirty);
    title.addEventListener("input", dirty);
    title.addEventListener("keydown", e => { if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey)){ e.preventDefault(); ed.focus(); } });
    ed.addEventListener("paste", e => {
      const html = e.clipboardData?.getData("text/html");
      if (html){ e.preventDefault(); document.execCommand("insertHTML", false, sanitize(html)); }
    });
    node = el("div", {class: "split-page"},
      el("div", {class: "nb-head"}, sel),
      title, tb, banner, ed, words, el("div", {class: "nb-foot"}, status));
  }
  function label(p, fs){
    const path = []; let f = fs.find(x => x.id === p.parent);
    while (f){ path.unshift(f.name); f = fs.find(x => x.id === f.parent); }
    return (path.length ? path.join(" › ") + " › " : "") + (p.title || "Untitled page");
  }
  function fillPicker(){
    const r = R(), ps = r ? pages(r) : [], fs = r ? folders(r, "fo:") : [];
    const opts = ps.map(p => ({p, l: label(p, fs)})).sort((a, b) => a.l.localeCompare(b.l));
    sel.replaceChildren(el("option", {value: ""}, st.id ? "Choose a page…" : "Choose a page to open here…"),
      ...opts.map(({p, l}) => el("option", {value: p.id, selected: p.id === st.id, disabled: S.page && S.page.pre === "p:" && S.page.id === p.id && p.id !== st.id}, l + (S.page && S.page.pre === "p:" && S.page.id === p.id ? "  (open on the other side)" : ""))));
  }
  function show(on){ title.disabled = !on; ed.contentEditable = on ? "true" : "false"; ed.classList.toggle("empty", !on); }
  function load(p){
    const r = R();
    st.room = r; st.id = p.id; st.dirty = false; st.baseQ = r.recs.get("p:" + p.id)?.q || 0;
    title.value = p.title || ""; ed.innerHTML = sanitize(p.html || ""); hydrateImages(ed, r);
    st.words = Words.split(htmlText(p.html || "")); st.owners = Words.expand(p.authors);
    while (st.owners.length < st.words.length) st.owners.push("");
    banner.hidden = true; show(true); fillPicker(); count(); stat();
    try { localStorage.setItem("sl.split:" + r.id, p.id); } catch {}
  }
  function clear(){ st.id = null; st.room = R(); title.value = ""; ed.innerHTML = ""; words.replaceChildren(); status.textContent = ""; banner.hidden = true; show(false); fillPicker(); }
  function pick(id){
    if (S.page && S.page.pre === "p:" && S.page.id === id) return toast("That page is open on the other side.");
    flush();
    const p = R().get("p:" + id); if (p) load({id, ...p});
  }
  function stat(t){
    const p = st.id && st.room.get("p:" + st.id);
    status.textContent = t || (st.dirty ? "Unsaved changes" : p ? `Saved · last written by ${p.editedBy === Me.name ? "you" : p.editedBy}, ${fmtTime(p.updated || 0)}` : "");
  }
  function count(){
    if (!st.id){ words.replaceChildren(); return; }
    const now = Words.split(ed.innerText), owners = Words.attribute(st.words, st.owners, now, Me.name);
    words.replaceChildren(tallyLine("This page", Words.tally(owners)));
  }
  function dirty(){ if (!st.id) return; st.dirty = true; st.seq++; stat(); clearTimeout(st.wc); st.wc = setTimeout(count, 300); clearTimeout(st.t); st.t = setTimeout(save, 1200); }
  function flush(){ if (st.dirty){ clearTimeout(st.t); save(); } }
  async function save(force = false){
    if (!st.id || (!st.dirty && !force)) return;
    if (st.saving){ st.again = true; return; }
    st.saving = true; const seq = st.seq, room = st.room, k = "p:" + st.id;
    try {
      const w = Words.split(ed.innerText), owners = Words.attribute(st.words, st.owners, w, Me.name);
      const c = ed.cloneNode(true); c.querySelectorAll("img[data-file],video[data-file]").forEach(x => x.removeAttribute("src"));
      const cur = room.get(k) || {};
      const rec = {...cur, title: title.value.trim() || "Untitled page", html: sanitize(c.innerHTML), created: cur.created || Date.now() / 1000,
        updated: Date.now() / 1000, createdBy: cur.createdBy || Me.name, editedBy: Me.name, authors: Words.compress(owners), parent: cur.parent || ""};
      delete rec.mod; delete rec.by; delete rec.id;
      const saved = await Sync.put(room, k, rec, {base: force ? null : st.baseQ});
      st.lastMod = saved.mod; st.words = w; st.owners = owners;
      if (st.seq === seq) st.dirty = false;
      stat(); count();
    } finally { st.saving = false; if (st.again){ st.again = false; save(); } }
  }
  function conflictBanner(theirs){
    const who = theirs?.editedBy || "Someone";
    banner.replaceChildren(el("p", {}, `${who === Me.name ? "You (on the other side or another device)" : who} changed this page while you were writing.`),
      el("button", {class: "btn primary", onclick: async () => { banner.hidden = true; st.dirty = true; await save(true); }}, "Keep mine"),
      el("button", {class: "btn", onclick: () => { const p = st.room.get("p:" + st.id); if (p) load({id: st.id, ...p}); }}, "Use theirs"));
    banner.hidden = false;
  }
  return {
    node(){ if (!node) build(); return node; },
    open(){
      if (!node) build();
      if (st.room !== R()) { flush(); st.id = null; }
      if (!st.id){
        const last = localStorage.getItem("sl.split:" + (R() && R().id));
        const p = last && R().get("p:" + last);
        if (p && !p.deleted && !(S.page && S.page.pre === "p:" && S.page.id === last)) load({id: last, ...p}); else clear();
      } else fillPicker();
    },
    close(){ flush(); },
    mainOpened(pre, id){ if (pre === "p:" && st.id === id){ flush(); clear(); toast("That page moved to the main side."); } else if (node) fillPicker(); },
    recChanged(room, k, d, local){
      if (!node) return;
      if (k.startsWith("p:") || k.startsWith("fo:")) fillPicker();
      if (!st.id || room !== st.room || k !== "p:" + st.id || local) return;
      if (!d || d.deleted){ clear(); return; }
      const rec = room.recs.get(k);
      if (rec && rec.q === st.baseQ) return;
      if (d.by === Me.pid && d.mod === st.lastMod){ if (rec) st.baseQ = rec.q; return; }
      if (!st.dirty) load({id: st.id, ...d}); else conflictBanner(d);
    },
    stored(room, k, q){ if (st.id && room === st.room && k === "p:" + st.id) st.baseQ = q; },
    conflict(room, k, local, theirs){ if (st.id && room === st.room && k === "p:" + st.id){ st.baseQ = local; conflictBanner(theirs); } },
    flush,
    get id(){ return st.id; },
  };
})();
