"use strict";
/* Journals: a LiveJournal-style friends page. Every diary entry someone has shared with a room
   you're in, newest first, written out in full, with comments and hearts. Entries are private
   unless their writer shares them; the diary's "Who can read this" picks the rooms.
   Records (in the room the entry was shared with):
     ds:<id> the shared copy of a diary entry · jc:<id> a comment (entry = its id) · jh:<entry>.<pid> a heart */
const Journal = (() => {
  let on = false, shown = 15, who = "";
  const open = new Set();
  const view = () => $("#journalView");
  const visible = () => on && S.side === "diary" && view() && !view().hidden && view().offsetParent !== null;
  const rooms = () => Rooms.list.filter(r => !isVault(r) && r.key);
  function entries(){
    const out = [];
    for (const r of rooms()) for (const e of docItems(r, "ds:")) if (!e.deleted && (e.html || e.title)) out.push({...e, room: r});
    return out.sort((a, b) => (b.date || b.updated || 0) - (a.date || a.updated || 0));
  }
  const comments = (r, id) => r.list("jc:").filter(c => c.entry === id && !c.deleted).sort((a, b) => a.ts - b.ts);
  const hearts = (r, id) => r.list("jh:" + id + ".").filter(h => h.on);
  const seen = () => +(localStorage.getItem("sl.journal.seen") || 0);
  function unread(){
    const t = seen();
    return entries().some(e => e.author !== Me.name && (e.updated || e.date || 0) > t);
  }
  function dot(){ $("#journalBtn")?.classList.toggle("has-new", !on && unread()); }
  const longDate = t => new Date(t * 1000).toLocaleString([], {weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"});

  /* who can read one of my entries: none of the rooms (private), or some of them */
  async function privacy(id){
    const v = Vault.room; if (!v) return;
    if (S.dirty && S.page?.id === id){ clearTimeout(markDirty.t); await savePage(); }
    const e = v.get("dy:" + id); if (!e) return;
    const rs = rooms();
    modal(`Who can read “${e.title || "this entry"}”?`, body => {
      const picks = new Map(rs.map(r => [r.id, !!(e.shared && e.shared[r.id])]));
      const draw = () => body.replaceChildren(
        el("label", {class: "jr-pick"}, el("input", {type: "radio", name: "jp", checked: ![...picks.values()].some(Boolean), onchange: () => { for (const k of picks.keys()) picks.set(k, false); draw(); }}),
          el("span", {}, el("b", {}, "Only me"), el("small", {}, "Private. Stays on your own devices."))),
        ...rs.map(r => el("label", {class: "jr-pick"}, el("input", {type: "checkbox", checked: picks.get(r.id), onchange: ev => { picks.set(r.id, ev.target.checked); draw(); }}),
          el("span", {}, el("b", {}, othersIn(r).map(p => p.name).join(" & ") || r.title), el("small", {}, "Everyone in " + r.title)))),
        el("p", {class: "note"}, "Shared entries show in their Journals. Edits you make carry over. Making it private again takes their copy away."),
        el("div", {class: "setrow"}, el("button", {class: "btn", onclick: closeModal}, "Cancel"),
          el("button", {class: "btn primary", onclick: async ev => {
            const done = busy(ev.currentTarget, "Saving…");
            try {
              const cur = v.get("dy:" + id) || e, shared = {...(cur.shared || {})};
              for (const r of rs){
                const want = picks.get(r.id), had = !!shared[r.id];
                if (want && !had){ shared[r.id] = true; await putShareCopy(r, id, cur); }
                if (!want && had){ delete shared[r.id]; await Sync.put(r, "ds:" + id, {author: Me.name, deleted: true}); }
              }
              await Sync.put(v, "dy:" + id, {...cur, shared}, {base: null});
              closeModal(); renderShareBtn(); renderTree(); draw2();
              const n = Object.keys(shared).length;
              toast(n ? "Shared. It shows in their Journals." : "Private now.");
            } catch (x){ toast(x.message); done(); }
          }}, "Save")));
      draw();
    });
  }
  const sharedLabel = e => {
    const ids = Object.keys(e.shared || {}).filter(k => e.shared[k]);
    if (!ids.length) return "Private";
    return "Shared with " + ids.map(id => { const r = Rooms.list.find(x => x.id === id); return r ? (othersIn(r).map(p => p.name).join(" & ") || r.title) : null; }).filter(Boolean).join(", ");
  };

  function card(e){
    const r = e.room, prof = profileByName(r, e.author) || {name: e.author}, mine = e.author === Me.name;
    const hs = hearts(r, e.id), iHeart = hs.some(h => h.author === Me.name), cs = comments(r, e.id), isOpen = open.has(r.id + e.id);
    const body = el("div", {class: "jr-body"}); body.innerHTML = sanitize(e.html || ""); hydrateImages(body, r);
    for (const a of body.querySelectorAll("a[href]")) a.target = "_blank";
    const mineEntry = mine && Vault.room ? Vault.room.get("dy:" + e.id) : null;
    return el("article", {class: "jr-entry glass"},
      el("div", {class: "jr-head"}, avatarEl(prof, {size: "sm", card: true}),
        el("div", {class: "jr-who"}, cardName(prof), el("small", {}, longDate(e.date || e.updated || 0)), el("small", {class: "jr-where"}, (mine ? (mineEntry ? sharedLabel(mineEntry) : "in " + r.title) : "in " + r.title))),
        mine && mineEntry ? el("button", {class: "btn small", onclick: () => edit(e.id)}, "Edit") : null,
        mine && mineEntry ? el("button", {class: "btn small", onclick: () => privacy(e.id)}, "Who can read") : null),
      e.title ? el("h3", {class: "jr-title"}, e.title) : null,
      body,
      el("div", {class: "fo-acts"},
        el("button", {class: "fo-act" + (iHeart ? " on" : ""), title: hs.length ? hs.map(h => h.author).join(", ") : "Heart", onclick: async () => {
          await Sync.put(r, "jh:" + e.id + "." + Me.pid, {author: Me.name, on: !iHeart, ts: Date.now() / 1000}); draw2(); }}, iHeart ? "♥" : "♡", hs.length ? " " + hs.length : ""),
        el("button", {class: "fo-act", onclick: () => { isOpen ? open.delete(r.id + e.id) : open.add(r.id + e.id); draw2(); }}, "💬", cs.length ? ` ${cs.length} ${cs.length === 1 ? "comment" : "comments"}` : " Comment")),
      isOpen ? el("div", {class: "fo-thread"},
        ...cs.map(c => { const cp = profileByName(r, c.author) || {name: c.author};
          return el("div", {class: "fo-com"}, avatarEl(cp, {size: "sm", card: true}),
            el("div", {}, cardName(cp), el("small", {}, " · " + fmtDay(c.ts)), el("div", {}, linkify(c.text))),
            c.author === Me.name ? el("button", {class: "btn icon", "aria-label": "Delete comment", title: "Delete comment", onclick: async () => { await Sync.put(r, "jc:" + c.id, {...c, deleted: true, text: ""}); draw2(); }}, "✕") : null); }),
        (() => { const inp = el("input", {class: "field", placeholder: "Write a comment…", maxlength: 4000,
            onkeydown: async ev => { if (ev.key !== "Enter" || !inp.value.trim()) return; ev.preventDefault();
              const id = randHex(10); await Sync.put(r, "jc:" + id, {id, entry: e.id, author: Me.name, text: inp.value.trim(), ts: Date.now() / 1000}); inp.value = ""; draw2(); }});
          return inp; })()) : null);
  }
  function edit(id){
    on = false; show();
    const p = Vault.room && docItems(Vault.room, "dy:").find(x => x.id === id);
    if (p) loadPage(p, {room: Vault.room, pre: "dy:"});
  }
  function draw2(){
    const v = view(); if (!v || !visible()) { dot(); return; }
    const keep = v.querySelector(".jr-feed")?.scrollTop;
    const all = entries(), people = [...new Set(all.map(e => e.author))].sort();
    const list = who ? all.filter(e => e.author === who) : all;
    const page = list.slice(0, shown);
    const feed = el("div", {class: "jr-feed"},
      el("div", {class: "fo-top"},
        el("button", {class: "btn", onclick: () => { on = false; show(); }}, "‹ My journal"),
        el("b", {style: "margin-left:6px"}, "Journals"), el("span", {style: "flex:1"})),
      people.length > 1 ? el("div", {class: "jr-filter"},
        el("button", {class: "fo-mode" + (!who ? " on" : ""), onclick: () => { who = ""; shown = 15; draw2(); }}, "Everyone"),
        ...people.map(p => el("button", {class: "fo-mode" + (who === p ? " on" : ""), onclick: () => { who = p; shown = 15; draw2(); }}, p === Me.name ? "Mine" : p))) : null,
      ...page.map(card),
      list.length > page.length ? el("button", {class: "btn fo-older", onclick: () => { shown += 15; draw2(); }}, `Older entries (${list.length - page.length})`) : null,
      all.length ? null : el("p", {class: "note fo-empty"}, "No shared entries yet. In your journal, “Who can read this” shares an entry with a room; entries friends share with you show here."));
    v.replaceChildren(feed);
    if (keep) feed.scrollTop = keep;
    localStorage.setItem("sl.journal.seen", String(Date.now() / 1000)); dot();
  }
  function show(){
    const v = view(); if (!v) return;
    v.hidden = !on; $("#docWrap").hidden = on;
    if (on) draw2(); else { dot(); renderDocs(); }
  }
  function changed(room, k, d, local){
    if (!/^(ds|jc|jh):/.test(k) || isVault(room)) return;
    if (visible()){
      const a = document.activeElement;
      if (!local && a && view().contains(a) && a.tagName === "INPUT"){ clearTimeout(changed.t); changed.t = setTimeout(draw2, 4000); return; }
      draw2();
    } else dot();
    if (!local && k.startsWith("ds:") && d && !d.deleted && d.author !== Me.name && !visible() && Math.abs(Date.now() / 1000 - (d.updated || d.date || 0)) < 600)
      toast(`${d.author} shared a journal entry${d.title ? ": “" + d.title.slice(0, 50) + "”" : ""}.`, 5000);
  }
  return {toggle(){ on = !on; show(); }, show, get on(){ return on; }, leave(){ if (on){ on = false; const v = view(); if (v) v.hidden = true; } }, privacy, changed, dot, sharedLabel};
})();
