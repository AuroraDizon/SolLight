"use strict";
/* Browse: web pages inside Sol Light's own window (Windows and Linux apps). The page sits in a
   frame of Sol Light's page; the app lifts the site's "don't show me in a frame" rule for that
   frame only (cdp.go), and a small helper in the frame reports where it is. Nothing is packed
   in: it's the same browser Sol Light's window already runs in (Edge, or Brave if chosen). */
const Browse = (() => {
  let view = null, frame = null, addr = null, ttl = null, cur = {url: "", title: ""};
  const can = () => !!(Device.desktop && Device.info.browse);
  const search = q => "https://search.brave.com/search?q=" + encodeURIComponent(q);
  const HOME = "https://search.brave.com/";

  function toURL(s){
    s = String(s || "").trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s)) return s;
    if (!/\s/.test(s) && (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(s) || /^localhost(:\d+)?([/?#].*)?$/i.test(s))) return "https://" + s;
    return search(s);
  }
  function send(cmd){ try { frame?.contentWindow?.postMessage({slBrowseCmd: cmd}, "*"); } catch {} }
  function go(u){
    u = toURL(u); if (!u) return;
    cur = {url: u, title: ""}; addr.value = u; ttl.textContent = "Loading…";
    frame.src = u;
  }
  function build(){
    addr = el("input", {class: "field br-addr", type: "text", placeholder: "Type a web address, or search", spellcheck: "false", autocomplete: "off",
      onkeydown: e => { if (e.key === "Enter"){ e.preventDefault(); go(addr.value); addr.blur(); } if (e.key === "Escape"){ addr.value = cur.url; addr.blur(); } },
      onfocus: () => addr.select()});
    ttl = el("span", {class: "br-title"});
    const b = (txt, title, fn) => el("button", {class: "btn icon br-b", title, "aria-label": title, onclick: fn}, txt);
    frame = el("iframe", {class: "br-frame", name: "slbrowse", referrerpolicy: "strict-origin-when-cross-origin",
      allow: "fullscreen; autoplay; encrypted-media; picture-in-picture; clipboard-write",
      // pages can't take over Sol Light's window; pop-up windows (sign-ins) still work
      sandbox: "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-presentation allow-pointer-lock allow-orientation-lock allow-storage-access-by-user-activation"});
    view = el("div", {id: "brView", class: "glass", role: "dialog", "aria-label": "Browse"},
      el("div", {class: "br-bar"},
        b("◀", "Back", () => send("back")), b("▶", "Forward", () => send("forward")), b("⟳", "Reload", () => send("reload")),
        b("⌂", "Start page", () => go(HOME)), addr,
        b("⧉", "Open this page in its own window (for sites that don't work in here)", () => cur.url && Links.open(cur.url, true)),
        b("–", "Back to Sol Light (the page keeps playing)", hide),
        b("✕", "Close the page", close)),
      ttl, frame);
    document.body.append(view);
  }
  function show(){
    if (!view) build();
    view.hidden = false; $("#browseBtn")?.classList.add("on");
  }
  function hide(){ if (view){ view.hidden = true; $("#browseBtn")?.classList.toggle("on", !!cur.url); } }
  function close(){ view?.remove(); view = frame = null; cur = {url: "", title: ""}; $("#browseBtn")?.classList.remove("on"); }
  function open(url){
    if (!can()) return Links.open(url || HOME, true);
    show();
    if (url) go(url);
    else if (!cur.url) setTimeout(() => addr.focus(), 30);
  }
  addEventListener("message", e => {
    if (!frame || e.source !== frame.contentWindow || !e.data || !e.data.slBrowse) return;
    const {url, title} = e.data;
    if (typeof url !== "string" || !/^https?:/i.test(url)) return;
    cur = {url, title: String(title || "")};
    if (document.activeElement !== addr) addr.value = url;
    ttl.textContent = cur.title;
  });
  addEventListener("keydown", e => {
    if (!view || view.hidden) return;
    if (e.ctrlKey && (e.key === "l" || e.key === "L")){ e.preventDefault(); addr.focus(); }
    else if (e.altKey && e.key === "ArrowLeft"){ e.preventDefault(); send("back"); }
    else if (e.altKey && e.key === "ArrowRight"){ e.preventDefault(); send("forward"); }
  });
  function showButton(){ const b = $("#browseBtn"); if (b) b.hidden = !can(); }
  // the window's control pipe can come up just after the page loads: look again shortly
  async function recheck(){
    for (const ms of [1500, 5000]){
      if (!Device.desktop || can()) break;
      await new Promise(r => setTimeout(r, ms));
      try { const r = await fetch("/api/local/info", {credentials: "same-origin"}); if (r.ok) Device.info.browse = (await r.json()).browse; } catch {}
    }
    showButton();
  }
  $("#browseBtn")?.addEventListener("click", () => view && !view.hidden ? hide() : open());
  return {open, can, close, showButton, recheck, _toURL: toURL};
})();
