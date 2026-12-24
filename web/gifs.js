"use strict";
/* GIFs from GIPHY, for chat, forum posts and comments. Off until an admin adds their own GIPHY key
   (Admin › Server › GIFs); the key isn't part of Sol Light. GIPHY's rules: the app asks GIPHY itself
   (never through the server), GIFs are shown from GIPHY's own addresses and never stored, results
   aren't reordered, and "Powered by GIPHY" shows where people search.
   Privacy: searching tells GIPHY what was searched, and showing a GIF fetches it from GIPHY, so
   GIPHY sees the device's internet address. GIFs play straight away in both editions; turning off
   Settings › Chat › "Show GIFs straight away" makes GIFs from others wait for a click. */
const Gifs = (() => {
  let conf = null, confAt = 0;
  const on = () => !!(Server.cfg && Server.cfg.gifs);
  async function config(){
    if (conf && Date.now() - confAt < 10 * 60000) return conf;
    conf = await Server.api("/hub/gifs"); confAt = Date.now();
    return conf;
  }
  // straight away unless this device turned it off
  const auto = () => { const v = localStorage.getItem("sl.gifauto"); return v !== "0"; };
  const okURL = u => typeof u === "string" && /^https:\/\/([a-z0-9-]+\.)*giphy\.com\//i.test(u);

  // one GIF from a message or post: {id, url, w, h, title}
  function node(g, {small = false, mine = false} = {}){
    if (!g || !okURL(g.url)) return null;
    const w = +g.w || 200, h = +g.h || 200, k = Math.min(1, (small ? 160 : 260) / h);
    const box = el("div", {class: "gif", style: `width:${Math.round(w * k)}px;aspect-ratio:${w}/${h}`});
    const show = () => {
      const im = el("img", {src: g.url, alt: g.title || "GIF", referrerpolicy: "no-referrer", draggable: "false"});
      im.addEventListener("error", () => box.replaceChildren(el("div", {class: "gif-wait gif-bad"}, el("b", {}, "GIF"), el("small", {}, "GIPHY didn't send this one. It may have been taken down, or this device can't reach GIPHY."))));
      box.replaceChildren(im, el("span", {class: "gif-via"}, "GIPHY"));
    };
    // your own GIFs always show: you picked them from GIPHY already
    if (mine || auto()) show();
    else box.append(el("button", {class: "gif-wait", title: "Loads the GIF from GIPHY. Settings › Chat › \"Show GIFs straight away\" skips this.", onclick: e => { e.stopPropagation(); show(); }},
      el("b", {}, "▶ Click to show"), el("small", {}, g.title ? g.title.slice(0, 60) : "GIF")));
    return box;
  }

  /* the picker: trending first, then whatever is searched. Resolves with the GIF picked, or null. */
  function pick(){
    if (!on()) { toast("GIFs aren't set up on this server. An admin can add them in Admin › Server."); return Promise.resolve(null); }
    return new Promise(res => {
      let done = false, timer = 0, seq = 0;
      const finish = v => { if (done) return; done = true; res(v); closeModal(); };
      modal("GIFs", body => {
        const q = el("input", {class: "field", placeholder: "Search GIPHY", maxlength: 50, autocomplete: "off"});
        const grid = el("div", {class: "gif-grid"}), note = el("p", {class: "note", style: "margin:4px 0"}, "");
        const load = async () => {
          const my = ++seq;
          note.textContent = "One moment…";
          try {
            const c = await config();
            const term = q.value.trim();
            const u = new URL("https://api.giphy.com/v1/gifs/" + (term ? "search" : "trending"));
            u.search = new URLSearchParams({api_key: c.key, limit: "30", rating: c.rating || "pg-13", ...(term ? {q: term, lang: (navigator.language || "en").slice(0, 2)} : {})});
            const r = await fetch(u, {referrerPolicy: "no-referrer", credentials: "omit"});
            if (my !== seq) return;
            if (!r.ok) throw new Error(r.status === 429 ? "GIPHY says this server has searched too much this hour. Try again later." : r.status === 401 || r.status === 403 ? "GIPHY didn't accept this server's key. An admin can check it in Admin › Server." : "GIPHY answered " + r.status);
            const j = await r.json();
            const list = (j.data || []).map(x => {
              const im = x.images || {}, big = im.fixed_height || {}, prev = im.fixed_height_small || big;
              return {id: x.id, title: x.title || "", url: big.webp || big.url, w: +big.width, h: +big.height, prev: prev.webp || prev.url, pw: +prev.width, ph: +prev.height};
            }).filter(x => okURL(x.url) && okURL(x.prev));
            grid.replaceChildren(...list.map(x => el("button", {class: "gif-cell", title: x.title, style: `aspect-ratio:${x.pw || 1}/${x.ph || 1}`, onclick: () => finish({id: x.id, url: x.url, w: x.w, h: x.h, title: x.title.slice(0, 120)})},
              el("img", {src: x.prev, alt: x.title || "GIF", loading: "lazy", referrerpolicy: "no-referrer"}))));
            note.textContent = list.length ? (term ? "" : "Trending now. Type to search.") : "Nothing found.";
          } catch (e){ if (my === seq) note.textContent = e.message; }
        };
        q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 350); });
        q.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); clearTimeout(timer); load(); } });
        put(body, q, note, grid,
          el("div", {class: "gif-foot"}, el("small", {class: "note"}, "Searches and GIFs come straight from GIPHY, which sees what's searched."), el("b", {class: "gif-powered"}, "Powered by GIPHY")));
        setTimeout(() => q.focus(), 50);
        load();
      }, {wide: true});
      const prev = S.onModalClose; S.onModalClose = () => { if (prev) try { prev(); } catch {} finish(null); };
    });
  }
  // a small "GIF" button for a composer; got(gif) is called with what was picked
  const button = (got, {cls = "btn", label = "GIF"} = {}) => on() ? el("button", {class: cls + " gif-btn", type: "button", title: "Send a GIF", "aria-label": "GIF", onclick: async e => { e.preventDefault(); const g = await pick(); if (g) got(g); }}, label) : null;
  return {on, pick, node, button, auto, okURL};
})();
