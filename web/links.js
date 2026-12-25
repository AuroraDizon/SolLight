"use strict";
/* Links: open them in your own default browser, and show a small preview card under messages.
   Only the person who sends a link fetches its preview (title, blurb, picture). The preview then
   travels to everyone else locked inside the message, like any picture, so their devices never
   contact the site just because a link arrived. */
const Links = (() => {
  const RE = /\bhttps?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/;
  const UA = "Mozilla/5.0 (compatible; Sol Light/3; link preview) facebookexternalhit/1.1";
  const can = () => Device.desktop || Net.native();

  /* inWindow: a plain window (no tabs or address bar) of the browser Sol Light's own window uses */
  function open(url, inWindow){
    if (!/^https?:\/\//i.test(url)) return;
    // "Inside Sol Light" chosen under Open links in
    if (!inWindow && S.set.browser === "window" && typeof Browse !== "undefined" && Browse.can()) return Browse.open(url);
    if (Device.desktop){
      fetch("/api/local/open", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify({url, browser: inWindow ? "window" : S.set.browser || "auto"})})
        .then(r => { if (!r.ok) throw 0; }).catch(() => window.open(url, "_blank", "noopener"));
    } else if (window.SolLightAndroid && SolLightAndroid.openUrl){
      SolLightAndroid.openUrl(url);
    } else window.open(url, "_blank", "noopener");
  }
  // every web link in the app goes to the default browser (Brave, if that's yours)
  document.addEventListener("click", e => {
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a || a.hasAttribute("download") || e.defaultPrevented) return;
    const href = a.getAttribute("href");
    if (!/^https?:\/\//i.test(href)) return;
    if (a.closest("[contenteditable=true]") && !(e.ctrlKey || e.metaKey)) return; // editing, not following
    e.preventDefault();
    // a video link (YouTube, Vimeo, a video file…) plays inside Sol Light; Ctrl+click or "Open in the browser" for the site
    const v = !(e.ctrlKey || e.metaKey || e.shiftKey) && !a.closest(".lk-bar") && typeof LinkPlay !== "undefined" ? LinkPlay.parse(a.href) : null;
    if (v && !["open", "unknown"].includes(v.kind)) return LinkPlay.open(a.href);
    open(a.href);
  }, true);
  document.addEventListener("auxclick", e => {
    const a = e.target.closest && e.target.closest("a[href]");
    if (a && e.button === 1 && /^https?:\/\//i.test(a.getAttribute("href"))){ e.preventDefault(); open(a.href); }
  }, true);

  async function raw(url, max){
    if (Device.desktop){
      const r = await fetch("/api/local/fetch?url=" + encodeURIComponent(url), {credentials: "same-origin", signal: AbortSignal.timeout(12000)});
      return {ok: r.ok, type: r.headers.get("X-Type") || "", url: r.headers.get("X-Final-URL") || url, bytes: new Uint8Array(await r.arrayBuffer())};
    }
    const r = await Net.fetch(url, {headers: {"User-Agent": UA, "Accept-Language": "en-US,en;q=0.8", "X-HL-Max": String(max)}, timeout: 12000});
    return {ok: r.ok, type: "", url, bytes: new Uint8Array(await r.arrayBuffer())};
  }
  function decode(bytes, type){
    let cs = (/charset=([\w-]+)/i.exec(type) || [])[1];
    if (!cs){ const head = new TextDecoder("latin1").decode(bytes.slice(0, 4096)); cs = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(head) || [])[1]; }
    try { return new TextDecoder(cs || "utf-8").decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
  }
  const clean = (s, n) => (s || "").replace(/\s+/g, " ").trim().slice(0, n);
  function parse(html, base){
    const doc = new DOMParser().parseFromString(html, "text/html");
    const meta = (...names) => { for (const n of names){ const m = doc.querySelector(`meta[property="${n}"],meta[name="${n}"]`); if (m && m.content) return m.content; } return ""; };
    let img = meta("og:image:secure_url", "og:image", "twitter:image", "twitter:image:src");
    if (!img){ const l = doc.querySelector('link[rel~="image_src"],link[rel="apple-touch-icon"]'); if (l) img = l.getAttribute("href"); }
    try { if (img) img = new URL(img, base).href; } catch { img = ""; }
    return {
      t: clean(meta("og:title", "twitter:title") || doc.title, 200),
      d: clean(meta("og:description", "twitter:description", "description"), 300),
      s: clean(meta("og:site_name", "application-name"), 60),
      img,
    };
  }
  async function youtube(url){
    const r = await raw("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(url), 65536);
    if (!r.ok) return null;
    const j = JSON.parse(new TextDecoder().decode(r.bytes));
    return {t: clean(j.title, 200), d: clean(j.author_name, 120), s: "YouTube", img: j.thumbnail_url || ""};
  }
  async function picture(url){
    const r = await raw(url, 4 << 20);
    if (!r.ok || !r.bytes.length) return null;
    const bmp = await createImageBitmap(new Blob([r.bytes]));
    const k = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
    if (bmp.width < 40 || bmp.height < 40) return null;
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(res => c.toBlob(res, "image/jpeg", .82));
    return blob ? new File([blob], "preview.jpg", {type: "image/jpeg"}) : null;
  }
  async function build(url){
    let info = null;
    if (/^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(url)) info = await youtube(url).catch(() => null);
    if (!info){
      const r = await raw(url, 1 << 20);
      if (!r.ok) return null;
      if (/^image\//.test(r.type)) info = {t: "", d: "", s: new URL(r.url).hostname, img: r.url};
      else info = parse(decode(r.bytes, r.type), r.url);
    }
    if (!info.t && !info.img) return null;
    let file = null;
    if (info.img) file = await picture(info.img).catch(() => null);
    return {pv: {u: url, t: info.t, d: info.d, s: info.s || new URL(url).hostname.replace(/^www\./, "")}, file};
  }

  /* called right after a message is sent */
  async function attach(room, uid){
    if (!can() || S.set.previews === false) return;
    const m = room.get("m:" + uid);
    const hit = m && RE.exec(m.text || "");
    if (!hit) return;
    let res = null;
    try { res = await build(hit[0]); } catch (e){ console.warn("preview", e); }
    if (!res) return;
    if (res.file){
      try {
        const meta = await Sync.upload(room, res.file, null, {hidden: true});
        res.pv.img = meta.id;
      } catch {}
    }
    const cur = room.get("m:" + uid);
    if (!cur || cur.deleted) return;
    await Sync.put(room, "m:" + uid, {...cur, pv: res.pv});
    if (room === R()) renderMessages();
  }

  function card(room, pv){
    const host = (() => { try { return new URL(pv.u).hostname.replace(/^www\./, ""); } catch { return ""; } })();
    return el("a", {class: "lpv", href: pv.u, title: pv.u},
      pv.img ? fileImg(room, pv.img, {alt: "", class: "lpv-img"}, {lazy: true}) : null,
      el("span", {class: "lpv-txt"},
        el("small", {}, pv.s || host),
        pv.t ? el("b", {}, pv.t) : null,
        pv.d ? el("span", {}, pv.d) : null));
  }
  /* Settings › Chat: which browser links open in (Windows app) */
  function browserRow(){
    const sel = el("select", {onchange: e => { S.set.browser = e.target.value; saveSettings(); }}, el("option", {value: S.set.browser || "auto"}, "…"));
    fetch("/api/local/browsers", {credentials: "same-origin"}).then(r => r.json()).then(j => {
      const cur = S.set.browser || "auto", hasBrave = j.browsers.some(b => b.id === "brave");
      sel.replaceChildren(
        el("option", {value: "auto", selected: cur === "auto"}, hasBrave ? "Brave" : `Windows default${j.default ? " (" + j.default + ")" : ""}`),
        el("option", {value: "default", selected: cur === "default"}, `Windows default${j.default ? " (" + j.default + ")" : ""}`),
        ...j.browsers.filter(b => !(hasBrave && b.id === "brave")).map(b => el("option", {value: b.id, selected: cur === b.id}, b.name)),
        (Device.info.windowBrowsers || []).length ? el("option", {value: "window", selected: cur === "window"}, typeof Browse !== "undefined" && Browse.can() ? "Inside Sol Light" : "A Sol Light window") : null);
    }).catch(() => {});
    return el("div", {class: "setrow"}, el("label", {}, "Open links in"), sel);
  }
  return {open, attach, card, can, browserRow, _build: build};
})();
