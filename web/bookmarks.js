"use strict";
/* Bookmarks: messages you want to find again. Yours alone: kept on this device and in your
   private diary room (when you have one), so they follow you to your other devices. */
const Bookmarks = (() => {
  let map = (() => { try { return JSON.parse(localStorage.getItem("sl.bookmarks") || "{}"); } catch { return {}; } })();
  const keyOf = (room, m) => hashKey("bm|" + room.id + "|" + m.uid);
  function merge(){
    const v = Vault.room; if (!v) return;
    for (const b of v.list("bk:")) if (b.k && (!map[b.k] || (b.at || 0) > (map[b.k].at || 0))) map[b.k] = b;
  }
  function save(b){
    map[b.k] = b;
    try { localStorage.setItem("sl.bookmarks", JSON.stringify(map)); } catch {}
    if (Vault.room) Sync.put(Vault.room, "bk:" + b.k, b).catch(() => {});
  }
  function has(room, m){ merge(); const b = map[keyOf(room, m)]; return !!(b && !b.off); }
  function toggle(room, m){
    const k = keyOf(room, m), on = !has(room, m);
    save(on ? {k, room: room.id, roomName: room.title, uid: m.uid, author: m.author, ts: m.ts, text: (m.text || "").slice(0, 600),
      files: (m.attachments || []).length, at: Date.now() / 1000} : {...map[k], off: true, at: Date.now() / 1000});
    toast(on ? "Bookmarked. Find it again under Bookmarks in the › menu at the top." : "Bookmark removed.");
    if ($("#bmDrawer")) openList();
  }
  function list(){ merge(); return Object.values(map).filter(b => !b.off).sort((a, b) => b.at - a.at); }
  async function jump(b){
    const room = Rooms.list.find(r => r.id === b.room);
    if (!room) return toast("You're not in that room on this device.");
    if (room !== R()) selectRoom(room);
    if (innerWidth < 900) setView("chat");
    $("#bmDrawer")?.remove();
    for (let i = 0; i < 20; i++){ // the chat may still be drawing, or need to load further back
      const node = document.querySelector(`.msg[data-uid="${CSS.escape(b.uid)}"]`);
      if (node){ node.scrollIntoView({block: "center", behavior: "smooth"}); node.classList.add("flash"); setTimeout(() => node.classList.remove("flash"), 2200); return; }
      if (i === 3 && !S.showAll.has(room.id)){ S.showAll.add(room.id); renderMessages(); } // older than the last 250: show them all
      await new Promise(r => setTimeout(r, 150));
    }
    toast("Couldn't find that message in the chat any more (it may have been deleted).");
  }
  function openList(){
    $("#bmDrawer")?.remove();
    const items = list();
    const d = el("aside", {class: "drawer glass", id: "bmDrawer", "aria-label": "Bookmarks"},
      el("header", {style: "display:flex;align-items:center;gap:8px;padding:16px 16px 10px 22px"},
        el("h2", {style: "font-family:var(--f-display);font-weight:400;letter-spacing:.07em;margin:0 auto 0 0;font-size:25px;color:var(--white)"}, "Bookmarks"),
        el("button", {class: "btn icon", "aria-label": "Close", onclick: () => d.remove()}, icon("x"))),
      el("div", {class: "body", style: "overflow-y:auto;padding:4px 18px 22px;flex:1"},
        items.length ? el("div", {class: "bm-list"}, ...items.map(b => el("div", {class: "bm-item"},
          el("button", {class: "bm-go", onclick: () => jump(b)},
            el("small", {}, `${b.author} · ${b.roomName} · ${new Date(b.ts * 1000).toLocaleString([], {dateStyle: "medium", timeStyle: "short"})}`),
            el("span", {}, b.text || (b.files ? `📎 ${b.files} ${b.files === 1 ? "file" : "files"}` : "(no text)"))),
          el("button", {class: "btn icon", title: "Remove bookmark", "aria-label": "Remove bookmark", onclick: () => { save({...b, off: true, at: Date.now() / 1000}); openList(); }}, icon("x")))))
          : el("p", {class: "muted"}, "No bookmarks yet. Hover over a message (or tap it on the phone) and press the bookmark to keep it here."),
        !Vault.room && items.length ? el("p", {class: "note"}, "These are on this device only until you start your journal; then they follow you to your other devices.") : null));
    document.body.append(d);
  }
  return {has, toggle, openList, init(){ $("#bmBtn").onclick = openList; }};
})();
