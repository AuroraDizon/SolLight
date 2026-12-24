"use strict";
/* The whiteboard: strokes, text and pictures, each one its own record so two people can draw at once. */
const Board = (() => {
  let room = null, built = false, wrap, canvas, ctx, hint;
  let tool = "pen", color = "#e8c07a", size = 4, paper = localStorage.getItem("sl.boardPaper") === "1";
  const view = {x: 0, y: 0, z: 1};
  let drawing = null, moving = null, panning = null, erasing = null, textBox = null;
  const pointers = new Map(); let pinch = null;
  const imgs = new Map(); const mine = [];

  const objs = () => { const out = []; if (!room) return out; for (const [k, v] of room.recs) if (k.startsWith("w:") && v.d && !v.d.deleted) out.push({id: k.slice(2), ...v.d}); return out.sort((a, b) => (a.z || 0) - (b.z || 0)); };
  const toWorld = (sx, sy) => ({x: (sx - view.x) / view.z, y: (sy - view.y) / view.z});
  const visible = () => built && !$("#boardView").hidden && $("#boardView").offsetParent !== null;

  function tb(t, title, inner){ return el("button", {"aria-pressed": tool === t, title, "data-tool": t, onclick: () => { tool = t; commitText(); toolbar(); canvas.style.cursor = cursorFor(); }}, inner); }
  function cursorFor(){ return {pen: "crosshair", marker: "crosshair", eraser: "cell", text: "text", move: "move", hand: "grab"}[tool]; }
  function toolbar(){
    const bar = $("#boardTools");
    bar.replaceChildren(
      tb("pen", "Pen", icon("pen")), tb("marker", "Highlighter", el("span", {style:"font-weight:700;opacity:.7"}, "H")),
      tb("text", "Text: click where it goes", icon("text")), tb("eraser", "Eraser: touch what to remove", icon("eraser")),
      tb("move", "Move things", icon("move")), tb("hand", "Pan around (or hold Space)", icon("hand")),
      el("span", {class:"sep"}),
      el("input", {type:"color", value: color, title:"Colour", oninput: e => color = e.target.value}),
      el("input", {type:"range", min:1, max:24, value: size, title:"Size", oninput: e => size = +e.target.value}),
      el("span", {class:"sep"}),
      el("button", {title:"Add a picture", onclick: () => pickImage(f => uploadAndPlace(f))}, icon("image")),
      el("button", {title:"Undo your last mark", onclick: undo}, icon("undo")),
      el("button", {title:"Fit everything in view", onclick: fit}, "⤢"),
      el("button", {title: paper ? "Dark board" : "Paper board", onclick: () => { paper = !paper; localStorage.setItem("sl.boardPaper", paper ? "1" : "0"); wrap.classList.toggle("paper-bg", paper); toolbar(); render(); }}, paper ? "◐" : "◑"),
      el("button", {title:"Clear the whole board", onclick: clearAll}, icon("trash")));
  }
  function build(){
    const v = $("#boardView");
    canvas = el("canvas"); hint = el("div", {class:"board-hint"}, "Paste or drop pictures here · scroll to zoom");
    wrap = el("div", {class:"board-wrap" + (paper ? " paper-bg" : ""), tabindex: 0}, canvas, hint);
    v.replaceChildren(el("div", {class:"board-tools", id:"boardTools"}), wrap);
    ctx = canvas.getContext("2d");
    toolbar(); canvas.style.cursor = cursorFor();
    canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", e => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * .0015)); }, {passive: false});
    wrap.addEventListener("dragover", e => e.preventDefault());
    wrap.addEventListener("drop", e => { e.preventDefault(); const r = canvas.getBoundingClientRect(); for (const f of e.dataTransfer.files) if (f.type.startsWith("image/")) uploadAndPlace(f, toWorld(e.clientX - r.left, e.clientY - r.top)); });
    new ResizeObserver(() => render()).observe(wrap);
    document.addEventListener("paste", e => {
      if (!visible() || e.target.closest?.("input,textarea,[contenteditable]")) return;
      const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith("image/"));
      const text = e.clipboardData?.getData("text/plain");
      if (files.length){ e.preventDefault(); files.forEach(f => uploadAndPlace(f)); }
      else if (text){ e.preventDefault(); const c = center(); put({kind: "text", x: c.x - 100, y: c.y, text: text.slice(0, 4000), color, fs: 18 + size * 2}); }
    });
    let spaceHeld = false, prevTool;
    addEventListener("keydown", e => { if (visible() && e.code === "Space" && !e.target.closest("input,textarea,[contenteditable]") && !spaceHeld){ spaceHeld = true; prevTool = tool; tool = "hand"; canvas.style.cursor = "grab"; e.preventDefault(); } });
    addEventListener("keyup", e => { if (e.code === "Space" && spaceHeld){ spaceHeld = false; tool = prevTool; canvas.style.cursor = cursorFor(); } });
    built = true;
  }
  const center = () => toWorld(canvas.clientWidth / 2, canvas.clientHeight / 2);
  function zoomAt(sx, sy, f){ const z = Math.min(6, Math.max(.15, view.z * f)); const w = toWorld(sx, sy); view.z = z; view.x = sx - w.x * z; view.y = sy - w.y * z; render(); }

  async function put(o, id = randHex(8)){
    o = {...o, z: o.z || Date.now(), author: Me.name};
    await Sync.put(room, "w:" + id, o);
    if (o.author === Me.name && !o.deleted && !mine.includes(id)) mine.push(id);
    render(); return id;
  }
  async function undo(){ while (mine.length){ const id = mine.pop(); const cur = room.get("w:" + id); if (cur && !cur.deleted){ await Sync.put(room, "w:" + id, {...cur, deleted: true}); render(); return; } } toast("Nothing of yours to undo here."); }
  async function clearAll(){ const all = objs(); if (!all.length) return; if (!await ask("Clear the whole board for everyone in the room?", "Clear it")) return; for (const o of all) await Sync.put(room, "w:" + o.id, {kind: o.kind, deleted: true}); render(); }
  async function uploadAndPlace(f, at){
    try {
      const meta = await Sync.upload(room, f);
      await addImage(meta, at);
    } catch (e){ toast(e.message); }
  }
  async function addImage(f, at){
    let w = 320, h = 240;
    try { const u = await Sync.thumbURL(room, f.id, 1200); const im = await loadImg(u); const k = Math.min(1, 420 / Math.max(im.width, im.height)); w = im.width * k; h = im.height * k; } catch {}
    const c = at || center();
    await put({kind: "img", file: f.id, x: c.x - w / 2, y: c.y - h / 2, w, h});
  }
  const loadImg = u => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
  function imgFor(id){
    let e = imgs.get(id);
    if (!e){ e = {img: null}; imgs.set(id, e); Sync.thumbURL(room, id, 1200).then(loadImg).then(i => { e.img = i; render(); }).catch(() => { imgs.delete(id); }); }
    return e.img;
  }

  /* ---- drawing */
  function pathOf(pts){
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
    if (pts.length === 2){ ctx.lineTo(pts[0] + .1, pts[1]); return; }
    for (let i = 2; i < pts.length - 2; i += 2){ const mx = (pts[i] + pts[i + 2]) / 2, my = (pts[i + 1] + pts[i + 3]) / 2; ctx.quadraticCurveTo(pts[i], pts[i + 1], mx, my); }
    ctx.lineTo(pts[pts.length - 2], pts[pts.length - 1]);
  }
  function textLines(o){ return String(o.text || "").split("\n"); }
  function textBox_(o){
    ctx.font = `${o.fs || 20}px "EB Garamond", Georgia, serif`;
    const lines = textLines(o), lh = (o.fs || 20) * 1.25;
    const w = Math.max(...lines.map(l => ctx.measureText(l).width), 10);
    return {x: o.x + (o.tx || 0), y: o.y + (o.ty || 0), w, h: lh * lines.length, lh};
  }
  function drawObj(o){
    ctx.save(); ctx.translate(o.tx || 0, o.ty || 0);
    if (o.kind === "path" && o.pts?.length){
      ctx.strokeStyle = o.color; ctx.lineWidth = o.w; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.globalAlpha = o.alpha || 1;
      pathOf(o.pts); ctx.stroke();
    } else if (o.kind === "text"){
      ctx.translate(-(o.tx || 0), -(o.ty || 0));
      const b = textBox_(o); ctx.fillStyle = o.color; ctx.textBaseline = "top";
      textLines(o).forEach((l, i) => ctx.fillText(l, b.x, b.y + i * b.lh));
    } else if (o.kind === "img"){
      const im = imgFor(o.file);
      if (im) ctx.drawImage(im, o.x, o.y, o.w, o.h);
      else { ctx.fillStyle = "rgba(255,255,255,.06)"; ctx.fillRect(o.x, o.y, o.w, o.h); ctx.strokeStyle = "rgba(255,255,255,.25)"; ctx.strokeRect(o.x, o.y, o.w, o.h); }
    }
    ctx.restore();
  }
  function render(){
    if (!visible() || !room) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), W = wrap.clientWidth, H = wrap.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)){ canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    // dot grid
    const step = 40 * view.z; if (step > 12){ ctx.fillStyle = paper ? "rgba(90,60,30,.18)" : "rgba(255,255,255,.07)";
      for (let x = view.x % step; x < W; x += step) for (let y = view.y % step; y < H; y += step) ctx.fillRect(x - 1, y - 1, 2, 2); }
    ctx.setTransform(dpr * view.z, 0, 0, dpr * view.z, dpr * view.x, dpr * view.y);
    for (const o of objs()){
      if (moving && moving.id === o.id) drawObj({...o, tx: (o.tx || 0) + moving.dx, ty: (o.ty || 0) + moving.dy});
      else drawObj(o);
    }
    if (drawing) drawObj(drawing);
    hint.hidden = objs().length > 0;
  }
  function hit(p){
    const list = objs();
    for (let i = list.length - 1; i >= 0; i--){
      const o = list[i], tx = o.tx || 0, ty = o.ty || 0, tol = 8 / view.z;
      if (o.kind === "img" && p.x >= o.x + tx && p.x <= o.x + tx + o.w && p.y >= o.y + ty && p.y <= o.y + ty + o.h) return o;
      if (o.kind === "text"){ const b = textBox_(o); if (p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol) return o; }
      if (o.kind === "path"){
        const pts = o.pts, r = o.w / 2 + tol;
        for (let j = 0; j < pts.length - 2; j += 2){
          const ax = pts[j] + tx, ay = pts[j + 1] + ty, bx = pts[j + 2] + tx, by = pts[j + 3] + ty;
          const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / L));
          if (Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy) <= r) return o;
        }
        if (pts.length === 2 && Math.hypot(p.x - pts[0] - tx, p.y - pts[1] - ty) <= r) return o;
      }
    }
    return null;
  }
  function pos(e){ const r = canvas.getBoundingClientRect(); return {sx: e.clientX - r.left, sy: e.clientY - r.top}; }
  function down(e){
    canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, pos(e));
    if (pointers.size === 2){ drawing = null; const [a, b] = [...pointers.values()]; pinch = {d: Math.hypot(a.sx - b.sx, a.sy - b.sy), cx: (a.sx + b.sx) / 2, cy: (a.sy + b.sy) / 2}; render(); return; }
    const {sx, sy} = pos(e), p = toWorld(sx, sy);
    if (tool === "hand" || e.button === 1){ panning = {sx, sy, vx: view.x, vy: view.y}; canvas.style.cursor = "grabbing"; return; }
    if (tool === "pen" || tool === "marker"){ drawing = {kind: "path", pts: [round(p.x), round(p.y)], color, w: tool === "marker" ? size * 4 : size, alpha: tool === "marker" ? .35 : 1}; return; }
    if (tool === "eraser"){ erasing = new Set(); eraseAt(p); return; }
    if (tool === "move"){ const o = hit(p); if (o) moving = {id: o.id, o, x: p.x, y: p.y, dx: 0, dy: 0}; return; }
    if (tool === "text"){ e.preventDefault(); pointers.delete(e.pointerId); const o = hit(p); openText(o && o.kind === "text" ? o : null, p, sx, sy); }
  }
  function move(e){
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, pos(e));
    if (pinch && pointers.size === 2){
      const [a, b] = [...pointers.values()], d = Math.hypot(a.sx - b.sx, a.sy - b.sy), cx = (a.sx + b.sx) / 2, cy = (a.sy + b.sy) / 2;
      view.x += cx - pinch.cx; view.y += cy - pinch.cy; zoomAt(cx, cy, d / pinch.d); pinch = {d, cx, cy}; return;
    }
    const {sx, sy} = pos(e), p = toWorld(sx, sy);
    if (panning){ view.x = panning.vx + sx - panning.sx; view.y = panning.vy + sy - panning.sy; render(); return; }
    if (drawing){ const pts = drawing.pts, lx = pts[pts.length - 2], ly = pts[pts.length - 1]; if (Math.hypot(p.x - lx, p.y - ly) * view.z > 1.5){ pts.push(round(p.x), round(p.y)); render(); } return; }
    if (erasing){ eraseAt(p); return; }
    if (moving){ moving.dx = p.x - moving.x; moving.dy = p.y - moving.y; render(); }
  }
  async function up(e){
    pointers.delete(e.pointerId);
    if (pinch){ if (pointers.size < 2) pinch = null; return; }
    if (panning){ panning = null; canvas.style.cursor = cursorFor(); return; }
    if (drawing){ const d = drawing; drawing = null; if (d.pts.length >= 2) await put(d); else render(); return; }
    if (erasing){ erasing = null; return; }
    if (moving){ const m = moving; moving = null; if (Math.abs(m.dx) + Math.abs(m.dy) > .5){ const cur = room.get("w:" + m.id); await Sync.put(room, "w:" + m.id, {...cur, tx: (cur.tx || 0) + m.dx, ty: (cur.ty || 0) + m.dy, z: Date.now()}); } render(); }
  }
  const round = v => Math.round(v * 10) / 10;
  function eraseAt(p){ const o = hit(p); if (o && !erasing.has(o.id)){ erasing.add(o.id); Sync.put(room, "w:" + o.id, {kind: o.kind, deleted: true}).then(render); } }
  function openText(existing, p, sx, sy){
    commitText();
    const ta = el("textarea", {class:"board-text", placeholder:"Type, then click away", style:`left:${sx}px;top:${sy}px;color:${existing?.color || color};font-size:${Math.max(14, (existing?.fs || 18 + size * 2) * view.z)}px`});
    if (existing){ const b = textBox_(existing); ta.value = existing.text; ta.style.left = (b.x * view.z + view.x) + "px"; ta.style.top = (b.y * view.z + view.y) + "px"; }
    wrap.append(ta); ta.focus(); setTimeout(() => ta.focus(), 0);
    textBox = {ta, existing, p};
    ta.addEventListener("keydown", e => { if (e.key === "Escape"){ textBox = null; ta.remove(); } if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commitText(); });
    ta.addEventListener("blur", () => setTimeout(commitText, 100));
  }
  async function commitText(){
    if (!textBox) return; const {ta, existing, p} = textBox; textBox = null; const text = ta.value.replace(/\s+$/, ""); ta.remove();
    if (existing){ if (text !== existing.text) await Sync.put(room, "w:" + existing.id, text ? {...existing, text, id: undefined} : {kind: "text", deleted: true}); render(); return; }
    if (text) await put({kind: "text", x: round(p.x), y: round(p.y), text, color, fs: 18 + size * 2});
  }
  function fit(){
    const list = objs(); if (!list.length){ view.x = 0; view.y = 0; view.z = 1; render(); return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const o of list){
      let b;
      if (o.kind === "img") b = {x: o.x + (o.tx || 0), y: o.y + (o.ty || 0), w: o.w, h: o.h};
      else if (o.kind === "text") b = textBox_(o);
      else { const xs = o.pts.filter((_, i) => i % 2 === 0), ys = o.pts.filter((_, i) => i % 2); b = {x: Math.min(...xs) + (o.tx || 0), y: Math.min(...ys) + (o.ty || 0), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys)}; }
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    }
    const W = canvas.clientWidth, H = canvas.clientHeight, pad = 30;
    view.z = Math.min(4, Math.max(.15, Math.min((W - pad * 2) / Math.max(1, x1 - x0), (H - pad * 2) / Math.max(1, y1 - y0))));
    view.x = (W - (x1 - x0) * view.z) / 2 - x0 * view.z; view.y = (H - (y1 - y0) * view.z) / 2 - y0 * view.z; render();
  }
  return {
    mount(r){ if (room !== r){ room = r; imgs.clear(); mine.length = 0; view.x = 0; view.y = 0; view.z = 1; } if (!built && r.feature("board")) build(); render(); },
    show(){ if (!built && room) build(); setTimeout(render, 0); },
    render(){ if (!moving && !drawing) render(); },
    addImage(f){ if (!built) build(); setTimeout(() => addImage(f), 30); },
  };
})();
