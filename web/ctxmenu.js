"use strict";
/* Sol Light's own right-click menu (PC only), with Paste always at the bottom like Discord.
   Shift + right-click still opens the browser's menu, for spelling suggestions. */
const CtxMenu = (() => {
  const fine = () => matchMedia("(pointer: fine)").matches && !window.SolLightAndroid;
  let box = null, saved = null;

  function close(){ if (box){ box.remove(); box = null; } removeEventListener("keydown", onKey, true); }
  function onKey(e){ if (e.key === "Escape"){ e.preventDefault(); close(); } }
  const isField = n => n && (n.tagName === "TEXTAREA" || (n.tagName === "INPUT" && /^(text|search|url|email|number|)$/.test(n.type)));
  const editableOf = t => t.closest && (isField(t) ? t : t.closest("[contenteditable=true]"));

  function remember(target){
    const s = getSelection();
    saved = {target, field: isField(target) ? target : null, start: target.selectionStart, end: target.selectionEnd, range: s.rangeCount ? s.getRangeAt(0).cloneRange() : null};
  }
  function restore(){
    if (!saved) return;
    if (saved.field){ saved.field.focus(); try { saved.field.setSelectionRange(saved.start, saved.end); } catch {} return; }
    const ed = saved.target.closest && saved.target.closest("[contenteditable=true]");
    if (ed) ed.focus();
    if (saved.range){ const s = getSelection(); s.removeAllRanges(); s.addRange(saved.range); }
  }
  async function paste(target){
    let text = "", html = "", files = [];
    try {
      if (navigator.clipboard.read){
        for (const item of await navigator.clipboard.read()){
          for (const t of item.types){
            if (t.startsWith("image/")){ const b = await item.getType(t); files.push(new File([b], "pasted." + (t.split("/")[1] || "png"), {type: t})); }
            else if (t === "text/html" && !html) html = await (await item.getType(t)).text();
            else if (t === "text/plain" && !text) text = await (await item.getType(t)).text();
          }
        }
      } else text = await navigator.clipboard.readText();
    } catch (e){
      try { text = await clipboardText(); }
      catch { return clipboardBlocked(); }
    }
    const ed = target && editableOf(target);
    if (!ed){ // not in a writing box: paste into the message box, like Discord
      const inp = $("#input"); if (!inp || inp.offsetParent === null) return;
      if (files.length) addPending(files);
      if (text){ inp.focus(); inp.setRangeText(text, inp.selectionStart, inp.selectionEnd, "end"); inp.dispatchEvent(new Event("input", {bubbles: true})); }
      else inp.focus();
      return;
    }
    restore();
    if (isField(ed)){
      if (ed.id === "input" && files.length) addPending(files);
      if (text){ ed.setRangeText(text, ed.selectionStart, ed.selectionEnd, "end"); ed.dispatchEvent(new Event("input", {bubbles: true})); }
      return;
    }
    if (files.length && ed.id === "editor"){ files.forEach(insertImageFile); return; }
    if (html) document.execCommand("insertHTML", false, sanitize(html));
    else if (text) document.execCommand("insertText", false, text);
  }
  function item(label, keys, fn, enabled = true){
    return el("button", {class: "ctx-item", disabled: !enabled, onmousedown: e => e.preventDefault(), onclick: () => { close(); fn(); }},
      el("span", {}, label), keys ? el("kbd", {}, keys) : null);
  }
  function open(e){
    if (!fine() || e.shiftKey || e.defaultPrevented) return;
    const t = e.target;
    if (t.closest && t.closest("canvas, .ctx-menu, video")) return; // the board and players keep their own
    e.preventDefault();
    close();
    remember(t);
    const ed = editableOf(t);
    const sel = String(getSelection());
    const fieldSel = isField(t) && t.selectionStart !== t.selectionEnd;
    const hasSel = fieldSel || (!!sel && !isField(t));
    const link = t.closest && t.closest("a[href^='http']");
    const items = [];
    if (link && LinkPlay.parse(link.href)?.kind && !["open", "unknown"].includes(LinkPlay.parse(link.href).kind)) items.push(item("▶ Play in Sol Light", "", () => LinkPlay.open(link.href)));
    if (link) items.push(item("Open in the browser", "", () => Links.open(link.href)),
      typeof Browse !== "undefined" && Browse.can() ? item("Open inside Sol Light", "", () => Browse.open(link.href))
        : Device.desktop && (Device.info.windowBrowsers || []).length ? item("Open in a Sol Light window", "", () => Links.open(link.href, true)) : null, item("Copy link", "", () => copyText(link.href).then(ok => toast(ok ? "Link copied." : "Couldn't copy."))), "sep");
    if (ed){
      items.push(item("Undo", "Ctrl+Z", () => { restore(); document.execCommand("undo"); }),
        item("Redo", "Ctrl+Y", () => { restore(); document.execCommand("redo"); }), "sep",
        item("Cut", "Ctrl+X", () => { restore(); document.execCommand("cut"); }, hasSel),
        item("Copy", "Ctrl+C", () => { restore(); document.execCommand("copy"); }, hasSel),
        item("Select all", "Ctrl+A", () => { restore(); if (isField(ed)) ed.select(); else { const r = document.createRange(); r.selectNodeContents(ed); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } }));
    } else {
      if (hasSel) items.push(item("Copy", "Ctrl+C", () => { restore(); document.execCommand("copy"); }));
    }
    while (items.length && items[items.length - 1] === "sep") items.pop();
    if (items.length) items.push("sep");
    items.push(item(ed ? "Paste" : "Paste into message", "Ctrl+V", () => paste(t)));
    box = el("div", {class: "ctx-menu glass", role: "menu"}, ...items.map(x => x === "sep" ? el("hr") : x));
    document.body.append(box);
    const r = box.getBoundingClientRect();
    box.style.left = Math.min(e.clientX, innerWidth - r.width - 8) + "px";
    box.style.top = Math.min(e.clientY, innerHeight - r.height - 8) + "px";
    addEventListener("keydown", onKey, true);
  }
  document.addEventListener("contextmenu", open);
  /* phones (and the Android app): press and hold a link for Open, Copy link and Share */
  let holdT = 0, holdAt = null, held = 0;
  window.hlLinkHold = url => { if (Date.now() - held > 800) linkSheet({href: url}); };
  function linkSheet(a){
    held = Date.now(); close(); clearTimeout(holdT); holdAt = null;
    const url = a.href;
    modal("Link", body => body.append(el("p", {class: "note", style: "word-break:break-all"}, url),
      el("div", {class: "m-list"},
        el("button", {class: "m-row", onclick: () => { closeModal(); Links.open(url); }}, "↗ Open"),
        el("button", {class: "m-row", onclick: async () => { closeModal(); toast(await copyText(url) ? "Link copied." : "Couldn't copy."); }}, "⧉ Copy link"),
        navigator.share ? el("button", {class: "m-row", onclick: () => { closeModal(); navigator.share({url}).catch(() => {}); }}, "⤴ Share…") : null,
        !["open", "unknown"].includes(LinkPlay.parse(url)?.kind || "open") ? el("button", {class: "m-row", onclick: () => { closeModal(); LinkPlay.open(url); }}, "▶ Play in Sol Light") : null)));
  }
  document.addEventListener("pointerdown", e => {
    if (fine() || e.pointerType === "mouse") return;
    const a = e.target.closest && e.target.closest("a[href^='http']"); if (!a) return;
    holdAt = {x: e.clientX, y: e.clientY}; clearTimeout(holdT);
    holdT = setTimeout(() => linkSheet(a), 600);
  }, true);
  document.addEventListener("pointermove", e => { if (holdAt && Math.hypot(e.clientX - holdAt.x, e.clientY - holdAt.y) > 12){ clearTimeout(holdT); holdAt = null; } }, true);
  for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, () => { clearTimeout(holdT); holdAt = null; }, true);
  // the long press made the sheet: don't also follow the link, or pop up the phone's own menu
  addEventListener("click", e => { if (Date.now() - held < 800 && e.target.closest?.("a[href]")){ e.preventDefault(); e.stopPropagation(); } }, true);
  document.addEventListener("contextmenu", e => { const a = !fine() && e.target.closest?.("a[href^='http']"); if (a){ e.preventDefault(); clearTimeout(holdT); holdAt = null; if (Date.now() - held > 800) linkSheet(a); } }, true);
  document.addEventListener("mousedown", e => { if (box && !box.contains(e.target)) close(); }, true);
  addEventListener("blur", close); addEventListener("resize", close);
  document.addEventListener("scroll", close, true);
  return {close};
})();
