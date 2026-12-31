"use strict";
/* The top bar, kept calm: the room you're in (press it for the others) and one › button that opens
   everything else, with names beside the icons. Whatever is in use right now (music playing, a voice
   channel you're in, a call ringing) comes out of the menu and stays in the bar until it's done. */
const TopBar = (() => {
  const menus = [
    {btn: $("#roomPick"), box: $("#roomMenu"), side: "left"},
    {btn: $("#moreBtn"), box: $("#moreMenu"), side: "right"},
  ];
  let open = null;

  function place(){
    if (!open) return;
    const b = open.btn.getBoundingClientRect(), bar = $("header.bar").getBoundingClientRect(), s = open.box.style;
    const top = bar.bottom + 8;
    s.top = top + "px"; s.maxHeight = Math.max(120, innerHeight - top - 10) + "px";
    if (open.side === "left"){ s.left = Math.max(10, Math.min(b.left, innerWidth - open.box.offsetWidth - 10)) + "px"; s.right = "auto"; }
    else { s.right = Math.max(10, innerWidth - b.right) + "px"; s.left = "auto"; }
  }
  function close(){
    if (!open) return;
    open.box.hidden = true; open.btn.setAttribute("aria-expanded", "false"); open = null;
  }
  function show(m){
    const again = open === m; close(); if (again) return;
    open = m; if (m === menus[0]){ $("#roomFind").value = ""; drawRooms(); }
    m.box.hidden = false; m.btn.setAttribute("aria-expanded", "true"); m.box.scrollTop = 0; place();
  }
  for (const m of menus){
    m.btn.addEventListener("click", () => show(m));
    // picking something closes the menu (typing in the search box doesn't)
    m.box.addEventListener("click", e => { if (e.target.closest("button")) close(); });
  }
  document.addEventListener("pointerdown", e => { if (open && !open.box.contains(e.target) && !open.btn.contains(e.target)) close(); }, true);
  addEventListener("keydown", e => { if (e.key === "Escape" && open){ const b = open.btn; e.preventDefault(); e.stopImmediatePropagation(); close(); b.focus(); } }, true);
  addEventListener("resize", place); // a phone's keyboard opening for the search box is a resize too

  /* ---- buttons in use live in the bar; each goes back to its own place in the menu */
  const live = $("#liveBtns"), btns = [...$("#moreMenu").querySelectorAll("button")];
  const home = new Map(btns.map((b, i) => [b, {parent: b.parentNode, i}]));
  function sort(b){
    const busy = !b.hidden && (b.classList.contains("on") || b.classList.contains("ringing"));
    const to = busy ? live : home.get(b).parent;
    if (b.parentNode === to) return;
    const i = home.get(b).i;
    to.insertBefore(b, [...to.children].find(x => home.has(x) && home.get(x).i > i) || null);
  }
  const watch = new MutationObserver(list => { for (const m of list) sort(m.target); });
  for (const b of btns){ watch.observe(b, {attributes: true, attributeFilter: ["class", "hidden"]}); sort(b); }

  $("#updBtn").addEventListener("click", async e => { const b = e.currentTarget; b.classList.add("busy"); try { await Server.checkUpdate(true); } finally { b.classList.remove("busy"); } });

  /* ---- rooms */
  function badge(n){ return n ? el("span", {class: "badge"}, n > 9 ? "9+" : String(n)) : null; }
  function drawRooms(){
    const all = visibleRooms(), find = $("#roomFind"), q = find.value.trim().toLowerCase();
    find.hidden = all.length < 9;
    const list = all.filter(r => !q || r.title.toLowerCase().includes(q));
    $("#roomList").replaceChildren(...list.map(r => el("button", {class: "more-row" + (r === R() ? " here" : ""), "aria-current": r === R() ? "true" : "false", title: r.title, onclick: () => selectRoom(r)},
      el("span", {class: "lb"}, r.title), r === R() ? null : badge(unreadCount(r)))),
      ...(list.length ? [] : [el("p", {class: "note"}, "No room by that name.")]));
  }
  $("#roomFind").addEventListener("input", drawRooms);
  $("#roomFind").addEventListener("keydown", e => { if (e.key === "Enter"){ const f = $("#roomList button"); if (f) f.click(); } });

  /* the button says where you are; rooms with something new show beside it on wide windows (up to
     two), and as a number on the button on phones */
  function rooms(){
    const all = visibleRooms(), news = all.filter(r => r !== R() && (unreadCount(r) || glowRooms.has(r.id)));
    const n = news.reduce((t, r) => t + unreadCount(r), 0);
    $("#roomPick").classList.toggle("glowing", news.some(r => glowRooms.has(r.id)));
    $("#roomPickName").textContent = R() ? R().title : "Rooms";
    const b = $("#roomPickN"); b.hidden = !n; b.textContent = n > 9 ? "9+" : String(n);
    $("#roomTabs").replaceChildren(...news.slice(0, 2).map(r => el("button", {class: "btn roomtab" + (glowRooms.has(r.id) ? " glowing" : ""), title: r.title, onclick: () => selectRoom(r)}, el("span", {class: "nm"}, r.title), badge(unreadCount(r)))),
      ...(news.length > 2 ? [el("button", {class: "btn roomtab", title: "More rooms with something new", onclick: () => $("#roomPick").click()}, `+${news.length - 2}`)] : []));
    if (open === menus[0]) drawRooms();
  }
  return {rooms, close};
})();
