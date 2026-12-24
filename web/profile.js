/* Sol Light: profile pages and the small card over a name.
   A profile has a banner across the top, a big picture at the side, a status line, about text, links
   and what the person watched, listened to and read lately (unless they switched that off). Hovering
   a name or picture in chat, the people list, the forum or the journal shows a small card after a
   moment; on phones a tap shows it. The card's "View profile" opens the whole page.
   Names marked with data-pcard (see avatarEl's card option and cardName) get this. */
const Profiles = (() => {
  const cache = new Map(); // account id → {at, card, full}
  const LINKS = [
    [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, "▶", "YouTube"], [/(^|\.)twitch\.tv$/, "🎮", "Twitch"],
    [/(^|\.)(twitter|x)\.com$/, "𝕏", "X"], [/(^|\.)bsky\.app$/, "🦋", "Bluesky"], [/(^|\.)instagram\.com$/, "📷", "Instagram"],
    [/(^|\.)tiktok\.com$/, "♪", "TikTok"], [/(^|\.)facebook\.com$|(^|\.)fb\.com$/, "f", "Facebook"],
    [/(^|\.)discord\.(gg|com)$/, "💬", "Discord"], [/(^|\.)github\.com$/, "⌥", "GitHub"], [/(^|\.)reddit\.com$/, "👽", "Reddit"],
    [/(^|\.)steamcommunity\.com$/, "🎮", "Steam"], [/(^|\.)threads\.net$/, "@", "Threads"], [/(^|\.)linkedin\.com$/, "in", "LinkedIn"],
    [/(^|\.)spotify\.com$/, "🎵", "Spotify"], [/(^|\.)soundcloud\.com$/, "☁", "SoundCloud"], [/(^|\.)patreon\.com$/, "❤", "Patreon"],
    [/(^|\.)ko-fi\.com$/, "☕", "Ko-fi"], [/(^|\.)goodreads\.com$/, "📚", "Goodreads"], [/(^|\.)letterboxd\.com$/, "🎬", "Letterboxd"],
    [/(^|\.)deviantart\.com$/, "🎨", "DeviantArt"], [/(^|\.)tumblr\.com$/, "t", "Tumblr"], [/(^|\.)pinterest\.com$/, "📌", "Pinterest"],
  ];
  function linkInfo(l){
    let host = ""; try { host = new URL(l.url).hostname.replace(/^www\./, ""); } catch {}
    const k = LINKS.find(([re]) => re.test(host));
    const ic = k ? k[1] : "🔗";
    if (/mastodon|mstdn|fosstodon/.test(host) || /\/@[\w.]+$/.test(l.url) && !k) return {icon: "🐘", label: l.label || "Mastodon", host};
    return {icon: ic, label: l.label || (k ? k[2] : host), host};
  }

  async function get(id, card){
    const c = cache.get(id), fresh = c && Date.now() - c.at < 90000;
    if (fresh && (card ? c.card || c.full : c.full)) return card ? c.card || c.full : c.full;
    const p = await Server.api(`/hub/profile?id=${encodeURIComponent(id)}${card ? "&card=1" : ""}`);
    const n = fresh ? c : {at: Date.now()};
    n[card ? "card" : "full"] = p; cache.set(id, n);
    return p;
  }
  const forget = id => cache.delete(id);

  // the person a marked name is about: their profile in this room, and their account
  function who(t){
    const r = R(), name = t.dataset.pname || "";
    const rp = (r && (t.dataset.ppid ? r.get("u:" + t.dataset.ppid) : null)) || (r && profileByName(r, name)) || null;
    return {name: rp?.name || name, acct: t.dataset.pacct || rp?.acct || "", rp};
  }
  const ago = t => { const d = Date.now() / 1000 - t; return d < 3600 ? `${Math.max(1, d / 60 | 0)} min ago` : d < 86400 ? `${d / 3600 | 0} h ago` : d < 7 * 86400 ? `${d / 86400 | 0} d ago` : new Date(t * 1000).toLocaleDateString(); };
  const KIND = {watch: "🎬", music: "🎵", read: "📖"};
  const statusOf = (p, rp) => (rp && statusText(rp)) || p?.status || "";

  /* ---------------------------------------------------------------- the small card */
  let cardEl = null, cardFor = null, hideT = 0, showT = 0;
  function hideCard(){ clearTimeout(showT); clearTimeout(hideT); cardEl?.remove(); cardEl = null; cardFor = null; }
  async function showCard(t, touch){
    const w = who(t); if (!w.name && !w.acct) return;
    hideCard(); cardFor = t;
    const box = el("div", {class: "pcard glass" + (touch ? " touch" : ""), role: "dialog", "aria-label": w.name});
    box.addEventListener("mouseenter", () => clearTimeout(hideT));
    box.addEventListener("mouseleave", () => { hideT = setTimeout(hideCard, 250); });
    const fill = p => {
      const st = statusOf(p, w.rp), hist = (p?.history || []).slice(0, 3);
      box.replaceChildren(
        el("div", {class: "pcard-banner"}, p?.banner ? el("img", {src: p.banner, alt: ""}) : null),
        el("div", {class: "pcard-head"}, avatarEl({name: p?.display || w.name, avatar: p?.avatar || w.rp?.avatar}, {size: "lg"}),
          el("div", {class: "pcard-name"}, el("b", {}, p?.display || w.name), st ? el("div", {class: "pcard-st"}, st) : null)),
        hist.length ? el("div", {class: "pcard-hist"}, ...hist.map(x => el("div", {}, KIND[x.kind] || "•", " ", el("span", {}, x.title + (x.detail ? " · " + x.detail : "")), el("small", {class: "note"}, "  " + ago(x.at))))) : null,
        w.acct && Server.me ? el("div", {class: "pcard-foot"}, el("button", {class: "btn small", onclick: () => { hideCard(); open(w.acct, w.rp); }}, "View profile")) : null);
      place(box, t, touch);
    };
    fill(null);
    document.body.append(box); cardEl = box; place(box, t, touch);
    if (w.acct && Server.me) try { const p = await get(w.acct, true); if (cardEl === box) fill(p); } catch {}
  }
  function place(box, t, touch){
    if (touch){ box.style.left = "50%"; box.style.top = "50%"; box.style.transform = "translate(-50%,-50%)"; return; }
    const r = t.getBoundingClientRect(), bw = box.offsetWidth || 300, bh = box.offsetHeight || 200;
    let x = Math.min(Math.max(8, r.left), innerWidth - bw - 8), y = r.bottom + 6;
    if (y + bh > innerHeight - 8) y = Math.max(8, r.top - bh - 6);
    box.style.left = x + "px"; box.style.top = y + "px";
  }
  const hot = e => e.target.closest?.("[data-pcard]");
  document.addEventListener("mouseover", e => {
    const t = hot(e); if (!t || matchMedia("(hover: none)").matches) return;
    if (t === cardFor){ clearTimeout(hideT); return; }
    clearTimeout(showT); showT = setTimeout(() => { if (t.isConnected && t.matches(":hover")) showCard(t, false); }, 450);
  });
  document.addEventListener("mouseout", e => {
    const t = hot(e); if (!t) return; clearTimeout(showT);
    if (t === cardFor && !(e.relatedTarget && cardEl?.contains(e.relatedTarget))) hideT = setTimeout(hideCard, 250);
  });
  // a click (or a tap on phones) on a name or picture: the card on phones, the whole profile on a PC
  document.addEventListener("click", e => {
    const t = hot(e);
    if (!t){ if (cardEl && !cardEl.contains(e.target)) hideCard(); return; }
    e.preventDefault(); e.stopPropagation();
    const touch = matchMedia("(hover: none)").matches;
    if (touch) return showCard(t, true);
    const w = who(t); hideCard();
    if (w.acct && Server.me) open(w.acct, w.rp); else showCard(t, false);
  }, true);
  addEventListener("keydown", e => { if (e.key === "Escape" && cardEl) hideCard(); });
  addEventListener("scroll", () => cardEl && !cardEl.classList.contains("touch") && hideCard(), true);

  /* ---------------------------------------------------------------- the whole profile */
  function page(p, {rp = null, sub = "", mine = false} = {}){
    const st = statusOf(p, rp);
    const links = (p.links || []).map(l => { const i = linkInfo(l); return el("a", {class: "plink", href: l.url, target: "_blank", rel: "noopener noreferrer", title: l.url}, el("span", {class: "plink-ic"}, i.icon), i.label); });
    return el("div", {class: "ppage"},
      el("div", {class: "ppage-banner"}, p.banner ? el("img", {src: p.banner, alt: ""}) : null),
      el("div", {class: "ppage-main"},
        el("aside", {class: "ppage-side"}, avatarEl({name: p.display, avatar: p.avatar || rp?.avatar}, {size: "xl"}),
          el("b", {class: "ppage-name"}, p.display || rp?.name || ""),
          el("div", {class: "note", style: "margin:0"}, [p.code, sub, p.role && p.role !== "member" ? p.role : ""].filter(Boolean).join(" · ")),
          p.since ? el("div", {class: "note", style: "margin:0"}, "Here since " + new Date(p.since * 1000).toLocaleDateString(undefined, {year: "numeric", month: "long"})) : null,
          links.length ? el("div", {class: "plinks"}, ...links) : null),
        el("div", {class: "ppage-body"},
          st ? el("div", {class: "ppage-st"}, st) : null,
          p.about ? el("p", {class: "ppage-about"}, ...linkify(p.about)) : el("p", {class: "note"}, mine ? "No about text yet. Press Edit profile to write some." : "No about text yet."),
          History.section(p.history) || (p.history ? el("p", {class: "note"}, "Nothing watched, listened to or read lately.") : null))));
  }
  async function open(id, rp){
    let p; try { p = await get(id, false); } catch (e){ return toast(e.message, 5000); }
    const mine = id === Server.me?.id;
    modal(p.display || "Profile", (body, box) => {
      box.classList.add("ppage-modal");
      put(body, page(p, {rp, mine}), mine ? el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn", onclick: () => { closeModal(); openProfile(); }}, "Edit profile")) : null);
    }, {wide: true});
  }

  /* ---------------------------------------------------------------- banner pictures */
  // the picture cut to 3:1; pos 0..100 picks which part stays (top to bottom)
  function bannerCut(img, w, pos, q){
    const c = document.createElement("canvas"); c.width = w; c.height = Math.round(w / 3);
    const sw = Math.min(img.width, img.height * 3), sh = sw / 3;
    const sx = (img.width - sw) / 2, sy = (img.height - sh) * pos / 100;
    c.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", q);
  }
  const loadImg = file => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });

  // the editor's parts, used by openProfile: banner, status line and links
  function editor(m){
    const st = {banner: undefined, small: undefined, img: null, pos: 50, links: (m.links || []).map(l => ({...l}))};
    const bPrev = el("div", {class: "ppage-banner edit"});
    const pos = el("input", {type: "range", min: 0, max: 100, value: 50, hidden: true, "aria-label": "Which part of the picture shows", oninput: () => { st.pos = +pos.value; cut(); }});
    const cut = () => { if (!st.img) return; st.banner = bannerCut(st.img, 1500, st.pos, .82); st.small = bannerCut(st.img, 480, st.pos, .8); drawB(); };
    let cur = m.banner ? null : "";
    const drawB = () => {
      const src = st.banner !== undefined ? st.banner : cur;
      bPrev.replaceChildren(src ? el("img", {src, alt: ""}) : el("span", {class: "note"}, m.banner && st.banner === undefined ? "Your banner (unchanged)" : "No banner"));
    };
    if (m.banner && m.id) get(m.id, false).then(p => { if (st.banner === undefined){ cur = p.banner || ""; drawB(); } }).catch(() => {});
    drawB();
    const bRow = el("div", {class: "setrow", style: "justify-content:flex-start"},
      el("button", {class: "btn", onclick: () => pickImage(async f => { try { st.img = await loadImg(f); pos.hidden = false; cut(); } catch { toast("That picture couldn't be opened."); } })}, "Choose a banner picture"),
      el("button", {class: "btn", onclick: () => { st.img = null; st.banner = ""; st.small = ""; pos.hidden = true; drawB(); }}, "Remove banner"));
    const status = el("input", {class: "field", maxlength: 140, value: m.status || "", placeholder: "A status line for your profile (optional)"});
    const lbox = el("div", {class: "plinks-edit"});
    const drawL = () => lbox.replaceChildren(...st.links.map((l, i) => el("div", {class: "setrow"},
        el("input", {class: "field", style: "flex:2 1 200px", value: l.url, placeholder: "https://…", oninput: e => { l.url = e.target.value; }}),
        el("input", {class: "field", style: "flex:1 1 110px", value: l.label || "", maxlength: 40, placeholder: "Name (optional)", oninput: e => { l.label = e.target.value; }}),
        el("button", {class: "btn icon", title: "Remove", "aria-label": "Remove this link", onclick: () => { st.links.splice(i, 1); drawL(); }}, "✕"))),
      st.links.length < 8 ? el("button", {class: "btn", onclick: () => { st.links.push({url: "", label: ""}); drawL(); lbox.querySelector("div:nth-last-child(2) input")?.focus(); }}, "+ Add a link") : null);
    drawL();
    return {
      nodes: [el("label", {class: "lab"}, "Banner"), bPrev, pos, bRow,
        el("p", {class: "note"}, "Shown across the top of your profile and, small, on the card over your name. Wide pictures work best; the slider picks which part shows."),
        el("label", {class: "lab"}, "Status"), status,
        el("label", {class: "lab"}, "Links"), el("p", {class: "note", style: "margin-top:0"}, "Social media, a website, anything (up to 8). YouTube, Instagram, Discord and the like get their own little sign."), lbox],
      values(){
        const out = {status: status.value.trim(), links: st.links.filter(l => l.url.trim())};
        if (st.banner !== undefined){ out.banner = st.banner; out.bannerSmall = st.small || ""; }
        return out;
      },
    };
  }

  return {open, page, get, forget, editor, hideCard, linkInfo};
})();
