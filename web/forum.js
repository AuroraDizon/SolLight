"use strict";
/* Forum: a feed for everyone in the room. Posts (words, pictures, videos, YouTube links) and short
   status updates, in time order, with hearts and comments. Locked like everything else in the room.
   Records:  fp:<id> a post · fc:<id> a comment (post = the post's id) · fh:<post>.<pid> a heart */
const Forum = (() => {
  let newest = localStorage.getItem("sl.forum.order") !== "old", shown = 25, mode = "post", pending = [], pendingGif = null, posting = false;
  const open = new Set(); // posts with their comments showing
  const view = () => $("#forumView");
  const visible = () => { const v = view(); return v && !v.hidden && v.offsetParent !== null; };
  const YT = /(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^ ]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})[^\s]*/gi;
  const ytIds = text => { const ids = []; for (const m of (text || "").matchAll(YT)) if (!ids.includes(m[1])) ids.push(m[1]); return ids; };

  const posts = (r = R()) => r.list("fp:").filter(p => !p.deleted).sort((a, b) => a.ts - b.ts);
  const comments = (r, id) => r.list("fc:").filter(c => c.post === id && !c.deleted).sort((a, b) => a.ts - b.ts);
  const hearts = (r, id) => r.list("fh:" + id + ".").filter(h => h.on);
  const seenKey = r => "sl.forum.seen." + r.id;
  function unread(r){
    const seen = +(localStorage.getItem(seenKey(r)) || 0);
    return r.list("fp:").some(p => !p.deleted && p.author !== Me.name && p.ts > seen) || r.list("fc:").some(c => !c.deleted && c.author !== Me.name && c.ts > seen);
  }
  function markSeen(r){ localStorage.setItem(seenKey(r), String(Date.now() / 1000)); dot(); }
  function dot(){
    const r = R(); const on = !!r && !isVault(r) && unread(r) && !visible();
    for (const b of document.querySelectorAll('[data-side="forum"],[data-view="forum"]')) b.classList.toggle("has-new", on);
  }
  const ago = t => {
    const s = Date.now() / 1000 - t;
    if (s < 60) return "just now"; if (s < 3600) return Math.floor(s / 60) + "m"; if (s < 86400) return Math.floor(s / 3600) + "h";
    if (s < 7 * 86400) return Math.floor(s / 86400) + "d";
    return new Date(t * 1000).toLocaleDateString([], {month: "short", day: "numeric", ...(new Date(t * 1000).getFullYear() !== new Date().getFullYear() ? {year: "numeric"} : {})});
  };
  const fullTime = t => new Date(t * 1000).toLocaleString([], {weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit"});

  /* ---- writing */
  async function submit(box){
    const r = R(), text = box.value.trim();
    if (posting || (!text && !pending.length && !pendingGif)) return;
    if (mode === "status" && !text) return toast("Write your status first.");
    posting = true; draw();
    try {
      const atts = [];
      for (let i = 0; i < pending.length; i++){
        const f = pending[i];
        showProgress(`Adding ${i + 1} of ${pending.length}: ${f.name}`, 0);
        const meta = await Sync.upload(r, f, p => showProgress(`Adding ${i + 1} of ${pending.length}: ${f.name}`, p), {from: "forum"});
        atts.push(meta.id);
      }
      showProgress("", -1);
      const id = randHex(10);
      await Sync.put(r, "fp:" + id, {id, author: Me.name, pid: Me.pid, kind: mode, text: text.slice(0, mode === "status" ? 200 : 20000), attachments: atts, ...(pendingGif && mode === "post" ? {gif: pendingGif} : {}), ts: Date.now() / 1000});
      if (mode === "status"){ // a status update is also your status at the top
        Me.status = {emoji: Me.status?.emoji || "", text: text.slice(0, 80)}; await Me.save(); await Me.publishAll(); renderMeBtn();
      }
      box.value = ""; pending = []; pendingGif = null; mode = "post"; localStorage.removeItem("sl.forum.draft." + r.id);
      markSeen(r);
    } catch (e){ showProgress("", -1); toast(e.message || "Couldn't post that.", 6000); }
    posting = false; draw();
  }
  function composer(){
    const r = R();
    const box = el("textarea", {class: "fo-box", rows: mode === "status" ? 1 : 3, maxlength: mode === "status" ? 200 : 20000,
      placeholder: mode === "status" ? "What are you up to? (this also becomes your status)" : `Share something with ${r.title}…`,
      oninput: e => { localStorage.setItem("sl.forum.draft." + r.id, e.target.value); },
      onkeydown: e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey || mode === "status")){ e.preventDefault(); submit(box); } }});
    box.value = localStorage.getItem("sl.forum.draft." + r.id) || "";
    const pick = el("input", {type: "file", multiple: true, accept: "image/*,video/*", style: "display:none", onchange: e => { pending.push(...e.target.files); draw(); }});
    box.addEventListener("paste", e => { const fs = clipFiles(e.clipboardData); if (fs.length){ e.preventDefault(); addFiles(fs); } });
    const comp = el("div", {class: "fo-compose glass"},
      el("div", {class: "fo-modes"},
        el("button", {class: "fo-mode" + (mode === "post" ? " on" : ""), onclick: () => { mode = "post"; draw(); }}, "Post"),
        el("button", {class: "fo-mode" + (mode === "status" ? " on" : ""), onclick: () => { mode = "status"; pending = []; draw(); }}, "Status update")),
      box,
      pending.length ? el("div", {class: "fo-pending"}, ...pending.map((f, i) => el("span", {class: "fo-chip"}, /^video/.test(f.type) ? "🎞 " : "🖼 ", f.name,
        el("button", {class: "btn icon", "aria-label": "Remove " + f.name, onclick: () => { pending.splice(i, 1); draw(); }}, "✕")))) : null,
      pendingGif && mode === "post" ? el("div", {class: "fo-pending"}, el("span", {class: "fo-chip"}, "GIF ", pendingGif.title || "",
        el("button", {class: "btn icon", "aria-label": "Remove the GIF", onclick: () => { pendingGif = null; draw(); }}, "✕"))) : null,
      el("div", {class: "fo-row"},
        mode === "post" ? el("button", {class: "btn", title: "Add pictures or videos", onclick: () => pick.click()}, icon("image"), "Photo / video") : null,
        mode === "post" && typeof Gifs !== "undefined" ? Gifs.button(g => { pendingGif = g; draw(); }) : null,
        mode === "post" ? el("small", {class: "note"}, "Paste a YouTube link to show the video.") : el("small", {class: "note"}, "Short and sweet: one line."),
        el("span", {style: "flex:1"}),
        el("button", {class: "btn primary", disabled: posting, onclick: () => submit(liveBox() || box)}, posting ? "Posting…" : mode === "status" ? "Update status" : "Post")),
      pick);
    // pictures dragged onto the post box come along with the post
    comp.addEventListener("dragover", e => { if ([...(e.dataTransfer?.types || [])].includes("Files")){ e.preventDefault(); e.dataTransfer.dropEffect = "copy"; comp.classList.add("drop"); } });
    comp.addEventListener("dragleave", e => { if (!comp.contains(e.relatedTarget)) comp.classList.remove("drop"); });
    comp.addEventListener("drop", e => {
      comp.classList.remove("drop");
      const all = [...(e.dataTransfer?.files || [])]; if (!all.length) return;
      e.preventDefault(); e.stopPropagation();
      const fs = all.filter(f => /^(image|video)\//.test(f.type));
      if (!fs.length) return toast("Only pictures and videos can go in a post.");
      addFiles(fs);
    });
    return comp;
  }
  const liveBox = () => view()?.querySelector(".fo-compose .fo-box");
  // pictures from the clipboard: files, or (from some programs) items that only become files when asked
  function clipFiles(dt){
    if (!dt) return [];
    let fs = [...(dt.files || [])];
    if (!fs.length) fs = [...(dt.items || [])].filter(i => i.kind === "file").map(i => i.getAsFile()).filter(Boolean);
    return fs.filter(f => /^(image|video)\//.test(f.type)).map((f, i) => f.name && f.name !== "image.png" ? f : new File([f], `pasted-${Date.now()}${i ? "-" + i : ""}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, {type: f.type}));
  }
  function addFiles(fs){
    if (mode === "status"){ mode = "post"; }
    pending.push(...fs); draw();
    toast(fs.length === 1 ? "Added to your post." : `${fs.length} added to your post.`);
  }

  /* ---- reading */
  function media(r, p){
    const files = (p.attachments || []).map(id => r.get("f:" + id)).filter(Boolean);
    const pics = files.filter(isImg), vids = files.filter(f => /^video\//.test(f.type)), other = files.filter(f => !isImg(f) && !/^video\//.test(f.type));
    const out = [];
    if (pics.length) out.push(el("div", {class: "fo-pics n" + Math.min(pics.length, 4)}, ...pics.slice(0, 4).map((f, i) => {
      const im = fileImg(r, f.id, {alt: f.name, onclick: () => openLightbox(f.id)}, {thumb: 900, lazy: true});
      return i === 3 && pics.length > 4 ? el("div", {class: "fo-more", onclick: () => openLightbox(pics[3].id)}, im, el("b", {}, "+" + (pics.length - 4))) : im;
    })));
    for (const f of vids){
      const v = el("video", {controls: true, playsinline: true, preload: "metadata", class: "fo-vid"});
      let tries = 0; const load = () => Sync.fileURL(r, f.id).then(u => { v.src = u; }).catch(() => { if (++tries < 40) setTimeout(load, 3000); });
      if ((f.size || 0) > 12 * 1048576){
        const ph = el("button", {class: "vid-wait fo-vidwait"}, el("span", {class: "vid-play"}, "▶"), el("span", {}, f.name), el("small", {}, fmtSize(f.size)));
        ph.onclick = () => { ph.replaceWith(v); v.autoplay = true; load(); };
        out.push(ph);
      } else { whenSeen(v, load); out.push(v); }
    }
    for (const f of other) out.push(fileChip(r, f));
    if (p.gif && typeof Gifs !== "undefined"){ const g = Gifs.node(p.gif, {mine: p.author === Me.name}); if (g) out.push(g); }
    for (const id of ytIds(p.text)) out.push(ytCard(id));
    return out;
  }
  // a YouTube video: its picture until it's clicked, so nothing loads from YouTube until then
  function ytCard(id){
    const box = el("div", {class: "fo-yt"});
    // no pop-ups from inside the player (they'd open in an Edge window); the link below opens your own browser
    const show = () => box.replaceChildren(el("iframe", {src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`, allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin", title: "YouTube video",
      sandbox: "allow-scripts allow-same-origin allow-presentation"}));
    const wrap = el("div", {class: "fo-ytwrap"}, box, el("a", {class: "fo-ytlink", href: `https://www.youtube.com/watch?v=${id}`}, "Open on YouTube ↗"));
    box.append(el("button", {class: "fo-ytbtn", "aria-label": "Play the YouTube video", onclick: show},
      el("img", {src: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, alt: "", loading: "lazy"}), el("span", {class: "vid-play"}, "▶")));
    return wrap;
  }
  const textOf = p => { const t = (p.text || "").trim(); return t.replace(YT, "").trim() ? t : ""; }; // just a YouTube link: the video says it all
  function postNode(r, p){
    const prof = profileByName(r, p.author) || {name: p.author}, mine = p.author === Me.name;
    const hs = hearts(r, p.id), iHeart = hs.some(h => h.author === Me.name), cs = comments(r, p.id), isOpen = open.has(p.id);
    const head = el("div", {class: "fo-head"}, avatarEl(prof, {size: "sm", card: true}),
      el("div", {class: "fo-who"}, cardName(prof),
        p.kind === "status" ? el("span", {class: "fo-kind"}, "updated their status") : null,
        el("small", {title: fullTime(p.ts)}, ago(p.ts))),
      mine || Server.isMod() ? el("button", {class: "btn icon", title: mine ? "Delete this post" : "Remove this post (moderators and admins)", "aria-label": "Delete this post", onclick: async () => {
        if (!await ask(mine ? "Delete this post? Its comments go too." : `Remove ${p.author}'s post for everyone? Its comments go too.`, mine ? "Delete" : "Remove", "Keep it", mine ? "Delete post" : "Remove post")) return;
        await Sync.put(r, "fp:" + p.id, {...p, deleted: true, text: "", attachments: [], gif: null, ...(mine ? {} : {removedBy: Me.name})}); draw(); }}, icon("trash")) : null);
    const txt = textOf(p);
    const body = p.kind === "status"
      ? el("p", {class: "fo-status"}, "“", txt, "”")
      : txt ? el("div", {class: "fo-text"}, linkify(txt)) : null;
    const actions = el("div", {class: "fo-acts"},
      el("button", {class: "fo-act" + (iHeart ? " on" : ""), title: hs.length ? hs.map(h => h.author).join(", ") : "Heart", onclick: async () => {
        await Sync.put(r, "fh:" + p.id + "." + Me.pid, {author: Me.name, on: !iHeart, ts: Date.now() / 1000}); draw(); }}, iHeart ? "♥" : "♡", hs.length ? " " + hs.length : ""),
      el("button", {class: "fo-act", onclick: () => { isOpen ? open.delete(p.id) : open.add(p.id); draw(); }}, "💬", cs.length ? ` ${cs.length}` : " Comment"));
    const thread = isOpen ? el("div", {class: "fo-thread"},
      ...cs.map(c => { const cp = profileByName(r, c.author) || {name: c.author};
        return el("div", {class: "fo-com"}, avatarEl(cp, {size: "sm", card: true}),
          el("div", {}, cardName(cp), el("small", {title: fullTime(c.ts)}, " · " + ago(c.ts)), el("div", {}, linkify(c.text)), ...media(r, c)),
          c.author === Me.name || Server.isMod() ? el("button", {class: "btn icon", "aria-label": "Delete comment", title: c.author === Me.name ? "Delete comment" : "Remove this comment (moderators and admins)", onclick: async () => {
            if (c.author !== Me.name && !await ask(`Remove ${c.author}'s comment for everyone?`, "Remove", "Keep it", "Remove comment")) return;
            await Sync.put(r, "fc:" + c.id, {...c, deleted: true, text: "", attachments: [], gif: null, ...(c.author === Me.name ? {} : {removedBy: Me.name})}); draw(); }}, "✕") : null); }),
      (() => { const inp = el("input", {class: "field", placeholder: "Write a comment… (or paste a picture)", maxlength: 4000,
          onkeydown: async e => { if (e.key !== "Enter" || !inp.value.trim()) return; e.preventDefault();
            const id = randHex(10); await Sync.put(r, "fc:" + id, {id, post: p.id, author: Me.name, text: inp.value.trim(), ts: Date.now() / 1000}); inp.value = ""; draw(); setTimeout(() => view().querySelector(`[data-post="${p.id}"] .fo-thread input`)?.focus(), 30); }});
        // a picture pasted or dropped on the comment box goes out as a comment right away, with any words typed
        const withPics = async fs => {
          if (!fs.length) return;
          const atts = [];
          try {
            for (let i = 0; i < fs.length; i++){ showProgress(`Adding ${i + 1} of ${fs.length}`, 0); atts.push((await Sync.upload(r, fs[i], x => showProgress(`Adding ${i + 1} of ${fs.length}`, x), {from: "forum"})).id); }
            showProgress("", -1);
            const id = randHex(10); await Sync.put(r, "fc:" + id, {id, post: p.id, author: Me.name, text: inp.value.trim(), attachments: atts, ts: Date.now() / 1000}); inp.value = ""; draw();
          } catch (e){ showProgress("", -1); toast(e.message || "Couldn't add that.", 6000); }
        };
        inp.addEventListener("paste", e => { const fs = clipFiles(e.clipboardData); if (fs.length){ e.preventDefault(); withPics(fs); } });
        inp.addEventListener("dragover", e => { if ([...(e.dataTransfer?.types || [])].includes("Files")){ e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
        inp.addEventListener("drop", e => { const all = [...(e.dataTransfer?.files || [])]; if (!all.length) return; e.preventDefault(); e.stopPropagation(); const fs = all.filter(f => /^(image|video)\//.test(f.type)); fs.length ? withPics(fs) : toast("Only pictures and videos can go in a comment."); });
        const gifBtn = typeof Gifs !== "undefined" ? Gifs.button(async g => {
          const id = randHex(10);
          try { await Sync.put(r, "fc:" + id, {id, post: p.id, author: Me.name, text: inp.value.trim(), gif: g, attachments: [], ts: Date.now() / 1000}); inp.value = ""; draw(); }
          catch (e){ toast(e.message || "Couldn't add that.", 6000); }
        }) : null;
        return gifBtn ? el("div", {class: "fo-crow"}, inp, gifBtn) : inp; })()) : null;
    return el("article", {class: "fo-post glass" + (p.kind === "status" ? " status" : ""), "data-post": p.id}, head, body, ...(p.kind === "status" ? [] : media(r, p)), actions, thread);
  }

  function draw(){
    const v = view(); if (!v) return;
    const r = R(); if (!r) return;
    if (!visible()){ dot(); return; }
    const keep = v.querySelector(".fo-feed")?.scrollTop;
    const focused = document.activeElement && v.contains(document.activeElement) && document.activeElement.classList.contains("fo-box");
    const all = posts(r), list = newest ? all.slice().reverse() : all;
    const page = newest ? list.slice(0, shown) : list.slice(Math.max(0, list.length - shown));
    const more = list.length > page.length ? el("button", {class: "btn fo-older", onclick: () => { shown += 25; draw(); }}, `Show ${newest ? "older" : "earlier"} posts (${list.length - page.length})`) : null;
    const feed = el("div", {class: "fo-feed"},
      el("div", {class: "fo-top"}, el("b", {}, "Forum"), el("span", {class: "note"}, ` · everyone in ${r.title}`), el("span", {style: "flex:1"}),
        el("button", {class: "btn", title: "Change the order", onclick: () => { newest = !newest; localStorage.setItem("sl.forum.order", newest ? "new" : "old"); shown = 25; draw(); }}, newest ? "Newest first ↓" : "Oldest first ↓")),
      composer(),
      newest ? null : more,
      ...page.map(p => postNode(r, p)),
      newest ? more : null,
      all.length ? null : el("p", {class: "note fo-empty"}, "Nothing here yet. Post the first thing!"));
    // while you're typing a post, leave the box itself alone and redraw around it: making a new box
    // and focusing it would bring a phone's keyboard back up after you'd put it away
    const oldFeed = v.querySelector(".fo-feed"), oldComp = oldFeed && oldFeed.querySelector(".fo-compose");
    if (focused && oldComp && !posting){
      const parts = [...feed.children], at = parts.findIndex(x => x.classList.contains("fo-compose"));
      for (const c of [...oldFeed.children]) if (c !== oldComp) c.remove();
      oldComp.before(...parts.slice(0, at)); oldComp.after(...parts.slice(at + 1));
      // the box stays (and keeps its focus); everything around it in the composer is new
      // (pictures just pasted, the Post button), so swap those in
      const oldBox = oldComp.querySelector(".fo-box"), kids = [...parts[at].children], bi = kids.findIndex(x => x.classList.contains("fo-box"));
      if (oldBox && bi >= 0){ for (const c of [...oldComp.children]) if (c !== oldBox) c.remove(); oldBox.before(...kids.slice(0, bi)); oldBox.after(...kids.slice(bi + 1)); }
      if (keep) oldFeed.scrollTop = keep;
    } else {
      v.replaceChildren(feed);
      if (keep) feed.scrollTop = keep;
    }
    markSeen(r);
  }
  // something changed in the room: redraw if it's a forum record
  function changed(room, k, d, local){
    if (!/^f[pch]:/.test(k) && !(k.startsWith("f:") && d?.from === "forum")) return;
    if (room !== R()){ return; }
    if (visible()){
      // don't yank the page from under someone typing a comment
      const a = document.activeElement;
      if (!local && a && view().contains(a) && a.tagName === "INPUT"){ clearTimeout(changed.t); changed.t = setTimeout(() => { if (!view().contains(document.activeElement) || document.activeElement.tagName !== "INPUT") draw(); }, 4000); return; }
      draw();
    } else dot();
    if (!local && k.startsWith("fp:") && d && !d.deleted && d.author !== Me.name && Math.abs(Date.now() / 1000 - (d.ts || 0)) < 600 && !visible())
      toast(`${d.author} posted in the Forum${d.kind === "status" ? ": “" + (d.text || "").slice(0, 60) + "”" : "."}`, 5000);
  }
  return {render: draw, changed, dot, hidden(){ dot(); }};
})();
