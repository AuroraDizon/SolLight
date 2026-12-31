"use strict";
/* ================================================================ themes */
const THEMES = {
  sol:     {name:"Sol (black and silver)",night:"#050506",velvet:"#0d0d10",velvet2:"#18181d",line:"#33333b",silver:"#d9dbe2",dim:"#8f929c",white:"#f7f8fa",a:"#2a2b31",star:"235,238,245"},
  solgold: {name:"Sol gold",       night:"#0b0805",velvet:"#17110a",velvet2:"#241a0f",line:"#4a3720",silver:"#e4e6e9",dim:"#a99a85",white:"#fbf7f0",a:"#633a12",star:"240,214,170"},
  violet:  {name:"Violet night",   night:"#130e1b",velvet:"#1d1527",velvet2:"#2a1f38",line:"#463a58",silver:"#d6d2e2",dim:"#9b94ae",white:"#f2eff8",a:"#3d2c55",star:"232,228,246"},
  rose:    {name:"Rose quartz",    night:"#1a0f16",velvet:"#26161f",velvet2:"#3a2230",line:"#5c3a4c",silver:"#f2d4df",dim:"#c497aa",white:"#fff3f7",a:"#6a3550",star:"255,214,228"},
  ocean:   {name:"Deep ocean",     night:"#08131c",velvet:"#0e1e2a",velvet2:"#15303f",line:"#2a4a5c",silver:"#cfe6ee",dim:"#8fb0bd",white:"#eef8fb",a:"#1f4b60",star:"208,240,255"},
  emerald: {name:"Emerald grove",  night:"#0b140f",velvet:"#122019",velvet2:"#1b3125",line:"#34503f",silver:"#dfe9d4",dim:"#9fb59a",white:"#f3f7ec",a:"#2c5a3e",star:"244,236,200"},
  blood:   {name:"Blood moon",     night:"#140709",velvet:"#210d10",velvet2:"#341318",line:"#5a2328",silver:"#efd6d6",dim:"#b88d8f",white:"#fff2f1",a:"#6b1a22",star:"255,210,200"},
  obsidian:{name:"Obsidian gold", night:"#030303",velvet:"#0b0a08",velvet2:"#16140f",line:"#3d3320",silver:"#d4a843",dim:"#a08a55",white:"#f5efe0",a:"#3a2c10",star:"240,210,140"},
  terminal:{name:"Terminal",       night:"#000000",velvet:"#040904",velvet2:"#0a150b",line:"#1c3a20",silver:"#39ff6a",dim:"#2fae52",white:"#c9ffd6",a:"#0d3818",star:"110,255,140"},
  gold:    {name:"Golden dawn",    night:"#120f0a",velvet:"#1d1810",velvet2:"#2c2416",line:"#574629",silver:"#ecd9a8",dim:"#b9a271",white:"#fbf3dd",a:"#5a4520",star:"255,233,176"},
};
const DEFAULTS = {theme:"sol",accent:"",mine:"",theirs:"",blur:18,glass:.5,glow:.7,stars:true,twinkle:true,density:1,
  bg:"",bgLocal:"",bgDim:.55,font:"serif",size:17,paper:"glass",enter:true,sound:true,notify:false,notebook:true,avSize:46,previews:true};

const $ = s => document.querySelector(s);
/* ================================================================ helpers */
const URL_ATTR = new Set(["href", "src", "action", "formaction", "xlink:href", "poster", "data"]);
const UNSAFE_URL = /^(javascript|vbscript|data:(?!image\/(png|jpe?g|gif|webp|avif)[;,]))/i;
function el(tag, attrs = {}, ...kids){
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)){
    const aria = k.startsWith("aria-");
    if (v == null || (v === false && !aria)) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    // links and pictures from messages, profiles and other servers never run code
    else if (URL_ATTR.has(k) && UNSAFE_URL.test(String(v).replace(/[\u0000-\u0020]/g, ""))) continue;
    else e.setAttribute(k, v === true && !aria && !["draggable", "spellcheck", "contenteditable"].includes(k) ? "" : String(v));
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
const icon = id => { const s = document.createElementNS("http://www.w3.org/2000/svg","svg"); s.setAttribute("class","i"); s.innerHTML = `<use href="#ico-${id}"/>`; return s; };
const hexRgb = h => { h = h.replace("#",""); if (h.length === 3) h = [...h].map(c => c + c).join(""); const n = parseInt(h,16); return `${n>>16&255},${n>>8&255},${n&255}`; };
const mix = (h1, h2, k) => { const a = hexRgb(h1).split(",").map(Number), b = hexRgb(h2).split(",").map(Number); return "#" + a.map((v,i) => Math.round(v + (b[i]-v)*k).toString(16).padStart(2,"0")).join(""); };
const lum = h => { const [r,g,b] = hexRgb(h).split(",").map(Number); return (0.299*r + 0.587*g + 0.114*b) / 255; };
const fmtTime = t => new Date(t*1000).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"});
function fmtDay(t){
  const d = new Date(t*1000), now = new Date(), y = new Date(); y.setDate(now.getDate()-1);
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  const opts = {weekday:"long", month:"long", day:"numeric"};
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString([], opts);
}
const fmtSize = n => n < 1024 ? n + " B" : n < 1048576 ? (n/1024).toFixed(0) + " KB" : (n/1048576).toFixed(1) + " MB";
const isImg = f => f && /^image\/(png|jpe?g|gif|webp|avif|bmp)$/.test(f.type);
function toast(msg, ms = 3200){ const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, ms); }
function saveSettings(){ localStorage.setItem("sl.settings", JSON.stringify(S.set)); }
/* ================================================================ starfield */
const sky = (() => {
  const c = $("#sky"), g = c.getContext("2d"); let stars = [], shoot = null, W = 0, H = 0, raf = 0, wait = 0, rgb = "255,255,255", last = 0;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /* battery: the sky sits behind the frosted panels, so every frame it's drawn the phone has to blur
     them all again. Twinkling is drawn 12 times a second (it's slow, it looks the same), and
     Settings › Look › "Stars twinkle" off draws it once and stops. */
  let still = reduced;
  const FRAME = 1000 / 12;
  const next = () => { wait = setTimeout(() => { raf = requestAnimationFrame(draw); }, FRAME); };
  function reset(){
    const dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
    c.width = W*dpr; c.height = H*dpr; g.setTransform(dpr,0,0,dpr,0,0);
    const n = S.set.stars ? Math.round(W*H/2600 * S.set.density) : 0;
    stars = Array.from({length:n}, () => ({x:Math.random()*W, y:Math.random()*H, r:Math.random()**3*1.5+.3, p:Math.random()*6.3, s:.4+Math.random()*1.4}));
    still = reduced || S.set.twinkle === false;
    rgb = getComputedStyle(document.documentElement).getPropertyValue("--star").trim() || "255,255,255"; // read once, not every frame
    cancelAnimationFrame(raf); clearTimeout(wait); last = 0; if (n) raf = requestAnimationFrame(draw); else g.clearRect(0,0,W,H);
  }
  function draw(t){
    const dt = last ? Math.min(200, t - last) / (1000 / 60) : 1; last = t; // in 60ths of a second, so a shooting star keeps its speed
    g.clearRect(0,0,W,H);
    for (const st of stars){
      const a = still ? .7 : .35 + .65 * (0.5 + 0.5*Math.sin(st.p + t/1000*st.s));
      g.fillStyle = `rgba(${rgb},${a*.9})`; g.beginPath(); g.arc(st.x, st.y, st.r, 0, 6.283); g.fill();
      if (st.r > 1.3){ g.fillStyle = `rgba(${rgb},${a*.12})`; g.beginPath(); g.arc(st.x, st.y, st.r*4, 0, 6.283); g.fill(); }
    }
    if (!still){
      if (!shoot && Math.random() < 0.0012 * dt) shoot = {x:Math.random()*W*.8, y:Math.random()*H*.4, vx:6+Math.random()*4, vy:2+Math.random()*2, life:1};
      if (shoot){
        const grd = g.createLinearGradient(shoot.x, shoot.y, shoot.x - shoot.vx*14, shoot.y - shoot.vy*14);
        grd.addColorStop(0, `rgba(${rgb},${shoot.life})`); grd.addColorStop(1, `rgba(${rgb},0)`);
        g.strokeStyle = grd; g.lineWidth = 1.4; g.beginPath(); g.moveTo(shoot.x, shoot.y); g.lineTo(shoot.x - shoot.vx*14, shoot.y - shoot.vy*14); g.stroke();
        shoot.x += shoot.vx * dt; shoot.y += shoot.vy * dt; shoot.life -= .012 * dt; if (shoot.life <= 0 || shoot.x > W) shoot = null;
      }
      // a shooting star goes smoothly; otherwise a few frames a second; nothing while hidden
      if (shoot) raf = requestAnimationFrame(draw); else next();
    }
  }
  addEventListener("resize", () => { clearTimeout(reset.t); reset.t = setTimeout(reset, 150); });
  return {reset};
})();

/* ================================================================ sign-in sky
   The screens before the app opens (signing in, after signing out, setting up, PIN) get their own
   night: a milky way band, coloured stars and a slow meteor shower, with the logo in the middle.
   It only runs while that screen is showing, and stands still for "reduce motion". */
const gateSky = (() => {
  const c = $("#gateSky"), g = c.getContext("2d"); let W = 0, H = 0, raf = 0, band = null, stars = [], falls = [], last = 0, on = false;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const R = Math.random, TINTS = ["255,255,255", "255,244,220", "220,232,255", "255,226,180", "200,215,255"];
  function paintBand(){
    // the milky way: drawn once into its own canvas, a soft diagonal cloud dusted with tiny stars
    const b = document.createElement("canvas"); b.width = W; b.height = H; const k = b.getContext("2d");
    const ang = -0.5, cx = W * .5, cy = H * .45, len = Math.hypot(W, H);
    k.translate(cx, cy); k.rotate(ang);
    for (let i = 0; i < 90; i++){
      const x = (R() - .5) * len, y = (R() - .5) * (R() * .28) * H, r = 40 + R() * 160;
      const col = R() < .55 ? "150,160,220" : R() < .6 ? "200,150,90" : "170,120,200";
      const grd = k.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, `rgba(${col},${.05 + R() * .05})`); grd.addColorStop(1, `rgba(${col},0)`);
      k.fillStyle = grd; k.beginPath(); k.arc(x, y, r, 0, 6.283); k.fill();
    }
    const dust = Math.round(W * H / 260);
    for (let i = 0; i < dust; i++){
      const x = (R() - .5) * len, y = ((R() + R() + R()) / 3 - .5) * H * .55;
      k.fillStyle = `rgba(255,255,255,${.15 + R() * .45})`; k.fillRect(x, y, R() < .9 ? .7 : 1.2, R() < .9 ? .7 : 1.2);
    }
    // dark lanes through the middle of the band
    for (let i = 0; i < 26; i++){
      const x = (R() - .5) * len * .8, y = (R() - .5) * H * .05, r = 30 + R() * 90;
      const grd = k.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, "rgba(4,5,12,.22)"); grd.addColorStop(1, "rgba(4,5,12,0)");
      k.fillStyle = grd; k.beginPath(); k.arc(x, y, r, 0, 6.283); k.fill();
    }
    return b;
  }
  function reset(){
    const dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
    c.width = W * dpr; c.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    band = paintBand();
    stars = Array.from({length: Math.round(W * H / 1900)}, () => ({x: R() * W, y: R() * H, r: R() ** 4 * 2.1 + .35, p: R() * 6.3, s: .3 + R() * 1.6, c: TINTS[(R() * TINTS.length) | 0]}));
    falls = [];
  }
  function fall(){
    // a falling star from the upper part of the sky, heading down and to one side
    const dir = R() < .7 ? 1 : -1, sp = 5 + R() * 7;
    return {x: dir > 0 ? R() * W * .7 : W * .3 + R() * W * .7, y: -20 + R() * H * .35, vx: dir * sp * (.55 + R() * .3), vy: sp * (.6 + R() * .3), life: 1, len: 10 + R() * 16, w: .8 + R() * 1.4};
  }
  function draw(t){
    if (!on) return;
    const dt = last ? Math.min(100, t - last) / (1000 / 60) : 1; last = t;
    g.clearRect(0, 0, W, H); g.drawImage(band, 0, 0, W, H);
    for (const st of stars){
      const a = reduced ? .75 : .3 + .7 * (.5 + .5 * Math.sin(st.p + t / 1000 * st.s));
      g.fillStyle = `rgba(${st.c},${a})`; g.beginPath(); g.arc(st.x, st.y, st.r, 0, 6.283); g.fill();
      if (st.r > 1.4){ g.fillStyle = `rgba(${st.c},${a * .12})`; g.beginPath(); g.arc(st.x, st.y, st.r * 5, 0, 6.283); g.fill(); }
      if (st.r > 2.2){
        g.strokeStyle = `rgba(${st.c},${a * .35})`; g.lineWidth = .6; g.beginPath();
        g.moveTo(st.x - st.r * 6, st.y); g.lineTo(st.x + st.r * 6, st.y); g.moveTo(st.x, st.y - st.r * 6); g.lineTo(st.x, st.y + st.r * 6); g.stroke();
      }
    }
    if (reduced) return;
    if (falls.length < 4 && R() < .018 * dt) falls.push(fall());
    for (const f of falls){
      const tx = f.x - f.vx * f.len, ty = f.y - f.vy * f.len;
      const grd = g.createLinearGradient(f.x, f.y, tx, ty);
      grd.addColorStop(0, `rgba(255,248,230,${f.life})`); grd.addColorStop(.25, `rgba(230,200,140,${f.life * .5})`); grd.addColorStop(1, "rgba(200,170,120,0)");
      g.strokeStyle = grd; g.lineWidth = f.w; g.lineCap = "round"; g.beginPath(); g.moveTo(f.x, f.y); g.lineTo(tx, ty); g.stroke();
      g.fillStyle = `rgba(255,250,240,${f.life * .9})`; g.beginPath(); g.arc(f.x, f.y, f.w * 1.1, 0, 6.283); g.fill();
      g.fillStyle = `rgba(255,230,180,${f.life * .18})`; g.beginPath(); g.arc(f.x, f.y, f.w * 6, 0, 6.283); g.fill();
      f.x += f.vx * dt; f.y += f.vy * dt; f.life -= .011 * dt;
    }
    falls = falls.filter(f => f.life > 0 && f.y < H + 60 && f.x > -60 && f.x < W + 60);
    raf = requestAnimationFrame(draw);
  }
  function start(){ if (on) return; on = true; document.body.classList.add("gate-on"); reset(); last = 0; raf = requestAnimationFrame(draw); }
  function stop(){ on = false; cancelAnimationFrame(raf); document.body.classList.remove("gate-on"); band = null; stars = []; falls = []; c.width = c.height = 0; } // a full-screen picture's worth of memory
  addEventListener("resize", () => { if (!on) return; clearTimeout(reset.t); reset.t = setTimeout(reset, 150); });
  document.addEventListener("visibilitychange", () => { if (!on) return; cancelAnimationFrame(raf); if (!document.hidden){ last = 0; raf = requestAnimationFrame(draw); } });
  new MutationObserver(() => $("#login").hidden ? stop() : start()).observe($("#login"), {attributes: true, attributeFilter: ["hidden"]});
  return {start, stop};
})();

const OK_TAGS = new Set("P DIV BR B STRONG I EM U S STRIKE DEL H1 H2 H3 UL OL LI BLOCKQUOTE HR SPAN FONT IMG A PRE CODE SUB SUP".split(" "));
const DROP_TAGS = new Set("SCRIPT STYLE IFRAME OBJECT EMBED SVG MATH TEMPLATE NOSCRIPT LINK META TITLE HEAD FORM INPUT BUTTON TEXTAREA SELECT".split(" "));
const OK_STYLE = ["color","background-color","text-align","font-weight","font-style","text-decoration-line","text-decoration"];
function sanitize(html){
  const doc = new DOMParser().parseFromString("<body>" + html + "</body>", "text/html");
  (function walk(node){
    for (const ch of [...node.childNodes]){
      if (ch.nodeType === 3) continue;
      if (ch.nodeType !== 1){ ch.remove(); continue; }
      const tag = ch.tagName.toUpperCase();
      if (DROP_TAGS.has(tag)){ ch.remove(); continue; }
      if (!OK_TAGS.has(tag)){ walk(ch); ch.replaceWith(...ch.childNodes); continue; }
      const keepStyle = OK_STYLE.map(p => { const v = ch.style.getPropertyValue(p); return v && !/url|expression/i.test(v) ? `${p}:${v}` : ""; }).filter(Boolean).join(";");
      for (const a of [...ch.attributes]){
        const n = a.name.toLowerCase(), v = a.value.trim(); let keep = false;
        if (tag === "IMG" && n === "src") keep = /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(v);
        if (tag === "IMG" && n === "data-file") keep = /^[0-9a-f]{16}$/.test(v);
        if (tag === "IMG" && n === "alt") keep = true;
        if (tag === "A" && n === "href") keep = /^https?:\/\//i.test(v);
        if (tag === "FONT" && n === "color") keep = /^#?[0-9a-z]{3,20}$/i.test(v);
        if (!keep) ch.removeAttribute(a.name);
      }
      if (keepStyle) ch.setAttribute("style", keepStyle);
      if (tag === "A"){ ch.setAttribute("target","_blank"); ch.setAttribute("rel","noopener noreferrer"); }
      if (tag === "IMG" && !ch.getAttribute("src") && !ch.getAttribute("data-file")){ ch.remove(); continue; }
      walk(ch);
    }
  })(doc.body);
  return doc.body.innerHTML;
}
/* ================================================================ overlays */
function closeModal(){ $("#overlay").replaceChildren(); if (S.onModalClose){ const f = S.onModalClose; S.onModalClose = null; try { f(); } catch {} } }
function modal(title, fill, {wide = false} = {}){
  const body = el("div", {class:"body"});
  const box = el("div", {class:"modal glass", role:"dialog", "aria-modal":"true", "aria-label": title, style: wide ? "width:min(760px,100%)" : null},
    el("header", {}, el("h2", {}, title), el("button", {class:"btn icon", "aria-label":"Close", onclick: closeModal}, icon("x"))), body);
  const scrim = el("div", {class:"scrim", onclick: e => { if (e.target === scrim && scrim.dataset.stay == null) closeModal(); }}, box);
  $("#overlay").replaceChildren(scrim); fill(body, box);
  return body;
}
/* a question shown over whatever window is open (the admin panel, say), which comes back after */
function overModal(open, none){
  const under = [...$("#overlay").children], prevClose = S.onModalClose; S.onModalClose = null;
  return new Promise(res => {
    let settled = false;
    const finish = v => { if (settled) return; settled = true; S.onModalClose = null; $("#overlay").replaceChildren(...under); S.onModalClose = prevClose; res(v); };
    open(finish);
    S.onModalClose = () => finish(none);
  });
}
function ask(text, yes = "Yes", no = "Keep it", title = "Are you sure?"){
  // a callback where the button's words go: run it on "yes" rather than show it as the label
  if (typeof yes === "function"){ const fn = yes; return ask(text, "Yes", typeof no === "string" ? no : "Keep it", title).then(ok => ok ? fn() : undefined); }
  if (typeof no !== "string" || !no) no = "Keep it";
  return overModal(done =>
    modal(title, body => body.append(el("p", {style:"margin:0 0 16px"}, text),
      el("div", {class:"setrow", style:"justify-content:flex-end"}, el("button", {class:"btn", onclick: () => done(false)}, no), el("button", {class:"btn primary", onclick: () => done(true)}, yes)))), false);
}
addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (!$("#lightbox")?.hidden && $("#lightbox")) return closeLightbox();
  if ($("#filesDrawer")) return $("#filesDrawer").remove();
  closeModal();
});

/* ---- files drawer */
function shrinkImage(file){
  return new Promise((res, rej) => {
    const img = new Image(); img.onload = () => {
      const k = Math.min(1, 1920 / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = Math.round(img.width*k); c.height = Math.round(img.height*k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src); res(c.toDataURL("image/jpeg", .82));
    }; img.onerror = rej; img.src = URL.createObjectURL(file);
  });
}

/* ================================================================ state */
const S = {
  set: Object.assign({}, DEFAULTS, safeJSON(localStorage.getItem("sl.settings"))),
  view: "chat", side: localStorage.getItem("sl.side") || "note",
  nodes: new Map(), stick: true, pending: [], lastType: 0, typingSent: false, unreadTitle: 0,
  page: null, dirty: false, editSeq: 0, saving: false, saveAgain: false, pageWords: [], pageOwners: [],
  showAll: new Set(), started: false, notified: new Set(),
};
function safeJSON(s){ try { return JSON.parse(s) || {}; } catch { return {}; } }
const R = () => Rooms.current;
const nameOf = pid => { for (const r of Rooms.list){ const u = r.get("u:" + pid); if (u) return u.name; } return pid === Me.pid ? Me.name : "Someone"; };
const profileByName = (room, name) => room.profiles().find(p => p.name === name);
function agoText(s){ if (s < 90) return "a moment ago"; if (s < 3600) return Math.round(s/60) + " minutes ago"; if (s < 86400) return Math.round(s/3600) + " hours ago"; return Math.round(s/86400) + " days ago"; }

/* ================================================================ look */
function applyLook(){
  const s = S.set, t = THEMES[s.theme] || THEMES.sol, r = document.documentElement.style;
  const accent = s.accent || t.silver;
  const vars = {"--night":t.night,"--velvet":t.velvet,"--velvet-2":t.velvet2,"--line":t.line,"--silver":t.silver,"--silver-dim":t.dim,"--white":t.white,
    "--back-a":t.a,"--star":t.star,"--panel-rgb":hexRgb(t.velvet),"--mine-rgb":hexRgb(s.mine || mix(t.a, t.silver, .14)),"--theirs-rgb":hexRgb(s.theirs || t.velvet2),
    "--accent":accent,"--glow-rgb":hexRgb(accent),"--accent-ink":lum(accent) > .55 ? t.night : "#ffffff","--blur":s.blur+"px","--glass":s.glass,"--glow":s.glow,"--bg-dim":s.bgDim,"--fs":s.size+"px",
    "--f-body": fontStack(s.font), "--chat-av": (s.avSize || 46) + "px"};
  for (const [k,v] of Object.entries(vars)) r.setProperty(k, v);
  document.querySelector('meta[name="theme-color"]').content = t.night;
  document.body.classList.toggle("parchment", s.paper === "parchment");
  const bg = $("#bgimg");
  bg.hidden = !s.bgLocal; if (s.bgLocal) bg.style.backgroundImage = `url("${s.bgLocal}")`;
  sky.reset();
}

/* lettering: the fonts that come with Sol Light, or any font on this device by name */
const FONTS = [
  ["serif", "Garamond (bookish)", "var(--f-serif)"],
  ["sans", "Clean sans (Inter)", "var(--f-sans)"],
  ["literata", "Literata (made for reading)", "'Literata',Georgia,serif"],
  ["atkinson", "Atkinson Hyperlegible (easy to tell letters apart)", "'Atkinson Hyperlegible',system-ui,sans-serif"],
  ["lexend", "Lexend (roomy, easy reading)", "'Lexend',system-ui,sans-serif"],
  ["dyslexic", "OpenDyslexic (for dyslexia)", "'OpenDyslexic',system-ui,sans-serif"],
];
const cssFontName = n => "'" + String(n).replace(/['\\\n;{}]/g, "") + "'";
function fontStack(k){
  if (k && k.startsWith("device:")) return cssFontName(k.slice(7)) + ",var(--f-serif)";
  return (FONTS.find(f => f[0] === k) || FONTS[0])[2];
}
/* the lettering picker: our fonts, then "a font on this device" (listed where the browser can, typed otherwise) */
function fontPicker(cur, onPick, extra = []){
  const dev = cur && cur.startsWith("device:") ? cur.slice(7) : "";
  const listId = "devfonts" + Math.random().toString(36).slice(2, 7);
  const sel = el("select", {class: "field", "aria-label": "Lettering"},
    ...extra.map(([v, label]) => el("option", {value: v, selected: cur === v}, label)),
    ...FONTS.map(([v, label]) => el("option", {value: v, selected: cur === v}, label)),
    el("option", {value: "device", selected: !!dev}, "A font on this device…"));
  const name = el("input", {class: "field", list: listId, placeholder: "Font name, e.g. Comic Sans MS", value: dev, "aria-label": "Font on this device"});
  const list = el("datalist", {id: listId});
  const more = el("button", {class: "btn", type: "button", hidden: !("queryLocalFonts" in window), onclick: async () => {
    try { const fs = await window.queryLocalFonts(); const names = [...new Set(fs.map(f => f.family))].sort((a, b) => a.localeCompare(b));
      list.replaceChildren(...names.map(n => el("option", {value: n}))); name.focus(); toast(`${names.length} fonts found. Start typing to pick one.`);
    } catch { toast("This device didn't share its font list. You can still type a font's name."); } }}, "List my fonts");
  const devRow = el("div", {class: "setrow font-dev", hidden: !dev}, name, list, more);
  const useName = () => { const n = name.value.trim(); if (n) onPick("device:" + n); };
  name.addEventListener("change", useName);
  name.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); useName(); } });
  sel.addEventListener("change", () => { if (sel.value === "device"){ devRow.hidden = false; name.focus(); } else { devRow.hidden = true; onPick(sel.value); } });
  return el("div", {class: "font-pick"}, sel, devRow);
}

/* accent colour: a row of ready colours plus "any colour" */
const ACCENTS = [["Silver",""],["Gold","#d4a843"],["Sun","#f0b13c"],["Ember","#e0663a"],["Rose","#e0607e"],["Violet","#a77ee8"],["Sky","#5aa9ee"],["Teal","#3fbfae"],["Moss","#7cbf5a"]];
function accentSection(t){
  const s = S.set, cur = (s.accent || "").toLowerCase();
  const pick = v => { s.accent = v; saveSettings(); applyLook(); openSettings(); };
  const row = el("div", {class:"accents"}, ...ACCENTS.map(([name, v]) => el("button", {class:"accent-dot", title: name, "aria-label": name, "aria-pressed": String((v || "") === cur),
    style: "background:" + (v || t.silver), onclick: () => pick(v)})));
  const any = el("input", {type:"color", value: s.accent || t.silver, title:"Any colour", "aria-label":"Any colour", onchange: e => pick(e.target.value)});
  row.append(el("label", {class:"accent-any", title:"Any colour"}, any, "Any colour"));
  return el("section", {}, el("h3", {}, "Accent colour"), el("p", {class:"note", style:"margin:0 0 8px"}, "Used for buttons, highlights and glows. Stays on this device."), row);
}
/* a dark twenty-sided die for /roll */
function d20Icon(){
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 64 64"); svg.setAttribute("class", "roll-die"); svg.setAttribute("aria-hidden", "true");
  // dark navy with a scatter of stars, silver edges
  const star = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#e9eefc"/>`;
  svg.innerHTML = '<defs><linearGradient id="d20g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1c2a55"/><stop offset="1" stop-color="#0b1330"/></linearGradient></defs>'
    + '<polygon points="32,3 57,17.5 57,46.5 32,61 7,46.5 7,17.5" fill="url(#d20g)" stroke="#9fb0d8" stroke-width="2" stroke-linejoin="round"/>'
    + '<polygon points="32,15 47,41 17,41" fill="#16224a" stroke="#9fb0d8" stroke-width="1.6" stroke-linejoin="round"/>'
    + '<path d="M32 3 32 15M57 17.5 47 41M7 17.5 17 41M32 15 7 17.5M32 15 57 17.5M17 41 7 46.5M47 41 57 46.5M17 41 32 61M47 41 32 61" stroke="#9fb0d8" stroke-width="1.3" fill="none" stroke-linejoin="round"/>'
    + star(14, 26, .9) + star(20, 13, .7) + star(45, 12, .8) + star(52, 33, .7) + star(24, 52, .8) + star(41, 51, .9) + star(12, 38, .6) + star(53, 40, .6) + star(36, 22, .55) + star(26, 24, .5)
    + '<path d="M50 21.5l.9 1.9 1.9.9-1.9.9-.9 1.9-.9-1.9-1.9-.9 1.9-.9z" fill="#ffffff"/>'
    + '<text x="32" y="36" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="12" fill="#f2f4fb">20</text>';
  return svg;
}

/* ================================================================ avatars & people */
// card: hovering (or tapping) it shows the person's profile card
function avatarEl(p, {size = "", dot = null, card = false} = {}){
  const a = el("span", {class: "avatar " + size, title: card ? "" : p?.name || ""});
  if (card) cardMark(a, p);
  if (p?.avatar) a.append(el("img", {src: p.avatar, alt: ""})); else a.append((p?.name || "?").trim().charAt(0).toUpperCase());
  if (dot !== null) a.append(el("span", {class: "pdot" + (dot ? " on" : "")}));
  return a;
}
function cardMark(node, p){
  if (!p) return node;
  node.dataset.pcard = ""; node.dataset.pname = p.name || "";
  if (p.acct) node.dataset.pacct = p.acct;
  if (p.pid) node.dataset.ppid = p.pid;
  return node;
}
// a name that shows the profile card
function cardName(p, tag = "b", attrs = {}){ return cardMark(el(tag, attrs, p?.name || ""), p); }
function statusText(p){
  if (!p) return "";
  const act = p.activity || {};
  if (act.kind === "game" && act.title) return "🎮 Playing " + act.title;
  if (act.kind === "media" && act.title) return "🎬 Watching " + act.title;
  if (act.kind === "music" && act.title) return "🎵 Listening to " + act.title;
  if (act.kind === "focus" && act.title) return "⏱ Focusing on " + act.title;
  const st = p.status || {};
  return [st.emoji, st.text].filter(Boolean).join(" ");
}
/* the newest presence of a person, from any of their devices; pid can be one id or a profile with pids.
   Of a person's devices, the one they're using (the app open) wins over ones sitting idle. */
function presenceOf(room, who){
  const ids = typeof who === "object" && who ? (who.pids || [who.pid]) : [who];
  let best = null;
  for (const p of Object.values(room.pres)) if (ids.includes(p.pid)){
    const fresh = Date.now() - p.at < 60000;
    if (!best || (fresh && p.ui && !(Date.now() - best.at < 60000 && best.ui)) || ((!!(fresh && p.ui) === !!(Date.now() - best.at < 60000 && best.ui)) && p.at > best.at)) best = p;
  }
  return best;
}
const isMe = p => p.pid === Me.pid || (p.pids || []).includes(Me.pid) || (!!Me.acct && p.acct === Me.acct);
function othersIn(room){ return room.profiles().filter(p => !isMe(p)).sort((a,b) => a.name.localeCompare(b.name)); }
/* when they last saw the room, from any of their devices */
const seenTs = (r, p) => Math.max(0, ...(p.pids || [p.pid]).map(id => r.get("s:" + id)?.ts || 0));

/* ================================================================ gate: setup, unlock, first room */
function gate(tag){
  $("#app").hidden = true; $("#login").hidden = false; closeModal();
  $("#loginTag").textContent = tag;
  const b = $("#loginBody"); b.replaceChildren(); return b;
}
function passField(id, placeholder = ""){
  const inp = el("input", {class:"field", id, type:"password", autocomplete:"off", spellcheck:"false", placeholder});
  const eye = el("button", {type:"button", class:"btn", onclick: () => { inp.type = inp.type === "password" ? "text" : "password"; eye.textContent = inp.type === "password" ? "Show" : "Hide"; }}, "Show");
  return {inp, row: el("div", {class:"passrow"}, inp, eye)};
}
const WORDS = ("amber anchor apple arbor aspen acorn autumn badger banner barley beacon bell birch blossom bramble breeze bridge brook bronze cabin candle canyon cedar chapel cherry cider cinder clover cobalt comet copper coral cottage crane creek crimson crow dawn delta denim dew dove dragon drift dune eagle echo ember emerald falcon fern fiddle fig finch fjord flint forest fox frost garnet garden gem ginger glacier glade granite grove harbor harvest hawk hazel heather heron hollow honey horizon iris ivory ivy jade jasmine juniper kestrel kettle lagoon lantern lark laurel lavender lemon lilac linen lotus lynx maple marble marsh meadow mesa midnight mint mist moon moss moth nectar nightingale north nutmeg oak oasis ocean olive onyx opal orchard otter owl paddle pearl pebble pepper pine plum pollen poppy prairie quail quartz quill rain raven reed ridge river robin rose ruby saffron sage salt sand sapphire scarlet shadow shore silver sky slate snow sparrow spruce star stone storm sugar summit swan thistle thunder tide timber topaz tulip twilight valley velvet violet walnut wander willow winter wren yarrow zephyr").split(" ");
function makePhrase(){ const r = new Uint32Array(6); crypto.getRandomValues(r); return [...r].map(n => WORDS[n % WORDS.length]).join(" "); }
function formErr(){ return el("p", {class:"err"}); }
function busy(btn, text){ const old = btn.textContent; btn.disabled = true; btn.textContent = text; return () => { btn.disabled = false; btn.textContent = old; }; }

async function boot(){
  const st = await Device.init();
  if (typeof Browse !== "undefined") Browse.recheck();
  if (st === "closed") return gate("This window has lost its key. Close it and open Sol Light again from its icon.");
  if (!Device.desktop && !Device.app && "serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});
  const lock = await Device.lockState();
  if (lock === "pin") return showPin();
  await Device.unlock();
  return afterUnlock();
}
function showPin(){
  const b = gate("This device is locked with a PIN.");
  const pw = passField("pinIn", "PIN"); const err = formErr();
  const go = el("button", {class:"btn primary", style:"padding:12px"}, "Unlock");
  const submit = async () => { err.textContent = ""; const done = busy(go, "Unlocking…");
    try { await Device.unlock(pw.inp.value); await afterUnlock(); } catch (e){ err.textContent = e.message; done(); } };
  go.onclick = submit; pw.inp.onkeydown = e => { if (e.key === "Enter") submit(); };
  b.append(el("label", {class:"lab", for:"pinIn"}, "PIN"), pw.row, go, err); pw.inp.focus();
}
/* a step that waits on the server, given up on after a while (the phone's bridge can wait forever) */
const inTime = (p, ms, fallback) => Promise.race([p, new Promise(ok => setTimeout(() => ok(fallback), ms))]);
async function afterUnlock(opts = {}){
  await Me.load();
  if (!Device.hubs.length) return showServerAddress(afterUnlock);
  connecting();
  await inTime(Device.pickHub(), 10000, false);
  const reached = await inTime(Server.loadConfig(), 15000, false);
  if (!Server.cfg) return serverStatus(afterUnlock, "first");
  // can't reach it, but signed in before: say so, and offer to open what's saved on this device
  if (!reached && Server.token && !opts.offline) return serverStatus(afterUnlock, "saved");
  if (!Server.token) return showSignIn(afterUnlock);
  if (reached && !await inTime(Server.refreshMe(), 15000, true)){ Server.token = ""; return showSignIn(afterUnlock); }
  await Server.adoptMe();
  if (!Me.name) return showSignIn(afterUnlock);
  await Rooms.load();
  await inTime(Server.syncRooms(), 15000);
  if (!visibleRooms().length) return showFirstRoom();
  startApp();
}
/* while it starts: never a blank screen */
function connecting(){
  let host = ""; try { host = new URL(Device.hub || Device.hubs[0]).host; } catch {}
  const b = gate("Connecting to your server…");
  b.append(el("p", {class: "note", style: "text-align:center"}, host), el("div", {class: "spinner", "aria-hidden": "true"}));
}
/* The server didn't answer: what was tried, and what to do about it */
async function serverStatus(again, why){
  const b = gate("Can't reach your server");
  const rows = el("table", {class: "bug-ctx", style: "margin:8px auto"});
  const row = (k, v, ok) => rows.append(el("tr", {}, el("th", {}, k), el("td", {}, (ok === true ? "✓ " : ok === false ? "✗ " : "") + v)));
  row("This device online", navigator.onLine ? "yes" : "no — check Wi-Fi or mobile data", navigator.onLine);
  const checks = Device.hubs.map(h => ({h, el: el("td", {}, "checking…")}));
  for (const c of checks) rows.append(el("tr", {}, el("th", {}, "Server"), el("td", {}, c.h + "  "), c.el));
  b.append(rows,
    el("p", {class: "note"}, "Is the server computer on and Sol Light running on it? If you reach it through Tailscale, is Tailscale switched on on this device? On the same Wi-Fi as the server, the home address should answer."),
    el("div", {class: "setrow", style: "justify-content:center;gap:8px;flex-wrap:wrap;margin-top:8px"},
      el("button", {class: "btn primary", onclick: () => again()}, "↻ Try again"),
      why === "saved" ? el("button", {class: "btn", title: "Your rooms and messages saved on this device; it keeps trying to connect", onclick: () => again({offline: true})}, "Open what's saved here") : null,
      el("button", {class: "btn", onclick: () => showServerAddress(afterUnlock)}, "Change the server's address"),
      window.SolLightAndroid && SolLightAndroid.restartApp ? el("button", {class: "btn", title: "Closes Sol Light completely and opens it again", onclick: () => SolLightAndroid.restartApp()}, "⟳ Restart the app") : null),
    el("p", {class: "note", style: "text-align:center"}, "It tries again by itself every 20 seconds."));
  const mine = serverStatus.n = (serverStatus.n || 0) + 1;
  for (const c of checks){
    const t0 = Date.now(); let ok = false, err = "";
    try { const r = await inTime(Net.fetch(c.h + "/hub/ping", {timeout: 8000}), 9000, null); if (!r) err = "no answer in 9 s"; else { ok = r.ok; err = ok ? "" : "answered " + r.status; } } catch (e){ err = (e && e.message) || "no answer"; if (/failed to fetch|network|load failed/i.test(err)) err = "couldn't connect"; }
    c.el.textContent = ok ? `✓ answered in ${((Date.now() - t0) / 1000).toFixed(1)} s` : "✗ " + err;
    console.warn(`server check ${c.h}: ${ok ? "ok" : err}`);
  }
  // it's back: carry on by itself
  const still = () => serverStatus.n === mine && !$("#login").hidden && $("#loginTag").textContent === "Can't reach your server";
  if (checks.some(c => c.el.textContent.startsWith("✓"))) setTimeout(() => { if (still()) again(); }, 1200);
  else setTimeout(() => { if (still()) serverStatus(again, why); }, 20000);
}
function showFirstRoom(){
  const b = gate(`Hello, ${Me.name}. Now a room to talk in.`);
  b.append(roomChoices(() => startApp()));
}
function roomChoices(after){
  const box = el("div", {class:"choice"});
  if (Server.open){
    box.append(el("button", {class:"btn", onclick: () => createForm(box, after)}, el("span", {}, "Start a new room", el("small", {}, "Then add people from this server"))),
      el("p", {class:"note"}, "Rooms other people add you to show up by themselves."),
      el("button", {class:"btn", onclick: async () => { await Server.syncRooms(); if (visibleRooms().length) after(Rooms.list[0]); else toast("Nobody has added you to a room yet."); }}, el("span", {}, "Look again", el("small", {}, "If someone just added you"))));
    return box;
  }
  box.append(
    el("button", {class:"btn", onclick: () => joinForm(box, after)}, el("span", {}, "Join a room", el("small", {}, "Someone gave you a phrase"))),
    el("button", {class:"btn", onclick: () => createForm(box, after)}, el("span", {}, "Start a new room", el("small", {}, "You'll get a phrase to give to the others"))));
  return box;
}
function joinForm(box, after, {vault = false} = {}){
  const pw = passField("jPhrase", "the phrase you were given"); const err = formErr();
  const go = el("button", {class:"btn primary", style:"padding:12px"}, "Join");
  box.replaceChildren(el("label", {class:"lab", for:"jPhrase"}, "Room phrase"), pw.row,
    el("p", {class:"note", style:"margin:0"}, "Capital letters and extra spaces don't matter; the words do."), go, err);
  go.onclick = async () => {
    err.textContent = "";
    if (normPhrase(pw.inp.value).length < 12) return err.textContent = "That phrase looks too short.";
    const done = busy(go, "Unlocking the room…");
    try { if (vault) await Server.claimPrivate(pw.inp.value); const {room, existed} = await Rooms.add(pw.inp.value); if (existed) toast("You're already in that room.");
      if (!vault) Rooms.current = room; await Me.publish(room); after(room); }
    catch (e){ err.textContent = e.message; done(); }
  };
  pw.inp.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); go.click(); } });
  pw.inp.focus();
}
function createForm(box, after){
  const name = el("input", {class:"field", id:"cName", maxlength:60, placeholder:"Book club"});
  const phrase = Server.open ? "" : makePhrase();
  const feats = {notebook: el("input", {type:"checkbox", checked:true}), board: el("input", {type:"checkbox", checked:true})};
  const err = formErr(); const go = el("button", {class:"btn primary", style:"padding:12px"}, "Start the room");
  box.replaceChildren(el("label", {class:"lab", for:"cName"}, "Room name"), name,
    el("label", {class:"lab"}, "In this room"),
    el("label", {class:"chk"}, feats.notebook, el("span", {}, "Shared notebook")),
    el("label", {class:"chk"}, feats.board, el("span", {}, "Whiteboard")),
    Server.open ? null : el("label", {class:"lab"}, "The room's phrase"), Server.open ? null : el("div", {class:"phrase"}, phrase),
    Server.open ? null : el("p", {class:"note", style:"margin:0"}, "Give this to the people who should be in the room, in person or by text, and keep a copy. Anyone with it can get in; nobody without it can, including the server."),
    go, err);
  go.onclick = async () => {
    err.textContent = "";
    if (!name.value.trim()) return err.textContent = "Give the room a name.";
    const done = busy(go, "Lighting it…");
    try {
      const features = {chat: true, notebook: feats.notebook.checked, board: feats.board.checked, diary: true};
      const room = Server.open ? await Server.createRoom(name.value.trim(), features) : (await Rooms.add(phrase, {name: name.value.trim(), features})).room;
      Rooms.current = room; await Me.publish(room);
      if (feats.notebook.checked) await Sync.put(room, "p:" + randHex(6), {title:"Our notebook", html:"", created: Date.now()/1000, updated: Date.now()/1000, createdBy: Me.name, editedBy: Me.name, authors: []});
      after(room);
    } catch (e){ err.textContent = e.message; done(); }
  };
  name.focus();
}
/* bring messages, pages and files from a backup (or the earlier version) into a room */
async function importInto(room, b){
  const n = {messages:0, pages:0, files:0};
  for (const f of b.files || []){
    if (!f.data || !/^[0-9a-f]{16}$/.test(f.id) || room.get("f:" + f.id)) continue;
    const bytes = unb64(f.data), sealed = await Crypt.seal(room.key, bytes, room.id + "|file:" + f.id);
    const r = await Net.fetch(Sync.hubURL(`/hub/blob/${room.id}/${f.id}`), {method:"PUT", headers:{"X-Room-Token": room.token}, body: sealed, timeout: 300000}).catch(() => null);
    await DB.put("blobs", sealed, room.id + "/" + f.id);
    if (!r || !r.ok) continue;
    await Sync.put(room, "f:" + f.id, {id: f.id, name: f.name, type: f.type, size: f.size || bytes.length, author: f.author, ts: f.ts});
    n.files++;
  }
  for (const m of b.messages || []){
    if (!m.uid || m.deleted || room.get("m:" + m.uid)) continue;
    await Sync.put(room, "m:" + m.uid, {uid: m.uid, author: m.author, text: m.text || "", attachments: m.attachments || [], ts: m.ts});
    for (const h of m.hearts || []) await Sync.put(room, `h:${m.uid}:${await personId(h)}`, {on: true, name: h});
    n.messages++;
  }
  for (const p of b.pages || []){
    if (p.deleted) continue;
    const id = /^[0-9a-f]{12}$/.test(p.id) ? p.id : randHex(6);
    const cur = room.get("p:" + id); if (cur && (cur.updated || 0) >= (p.updated || 0)) continue;
    const words = Words.split(htmlText(p.html || ""));
    await Sync.put(room, "p:" + id, {title: p.title || "Untitled page", html: p.html || "", created: p.created, updated: p.updated, createdBy: p.createdBy, editedBy: p.editedBy,
      authors: p.authors || Words.compress(words.map(() => "")), parent: p.parent || ""});
    n.pages++;
  }
  for (const x of b.board || []) { if (x.id && !room.get(`w:${x.id}`)) await Sync.put(room, `w:${x.id}`, x); }
  for (const x of b.extra || []) if (/^(dy|df|fo):[0-9a-f]{12}$/.test(x.k) && !room.get(x.k)){ const d = {...x.d}; delete d.mod; delete d.by; await Sync.put(room, x.k, d); n.pages++; }
  return n;
}
function htmlText(html){ const d = document.createElement("div"); d.innerHTML = sanitize(html); d.querySelectorAll("p,div,br,li,h1,h2,h3,blockquote").forEach(x => x.append(" ")); return d.textContent; }

/* ================================================================ running the app */
/* pop-out windows (PC): Organize menus or a video on their own in a second
   window. That window is light: no chat sync, sounds or notifications, only the one tool. */
const POP = new URLSearchParams(location.search).get("pop") || "";
const POPTAB = POP.startsWith("tab:") ? POP.slice(4) : ""; // a room tab (Watch, Read, Forum...) on its own
/* a popped-out tab tells the main window what it's doing (watching, reading), and the main window
   says it as part of this device's presence, so the others see one of you, not two */
const popChan = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("sl-poptab") : null;
const popFrags = new Map(); // room id → {frag, at, side}
if (popChan) popChan.onmessage = e => { const m = e.data || {}; if (m.room && m.frag) popFrags.set(m.room + "|" + m.side, {room: m.room, frag: m.frag, at: Date.now()}); };
function popFragFor(r){
  let out = {};
  for (const [k, x] of popFrags){ if (Date.now() - x.at > 8000){ popFrags.delete(k); continue; } if (x.room === r.id) out = {...out, ...x.frag}; }
  return out;
}
function popTab(side){
  const r = R(); if (!r) return;
  const w = window.open(location.origin + location.pathname + "?pop=tab:" + encodeURIComponent(side) + "&room=" + encodeURIComponent(r.id), "sl-pop-tab-" + side, "popup,width=1200,height=820");
  if (!w) return toast("The window couldn't open (a pop-up blocker?).");
  // the main window shows something else, so the same video or book isn't open twice
  const other = [...$("#sideTabs").children].find(b => !b.hidden && b.dataset.side !== side);
  if (other) setSide(other.dataset.side); else setView("chat");
}
function popOut(what, size = "width=1200,height=800"){
  const w = window.open(location.origin + location.pathname + "?pop=" + encodeURIComponent(what), "sl-pop-" + what, "popup," + size);
  if (!w) return toast("The window couldn't open (a pop-up blocker?).");
  return true;
}
const popBtn = (what, before) => Device.app || POP ? null : el("button", {class: "btn small", title: "Open this in its own window", onclick: () => { if (popOut(what)) before?.(); }}, "⧉ Pop out");
function popClosed(){ if (POP) window.close(); }
async function startPop(){
  document.body.classList.add("popwin"); applyLook();
  document.title = {menus: "Organize menus", rmenus: "Organize Read menus", mmenus: "Organize Music menus", link: "Video"}[POP] + " · Sol Light";
  try { await Server.loadConfig(); } catch {}
  await MediaHub.load();
  if (POP === "menus") Watch.organize(); else if (POP === "rmenus") Watch.readOrganize(""); else if (POP === "mmenus") Watch.musicOrganize(""); else if (POP === "link"){ const q = new URLSearchParams(location.search); LinkPlay.open(q.get("u") || "", {at: +q.get("t") || 0}); } else window.close();
}
async function startPopTab(){
  const want = new URLSearchParams(location.search).get("room");
  Rooms.current = Rooms.byId(want) || Rooms.current || visibleRooms()[0];
  document.body.classList.add("poptab"); applyLook();
  document.title = (TAB_NAMES[POPTAB] || "Sol Light") + (Rooms.current ? " · " + Rooms.current.title : "") + " · Sol Light";
  Sync.on(onSync);
  Layout.init();
  Sync.start();
  try { await Server.loadConfig(); } catch {}
  selectRoom(Rooms.current);
  setSide(POPTAB, false);
  setInterval(tick, 2000);
  MediaHub.load(); setInterval(() => MediaHub.load(), 10 * 60 * 1000);
}
async function startApp(){
  $("#app").hidden = false; $("#login").hidden = true; $("#loginBody").replaceChildren();
  if (POPTAB){ if (!S.started){ S.started = true; return startPopTab(); } selectRoom(Rooms.current); setSide(POPTAB, false); return; }
  if (POP && !S.started){ S.started = true; return startPop(); }
  if (!Rooms.current || isVault(Rooms.current)) Rooms.current = visibleRooms().find(r => r.id === localStorage.getItem("sl.room")) || visibleRooms()[0] || Rooms.list[0];
  applyLook();
  if (S.started){ selectRoom(Rooms.current); return; }
  S.started = true;
  $("#popTabBtn").hidden = !!(Device.app || POP);
  Sync.on(onSync);
  Layout.init();
  Sync.start();
  await Me.publishAll();
  selectRoom(Rooms.current);
  setInterval(tick, 2000);
  if (BG.ok()){ BG.sync(true); setInterval(() => BG.sync(false), 5000); try { const r = SolLightAndroid.takeRoom(); if (r) hlOpenRoom(r); } catch {} setTimeout(() => hlShare(), 300); }
  setInterval(checkActivity, 15000); checkActivity();
  Music.init(); Intercom.init(); Bookmarks.init(); Voice.init(); serverButtons();
  setInterval(() => Server.syncRooms(), 60000); setInterval(async () => { await Server.loadConfig(); serverButtons(); if (R()) roomLayout(R()); }, 5 * 60000);
  Updater.afterStart(); setTimeout(() => Server.checkUpdate(false), 8000); setInterval(() => Server.checkUpdate(false), 12 * 3600000);
  if (Server.cfg?.motd && localStorage.getItem("sl.motd") !== Server.cfg.motd){ localStorage.setItem("sl.motd", Server.cfg.motd); toast(Server.cfg.motd, 9000); }
  if (Device.desktop){ overlayReplies(); setInterval(overlayKeepSync, 1000); addEventListener("blur", () => setTimeout(overlayKeepSync, 100)); addEventListener("focus", overlayKeepSync); } MediaHub.load(); setInterval(() => MediaHub.load(), 10 * 60 * 1000);
}
function onSync(ev, room, k, d, prev, local){
  if (ev === "online"){ renderNet(); return; }
  if (ev === "rec"){
    if (!local && k.startsWith("m:") && d && d.author !== Me.name && !prev && !d.deleted) arrived(room, d);
    if (k.startsWith("m:") && d && !prev && !d.deleted && Math.abs(Date.now() / 1000 - (d.ts || 0)) < 600) { Watch.bubble(room, d); LinkPlay.bubble(room, d); }
    if (k.startsWith("ic:") && !prev) Intercom.onRecord(room, k, d, local);
    if (k.startsWith("rx:")){ room.rxIndex = null; if (room === R()) renderMessages(); }
    if (room === R()) Files.changed(k);
    Forum.changed(room, k, d, local);
    Journal.changed(room, k, d, local);
    pageRecChanged(room, k, d, local);
    SplitPage.recChanged(room, k, d, local);
    return;
  }
  if (ev === "conflict") SplitPage.conflict(room, k, local, prev);
  if (ev === "stored") SplitPage.stored(room, k, d);
  if (ev === "conflict"){ if (S.page && room === S.page.room && k === S.page.pre + S.page.id){ S.page.baseQ = local; showConflict(d, prev, true); } return; }
  if (ev === "stored"){ if (S.page && room === S.page.room && k === S.page.pre + S.page.id){ S.page.baseQ = d; } if (room === R()) renderDelivery(); return; }
  if (ev === "synced"){ renderAll(); Media.synced(); Voice.synced(); }
  if (ev === "signal"){ if (d && d.vc) Voice.onSignal(room, k, d); else Media.onSignal(room, k, d); }
}
let renderQueued = false;
function renderAll(){
  if (renderQueued) return; renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (isVault(R()) && visibleRooms().length){ selectRoom(visibleRooms()[0]); return; }
    if (R() && S.layoutKey !== R().id + JSON.stringify(R().meta.features || null)) roomLayout(R());
    renderRoomTabs(); renderPeople(); renderMessages(); renderPresence(); renderMeBtn();
    if (S.view !== "chat" || innerWidth >= 900){ if (S.side === "note" || S.side === "diary") renderDocs(); else if (S.side === "board") Board.render(); else if (S.side === "watch") Watch.render(); else if (S.side === "read") Read.render(); else if (S.side === "files") Files.render(); }
    Layout.render();
    renderFilesIfOpen();
  });
}
function tick(){
  const r = R(); if (!r) return;
  const typing = Date.now() - S.lastType < 4000;
  const vis = !document.hidden;
  if (POPTAB){ // a popped-out tab: what it's doing goes to the main window, which says it for this device
    const frag = {...Watch.presence(r), ...LinkPlay.presence(r), ...Read.presence(r), ...(S.side === "note" && S.page?.pre === "p:" ? {page: S.page.id} : {})};
    try { popChan?.postMessage({room: r.id, side: POPTAB, frag}); } catch {}
    Sync.setPresence(r, {pid: Me.pid, name: Me.name, ui: false, ...frag});
    if (vis) markRead(r);
    return;
  }
  Sync.setPresence(r, {pid: Me.pid, name: Me.name, ui: vis, typing, page: sideVisible() && S.side === "note" && S.page?.pre === "p:" ? S.page.id : "", view: S.view, ...Media.presence(r), ...Watch.presence(r), ...Music.presence(r), ...LinkPlay.presence(r), ...Read.presence(r), ...Voice.presence(r), ...popFragFor(r)});
  for (const o of Rooms.list) if (o !== r) Sync.setPresence(o, {pid: Me.pid, name: Me.name, ui: false, ...Media.presence(o), ...Watch.presence(o), ...Music.presence(o), ...LinkPlay.presence(o), ...Read.presence(o), ...Voice.presence(o)});
  S.typingSent = typing;
  renderPresence(); renderPeople();
  if (vis) markRead(r);
}
function renderNet(){
  const nb = $("#netbar");
  if (!Device.hubs.length){ nb.hidden = false; nb.textContent = "No server address yet: messages stay on this device until you add one in Settings › This device."; return; }
  if (Sync.online){ nb.hidden = true; return; }
  nb.hidden = false; nb.textContent = "Can't reach the server right now. Everything you write is kept here and goes out as soon as it's back.";
}

/* ---- rooms */
function selectRoom(room){
  if (!room) return;
  if (S.dirty && S.page) savePage();
  SplitPage.flush();
  Rooms.current = room; localStorage.setItem("sl.room", room.id); glowRooms.delete(room.id);
  S.nodes.clear(); S.showAll.clear(); S.page = null; S.stick = true;
  roomLayout(room); Files.roomChanged();
  Board.mount(room);
  Layout.roomChanged();
  renderAll(); toBottom();
}
/* ---- the order of the room tabs: each person's own, kept on this device */
const TAB_DEFAULT = ["watch", "read", "forum", "note", "diary", "board", "files"];
const TAB_NAMES = {watch: "Watch", read: "Read", forum: "Forum", note: "Notebook", diary: "Journal", board: "Board", files: "Files"};
const TabOrder = {
  get(){
    let o = []; try { o = JSON.parse(localStorage.getItem("sl.tabOrder") || "[]"); } catch {}
    o = o.filter(t => TAB_DEFAULT.includes(t));
    return [...o, ...TAB_DEFAULT.filter(t => !o.includes(t))];
  },
  set(o){ localStorage.setItem("sl.tabOrder", JSON.stringify(o)); this.apply(); },
  apply(){
    const o = this.get();
    for (const [box, key] of [[$("#sideTabs"), "side"], [$("#tabs"), "view"]]){
      if (!box) continue;
      for (const t of o){ const b = box.querySelector(`[data-${key}="${t}"]`); if (b) box.append(b); }
    }
  },
  /* drag a tab onto another to move it there (on a computer) */
  wire(){
    const box = $("#sideTabs"); if (!box || box.dataset.wired) return; box.dataset.wired = "1";
    let dragged = null;
    for (const b of box.children){
      b.draggable = true; b.title = "Drag to change the order";
      b.addEventListener("dragstart", e => { dragged = b.dataset.side; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragged); b.classList.add("dragging"); });
      b.addEventListener("dragend", () => { b.classList.remove("dragging"); dragged = null; });
      b.addEventListener("dragover", e => { if (dragged && dragged !== b.dataset.side){ e.preventDefault(); e.dataTransfer.dropEffect = "move"; } });
      b.addEventListener("drop", e => {
        e.preventDefault(); if (!dragged || dragged === b.dataset.side) return;
        const o = this.get().filter(t => t !== dragged);
        const r = b.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
        o.splice(o.indexOf(b.dataset.side) + (after ? 1 : 0), 0, dragged);
        this.set(o);
      });
    }
  },
  /* Settings: move tabs up and down (works on phones too) */
  section(){
    const list = el("div", {class: "taborder"});
    const draw = () => {
      const o = this.get();
      list.replaceChildren(...o.map((t, i) => el("div", {class: "setrow"}, el("label", {}, TAB_NAMES[t]),
        el("div", {}, el("button", {class: "btn icon", disabled: i === 0, "aria-label": "Move " + TAB_NAMES[t] + " up", onclick: () => { o.splice(i - 1, 0, o.splice(i, 1)[0]); this.set(o); draw(); }}, "↑"),
          el("button", {class: "btn icon", disabled: i === o.length - 1, "aria-label": "Move " + TAB_NAMES[t] + " down", onclick: () => { o.splice(i + 1, 0, o.splice(i, 1)[0]); this.set(o); draw(); }}, "↓")))));
    };
    draw();
    return el("section", {}, el("h3", {}, "Tab order"),
      el("p", {class: "note"}, "The order of the room tabs on this device. On a computer you can also drag the tabs themselves."),
      list, el("div", {class: "setrow", style: "justify-content:flex-end"}, el("button", {class: "btn", onclick: () => { localStorage.removeItem("sl.tabOrder"); this.apply(); draw(); }}, "Back to the usual order")));
  },
};

function roomLayout(room){
  const rf = room.meta.features || {};
  TabOrder.wire(); TabOrder.apply();
  const feats = TabOrder.get().filter(f => Server.on(SERVER_FEATURE[f]) && (
    f === "forum" ? rf.forum !== false && !isVault(room)
    : f === "files" ? rf.files !== false && !isVault(room)
    : f === "watch" ? rf.watch !== false && MediaHub.kind("video").length > 0
    : f === "read" ? rf.read !== false && MediaHub.libs.some(l => l.kind === "comics" || l.kind === "books")
    : f === "diary" ? rf[f] !== false : room.feature(f === "note" ? "notebook" : f)));
  const pref = POPTAB || localStorage.getItem("sl.side") || "note";
  S.side = feats.includes(pref) ? pref : feats.includes(S.side) ? S.side : feats[0] || "note";
  S.layoutKey = room.id + JSON.stringify(room.meta.features || null);
  $("#layout").classList.toggle("solo", !feats.length);
  for (const b of $("#sideTabs").children) b.hidden = !feats.includes(b.dataset.side);
  for (const b of $("#tabs").children) b.hidden = b.dataset.view !== "chat" && !feats.includes(b.dataset.view);
  $("#tabs").hidden = !feats.length && innerWidth < 900;
  if (S.view !== "chat" && !feats.includes(S.view)) S.view = "chat";
  if (Layout.split && S.side === Layout.split) S.side = feats.includes("note") ? "note" : S.side;
  setView(S.view); setSide(S.side, false);
  for (const b of $("#sideTabs").children) delete b.dataset.splitHid;
  Layout.apply();
}
function renderRoomTabs(){
  if (typeof TopBar !== "undefined") TopBar.rooms();
  const total = visibleRooms().reduce((t, r) => t + (r === R() && !document.hidden ? 0 : unreadCount(r)), 0);
  document.title = POPTAB ? (TAB_NAMES[POPTAB] || "Sol Light") + (R() ? " · " + R().title : "") + " · Sol Light" : total ? `(${total}) Sol Light` : "Sol Light";
}
function lastRead(r){ return +(localStorage.getItem("sl.read:" + r.id) || 0); }
function unreadCount(r){ const lr = lastRead(r); return r.list("m:").filter(m => !m.deleted && m.author !== Me.name && m.ts > lr).length; }
let seenPushed = {};
function markRead(r){
  const msgs = r.list("m:").filter(m => !m.deleted); if (!msgs.length) return;
  const last = Math.max(...msgs.map(m => m.ts));
  if (last > lastRead(r)){ localStorage.setItem("sl.read:" + r.id, String(last)); renderRoomTabs(); }
  const cur = r.get("s:" + Me.pid);
  if ((!cur || cur.ts < last) && seenPushed[r.id] !== last){ seenPushed[r.id] = last; Sync.put(r, "s:" + Me.pid, {ts: last, name: Me.name}); }
}
function renderPeople(){
  const r = R(); if (!r) return;
  $("#people").replaceChildren(...othersIn(r).map(p => {
    const pr = presenceOf(r, p), here = pr && pr.ui && Date.now() - pr.at < 60000;
    const anyRoom = here || Rooms.list.some(o => { const x = presenceOf(o, p); return x && Date.now() - x.at < 60000; });
    const st = statusText(p);
    return el("div", {class:"person"}, avatarEl(p, {dot: anyRoom, card: true}),
      el("div", {class:"who"}, cardName(p), el("span", {}, st || (here ? "here" : anyRoom ? "around" : "away"))));
  }));
}
function renderMeBtn(){
  const st = statusText(Me.profile());
  $("#meBtn").replaceChildren(avatarEl(Me.profile()), el("span", {class:"st"}, st || "Set a status"));
}
function renderPresence(){
  const r = R(); if (!r) return;
  const typers = othersIn(r).filter(p => { const pr = presenceOf(r, p); return pr && pr.typing && Date.now() - pr.at < 10000; }).map(p => p.name);
  const ty = $("#typing");
  if (typers.length){ const t = `${typers.join(" and ")} ${typers.length > 1 ? "are" : "is"} writing`; if (ty.dataset.t !== t){ ty.dataset.t = t; ty.replaceChildren(t, el("span", {class:"dots"}, el("span"), el("span"), el("span"))); } }
  else { ty.dataset.t = ""; ty.replaceChildren(); }
  const who = $("#nbWho"); who.className = ""; who.textContent = "";
  if (S.page && S.page.pre === "p:"){ const on = othersIn(r).filter(p => { const pr = presenceOf(r, p); return pr && pr.page === S.page.id && Date.now() - pr.at < 30000; }).map(p => p.name);
    if (on.length){ who.className = "here"; who.textContent = `${on.join(" and ")} ${on.length > 1 ? "are" : "is"} on this page`; } }
  const others = othersIn(r).map(p => p.name);
  const ph = others.length ? `Write to ${others.join(", ")}…` : `Write in ${r.title}…`;
  $("#input").placeholder = innerWidth < 600 && ph.length > 18 ? "Write…" : ph; // a long one wraps and gets cut off on phones
}

/* ---- arrivals */
let actx;
function chime(){
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const now = actx.currentTime;
    [[784, 0], [1175, .12]].forEach(([f, d]) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = "sine"; o.frequency.value = f; g.gain.setValueAtTime(0, now + d);
      g.gain.linearRampToValueAtTime(.08, now + d + .02); g.gain.exponentialRampToValueAtTime(.0001, now + d + 1.4);
      o.connect(g).connect(actx.destination); o.start(now + d); o.stop(now + d + 1.5);
    });
  } catch {}
}
function arrived(room, m){
  // the time on a message is the sender's clock, which can be a few minutes off from this one:
  // only skip ones that are clearly old (from catching up after being offline)
  if (!S.started || S.notified.has(m.uid) || Math.abs(Date.now()/1000 - m.ts) > 900) return;
  S.notified.add(m.uid);
  if (S.set.sound) chime();
  glowFor(room); Layout.arrived(room);
  alertArrival(room, `${m.author} · ${room.title}`, m.text || (m.gif ? "GIF" : m.attachments?.length ? "Sent something" : ""), false, m.author);
}
/* the chat box glows when a message lands; another room's tab glows until you open it */
const glowRooms = new Set();
function glowFor(room){
  if (S.set.msgGlow === false) return;
  if (room === R()){ const p = $("#chatPanel"); p.classList.remove("glowing"); void p.offsetWidth; p.classList.add("glowing"); }
  else { glowRooms.add(room.id); renderRoomTabs(); }
}
/* on Windows: a card on top of the screen, over games and videos (see overlay_windows.go) */
function overlay(title, body, extra = {}){
  fetch("/api/local/overlay", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify({name: title, text: body || "", color: "", ...extra})}).catch(() => {});
}
// keep the chat box on top of the screen while Sol Light isn't in front (Settings), so a chat can be started from a game
let keepLast = "", keepSent = 0;
function overlayKeepSync(){
  const away = document.hidden || !document.hasFocus();
  const list = visibleRooms().filter(r => !isVault(r));
  const rooms = list.map(r => ({id: r.id, title: r.title}));
  // the last few messages of each room, so clicking the box shows what was said
  const recent = {}, avatars = {};
  for (const r of list){
    const ms = r.list("m:").filter(m => !m.deleted && (m.text || m.gif || m.attachments?.length)).sort((a, b) => a.ts - b.ts).slice(-6);
    recent[r.id] = ms.map(m => ({name: m.author === Me.name ? "You" : m.author, text: m.text || (m.gif ? "GIF" : "Sent something"), mine: m.author === Me.name}));
    for (const m of ms){ const n = m.author === Me.name ? "You" : m.author; if (!(n in avatars)) avatars[n] = profileByName(r, m.author)?.avatar || ""; }
  }
  const st = {show: S.set.overlay === true && S.set.overlayKeep === true && away && rooms.length > 0, rooms, room: R() && !isVault(R()) ? R().id : "", recent, avatars};
  const key = JSON.stringify(st);
  if (key === keepLast && Date.now() - keepSent < 10000) return;
  keepLast = key; keepSent = Date.now();
  fetch("/api/local/overlay-keep", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: key}).catch(() => {});
}
// answers typed into the overlay come back here to be sent
async function overlayReplies(){
  for (;;){
    try {
      const r = await fetch("/api/local/overlay-replies", {credentials: "same-origin"});
      const j = await r.json();
      for (const x of j.replies || []){
        const room = Rooms.list.find(o => o.id === x.room); if (!room || !x.text) continue;
        const uid = randHex(12), d = /^\/roll/i.test(x.text.trim()) ? rollDice(x.text.trim()) : null;
        if (d) await Sync.put(room, "m:" + uid, {uid, author: Me.name, kind: "roll", roll: {expr: d.expr, total: d.total, breakdown: d.breakdown, nat: d.nat}, text: d.text, attachments: [], ts: Date.now() / 1000});
        else await Sync.put(room, "m:" + uid, {uid, author: Me.name, text: x.text, attachments: [], ts: Date.now() / 1000});
        try { Links.attach(room, uid); } catch {}
        if (room === R()) renderMessages();
      }
    } catch { await new Promise(r => setTimeout(r, 5000)); }
  }
}
function alertArrival(room, title, body, force = false, who = ""){
  if (POPTAB) return; // the main window does the sounds and notifications
  const unfocused = document.hidden || !document.hasFocus();
  if (!unfocused && room === R() && !force && !Layout.chatHidden()) return;
  if (Device.desktop && S.set.flash !== false && unfocused) fetch("/api/local/flash", {method: "POST", credentials: "same-origin"}).catch(() => {});
  if (Device.desktop && S.set.overlay === true && unfocused)
    overlay(who || title, body, {room: room.id, roomName: room.title, avatar: who ? (profileByName(room, who)?.avatar || "") : ""});
  if (window.SolLightAndroid){
    if (BG.on() && window.hlAppHidden) return; // the background listener shows it
    if (unfocused || room !== R() || window.hlAppHidden) try { SolLightAndroid.notify(title, body); } catch {}
    return;
  }
  if (!S.set.notify || !("Notification" in window) || Notification.permission !== "granted" || !unfocused) return;
  const opts = {body, icon: "/icon-192.png", badge: "/icon-192.png", tag: "hl-" + room.id};
  if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.ready.then(r => r.showNotification(title, opts)).catch(() => {});
  else try { new Notification(title, opts); } catch {}
}
$("#chatPanel").addEventListener("animationend", e => { if (e.target.id === "chatPanel") e.target.classList.remove("glowing"); });
document.addEventListener("visibilitychange", () => { renderRoomTabs(); if (!document.hidden){ Sync.kick(); } else { BG.sync(true); try { Watch.save?.(); WatchLog.flush(); } catch {} } });

/* ---- Android: a small listener keeps watching for messages while the app is closed or the
   screen is off, and shows notifications. It gets the rooms' keys so it can say who wrote what. */
const BG = {
  last: "",
  ok: () => !!(window.SolLightAndroid && SolLightAndroid.watch),
  on: () => BG.ok() && S.set.bgNotify !== false,
  async sync(force){
    if (!BG.ok() || !S.started) return;
    if (!BG.on()){ if (BG.last !== "off"){ BG.last = "off"; try { SolLightAndroid.unwatch(); } catch {} } return; }
    const rooms = Rooms.list.filter(r => !isVault(r));
    const hubs = [Device.hub, ...Device.hubs].filter((h, i, a) => h && a.indexOf(h) === i);
    const sig = JSON.stringify([hubs, Me.name, rooms.map(r => [r.id, r.title]), S.set.bgInstant !== false, Server.token]);
    if (!force && sig === BG.last) return;
    BG.last = sig;
    const cfg = {hubs, session: Server.token, client: Device.client, me: Me.name, instant: S.set.bgInstant !== false, rooms: rooms.map(r => ({id: r.id, token: r.token, key: b64(r.keyRaw), name: r.title, since: r.since || 0}))};
    const keep = (await Device.lockState()) !== "pin"; // with a PIN, the keys stay in memory only
    try { SolLightAndroid.watch(JSON.stringify(cfg), keep); } catch {}
  },
  status(){ try { return JSON.parse(SolLightAndroid.watchStatus()); } catch { return {}; } },
};
/* battery (Android): a minute after the app goes out of sight, the page stops (timers, checks with
   the server, drawing) unless something needs it: a call or voice channel, an upload, read-aloud,
   messages still waiting to go out. The phone's own listener keeps the notifications and Intercom
   coming, and music plays in its own service. Opening the app wakes the page. */
let sleepT = 0;
function sleepWhenIdle(){
  clearTimeout(sleepT);
  sleepT = setTimeout(async () => {
    if (!window.hlAppHidden || !SolLightAndroid.sleepWeb) return;
    let waiting = 0; try { waiting = (await DB.all("outbox")).length; } catch {}
    const busy = Media.active || Voice.active || Music.together() || MediaHub.sending > 0 || Read.speaking || waiting > 0 || Sync.flushing;
    if (busy) return sleepWhenIdle(); // look again in a minute
    try { Watch.save?.(); WatchLog.flush(); } catch {}
    SolLightAndroid.sleepWeb();
  }, 60000);
}
window.hlOnHide = () => { window.hlAppHidden = true; BG.sync(true); if (BG.ok()) sleepWhenIdle(); };
window.hlOnShow = () => { window.hlAppHidden = false; clearTimeout(sleepT); Sync.kick(); };
/* "Share to Sol Light" from another Android app: pick the room, then it waits in the message box */
window.hlShare = () => {
  if (!S.started) return; // picked up once the app has started
  let d; try { d = JSON.parse(SolLightAndroid.takeShare() || "null"); } catch {} if (!d) return;
  const files = (d.files || []).map(f => { const b = unb64(f.data); return new File([b], f.name || "shared", {type: f.type || "application/octet-stream"}); });
  const drop = r => {
    closeModal(); selectRoom(r); setView("chat");
    if (files.length) addPending(files);
    const inp = $("#input");
    if (d.text){ inp.value = inp.value ? inp.value + "\n" + d.text : d.text; inp.dispatchEvent(new Event("input", {bubbles: true})); }
    inp.focus();
    if (d.skipped) toast(`Too big to share here: ${d.skipped}`);
  };
  const rooms = visibleRooms();
  if (!rooms.length) return toast("Join a room first, then share again.");
  if (rooms.length === 1) return drop(rooms[0]);
  modal("Share to which room?", body => {
    const what = files.length ? `${files.length} ${files.length === 1 ? "file" : "files"}${d.text ? " and text" : ""}` : "this";
    body.append(el("p", {class: "note"}, `Where should ${what} go? You can add a message before sending.`),
      ...rooms.map(r => el("button", {class: "btn", style: "width:100%;justify-content:flex-start;margin-bottom:8px", onclick: () => drop(r)}, r.title)));
  });
};
window.hlOpenRoom = id => { const r = Rooms.byId(id); if (r && !isVault(r) && S.started) selectRoom(r); };

function bgRow(){
  const st = BG.status();
  const box = el("div", {});
  box.append(
    el("div", {class: "setrow"}, el("label", {}, "Notify me when Sol Light is closed or the screen is off"),
      el("input", {type: "checkbox", class: "switch", checked: S.set.bgNotify !== false, onchange: e => { S.set.bgNotify = e.target.checked; saveSettings(); BG.sync(true); setTimeout(() => box.replaceWith(bgRow()), 600); }})),
    S.set.bgNotify !== false ? el("p", {class: "note", style: "margin:0 0 6px"}, st.status === "listening" ? "Listening for messages." : st.status === "off" || !st.status ? "Starting…" : "Can't reach the server right now; it keeps trying.",
      " A small “listening” notice stays in your notification shade while this is on; Android needs it to keep Sol Light awake.") : null,
    S.set.bgNotify !== false ? el("div", {class: "setrow"}, el("label", {}, "Instant notifications (keeps the phone a little more awake, so uses more battery)"),
      el("input", {type: "checkbox", class: "switch", checked: S.set.bgInstant !== false, onchange: e => { S.set.bgInstant = e.target.checked; saveSettings(); BG.sync(true); }})) : null,
    S.set.bgNotify !== false && st.battery === false ? el("div", {class: "setrow"},
      el("span", {class: "note", style: "margin:0"}, "Android may still put Sol Light to sleep to save battery. To stop that, choose Battery › Unrestricted on the page this opens."),
      el("button", {class: "btn", onclick: () => { try { SolLightAndroid.batteryExempt(); } catch {} }}, "Let it run")) : null);
  return box;
}

/* ================================================================ views */
function sideVisible(){ return innerWidth >= 900 ? !$("#layout").classList.contains("solo") : S.view !== "chat"; }
function setView(v){
  if (S.view === "watch" && v !== "watch" && innerWidth < 900) Watch.hidden();
  S.view = v; $("#layout").dataset.view = v;
  for (const x of $("#tabs").children) x.setAttribute("aria-pressed", x.dataset.view === v);
  if (v !== "chat") setSide(v);
  if (v === "chat") setTimeout(toBottom, 0);
}
function setSide(s, remember = true){
  Layout.sideChanged(s);
  S.side = s; if (remember && !POPTAB) localStorage.setItem("sl.side", s);
  for (const b of $("#sideTabs").children) b.setAttribute("aria-pressed", b.dataset.side === s);
  const docMode = s === "diary" ? "diary" : "note";
  if ((s === "note" || s === "diary") && Docs.mode !== docMode){ if (S.dirty){ clearTimeout(markDirty.t); savePage(); } Docs.mode = docMode; S.page = null; }
  $("#noteView").hidden = !(s === "note" || s === "diary"); if (Layout.split !== "board") $("#boardView").hidden = s !== "board"; if (Layout.split !== "watch"){ $("#watchView").hidden = s !== "watch"; if (s !== "watch") Watch.hidden(); }
  if (Layout.split !== "read"){ $("#readView").hidden = s !== "read"; if (s !== "read") Read.hidden(); }
  $("#filesView").hidden = s !== "files";
  $("#forumView").hidden = s !== "forum"; if (s !== "forum") Forum.hidden();
  if (s === "note" || s === "diary") renderDocs(); else if (s === "board") Board.show(); else if (s === "watch") Watch.render(); else if (s === "read") Read.render(); else if (s === "files") Files.render(); else if (s === "forum") Forum.render();
}
$("#tabs").addEventListener("click", e => { const b = e.target.closest("button[data-view]"); if (b) setView(b.dataset.view); });
$("#sideTabs").addEventListener("click", e => { const b = e.target.closest("button[data-side]"); if (b) setSide(b.dataset.side); });
// ⧉ pop out the tab that's showing (PCs and browsers; the phone app has one screen)
$("#popTabBtn").onclick = () => popTab(S.side);
$("#addRoom").onclick = () => modal("Rooms", body => body.append(roomChoices(room => { closeModal(); selectRoom(room); })));
let resizeT; addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (R()) roomLayout(R()); }, 200); });

/* ================================================================ messages */
const scroller = $("#scroller");
// at the newest message the chat stays there, also while pictures above it load; only scrolling up lets go
let lastTop = 0;
scroller.addEventListener("scroll", () => {
  const top = scroller.scrollTop;
  if (scroller.scrollHeight - top - scroller.clientHeight < 90) S.stick = true;
  else if (top < lastTop - 1) S.stick = false;
  lastTop = top;
});
function toBottom(){ scroller.scrollTop = scroller.scrollHeight; }
if ("ResizeObserver" in window) new ResizeObserver(() => { if (S.stick) toBottom(); }).observe($("#msgList"));
/* reactions besides the heart: one record per person, message and emoji, "rx:<msg>:<person>:<n>" */
const REACTS = ["👍", "👎", "😂", "😮", "😢", "😡", "🎉", "🔥", "🙏", "👀"];
function reactions(r, m){
  if (!r.rxIndex){ // who reacted how, for every message at once (built again when one changes)
    r.rxIndex = new Map();
    for (const [k, v] of r.recs){
      if (!k.startsWith("rx:") || !v.d?.on) continue;
      const [, uid, , n] = k.split(":"); const e = REACTS[+n]; if (!e) continue;
      let x = r.rxIndex.get(uid); if (!x) r.rxIndex.set(uid, x = new Map());
      (x.get(e) || x.set(e, []).get(e)).push(v.d.name);
    }
  }
  return r.rxIndex.get(m.uid) || new Map();
}
async function react(m, e){
  const r = R(), n = REACTS.indexOf(e); if (n < 0) return;
  const k = `rx:${m.uid}:${Me.pid}:${n}`, cur = r.get(k);
  r.rxIndex = null;
  await Sync.put(r, k, {on: !(cur && cur.on), name: Me.name}); renderMessages();
}
function reactPicker(m, at){
  document.querySelector(".rx-pick")?.remove();
  const mine = reactions(R(), m);
  const box = el("div", {class: "rx-pick glass", role: "menu"}, ...REACTS.map(e => el("button", {class: (mine.get(e) || []).includes(Me.name) ? "on" : "", title: e, onclick: () => { box.remove(); react(m, e); }}, e)));
  document.body.append(box);
  const b = at.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.right - w)) + "px";
  box.style.top = (b.top - h - 6 > 8 ? b.top - h - 6 : b.bottom + 6) + "px";
  setTimeout(() => addEventListener("pointerdown", function off(e){ if (!box.contains(e.target)){ box.remove(); removeEventListener("pointerdown", off, true); } }, true), 0);
}
function hearts(r, m){ const out = []; for (const [k, v] of r.recs) if (k.startsWith("h:" + m.uid + ":") && v.d?.on) out.push(v.d.name); return out; }
function renderMessages(opts = {}){
  const r = R(); if (!r) return;
  let list = r.list("m:").filter(m => !m.deleted).sort((a,b) => a.ts - b.ts || (a.uid < b.uid ? -1 : 1));
  const older = !S.showAll.has(r.id) && list.length > 250;
  if (older) list = list.slice(-250);
  $("#olderBtn").hidden = !older;
  const wasStick = S.stick, oldH = scroller.scrollHeight, oldTop = scroller.scrollTop;
  const out = []; let lastDay = "", prev = null;
  for (const m of list){
    const day = new Date(m.ts*1000).toDateString();
    if (day !== lastDay){
      const dk = "day:" + day, label = fmtDay(m.ts); let d = S.nodes.get(dk);
      if (!d || d.key !== label) S.nodes.set(dk, d = {key: label, node: el("div", {class:"day"}, label)});
      out.push(d.node); lastDay = day; prev = null;
    }
    const cont = prev && prev.author === m.author && m.ts - prev.ts < 300;
    const hs = hearts(r, m), prof = profileByName(r, m.author);
    const key = JSON.stringify([m.mod, cont, hs, prof?.avatar?.length, m.pv && m.pv.img || !!m.pv, [...reactions(r, m)]]);
    let c = S.nodes.get(m.uid);
    if (!c || (c.key !== key && !c.node.querySelector(".text-edit"))){ c = {key, node: msgNode(r, m, cont, hs, prof)}; S.nodes.set(m.uid, c); }
    out.push(c.node); prev = m;
  }
  // only touched when something changed, so text being selected in the chat stays selected
  const box = $("#msgList"), have = [...box.children].filter(n => !n.classList.contains("deliv"));
  if (have.length !== out.length || have.some((n, i) => n !== out[i])){
    const used = new Set(out);
    for (const n of [...box.children]) if (!used.has(n)) n.remove();
    let at = box.firstChild; // the ones that stay aren't moved, so what's being read or written stays put
    for (const n of out){ if (n === at) at = at.nextSibling; else box.insertBefore(n, at); }
    // messages no longer shown are let go, with their pictures
    for (const [k, c] of S.nodes) if (!used.has(c.node)) S.nodes.delete(k);
  }
  if (!list.length) $("#msgList").append(el("p", {class:"empty-chat"}, `Nothing here yet. Say something.`));
  if (opts.keep) scroller.scrollTop = oldTop + (scroller.scrollHeight - oldH);
  else if (wasStick || opts.bottom) toBottom();
  renderDelivery();
}
$("#olderBtn").onclick = () => { S.showAll.add(R().id); renderMessages({keep:true}); };
function linkify(text){
  const frag = [], re = /\bhttps?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g; let i = 0, m;
  while ((m = re.exec(text))){ frag.push(text.slice(i, m.index)); frag.push(el("a", {href: m[0], target:"_blank", rel:"noopener noreferrer"}, m[0])); i = m.index + m[0].length; }
  frag.push(text.slice(i)); return frag;
}
/* pictures and videos in lists load when they come near the screen, not all at once */
const lazyIO = "IntersectionObserver" in window ? new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting){ lazyIO.unobserve(e.target); e.target._load?.(); } }, {rootMargin: "400px 0px"}) : null;
function whenSeen(node, fn){ if (!lazyIO) return fn(); node._load = fn; lazyIO.observe(node); }
/* Pictures and videos in the chat are let go again once they're far from the screen, and come back
   when they're near it. Their place keeps its size, so the chat doesn't jump. */
const chatIO = "IntersectionObserver" in window ? new IntersectionObserver(es => { for (const e of es) e.isIntersecting ? e.target._show() : e.target._hide(); }, {root: scroller, rootMargin: "1500px 0px"}) : null;
function chatMedia(node, getURL){
  let near = false, busy = false, tries = 0;
  const free = () => { node.style.width = node.style.height = ""; };
  const show = async () => {
    near = true; if (busy || node.getAttribute("src")) return;
    busy = true;
    try { const u = await getURL(); if (near) node.src = u; }
    catch { if (++tries < 40) setTimeout(() => { if (near) show(); }, 3000); }
    finally { busy = false; }
  };
  node._show = show;
  node._hide = () => {
    near = false;
    if (!node.getAttribute("src") || !node.isConnected || !node.offsetWidth) return; // the chat itself is hidden: nothing to measure
    if (node.tagName === "VIDEO" && (!node.paused || node.currentTime > 0 || document.pictureInPictureElement === node)) return; // someone is watching it
    node.style.width = node.offsetWidth + "px"; node.style.height = node.offsetHeight + "px";
    node.removeAttribute("src"); if (node.tagName === "VIDEO") node.load();
  };
  node.addEventListener(node.tagName === "VIDEO" ? "loadeddata" : "load", free);
  if (chatIO) chatIO.observe(node); else show();
  return node;
}
Sync.inUse = u => !!document.querySelector(`[src="${u}"]`) || [...S.nodes.values()].some(c => c.node.querySelector?.(`[src="${u}"]`));
// opts.thumb: show a small copy (the full picture opens in the lightbox); opts.lazy: wait until it's near the screen
function fileImg(room, id, attrs = {}, opts = {}){
  const im = el("img", {alt: attrs.alt || "", ...attrs});
  let tries = 0;
  const load = () => (opts.thumb ? Sync.thumbURL(room, id, opts.thumb) : Sync.fileURL(room, id)).then(u => { im.src = u; }).catch(() => { if (++tries < 40) setTimeout(load, 3000); });
  opts.lazy ? whenSeen(im, load) : load(); return im;
}
function msgNode(r, m, cont, hs, prof){
  const mine = m.author === Me.name;
  const bubble = el("div", {class:"bubble"});
  const files = (m.attachments || []).map(id => r.get("f:" + id)).filter(f => f && !f.deleted);
  if (files.length){
    const isVid = f => /^video\//.test(f.type || "");
    const imgs = files.filter(isImg), vids = files.filter(isVid), rest = files.filter(f => !isImg(f) && !isVid(f));
    const box = el("div", {class:"atts" + (imgs.length + vids.length === 1 && !rest.length ? " single" : "")});
    for (const f of imgs){ const im = chatMedia(el("img", {alt: f.name, onclick: () => openLightbox(f.id)}), () => Sync.thumbURL(r, f.id, 720)); im.addEventListener("load", () => { if (S.stick) toBottom(); }); box.append(im); }
    for (const f of vids){
      const v = el("video", {controls: true, playsinline: true, preload: "metadata", title: f.name});
      let tries = 0; const load = () => Sync.fileURL(r, f.id).then(u => { v.src = u; }).catch(() => { if (++tries < 40) setTimeout(load, 3000); });
      if ((f.size || 0) > 12 * 1048576){ // big videos wait for a click, so they aren't held in memory just for being in the chat
        const ph = el("button", {class: "vid-wait", title: "Play " + f.name}, el("span", {class: "vid-play"}, "▶"), el("span", {}, f.name), el("small", {}, fmtSize(f.size)));
        ph.onclick = () => { ph.replaceWith(v); v.autoplay = true; load(); };
        box.append(ph); continue;
      }
      chatMedia(v, () => Sync.fileURL(r, f.id));
      v.addEventListener("loadedmetadata", () => {
        if (v.duration === Infinity){ const back = () => { v.removeEventListener("timeupdate", back); v.currentTime = 0; }; v.addEventListener("timeupdate", back); v.currentTime = 1e9; }
        if (S.stick) toBottom();
      });
      box.append(v);
    }
    for (const f of rest) box.append(fileChip(r, f));
    bubble.append(box);
  }
  if (m.gif && typeof Gifs !== "undefined"){ const g = Gifs.node(m.gif, {mine}); if (g) bubble.append(g); }
  if (m.kind === "roll" && m.roll) bubble.append(rollNode(m));
  else if (m.text) bubble.append(el("div", {class:"text"}, linkify(m.text)));
  if (m.pv && m.pv.u) bubble.append(Links.card(r, m.pv));
  const meta = el("div", {class:"meta"});
  if (!mine && !cont) meta.append(cardMark(el("span", {class:"who"}, m.author), prof || {name: m.author}));
  meta.append(el("time", {title: new Date(m.ts*1000).toLocaleString()}, fmtTime(m.ts)));
  if (hs.length) meta.append(el("span", {class:"hearts", title: "Loved by " + hs.join(" and ")}, "♥".repeat(Math.min(hs.length, 5))));
  bubble.append(meta);
  const rx = reactions(r, m);
  if (rx.size) bubble.append(el("div", {class: "rx-row"}, ...REACTS.filter(e => rx.has(e)).map(e => { const who = rx.get(e);
    return el("button", {class: "rx-chip" + (who.includes(Me.name) ? " on" : ""), title: who.join(", "), onclick: () => react(m, e)}, e, el("small", {}, String(who.length))); })));
  bubble.addEventListener("dblclick", e => { if (!e.target.closest("img,a,.text-edit")) heart(m); });
  const acts = el("div", {class:"acts"},
    el("button", {class: hs.includes(Me.name) ? "on" : "", title:"Heart", "aria-label":"Heart", onclick: () => heart(m)}, icon("heart")),
    el("button", {title: "React", "aria-label": "React", onclick: e => reactPicker(m, e.currentTarget)}, "☺"),
    el("button", {class: Bookmarks.has(r, m) ? "on" : "", title: Bookmarks.has(r, m) ? "Bookmarked (click to remove)" : "Bookmark this message", "aria-label": "Bookmark", onclick: e => { Bookmarks.toggle(r, m); e.currentTarget.classList.toggle("on", Bookmarks.has(r, m)); }}, icon("bookmark")),
    m.text || (m.attachments || []).length ? el("button", {title: "Copy the message", "aria-label": "Copy the message", onclick: async () => toast(await copyText(m.text || (m.attachments || []).map(f => f.name).join("\n")) ? "Copied." : "Couldn't copy.")}, icon("copy")) : null,
    m.text && m.kind !== "roll" ? el("button", {title: "Open as text, to copy a part of it", "aria-label": "Open as text to copy", onclick: () => openText(m, bubble)}, icon("text")) : null,
    mine ? el("button", {title:"Delete", "aria-label":"Delete message", onclick: () => delMsg(m)}, icon("trash")) : null);
  return el("div", {class: `msg ${mine ? "mine" : "theirs"}${cont ? " cont" : ""}`, "data-uid": m.uid}, mine ? null : avatarEl(prof || {name: m.author}, {size:"chat", card: true}), bubble, acts);
}
/* anyone's message as a writing box, to pick out or tidy up the part to copy. Only a copy on this
   screen: the message itself never changes, for anyone. */
function openText(m, bubble){
  const old = bubble.querySelector(".text-edit"); if (old) return old._close();
  const text = bubble.querySelector(".text"); if (!text) return;
  const width = bubble.offsetWidth;
  const ta = el("textarea", {"aria-label": "The message's text, to copy from", spellcheck: "false"}); ta.value = m.text;
  const fit = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight + 2, innerHeight * .5) + "px"; };
  const picked = () => ta.value.slice(ta.selectionStart, ta.selectionEnd);
  const copyBtn = el("button", {class: "btn", onmousedown: e => e.preventDefault(), onclick: async () => toast(await copyText(picked() || ta.value) ? "Copied." : "Couldn't copy.")}, "Copy all");
  const label = () => { copyBtn.textContent = picked() ? "Copy selected" : "Copy all"; };
  const box = el("div", {class: "text-edit"}, ta,
    el("div", {class: "te-row"}, el("small", {}, "Only you see changes here"), copyBtn, el("button", {class: "btn", onclick: () => box._close()}, "Done")));
  box._close = () => { box.remove(); text.hidden = false; bubble.style.minWidth = ""; renderMessages(); };
  for (const ev of ["select", "keyup", "pointerup", "input"]) ta.addEventListener(ev, () => setTimeout(label, 0));
  ta.addEventListener("input", fit);
  ta.addEventListener("keydown", e => { if (e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); box._close(); } });
  bubble.style.minWidth = `min(100% - 54px, ${Math.max(width, 300)}px)`;
  text.hidden = true; text.after(box); fit(); ta.focus({preventScroll: true}); box.scrollIntoView({block: "nearest"});
}
function fileChip(r, f){
  return el("a", {class:"filechip", href:"#", title:"Download " + f.name, onclick: async e => { e.preventDefault();
    const real = r.get("f:" + f.id) || f; // the Files tab labels its chip "Download"
    if (real.pieces) return saveBig(r, real);
    try { const u = await Sync.fileURL(r, f.id); download(real.name, await (await fetch(u)).blob()); } catch { toast("That file hasn't arrived yet."); } }},
    icon("file"), el("span", {}, f.name), el("small", {}, fmtSize(f.size || 0)));
}
async function heart(m){
  const r = R(), k = `h:${m.uid}:${Me.pid}`, cur = r.get(k);
  await Sync.put(r, k, {on: !(cur && cur.on), name: Me.name}); renderMessages();
}
async function delMsg(m){
  if (!await ask("Delete this message for everyone in the room?", "Delete")) return;
  await Sync.put(R(), "m:" + m.uid, {...m, deleted: true, text: "", attachments: [], gif: null}); renderMessages();
}
function renderDelivery(){
  document.querySelectorAll(".deliv").forEach(e => e.remove());
  const r = R(); if (!r) return;
  const list = r.list("m:").filter(m => !m.deleted).sort((a,b) => a.ts - b.ts);
  const last = list[list.length - 1];
  if (!last || last.author !== Me.name) return;
  const node = S.nodes.get(last.uid)?.node; if (!node) return;
  const rec = r.recs.get("m:" + last.uid);
  const seenBy = othersIn(r).filter(p => seenTs(r, p) >= last.ts).map(p => p.name);
  const txt = rec?.pending ? (Sync.online ? "Sending…" : "Waiting to send, it'll go when the server is back") : seenBy.length ? "Seen by " + seenBy.join(", ") : "Sent";
  node.after(el("p", {class:"deliv"}, txt));
}

/* ---- composer */
const input = $("#input");
function autosize(){ input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight + 2, 180) + "px"; }
input.addEventListener("input", () => { autosize(); S.lastType = Date.now(); if (!S.typingSent){ tick(); } });
input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && S.set.enter && !e.isComposing){ e.preventDefault(); send(); } });
$("#sendBtn").onclick = () => send();
$("#attachBtn").onclick = () => $("#fileIn").click();
// a GIF goes out as a message of its own, with any words typed
async function sendGif(){
  const g = await Gifs.pick(); if (!g) return;
  const r = R(); if (!r) return;
  const uid = randHex(12), text = input.value.trim();
  try { await Sync.put(r, "m:" + uid, {uid, author: Me.name, text, gif: g, attachments: [], ts: Date.now()/1000}); }
  catch (e){ return toast(e.message, 5000); }
  if (text) input.value = "";
  autosize(); S.lastType = 0; S.stick = true; renderMessages({bottom:true}); input.focus();
}
function placeGifBtn(){
  const at = $("#camBtn"); if (!at) return;
  const have = $("#gifBtn");
  if (typeof Gifs === "undefined" || !Gifs.on()){ have?.remove(); return; }
  if (!have) at.after(el("button", {class: "btn icon gif-btn", id: "gifBtn", title: "Send a GIF", "aria-label": "Send a GIF", onclick: sendGif}, "GIF"));
}
$("#fileIn").onchange = e => { addPending([...e.target.files]); e.target.value = ""; };
input.addEventListener("paste", e => { const files = [...(e.clipboardData?.files || [])]; if (files.length){ e.preventDefault(); addPending(files); } });
const isVideoFile = f => /^video\//.test(f.type || "") || /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|3gp|mpe?g|ts|ogv)$/i.test(f.name || "");
function addPending(files){
  const vids = files.filter(isVideoFile); files = files.filter(f => !isVideoFile(f));
  if (vids.length) toast("Videos can't be sent in chat. Put them in a Watch library instead.", 5000);
  for (const f of files) S.pending.push({file: f, url: f.type.startsWith("image/") ? URL.createObjectURL(f) : ""}); renderTray(); input.focus(); }
function renderTray(){
  const tray = $("#tray"); tray.hidden = !S.pending.length;
  tray.replaceChildren(...S.pending.map(p => {
    const box = el("div", {class:"pend", title: p.file.name});
    if (p.url) box.append(el("img", {src: p.url, alt: ""})); else box.append(p.file.name);
    const bar = el("div", {class:"bar-p"}); p.bar = bar; box.append(bar);
    box.append(el("button", {class:"x", "aria-label":"Remove", onclick: () => { URL.revokeObjectURL(p.url); S.pending = S.pending.filter(x => x !== p); renderTray(); }}, "×"));
    return box;
  }));
}
/* ---- dice: /roll d20, /rollD100, /roll 2d6+3, /roll d20+d4 */
function randInt(n){ // fair 1..n
  const lim = Math.floor(4294967296 / n) * n, a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] >= lim);
  return a[0] % n + 1;
}
function rollDice(text){
  let expr = text.replace(/^\/roll/i, "").replace(/\s+/g, "").toLowerCase();
  if (!expr) expr = "d20";
  if (/^\d+$/.test(expr)) expr = "d" + expr; // "/roll 20" means a d20
  if (!/^([+-]?(\d*d(\d+|%)|\d+))+$/.test(expr)) return null;
  const groups = []; let mod = 0, dice = 0;
  for (const [, sign, cnt, sides, flat] of expr.matchAll(/([+-]?)(?:(\d*)d(\d+|%)|(\d+))/g)){
    const k = sign === "-" ? -1 : 1;
    if (flat !== undefined){ mod += k * +flat; continue; }
    const n = cnt === "" ? 1 : +cnt, sd = sides === "%" ? 100 : +sides;
    if (n < 1 || n > 100 || sd < 2 || sd > 1000 || (dice += n) > 100) return null;
    const rolls = Array.from({length: n}, () => randInt(sd));
    groups.push({sign: k, n, sides: sd, rolls});
  }
  if (!groups.length) return null;
  const total = groups.reduce((t, g) => t + g.sign * g.rolls.reduce((a, b) => a + b, 0), 0) + mod;
  const label = expr.replace(/^\+/, "").replace(/d%/g, "d100");
  const parts = groups.map((g, i) => (i ? (g.sign < 0 ? " − " : " + ") : g.sign < 0 ? "−" : "") + (g.rolls.length > 1 ? `(${g.rolls.join(" + ")})` : g.rolls[0]));
  if (mod) parts.push((mod < 0 ? " − " : " + ") + Math.abs(mod));
  const single = groups.length === 1 && groups[0].n === 1 && !mod;
  const breakdown = single ? "" : parts.join("");
  const nat = groups.length === 1 && groups[0].n === 1 && groups[0].sides === 20 ? (groups[0].rolls[0] === 20 ? "crit" : groups[0].rolls[0] === 1 ? "fumble" : "") : "";
  return {expr: label, total, breakdown, nat, text: `🎲 rolled ${label}: ${breakdown ? breakdown + " = " : ""}${total}${nat === "crit" ? " — natural 20!" : nat === "fumble" ? " — natural 1." : ""}`};
}
function rollNode(m){
  const d = m.roll || {};
  return el("div", {class: "roll" + (d.nat ? " " + d.nat : "")},
    d20Icon(),
    el("span", {class: "roll-body"}, el("small", {}, `${m.author} rolled ${d.expr}`), d.breakdown ? el("small", {class: "roll-parts"}, d.breakdown) : null,
      d.nat ? el("small", {class: "roll-nat"}, d.nat === "crit" ? "Natural 20!" : "Natural 1") : null),
    el("b", {class: "roll-total"}, String(d.total)));
}
let sending = false;
async function send(){
  const text = input.value;
  if (!text.trim() && !S.pending.length) return;
  if (/^\/roll/i.test(text.trim()) && !S.pending.length){
    const d = rollDice(text.trim());
    if (!d) return toast("Try /roll d20, /rollD100, /roll 2d6+3 or /roll d20+d4.", 5000);
    const uid = randHex(12);
    try { await Sync.put(R(), "m:" + uid, {uid, author: Me.name, kind: "roll", roll: {expr: d.expr, total: d.total, breakdown: d.breakdown, nat: d.nat}, text: d.text, attachments: [], ts: Date.now()/1000}); }
    catch (e){ return toast(e.message, 5000); }
    input.value = ""; autosize(); S.lastType = 0; S.stick = true; renderMessages({bottom:true}); input.focus();
    return;
  }
  if (sending){ S.sendAgain = true; return; }
  sending = true; $("#sendBtn").disabled = true;
  const r = R(), batch = S.pending.slice();
  try {
    const ids = [];
    const ac = new AbortController(); S.sendStop = ac;
    for (const p of batch){
      if (!p.meta){
        const big = p.file.size > Sync.PIECE, label = `Sending ${p.file.name || "a file"} (${fmtSize(p.file.size)})`;
        try {
          p.meta = await Sync.upload(r, p.file, (f, note) => { if (p.bar) p.bar.style.width = (f*100) + "%"; if (big) showProgress(note ? `${label}. ${note}` : label, f, () => ac.abort()); },
            {blobKind: isImg(p.file) ? "chat-image" : "chat-file", signal: ac.signal});
        } finally { if (big) showProgress("", -1); }
      }
      ids.push(p.meta.id);
    }
    const uid = randHex(12);
    await Sync.put(r, "m:" + uid, {uid, author: Me.name, text, attachments: ids, ts: Date.now()/1000});
    Links.attach(r, uid);
    batch.forEach(p => URL.revokeObjectURL(p.url)); S.pending = S.pending.filter(p => !batch.includes(p)); renderTray();
    if (input.value === text) input.value = "";
    autosize(); S.lastType = 0; S.stick = true; renderMessages({bottom:true});
  } catch (e){ toast(e.name === "AbortError" ? "Stopped. The file wasn't sent." : e.message, 5000); }
  finally { sending = false; S.sendStop = null; $("#sendBtn").disabled = false; input.focus(); if (S.sendAgain){ S.sendAgain = false; send(); } }
}
const chatPanel = $("#chatPanel"); let dragDepth = 0;
chatPanel.addEventListener("dragenter", e => { if (e.dataTransfer.types.includes("Files")){ dragDepth++; $("#drop").hidden = false; } });
chatPanel.addEventListener("dragleave", () => { if (--dragDepth <= 0){ dragDepth = 0; $("#drop").hidden = true; } });
chatPanel.addEventListener("dragover", e => e.preventDefault());
chatPanel.addEventListener("drop", e => { e.preventDefault(); dragDepth = 0; $("#drop").hidden = true; addPending([...e.dataTransfer.files]); });

/* ================================================================ notebook & diary (one editor, a file tree) */
const editor = $("#editor"), titleIn = $("#pageTitle");
document.execCommand("styleWithCSS", false, true);
document.execCommand("defaultParagraphSeparator", false, "p");

/* The diary lives in a room only your own devices have the key to. */
const Vault = {
  get room(){ return Rooms.list.find(r => r.meta.kind === "vault"); },
  async ensure(){
    if (this.room) return this.room;
    const phrase = makePhrase() + " " + makePhrase();
    await Server.claimPrivate(phrase);
    const {room} = await Rooms.add(phrase, {name: "My journal", features: {}, extra: {kind: "vault", owner: Me.pid}});
    await Me.publish(room);
    return room;
  },
};
const isVault = r => r && r.meta.kind === "vault";
const visibleRooms = () => Rooms.list.filter(r => !isVault(r));

const Docs = {
  mode: "note",
  ctx(){
    return this.mode === "diary"
      ? {room: Vault.room, pre: "dy:", fpre: "df:", word: "entry", Word: "Entry", home: "My journal"}
      : {room: R(), pre: "p:", fpre: "fo:", word: "page", Word: "Page", home: "Notebook"};
  },
  open: new Set(JSON.parse(localStorage.getItem("sl.treeOpen") || "[]")),
  saveOpen(){ localStorage.setItem("sl.treeOpen", JSON.stringify([...this.open].slice(-300))); },
};
function docItems(room, pre){ const out = []; if (!room) return out; for (const [k, v] of room.recs) if (k.startsWith(pre) && v.d && !v.d.deleted) out.push({id: k.slice(pre.length), ...v.d}); return out; }
function pages(r = R()){ return docItems(r, "p:").sort((a,b) => (a.created || 0) - (b.created || 0)); }
function folders(room, fpre){ return docItems(room, fpre).sort((a,b) => a.name.localeCompare(b.name)); }
function sharedEntries(room){ return docItems(room, "ds:").sort((a,b) => (b.date || 0) - (a.date || 0)); }

function hydrateImages(root, room){
  for (const im of root.querySelectorAll("img[data-file]")){ const id = im.dataset.file; if (/^[0-9a-f]{16}$/.test(id)) Sync.fileURL(room, id).then(u => { im.src = u; }).catch(() => {}); }
  for (const v of root.querySelectorAll("video[data-file]")){ const id = v.dataset.file; if (/^[0-9a-f]{16}$/.test(id)) Sync.fileURL(room, id).then(u => { v.src = u; }).catch(() => {}); }
}
function editorHTML(){ const c = editor.cloneNode(true); c.querySelectorAll("img[data-file],video[data-file]").forEach(im => im.removeAttribute("src")); c.querySelectorAll(".nb-uploading").forEach(x => x.remove()); return sanitize(c.innerHTML); }

/* ---- the tree */
let dragItem = null, treeStale = false;
// while something is being dragged the tree must not be rebuilt (that would cancel the drag)
document.addEventListener("dragend", () => { if (dragItem){ dragItem = null; } if (treeStale){ treeStale = false; renderTree(); } });
function renderTree(){
  const c = Docs.ctx(), body = $("#treeBody"); if (!body) return;
  if (dragItem){ treeStale = true; return; }
  const q = $("#treeSearch").value.trim().toLowerCase();
  const fs = folders(c.room, c.fpre), items = docItems(c.room, c.pre);
  const kids = id => fs.filter(f => (f.parent || "") === id);
  const leaves = id => items.filter(p => (p.parent || "") === id && fs.concat([{id: ""}]).some(f => f.id === (p.parent || "")))
    .sort(Docs.mode === "diary" ? (a,b) => (b.date || b.created || 0) - (a.date || a.created || 0) : (a,b) => (a.title || "").localeCompare(b.title || ""));
  const orphan = items.filter(p => p.parent && !fs.some(f => f.id === p.parent));
  const match = p => !q || (p.title || "").toLowerCase().includes(q) || htmlText(p.html || "").toLowerCase().includes(q);
  const hasMatch = id => leaves(id).some(match) || kids(id).some(f => hasMatch(f.id));
  const pageRow = (p, depth, opts = {}) => {
    const active = S.page && S.page.id === p.id && S.page.pre === (opts.pre || c.pre);
    const row = el("div", {class: "trow page" + (active ? " active" : ""), style: `--d:${depth}`, draggable: !opts.readonly, tabindex: 0, title: p.title || "Untitled", "data-key": opts.readonly ? "" : "p" + p.id,
      onclick: () => openDoc(p, opts), onkeydown: e => { if (e.key === "Enter") openDoc(p, opts); }},
      icon("page"), el("span", {class: "tname"}, p.title || "Untitled " + c.word),
      opts.by ? el("small", {}, opts.by) : (p.shared && Object.keys(p.shared).some(k => p.shared[k]) ? el("small", {title: "Shared"}, "shared") : null));
    if (!opts.readonly){
      row.addEventListener("dragstart", e => { dragItem = {kind: "page", id: p.id}; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", p.id); });
      row.addEventListener("contextmenu", e => { e.preventDefault(); itemMenu("page", p); });
      dropTarget(row, p.parent || ""); // dropping onto a page puts it beside that page, in the same folder
    }
    return row;
  };
  const folderRow = (f, depth) => {
    const open = Docs.open.has(f.id) || !!q;
    const row = el("div", {class: "trow folder" + (open ? " open" : ""), style: `--d:${depth}`, draggable: true, tabindex: 0, "data-key": "f" + f.id,
      onclick: () => { Docs.open.has(f.id) ? Docs.open.delete(f.id) : Docs.open.add(f.id); Docs.saveOpen(); renderTree(); }},
      el("span", {class: "caret"}, open ? "▾" : "▸"), icon("folder"), el("span", {class: "tname"}, f.name),
      el("button", {class: "tmore", title: "Folder options", "aria-label": "Folder options", onclick: e => { e.stopPropagation(); itemMenu("folder", f); }}, "⋯"));
    row.addEventListener("dragstart", e => { dragItem = {kind: "folder", id: f.id}; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", f.id); e.stopPropagation(); });
    dropTarget(row, f.id);
    // hold a dragged item over a closed folder to open it
    row.addEventListener("dragenter", () => { if (!dragItem || Docs.open.has(f.id)) return; clearTimeout(row.t); row.t = setTimeout(() => { if (dragItem){ Docs.open.add(f.id); Docs.saveOpen(); openFolderDuringDrag(); } }, 700); });
    row.addEventListener("dragleave", () => clearTimeout(row.t));
    row.addEventListener("contextmenu", e => { e.preventDefault(); itemMenu("folder", f); });
    return row;
  };
  const build = (parent, depth) => {
    const out = [];
    for (const f of kids(parent)){ if (q && !hasMatch(f.id)) continue; out.push(folderRow(f, depth)); if (Docs.open.has(f.id) || q) out.push(...build(f.id, depth + 1)); }
    for (const p of leaves(parent)) if (match(p)) out.push(pageRow(p, depth));
    return out;
  };
  const rows = build("", 0);
  for (const p of orphan) if (match(p)) rows.push(pageRow(p, 0));
  const head = el("div", {class: "tsection"}, c.home);
  dropTarget(head, "");
  const out = [head, ...rows];
  if (Docs.mode === "diary" && !c.room) out.push(
    el("div", {class: "trow", style: "--d:0", onclick: async e => { const row = e.currentTarget; row.textContent = "Making your journal's key…"; try { await Vault.ensure(); renderDocs(); } catch (x){ toast(x.message); renderTree(); } }}, icon("plus"), el("span", {class: "tname"}, "Start my journal")),
    el("div", {class: "trow", style: "--d:0", onclick: () => modal("Open my journal from another device", body => { const box = el("div", {class: "choice"}); body.append(el("p", {class: "note"}, "Type the phrase shown in Settings › Journal on the device where you started it."), box); joinForm(box, () => { closeModal(); renderDocs(); }, {vault: true}); })}, icon("lock"), el("span", {class: "tname"}, "Open it from another device")));
  else if (!rows.length) out.push(el("p", {class: "muted tempty"}, q ? "Nothing matches." : Docs.mode === "diary" ? "No entries yet. Press + to start one." : "No pages yet."));
  // entries other people shared into this room
  if (Docs.mode === "diary" && R() && !isVault(R())){
    const shared = sharedEntries(R()).filter(match);
    if (shared.length){
      out.push(el("div", {class: "tsection"}, "Shared in " + R().title));
      const byAuthor = {};
      for (const e of shared) (byAuthor[e.author] ||= []).push(e);
      for (const [who, list] of Object.entries(byAuthor)){
        out.push(el("div", {class: "trow folder open static", style: "--d:0"}, el("span", {class: "caret"}, "▾"), icon("folder"), el("span", {class: "tname"}, who === Me.name ? "Yours" : who)));
        for (const e of list) out.push(pageRow(e, 1, {pre: "ds:", room: R(), readonly: true, by: fmtDay(e.date || e.updated || 0)}));
      }
    }
  }
  body.replaceChildren(...out);
  dropTarget(body, "", true);
}
/* open a folder mid-drag: rebuild the rows into a scratch box, then swap them in around the row
   being dragged (that one must stay the same element or the drag is cancelled) */
function openFolderDuringDrag(){
  const real = $("#treeBody"), held = dragItem, scratch = el("div", {id: "treeBody", hidden: true});
  real.id = "treeBodyLive"; document.body.append(scratch); dragItem = null;
  try { renderTree(); } finally { dragItem = held; scratch.remove(); real.id = "treeBody"; }
  const key = (held.kind === "page" ? "p" : "f") + held.id;
  const keep = real.querySelector(`[data-key="${key}"]`);
  real.replaceChildren(...[...scratch.children].map(n => keep && n.dataset.key === key ? keep : n));
}
function dropTarget(node, folderId, soft = false){
  node.addEventListener("dragover", e => { if (!dragItem) return; e.preventDefault(); if (!soft) node.classList.add("drop"); });
  node.addEventListener("dragleave", () => node.classList.remove("drop"));
  node.addEventListener("drop", async e => {
    if (!dragItem) return; e.preventDefault(); e.stopPropagation(); node.classList.remove("drop");
    const it = dragItem; dragItem = null; await moveItem(it, folderId);
  });
}
async function moveItem(it, folderId){
  const c = Docs.ctx();
  if (it.kind === "folder"){
    if (it.id === folderId) return;
    // no folder inside itself
    let p = folderId; const fs = folders(c.room, c.fpre);
    while (p){ if (p === it.id) return toast("A folder can't go inside itself."); p = (fs.find(f => f.id === p) || {}).parent || ""; }
    const f = c.room.get(c.fpre + it.id); if (!f) return;
    await Sync.put(c.room, c.fpre + it.id, {...f, parent: folderId});
  } else {
    if (S.page && S.page.id === it.id && S.dirty){ clearTimeout(markDirty.t); await savePage(); }
    const p = c.room.get(c.pre + it.id); if (!p) return;
    await Sync.put(c.room, c.pre + it.id, {...p, parent: folderId}, {base: null});
  }
  if (folderId){ Docs.open.add(folderId); Docs.saveOpen(); }
  renderTree(); renderCrumb();
}
function askText(title, value = "", label = "Name"){
  const inp = el("input", {class: "field", value, maxlength: 120});
  return overModal(done => {
    modal(title, body => {
      body.append(el("label", {class: "lab"}, label), inp, el("div", {class: "setrow", style: "justify-content:flex-end;margin-top:12px"},
        el("button", {class: "btn", onclick: () => done(null)}, "Cancel"), el("button", {class: "btn primary", onclick: () => done(inp.value.trim())}, "OK")));
      inp.addEventListener("keydown", e => { if (e.key === "Enter") done(inp.value.trim()); });
      setTimeout(() => { inp.focus(); inp.select(); }, 30);
    });
  }, null);
}
function itemMenu(kind, it){
  const c = Docs.ctx();
  modal(kind === "folder" ? "Folder: " + it.name : (it.title || "Untitled"), body => {
    const row = (...k) => el("div", {class: "setrow", style: "justify-content:flex-start"}, ...k);
    if (kind === "folder") body.append(
      row(el("button", {class: "btn", onclick: async () => { closeModal(); await newDoc(it.id); }}, icon("plus"), "New " + c.word + " here"),
          el("button", {class: "btn", onclick: async () => { closeModal(); await newFolder(it.id); }}, icon("folder-plus"), "New folder inside")),
      row(el("button", {class: "btn", onclick: async () => { const n = await askText("Rename folder", it.name); if (n) await Sync.put(c.room, c.fpre + it.id, {...c.room.get(c.fpre + it.id), name: n}); renderTree(); }}, "Rename"),
          el("button", {class: "btn danger", onclick: async () => {
            const inside = docItems(c.room, c.pre).filter(p => p.parent === it.id).length + folders(c.room, c.fpre).filter(f => f.parent === it.id).length;
            if (!await ask(inside ? `Delete the folder “${it.name}”? The ${inside} thing${inside > 1 ? "s" : ""} inside move up a level; nothing inside is deleted.` : `Delete the empty folder “${it.name}”?`, "Delete folder")) return;
            for (const p of docItems(c.room, c.pre).filter(p => p.parent === it.id)) await Sync.put(c.room, c.pre + p.id, {...p, parent: it.parent || ""}, {base: null});
            for (const f of folders(c.room, c.fpre).filter(f => f.parent === it.id)) await Sync.put(c.room, c.fpre + f.id, {...f, parent: it.parent || ""});
            await Sync.put(c.room, c.fpre + it.id, {name: it.name, deleted: true}); renderTree();
          }}, icon("trash"), "Delete folder")));
    else body.append(
      row(el("button", {class: "btn", onclick: () => { closeModal(); openDoc(it); }}, "Open"),
          el("button", {class: "btn", onclick: async () => { const n = await askText("Rename", it.title || ""); if (n){ await Sync.put(c.room, c.pre + it.id, {...c.room.get(c.pre + it.id), title: n}, {base: null}); if (S.page?.id === it.id) titleIn.value = n; renderTree(); } }}, "Rename"),
          el("button", {class: "btn", onclick: async () => { closeModal(); await moveItem({kind: "page", id: it.id}, ""); }}, "Move to top level")),
      (() => {
        const fs = folders(c.room, c.fpre);
        if (!fs.length) return null;
        const path = f => { const out = [f.name]; let p = fs.find(x => x.id === f.parent); while (p){ out.unshift(p.name); p = fs.find(x => x.id === p.parent); } return out.join(" › "); };
        const sel = el("select", {class: "field", style: "width:auto;flex:1"}, ...fs.map(f => ({f, l: path(f)})).sort((a, b) => a.l.localeCompare(b.l)).map(({f, l}) => el("option", {value: f.id, selected: f.id === it.parent}, l)));
        return row(sel, el("button", {class: "btn", onclick: async () => { closeModal(); await moveItem({kind: "page", id: it.id}, sel.value); }}, "Move to this folder"));
      })(),
      el("p", {class: "note"}, "Tip: drag " + c.word + "s and folders onto a folder to move them."));
  });
}
async function newFolder(parent = ""){
  if (Docs.mode === "diary" && !Vault.room){ try { await Vault.ensure(); } catch (x){ return toast(x.message); } }
  const c = Docs.ctx(); if (!c.room) return;
  const n = await askText("New folder", "", "Folder name"); if (!n) return;
  const id = randHex(6);
  await Sync.put(c.room, c.fpre + id, {name: n, parent});
  if (parent) Docs.open.add(parent); Docs.open.add(id); Docs.saveOpen(); renderTree();
}
async function ensureFolderPath(room, fpre, names){
  let parent = "";
  for (const name of names){
    let f = folders(room, fpre).find(x => (x.parent || "") === parent && x.name === name);
    if (!f){ const id = randHex(6); await Sync.put(room, fpre + id, {name, parent}); f = {id}; }
    Docs.open.add(f.id); parent = f.id;
  }
  Docs.saveOpen(); return parent;
}
async function newDoc(parent){
  if (S.dirty){ clearTimeout(markDirty.t); await savePage(); }
  if (Docs.mode === "diary" && !Vault.room){ try { await Vault.ensure(); } catch (x){ return toast(x.message); } }
  const c = Docs.ctx(); if (!c.room) return;
  const now = new Date(), id = randHex(6);
  let title = "Untitled page";
  if (Docs.mode === "diary"){
    if (parent === undefined) parent = await ensureFolderPath(c.room, c.fpre, [String(now.getFullYear()), now.toLocaleDateString([], {month: "long"})]);
    title = now.toLocaleDateString([], {weekday: "long", month: "long", day: "numeric"});
  }
  await Sync.put(c.room, c.pre + id, {title, html: "", created: now/1000, updated: now/1000, date: now/1000, createdBy: Me.name, editedBy: Me.name, authors: [], parent: parent || ""});
  openDoc({id, ...c.room.get(c.pre + id)});
  if (Docs.mode === "note"){ titleIn.select(); titleIn.focus(); } else editor.focus();
}
$("#newPage").onclick = () => newDoc();
$("#newFolder").onclick = () => newFolder("");
$("#treeSearch").addEventListener("input", () => renderTree());
$("#treeToggle").onclick = () => { $("#docWrap").classList.toggle("tree-hidden"); localStorage.setItem("sl.treeHidden", $("#docWrap").classList.contains("tree-hidden") ? "1" : "0"); };
if (localStorage.getItem("sl.treeHidden") === "1" || innerWidth < 900) $("#docWrap").classList.add("tree-hidden");

/* ---- opening and showing a page */
function renderCrumb(){
  const c = Docs.ctx(), box = $("#docCrumb");
  if (!S.page){ box.textContent = c.home; return; }
  if (S.page.pre === "ds:"){ box.textContent = `Shared by ${S.page.author}`; return; }
  if (!c.room) return;
  const p = c.room.get(c.pre + S.page.id) || {}, fs = folders(c.room, c.fpre), path = [];
  let f = p.parent; while (f){ const x = fs.find(y => y.id === f); if (!x) break; path.unshift(x.name); f = x.parent; }
  box.textContent = [c.home, ...path].join(" › ");
}
function renderDocs(){
  const c = Docs.ctx();
  $("#journalBtn").hidden = Docs.mode !== "diary";
  if (Docs.mode !== "diary") Journal.leave();
  else if (Journal.on){ Journal.show(); return; } // the Journals feed is showing instead of the editor
  if (Docs.mode === "note" && (!c.room || !c.room.feature("notebook"))) return;
  $("#docWrap").hidden = false; $("#diaryIntro")?.remove();
  if (Docs.mode === "diary" && !c.room){
    if (S.page && S.page.pre !== "ds:") S.page = null;
    if (S.page && !R().get("ds:" + S.page.id)) S.page = null;
    if (!S.page){ editor.innerHTML = ""; titleIn.value = ""; setReadonly(true); }
    editor.dataset.ph = "Start your journal from the list on the left. Entries others share with this room show there too.";
    renderTree(); renderCrumb(); renderWordCount(); nbStatus(); renderShareBtn(); return;
  }
  const list = docItems(c.room, c.pre);
  if (S.page && S.page.pre !== "ds:" && (S.page.room !== c.room || !list.find(p => p.id === S.page.id))){ if (S.page.room === c.room) toast("That " + c.word + " was deleted."); S.page = null; }
  if (S.page && S.page.pre === "ds:" && !R().get("ds:" + S.page.id)) S.page = null;
  if (!S.page){
    const want = localStorage.getItem("sl.page:" + Docs.mode + ":" + c.room.id);
    const sorted = Docs.mode === "diary" ? list.sort((a,b) => (b.date || 0) - (a.date || 0)) : list.sort((a,b) => (a.created || 0) - (b.created || 0));
    const p = list.find(x => x.id === want) || sorted[0];
    if (p) loadPage(p); else { editor.innerHTML = ""; titleIn.value = ""; S.page = null; setReadonly(false); }
  }
  editor.dataset.ph = Docs.mode === "diary" ? "Write here. Only your own devices can read this unless you share it." : "Write here. Everyone in the room sees it as you go.";
  titleIn.placeholder = c.Word + " title";
  renderTree(); renderCrumb(); renderWordCount(); nbStatus(); renderShareBtn();
}
function showDiaryIntro(){
  $("#docWrap").hidden = true;
  if ($("#diaryIntro")) return;
  const box = el("div", {class: "moods", id: "diaryIntro"},
    el("h3", {}, "Your journal"),
    el("p", {}, "A journal that lives only on your own devices, locked with its own key. Nobody else can read it, the server included, until you share a particular entry with a room."),
    el("div", {class: "choice"},
      el("button", {class: "btn", onclick: async e => { const done = busy(e.currentTarget, "Making your journal's key…"); try { await Vault.ensure(); Docs.open.clear(); renderDocs(); } catch (x){ toast(x.message); done(); } }},
        el("span", {}, "Start my journal", el("small", {}, "On this device. You can open it on your other devices with its phrase (Settings › Journal)"))),
      el("button", {class: "btn", onclick: () => { modal("Open my journal from another device", body => { const box = el("div", {class: "choice"}); body.append(box); joinForm(box, () => { closeModal(); renderDocs(); }, {vault: true}); }); }},
        el("span", {}, "I already have a journal on another device", el("small", {}, "Type the journal phrase from that device's Settings › Journal")))));
  $("#noteView").append(box);
}
function setReadonly(ro){
  editor.contentEditable = ro ? "false" : "true"; titleIn.readOnly = ro;
  $("#toolbar").hidden = ro; $("#pageMenuBtn").hidden = false;
}
function openDoc(p, opts = {}){
  if (S.dirty){ clearTimeout(markDirty.t); savePage(); }
  loadPage(p, opts);
  if (innerWidth < 900) $("#docWrap").classList.add("tree-hidden");
}
function loadPage(p, opts = {}){
  const c = Docs.ctx(), pre = opts.pre || c.pre, room = opts.room || c.room;
  S.page = {id: p.id, pre, room, baseQ: room.recs.get(pre + p.id)?.q || 0, author: p.author}; S.dirty = false;
  if (pre !== "ds:") localStorage.setItem("sl.page:" + Docs.mode + ":" + room.id, p.id);
  titleIn.value = p.title || ""; editor.innerHTML = sanitize(p.html || ""); hydrateImages(editor, pre === "ds:" ? room : room);
  S.pageWords = Words.split(htmlText(p.html || "")); S.pageOwners = Words.expand(p.authors);
  while (S.pageOwners.length < S.pageWords.length) S.pageOwners.push("");
  setReadonly(pre === "ds:");
  $("#conflict").hidden = true; renderWordCount(); nbStatus(); renderTree(); renderCrumb(); renderShareBtn();
  SplitPage.mainOpened(pre, p.id);
}
/* Earlier versions of notebook and journal pages: the last 10, kept in the room beside the page
   ("ph:<id>", journal "dh:<id>"), locked like the page itself. Pages save by themselves as you
   type; a version is kept when someone else takes over the page, when you come back to it after
   a pause, and every 10 minutes during a long stretch of writing. */
const PageHistory = (() => {
  const MAX = 10, PAUSE = 5 * 60, EVERY = 10 * 60;
  const key = (pre, id) => (pre === "dy:" ? "dh:" : "ph:") + id;
  const list = (room, pre, id) => (room.get(key(pre, id))?.list || []).filter(v => v && typeof v.html === "string");
  const same = (a, b) => (a.html || "") === (b.html || "") && (a.title || "") === (b.title || "");
  async function push(room, pre, id, v){
    const old = list(room, pre, id);
    if (old[0] && same(old[0], v)) return;
    const next = [{t: v.updated || Date.now()/1000, at: Date.now()/1000, by: v.editedBy || "", title: v.title || "", html: v.html || ""}, ...old].slice(0, MAX);
    await Sync.put(room, key(pre, id), {list: next}, {base: null});
  }
  // before a save: keep the page as it was, when that starts a new stretch of writing
  async function keep(room, pre, id, cur, rec){
    if (!cur || !cur.updated || same(cur, rec) || (!cur.html && !cur.title)) return;
    const now = Date.now()/1000, last = list(room, pre, id)[0];
    if (cur.editedBy !== rec.editedBy || now - cur.updated > PAUSE || !last || now - (last.at || last.t) > EVERY)
      await push(room, pre, id, cur).catch(e => console.warn("page history", e));
  }
  async function restore(room, pre, id, v){
    const k = pre + id, cur = room.get(k) || {};
    await push(room, pre, id, cur); // what's there now can be brought back too
    const rec = {...cur, title: v.title || cur.title, html: v.html, updated: Date.now()/1000, editedBy: Me.name};
    delete rec.mod; delete rec.by; delete rec.id;
    await Sync.put(room, k, rec, {base: null});
    if (S.page && S.page.room === room && S.page.pre === pre && S.page.id === id) loadPage({id, ...rec}, {pre, room});
  }
  function preview(room, pre, id, v){
    const box = el("div", {class: "editor ph-view"}); box.innerHTML = sanitize(v.html); hydrateImages(box, room);
    overModal(done => modal(v.title || "Untitled", body => body.append(
      el("p", {class: "note"}, `${fmtWhen(v.t)}${v.by ? " · " + v.by : ""}`),
      box,
      el("div", {class: "setrow", style: "justify-content:flex-end;margin-top:12px"},
        el("button", {class: "btn", onclick: () => done()}, "Back"),
        el("button", {class: "btn primary", onclick: async () => { await restore(room, pre, id, v); done(); closeModal(); toast("That version is back. The one it replaced is under Earlier versions."); }}, "Bring this version back"))), {wide: true}));
  }
  function section(room, pre, id){
    const vs = list(room, pre, id);
    return el("section", {}, el("h3", {}, "Earlier versions"),
      vs.length ? el("div", {class: "ph-list"}, ...vs.map(v => el("button", {class: "btn ph-item", onclick: () => preview(room, pre, id, v)},
        el("b", {}, fmtWhen(v.t)), el("span", {}, `${v.by || ""}${v.by ? " · " : ""}${Words.split(htmlText(v.html)).length} words`))))
        : el("p", {class: "note"}, "None yet. This page saves by itself as you write, and keeps its last 10 versions here."));
  }
  return {keep, restore, section, list};
})();
function fmtWhen(t){ const d = new Date(t * 1000); return d.toLocaleDateString([], {month: "short", day: "numeric"}) + ", " + d.toLocaleTimeString([], {hour: "numeric", minute: "2-digit"}); }
function pageRecChanged(room, k, d, local){
  const c = Docs.ctx();
  const relevant = (room === c.room && (k.startsWith(c.pre) || k.startsWith(c.fpre))) || (Docs.mode === "diary" && room === R() && k.startsWith("ds:"));
  if (!relevant) return;
  const id = k.slice(k.indexOf(":") + 1);
  if (local || !S.page || room !== S.page.room || k !== S.page.pre + S.page.id){ if (["note", "diary"].includes(S.side)) renderTree(); return; }
  if (!d || d.deleted){ renderDocs(); return; }
  const rec = room.recs.get(k);
  if (rec && rec.q === S.page.baseQ) return;
  if (d.by === Me.pid && d.mod === S.page.lastMod){ if (rec) S.page.baseQ = rec.q; return; }
  if (!S.dirty){
    const caret = editor.contains(document.activeElement) ? caretOffset() : null;
    loadPage({id, ...d}, {pre: S.page.pre, room});
    if (caret !== null){ editor.focus(); setCaret(caret); }
  } else showConflict(null, {id, ...d}, true);
}
function caretOffset(){
  const sel = getSelection(); if (!sel.rangeCount || !editor.contains(sel.anchorNode)) return null;
  const r = document.createRange(); r.selectNodeContents(editor); r.setEnd(sel.anchorNode, sel.anchorOffset); return r.toString().length;
}
function setCaret(n){
  const w = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT); let node, left = n;
  while ((node = w.nextNode())){ if (left <= node.length){ const r = document.createRange(); r.setStart(node, left); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return; } left -= node.length; }
  const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
function nbStatus(text){
  const p = S.page && S.page.room?.get(S.page.pre + S.page.id);
  if (S.page?.pre === "ds:"){ $("#nbStatus").textContent = `Shared by ${p?.author || "someone"} · read only`; return; }
  $("#nbStatus").textContent = text || (S.dirty ? "Unsaved changes" : p ? `Saved · last written by ${p.editedBy === Me.name ? "you" : p.editedBy}, ${fmtTime(p.updated || 0)}` : "");
}
const ownerColor = name => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 55% 68%)`; };
function tallyLine(label, t){
  const total = Object.values(t).reduce((a, b) => a + b, 0);
  const parts = Object.entries(t).filter(([w]) => w).sort((a,b) => b[1] - a[1]).map(([w, n]) => el("span", {}, el("i", {class:"sw", style:`background:${ownerColor(w)}`}), `${w} ${n.toLocaleString()}`));
  if (t[""]) parts.push(el("span", {title:"Words written before word counting began"}, `earlier ${t[""].toLocaleString()}`));
  return el("span", {}, el("span", {class:"wc-lab"}, label + " "), el("b", {}, total.toLocaleString()), " words ", ...parts.flatMap(p => [" · ", p]));
}
function renderWordCount(){
  const c = Docs.ctx();
  if (!S.page){ $("#wordcount").replaceChildren(); return; }
  const now = Words.split(editor.innerText);
  const owners = S.page.pre === "ds:" ? now.map(() => S.page.author || "") : Words.attribute(S.pageWords, S.pageOwners, now, Me.name);
  const pageT = Words.tally(owners), allT = {...pageT};
  for (const p of docItems(c.room, c.pre)) if (p.id !== S.page.id){
    if ((p.authors || []).length) for (const [w, n] of Object.entries(Words.tally(Words.expand(p.authors)))) allT[w] = (allT[w] || 0) + n;
    else { const n = Words.split(htmlText(p.html || "")).length; if (n) allT[""] = (allT[""] || 0) + n; }
  }
  $("#wordcount").replaceChildren(tallyLine("This " + c.word, pageT), tallyLine(Docs.mode === "diary" ? "Whole journal" : "All pages", allT));
}
function markDirty(){ if (S.page?.pre === "ds:") return; S.dirty = true; S.editSeq++; nbStatus(); clearTimeout(markDirty.wc); markDirty.wc = setTimeout(renderWordCount, 300); clearTimeout(markDirty.t); markDirty.t = setTimeout(() => savePage(), 1200); }
editor.addEventListener("input", markDirty);
titleIn.addEventListener("input", markDirty);
titleIn.addEventListener("keydown", e => { if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey)){ e.preventDefault(); editor.focus(); } });
async function savePage(force = false){
  if (!S.page || S.page.pre === "ds:" || (!S.dirty && !force)) return;
  const room = S.page.room, k = S.page.pre + S.page.id;
  if (S.saving){ S.saveAgain = true; return; }
  S.saving = true; const seq = S.editSeq;
  try {
    const words = Words.split(editor.innerText);
    const owners = Words.attribute(S.pageWords, S.pageOwners, words, Me.name);
    const cur = room.get(k) || {};
    const rec = {...cur, title: titleIn.value.trim() || (S.page.pre === "dy:" ? "Untitled entry" : "Untitled page"), html: editorHTML(), created: cur.created || Date.now()/1000,
      updated: Date.now()/1000, createdBy: cur.createdBy || Me.name, editedBy: Me.name, authors: Words.compress(owners), parent: cur.parent || ""};
    delete rec.mod; delete rec.by; delete rec.id;
    await PageHistory.keep(room, S.page.pre, S.page.id, cur, rec);
    const saved = await Sync.put(room, k, rec, {base: force ? null : S.page.baseQ});
    if (S.page) S.page.lastMod = saved.mod;
    S.pageWords = words; S.pageOwners = owners;
    if (S.editSeq === seq) S.dirty = false;
    if (S.page.pre === "dy:") await refreshShares(S.page.id);
    nbStatus(); renderWordCount(); renderTree(); renderCrumb();
  } finally { S.saving = false; if (S.saveAgain){ S.saveAgain = false; savePage(); } }
}
function showConflict(mine, theirs, mineDirty){
  const box = $("#conflict"), who = theirs?.editedBy || "Someone";
  if (!theirs || !S.page) return;
  const cur = () => ({id: S.page.id, ...S.page.room.get(S.page.pre + S.page.id)});
  if (!mineDirty){
    box.replaceChildren(el("p", {}, `${who} just changed this ${Docs.ctx().word}.`),
      el("button", {class:"btn primary", onclick: () => loadPage(theirs, {pre: S.page.pre, room: S.page.room})}, "Show the new version"),
      el("button", {class:"btn", onclick: () => { box.hidden = true; }}, "Not now"));
  } else {
    box.replaceChildren(el("p", {}, `${who === Me.name ? "Your other device" : who} changed this while you were writing.`),
      el("button", {class:"btn primary", onclick: async () => { box.hidden = true; S.dirty = true; await savePage(true); }}, "Keep mine"),
      el("button", {class:"btn", onclick: () => loadPage(cur(), {pre: S.page.pre, room: S.page.room})}, `Use ${who === Me.name ? "the other" : who + "'s"}`),
      el("button", {class:"btn", onclick: async () => {
        const html = editorHTML(), title = (titleIn.value.trim() || "Untitled") + ` (${Me.name}'s copy)`;
        const words = Words.split(editor.innerText), owners = Words.attribute(S.pageWords, S.pageOwners, words, Me.name);
        const orig = S.page.room.get(S.page.pre + S.page.id) || {};
        await Sync.put(S.page.room, S.page.pre + randHex(6), {title, html, created: Date.now()/1000, updated: Date.now()/1000, date: Date.now()/1000, createdBy: Me.name, editedBy: Me.name, authors: Words.compress(owners), parent: orig.parent || ""});
        loadPage(cur(), {pre: S.page.pre, room: S.page.room}); toast(`Your version is saved as “${title}”.`);
      }}, "Keep both"));
  }
  box.hidden = false;
}

/* ---- sharing diary entries */
function renderShareBtn(){
  const b = $("#shareBtn");
  Journal.dot();
  if (Docs.mode !== "diary" || !S.page || S.page.pre !== "dy:" || !Vault.room){ b.hidden = true; return; }
  const e = Vault.room.get("dy:" + S.page.id) || {}, on = Object.values(e.shared || {}).some(Boolean);
  b.hidden = false; b.classList.toggle("primary", on);
  b.lastChild.textContent = on ? Journal.sharedLabel(e) : "Private";
  b.title = "Who can read this entry (private, or shared with your friends' Journals)";
}
$("#shareBtn").onclick = () => { if (S.page && S.page.pre === "dy:") Journal.privacy(S.page.id); };
$("#journalBtn").onclick = async () => { if (S.dirty){ clearTimeout(markDirty.t); await savePage(); } Journal.toggle(); };
async function putShareCopy(room, id, e){
  // pictures in the entry are copied into the room so the others can open them
  const div = document.createElement("div"); div.innerHTML = sanitize(e.html || "");
  for (const im of div.querySelectorAll("img[data-file],video[data-file]")){
    const fid = im.dataset.file;
    if (!room.get("f:" + fid)){
      try {
        const bytes = await Sync.fileBytes(Vault.room, fid), meta = Vault.room.get("f:" + fid) || {name: "picture", type: "image/jpeg"};
        const sealed = await Crypt.seal(room.key, bytes, room.id + "|file:" + fid);
        const r = await Net.fetch(Sync.hubURL(`/hub/blob/${room.id}/${fid}`), {method: "PUT", headers: {"X-Room-Token": room.token}, body: sealed, timeout: 300000});
        if (r.ok) await Sync.put(room, "f:" + fid, {...meta, id: fid, hidden: true});
      } catch {}
    }
  }
  await Sync.put(room, "ds:" + id, {title: e.title, html: e.html, date: e.date || e.created, updated: e.updated, author: Me.name, authors: e.authors || []});
}
async function refreshShares(id){
  const e = Vault.room?.get("dy:" + id); if (!e || !e.shared) return;
  for (const rid of Object.keys(e.shared)){ const r = Rooms.byId(rid); if (r && e.shared[rid]) await putShareCopy(r, id, e); }
}

$("#pageMenuBtn").onclick = () => {
  if (!S.page) return;
  const p = S.page.room.get(S.page.pre + S.page.id); if (!p) return;
  const word = Docs.ctx().word;
  modal(p.title || "Untitled", body => body.append(
    el("section", {}, el("h3", {}, "Keep a copy"),
      el("div", {class:"setrow"}, el("button", {class:"btn", onclick: () => downloadPage("html")}, icon("save"), "Formatted (.html)"),
        el("button", {class:"btn", onclick: () => downloadPage("txt")}, icon("save"), "Plain text (.txt)"),
        el("button", {class:"btn", onclick: () => downloadPage("json")}, icon("save"), "Data (.json)"))),
    S.page.pre === "ds:" ? null : PageHistory.section(S.page.room, S.page.pre, S.page.id),
    S.page.pre === "ds:" ? null : el("section", {}, el("h3", {}, "Organise"),
      el("div", {class:"setrow", style:"justify-content:flex-start"},
        el("button", {class:"btn", onclick: () => itemMenu("page", {id: S.page.id, ...p})}, "Rename or move"))),
    S.page.pre === "ds:" ? null : el("section", {}, el("h3", {}, "Remove"),
      el("button", {class:"btn danger", onclick: async () => {
        if (!await ask(`Delete “${p.title}”${S.page.pre === "p:" ? " for everyone in the room" : ""}?${p.shared && Object.keys(p.shared).length ? " Shared copies are removed too." : ""}`, "Delete " + word)) return;
        if (S.page.pre === "dy:" && p.shared) for (const rid of Object.keys(p.shared)){ const r = Rooms.byId(rid); if (r) await Sync.put(r, "ds:" + S.page.id, {author: Me.name, deleted: true}); }
        await Sync.put(S.page.room, S.page.pre + S.page.id, {...p, deleted: true, html: ""}, {base: null}); S.page = null; closeModal(); renderDocs();
      }}, icon("trash"), "Delete this " + word))));
};
/* "Save as": on a computer, ask where to put the file (any drive or folder) where the browser can;
   returns a file handle, null where it can't ask (then it goes to Downloads), or throws "cancelled" */
async function pickSave(name, type){
  if (window.SolLightAndroid || !window.showSaveFilePicker) return null;
  const ext = (name.match(/\.[a-z0-9]+$/i) || [""])[0];
  try {
    return await window.showSaveFilePicker({suggestedName: name, id: "sollight-save", ...(ext ? {types: [{description: ext.slice(1).toUpperCase() + " file", accept: {[type || "application/octet-stream"]: [ext]}}]} : {})});
  } catch (e){
    if (e && e.name === "AbortError") throw new Error("cancelled");
    return null; // not allowed here (for example a plain-http address): use Downloads
  }
}
async function writeHandle(h, data, type){
  const w = await h.createWritable();
  await w.write(data instanceof Blob ? data : new Blob([data], {type})); await w.close();
  toast(`Saved as ${h.name}.`);
}
async function download(name, data, type, handle){
  if (handle === undefined && !window.SolLightAndroid && window.showSaveFilePicker){
    try { handle = await pickSave(name, type); } catch { return; } // cancelled
  }
  if (handle){ try { return await writeHandle(handle, data, type); } catch (e){ toast("Couldn't save there (" + (e.message || e) + "). It's going to Downloads instead.", 6000); } }
  if (window.SolLightAndroid){
    const blob = data instanceof Blob ? data : new Blob([data], {type});
    blob.arrayBuffer().then(buf => SolLightAndroid.saveFile(name, b64(buf), blob.type || type || "application/octet-stream"));
    return;
  }
  const a = el("a", {href: URL.createObjectURL(data instanceof Blob ? data : new Blob([data], {type})), download: name}); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const safeName = s => (s || "").replace(/[^\p{L}\p{N} ._-]+/gu, "").trim() || "file";
/* a big file straight to where it's saved, a piece at a time, so it's never whole in memory */
async function saveBig(r, f){
  const type = f.type || "application/octet-stream", ac = new AbortController(), label = `Downloading ${f.name}`;
  const prog = x => showProgress(label, x, () => ac.abort());
  try {
    if (window.SolLightAndroid?.saveStart){
      SolLightAndroid.saveStart(f.name, type);
      let st; while ((st = SolLightAndroid.saveState()) === "wait") await sleep(300);
      if (st !== "ready") return;
      prog(0);
      await Sync.eachPiece(r, f, p => { if (!SolLightAndroid.saveChunk(b64(p))) throw new Error("The phone couldn't write the file."); }, {signal: ac.signal, onProgress: prog});
      SolLightAndroid.saveEnd(true); toast(`Saved ${f.name}.`);
      return;
    }
    let h = null; try { h = await pickSave(f.name, type); } catch { return; } // cancelled
    if (h){
      const w = await h.createWritable(); prog(0);
      try { await Sync.eachPiece(r, f, p => w.write(p), {signal: ac.signal, onProgress: prog}); await w.close(); toast(`Saved as ${h.name}.`); }
      catch (e){ await w.abort().catch(() => {}); throw e; }
      return;
    }
    prog(0); let blob = new Blob([], {type});
    await Sync.eachPiece(r, f, p => { blob = new Blob([blob, p], {type}); }, {signal: ac.signal, onProgress: prog});
    const a = el("a", {href: URL.createObjectURL(blob), download: f.name}); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (e){
    if (window.SolLightAndroid?.saveEnd) try { SolLightAndroid.saveEnd(false); } catch {}
    toast(e.name === "AbortError" ? "Download stopped." : (e.message === "not yet" ? "That file hasn't fully arrived yet." : e.message), 6000);
  } finally { showProgress("", -1); }
}
function downloadPage(kind){
  const title = titleIn.value.trim() || "Untitled";
  if (kind === "txt") return download(safeName(title) + ".txt", title + "\n\n" + editor.innerText, "text/plain");
  if (kind === "json") return download(safeName(title) + ".json", JSON.stringify({app:"Sol Light", kind: Docs.mode === "diary" ? "diary-entry" : "page", title, html: editorHTML(), saved: Date.now()/1000}, null, 1), "application/json");
  const c = editor.cloneNode(true); c.querySelectorAll("img,video").forEach(im => { if (!im.src.startsWith("data:")) im.remove(); });
  download(safeName(title) + ".html", `<!doctype html><meta charset="utf-8"><title>${title.replace(/</g,"&lt;")}</title><body style="font-family:Garamond,Georgia,serif;max-width:720px;margin:40px auto;font-size:18px;line-height:1.6"><h1>${title.replace(/</g,"&lt;")}</h1>${sanitize(c.innerHTML)}</body>`, "text/html");
}
$("#toolbar").addEventListener("mousedown", e => { if (e.target.closest("button")) e.preventDefault(); });
$("#toolbar").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b || b.id === "insImg" || b.id === "insCam") return;
  editor.focus();
  if (b.dataset.cmd) document.execCommand(b.dataset.cmd, false, null);
  if (b.dataset.block){ const cur = (document.queryCommandValue("formatBlock") || "").toUpperCase(); document.execCommand("formatBlock", false, cur === b.dataset.block ? "P" : b.dataset.block); }
  markDirty(); toolbarState();
});
let savedRange = null;
const keepRange = () => { const s = getSelection(); if (s.rangeCount && editor.contains(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange(); };
$("#inkColor").addEventListener("mousedown", keepRange);
$("#inkColor").addEventListener("input", e => { editor.focus(); if (savedRange){ const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); } document.execCommand("foreColor", false, e.target.value); markDirty(); });
$("#insImg").onclick = () => { keepRange(); $("#imgIn").click(); };
$("#insCam").onclick = () => { keepRange(); Media.photo(f => insertImageFile(f)); };
$("#imgIn").onchange = async e => { const f = e.target.files[0]; e.target.value = ""; if (f) insertImageFile(f); };
/* a picture goes where the cursor was (or where it was dropped) when it was added, not where the
   cursor happens to be once the upload finishes: a placeholder holds the spot meanwhile */
function editorRange(at){
  if (at) return at;
  if (savedRange){ const r = savedRange; savedRange = null; return r; }
  const s = getSelection();
  if (s.rangeCount && editor.contains(s.getRangeAt(0).startContainer)) return s.getRangeAt(0).cloneRange();
  const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false); return r;
}
function insertImageFiles(files, at){
  let r = editorRange(at);
  r.deleteContents();
  for (const f of files){
    const ph = el("span", {class: "nb-uploading", contenteditable: "false"}, "Uploading picture…");
    r.insertNode(ph); r = document.createRange(); r.setStartAfter(ph); r.collapse(true);
    uploadInto(ph, f);
  }
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
const insertImageFile = (f, at) => insertImageFiles([f], at);
async function uploadInto(ph, f){
  const room = S.page?.room || Docs.ctx().room;
  try {
    const meta = await Sync.upload(room, f);
    if (!ph.isConnected) return; // the page was closed or the placeholder deleted meanwhile
    const img = el("img", {"data-file": meta.id, alt: ""}); ph.replaceWith(img);
    if (S.page) hydrateImages(editor, S.page.room); markDirty();
  } catch (err){ ph.remove(); toast(err.message); }
}
function insertImageId(id, room){
  if (room && S.page && room !== S.page.room){ toast("That picture belongs to a different room."); return; }
  editor.focus();
  if (savedRange){ const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); savedRange = null; }
  else { const rg = document.createRange(); rg.selectNodeContents(editor); rg.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); }
  document.execCommand("insertHTML", false, `<img data-file="${id}" alt=""><p><br></p>`); hydrateImages(editor, S.page.room); markDirty();
}
editor.addEventListener("paste", e => {
  const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith("image/"));
  if (files.length){ e.preventDefault(); insertImageFiles(files); return; }
  const html = e.clipboardData?.getData("text/html");
  if (html){ e.preventDefault(); document.execCommand("insertHTML", false, sanitize(html)); }
});
// dropping pictures from the computer: they go where they're dropped
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
editor.addEventListener("dragover", e => { if (hasFiles(e)){ e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
editor.addEventListener("drop", e => {
  if (!hasFiles(e)) return; // text and pictures moved within the page: the browser does it
  e.preventDefault(); e.stopPropagation();
  const all = [...e.dataTransfer.files], files = all.filter(f => f.type.startsWith("image/"));
  if (!files.length) return toast(all.length ? "Only pictures can go into a page. Other files go in the chat or the Files tab." : "Nothing to add there.");
  let at = null;
  if (document.caretRangeFromPoint) at = document.caretRangeFromPoint(e.clientX, e.clientY);
  else if (document.caretPositionFromPoint){ const p = document.caretPositionFromPoint(e.clientX, e.clientY); if (p){ at = document.createRange(); at.setStart(p.offsetNode, p.offset); at.collapse(true); } }
  if (at && !editor.contains(at.startContainer)) at = null;
  editor.focus(); insertImageFiles(files, at);
});
function toolbarState(){
  for (const b of $("#toolbar").querySelectorAll("button[data-cmd]"))
    if (["bold","italic","underline","strikeThrough","insertUnorderedList","insertOrderedList","justifyCenter"].includes(b.dataset.cmd)) b.classList.toggle("on", document.queryCommandState(b.dataset.cmd));
  const blk = (document.queryCommandValue("formatBlock") || "").toUpperCase();
  for (const b of $("#toolbar").querySelectorAll("button[data-block]")) b.classList.toggle("on", b.dataset.block === blk && blk !== "P");
}
document.addEventListener("selectionchange", () => { if (editor.contains(document.activeElement)) toolbarState(); });
addEventListener("beforeunload", () => { if (S.dirty) savePage(); SplitPage.flush(); });

/* ================================================================ status, activity */
$("#meBtn").onclick = () => modal("Your status", body => {
  const EM = ["", "✍️", "📖", "🎮", "🎬", "🎵", "😴", "🍳", "🚗", "💼", "🌙", "🕯️", "❤️", "🤒"];
  let emoji = Me.status.emoji || "";
  const txt = el("input", {class:"field", maxlength:80, value: Me.status.text || "", placeholder:"What are you up to?"});
  const row = el("div", {class:"emojis"});
  const drawEm = () => row.replaceChildren(...EM.map(e => el("button", {type:"button", "aria-pressed": e === emoji, title: e || "None", onclick: () => { emoji = e; drawEm(); }}, e || "∅")));
  drawEm();
  const act = Me.activity.title ? el("p", {class:"note"}, `Right now it also shows: ${statusText({activity: Me.activity})} (detected automatically; you can turn that off in Settings).`) : null;
  body.append(el("section", {}, el("div", {class:"setrow", style:"justify-content:flex-start;gap:14px"}, avatarEl(Me.profile(), {size:"lg"}),
      el("div", {}, el("b", {}, Me.name), el("div", {class:"note", style:"margin:2px 0 0"}, Server.me?.code ? "Friend code " + Server.me.code : "")),
      el("button", {class:"btn", onclick: () => { closeModal(); openProfile(); }}, "Edit profile"))),
    el("section", {}, el("h3", {}, "Status"), row, el("div", {style:"height:10px"}), txt, act,
      el("div", {class:"setrow", style:"justify-content:flex-end;margin-top:10px"},
        el("button", {class:"btn", onclick: async () => { Me.status = {emoji:"", text:""}; srvStatus(); await Me.save(); await Me.publishAll(); closeModal(); renderAll(); }}, "Clear"),
        el("button", {class:"btn primary", onclick: async () => { Me.status = {emoji, text: txt.value.trim()}; srvStatus(); await Me.save(); await Me.publishAll(); closeModal(); renderAll(); }}, "Set status"))));
  txt.focus();
});
// the status also shows on your profile page (one status for both)
function srvStatus(){
  if (!Server.token || !Server.me) return;
  const s = [Me.status.emoji, Me.status.text].filter(Boolean).join(" ");
  Server.api("/hub/me", {status: s}).then(j => { if (j.me) Server.me = j.me; Profiles.forget(Server.me.id); }).catch(() => {});
}
let detectedActivity = {kind: "", title: ""};
// what shows next to your name: something playing in Sol Light first, then what the PC noticed
async function checkActivity(fromTimer){
  if (Device.desktop && fromTimer !== false) try { detectedActivity = await (await fetch("/api/local/activity", {credentials:"same-origin"})).json(); } catch {}
  const a = Watch.activity() || Music.activity() || detectedActivity || {};
  if ((a.kind || "") !== (Me.activity.kind || "") || (a.title || "") !== (Me.activity.title || "")){
    Me.activity = {kind: a.kind || "", title: a.title || ""};
    try { await Me.publishAll(); } catch {}
    renderMeBtn();
  }
}
function pickImage(fn){ const i = el("input", {type:"file", accept:"image/*"}); i.onchange = () => i.files[0] && fn(i.files[0]); i.click(); }
function squareImage(file, size){
  return new Promise((res, rej) => {
    const img = new Image(); img.onload = () => {
      const s = Math.min(img.width, img.height), c = document.createElement("canvas"); c.width = c.height = size;
      c.getContext("2d").drawImage(img, (img.width - s)/2, (img.height - s)/2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(img.src); res(c.toDataURL("image/jpeg", .85));
    }; img.onerror = rej; img.src = URL.createObjectURL(file);
  });
}

/* ================================================================ files & lightbox */
let fileTab = "images";
// Shared files in the › menu opens the Files tab (the drawer stays for rooms that hide the tab)
$("#filesBtn").onclick = () => { const r = R(); if (r && !isVault(r) && (r.meta.features || {}).files !== false){ if (innerWidth >= 900) setSide("files"); else setView("files"); } else openFiles(); };
function roomFiles(r = R()){ return r.list("f:").filter(f => !f.deleted && !f.hidden).sort((a,b) => b.ts - a.ts); }
function openFiles(){
  $("#filesDrawer")?.remove();
  const d = el("aside", {class:"drawer glass", id:"filesDrawer", "aria-label":"Shared files"},
    el("header", {style:"display:flex;align-items:center;gap:8px;padding:16px 16px 10px 22px"},
      el("h2", {style:"font-family:var(--f-display);font-weight:400;letter-spacing:.07em;margin:0 auto 0 0;font-size:25px;color:var(--white)"}, "Shared in " + R().title),
      el("button", {class:"btn", onclick: () => { const i = el("input", {type:"file", multiple:true}); i.onchange = async () => {
        for (const f of i.files){ try { await Sync.upload(R(), f); } catch (e){ toast(e.message); } } renderFiles(); toast("Shared."); }; i.click(); }}, icon("plus"), "Share"),
      el("button", {class:"btn icon", "aria-label":"Close", onclick: () => d.remove()}, icon("x"))),
    el("div", {class:"seg", id:"fileSeg"}), el("div", {class:"body", id:"fileBody", style:"overflow-y:auto;padding:4px 22px 22px;flex:1"}));
  document.body.append(d); renderFiles();
}
function renderFilesIfOpen(){ if ($("#filesDrawer")) renderFiles(); }
function renderFiles(){
  const seg = $("#fileSeg"), body = $("#fileBody"); if (!seg) return;
  const all = roomFiles(), imgs = all.filter(isImg), rest = all.filter(f => !isImg(f));
  const key = all.map(f => f.id).join() + fileTab; if (body.dataset.key === key) return; body.dataset.key = key;
  seg.replaceChildren(
    el("button", {class:"btn", "aria-pressed": fileTab === "images", onclick: () => { fileTab = "images"; renderFiles(); }}, `Pictures (${imgs.length})`),
    el("button", {class:"btn", "aria-pressed": fileTab === "other", onclick: () => { fileTab = "other"; renderFiles(); }}, `Other files (${rest.length})`));
  if (fileTab === "images") body.replaceChildren(imgs.length ? el("div", {class:"gallery"}, imgs.map(f =>
      el("button", {class:"tile", title: f.name, onclick: () => openLightbox(f.id)}, fileImg(R(), f.id, {alt: f.name}, {thumb: 400, lazy: true}), el("small", {}, `${f.author} · ${fmtDay(f.ts)}`))))
      : el("p", {class:"muted"}, "No pictures yet. Drop one into the chat, paste one, or use Share."));
  else body.replaceChildren(rest.length ? el("div", {class:"flist"}, rest.map(f => el("div", {class:"frow"}, icon("file"),
      el("div", {class:"nm"}, el("b", {}, f.name), el("small", {}, `${fmtSize(f.size || 0)} · ${f.author} · ${fmtDay(f.ts)}`)),
      fileChip(R(), {...f, name: "Download"}), el("button", {class:"btn icon danger", title:"Delete", "aria-label":"Delete", onclick: () => delFile(f)}, icon("trash")))))
      : el("p", {class:"muted"}, "Nothing here yet."));
}
async function delFile(f){
  if (!await ask(`Delete “${f.name}” for everyone in the room?`, "Delete")) return;
  await Sync.put(R(), "f:" + f.id, {...f, deleted: true}); S.nodes.clear(); renderAll(); closeLightbox();
}
let lbList = [], lbIdx = 0;
function openLightbox(id){
  lbList = roomFiles().filter(isImg).reverse(); lbIdx = Math.max(0, lbList.findIndex(f => f.id === id));
  let lb = $("#lightbox"); if (!lb){ lb = el("div", {id:"lightbox", role:"dialog", "aria-modal":"true", "aria-label":"Picture"}); document.body.append(lb); }
  drawLightbox();
}
function drawLightbox(){
  const lb = $("#lightbox"), f = lbList[lbIdx]; if (!f) return closeLightbox();
  lb.replaceChildren(
    el("div", {class:"lb-top"}, el("span", {class:"cap"}, `${f.name} · shared by ${f.author}, ${fmtDay(f.ts)}`),
      fileChip(R(), {...f, name: "Download"}),
      el("button", {class:"btn", onclick: async () => { try { S.set.bgLocal = await shrinkImage(new Blob([await Sync.fileBytes(R(), f.id)], {type: f.type})); saveSettings(); applyLook(); toast("Set as your background on this device."); } catch { toast("Couldn't use that one."); } }}, icon("image"), "Use as my background"),
      R().feature("notebook") ? el("button", {class:"btn", onclick: () => { closeLightbox(); $("#filesDrawer")?.remove(); setView(innerWidth < 900 ? "note" : S.view); setSide("note"); insertImageId(f.id, R()); }}, icon("book"), "Put in notebook") : null,
      R().feature("board") ? el("button", {class:"btn", onclick: () => { closeLightbox(); $("#filesDrawer")?.remove(); setView(innerWidth < 900 ? "board" : S.view); setSide("board"); Board.addImage(f); }}, icon("board"), "Put on board") : null,
      el("button", {class:"btn danger", onclick: () => delFile(f)}, icon("trash")),
      el("button", {class:"btn icon", "aria-label":"Close", onclick: closeLightbox}, icon("x"))),
    el("div", {class:"lb-img", onclick: e => { if (e.target === e.currentTarget) closeLightbox(); }},
      fileImg(R(), f.id, {alt: f.name}),
      lbList.length > 1 ? el("button", {class:"btn icon lb-nav prev", "aria-label":"Previous", onclick: () => { lbIdx = (lbIdx - 1 + lbList.length) % lbList.length; drawLightbox(); }}, icon("left")) : null,
      lbList.length > 1 ? el("button", {class:"btn icon lb-nav next", "aria-label":"Next", onclick: () => { lbIdx = (lbIdx + 1) % lbList.length; drawLightbox(); }}, icon("right")) : null));
}
function closeLightbox(){ $("#lightbox")?.remove(); }
addEventListener("keydown", e => {
  if (!$("#lightbox")) return;
  if (e.key === "ArrowLeft"){ lbIdx = (lbIdx - 1 + lbList.length) % lbList.length; drawLightbox(); }
  if (e.key === "ArrowRight"){ lbIdx = (lbIdx + 1) % lbList.length; drawLightbox(); }
});

/* ================================================================ save / load */
$("#saveBtn").onclick = () => modal("Save & load " + R().title, body => {
  const withFiles = el("input", {type:"checkbox", class:"switch", checked:true}), lockIt = el("input", {type:"checkbox", class:"switch", checked:true});
  body.append(
    el("section", {}, el("h3", {}, "Save this room as a .json file"),
      el("p", {class:"note", style:"margin:0 0 10px"}, "Every message, notebook page and board drawing in this room. " + (window.SolLightAndroid || window.showSaveFilePicker ? "You'll be asked where to save it, so it can go on another drive or a memory card." : "It goes to your Downloads folder. (To pick another drive or folder, use the Sol Light app, Edge or Chrome, or your browser's “Ask where to save each file” setting.)")),
      el("div", {class:"setrow"}, el("label", {}, "Include the pictures and files themselves"), withFiles),
      el("div", {class:"setrow"}, el("label", {}, "Lock it with the room's phrase (only Sol Light can open it)"), lockIt),
      el("div", {class:"setrow"}, el("button", {class:"btn primary", onclick: async e => { const done = busy(e.currentTarget, "Gathering…"); try { await exportRoom(withFiles.checked, lockIt.checked); } catch (x){ toast(x.message); } done(); }}, icon("save"), "Save backup"))),
    el("section", {}, el("h3", {}, "Load a backup into this room"),
      el("p", {class:"note", style:"margin:0 0 10px"}, "Adds whatever isn't already here. Nothing gets erased."),
      el("button", {class:"btn", onclick: () => { const i = el("input", {type:"file", accept:".json,application/json"}); i.onchange = async () => {
        try { toast("Reading the backup…", 15000); let b = JSON.parse(await i.files[0].text());
          if (b.locked && b.format === 3) b = await Crypt.openJSON(R().key, b.data, R().id + "|backup").catch(() => { throw new Error("This backup belongs to a different room."); });
          else if (b.locked) throw new Error("That locked backup is from the earlier version. Use “Bring over our existing Sol Light” instead.");
          const n = await importInto(R(), b); toast(`Added ${n.messages} messages, ${n.pages} pages and ${n.files} files.`, 5000); closeModal(); renderAll();
        } catch (e){ toast(e.message, 6000); } }; i.click(); }}, icon("plus"), "Choose a .json backup")));
});
async function exportRoom(withFiles, lock, room){
  const r0 = room || R(), fname = `${safeName(r0.title)} backup ${new Date().toISOString().slice(0,10)}${lock ? " locked" : ""}.json`;
  let handle; try { handle = await pickSave(fname, "application/json"); } catch { return; } // ask where first, before gathering (which can take a while)
  const r = r0, out = {app:"Sol Light", format:3, room: r.title, exported: Date.now()/1000, messages: [], pages: [], files: [], board: []};
  for (const [k, v] of r.recs){
    const d = v.d; if (!d || d.deleted) continue;
    if (k.startsWith("m:")) out.messages.push({...d, hearts: hearts(r, d)});
    else if (k.startsWith("p:")) out.pages.push({id: k.slice(2), ...d});
    else if (k.startsWith("w:")) out.board.push({id: k.slice(2), ...d});
    else if (k.startsWith("dy:") || k.startsWith("df:") || k.startsWith("fo:")) (out.extra ||= []).push({k, d});
    else if (k.startsWith("f:")){ const f = {...d}; if (withFiles){ try { f.data = b64(await Sync.fileBytes(r, d.id)); } catch {} } out.files.push(f); }
  }
  let body = out;
  if (lock) body = {app:"Sol Light", format:3, locked:true, room: r.title, data: await Crypt.sealJSON(r.key, out, r.id + "|backup")};
  await download(fname, JSON.stringify(body, null, 1), "application/json", handle);
}

/* ================================================================ settings */
$("#settingsBtn").onclick = () => openSettings();
function openSettings(tab){
  const at = $("#overlay .modal[aria-label=\"Settings\"] .body")?.scrollTop || 0; // opened again after a change: stay at the same place
  const page = modal("Settings", body => {
    const s = S.set, t = THEMES[s.theme];
    const set = (k, v) => { s[k] = v; saveSettings(); applyLook(); };
    const range = (label, k, min, max, step) => el("div", {class:"setrow"}, el("label", {}, label), el("input", {type:"range", min, max, step, value: s[k], oninput: e => set(k, +e.target.value)}));
    const toggle = (label, k, extra) => el("div", {class:"setrow"}, el("label", {}, label), el("input", {type:"checkbox", class:"switch", checked: s[k], onchange: e => { set(k, e.target.checked); extra && extra(e.target.checked, e.target); }}));
    const color = (label, k, fallback) => el("div", {class:"setrow"}, el("label", {}, label), el("input", {type:"color", value: s[k] || fallback, oninput: e => set(k, e.target.value)}));
    const sw = el("div", {class:"swatches"}, Object.entries(THEMES).map(([k, th]) =>
      el("button", {class:"swatch", "aria-pressed": k === s.theme, onclick: () => { s.accent = s.mine = s.theirs = ""; set("theme", k); openSettings(); }},
        el("div", {class:"sw"}, el("i", {style:`background:${th.night}`}), el("i", {style:`background:${th.a}`}), el("i", {style:`background:${th.velvet2}`}), el("i", {style:`background:${th.silver}`})), el("span", {}, th.name))));
    const notifyOK = "Notification" in window && isSecureContext;
    const r = R();
    const roomSec = el("section", {}, el("h3", {}, "This room: " + r.title));
    const meta = r.meta, feats = meta.features || {chat:true};
    const rname = el("input", {class:"field", value: r.title, maxlength:60, style:"flex:1 1 200px"});
    const fsw = (label, f) => !Server.on(SERVER_FEATURE[f === "notebook" ? "note" : f] || f) ? null : el("div", {class:"setrow"}, el("label", {}, label), el("input", {type:"checkbox", class:"switch", checked: ["diary", "watch", "read", "files", "forum"].includes(f) ? feats[f] !== false : !!feats[f], onchange: async e => { const on = e.target.checked, m = r.meta; await Sync.put(r, "meta", {...m, features: {...(m.features || {chat: true}), [f]: on}}); if (r === R()) selectRoom(r); }})); // the settings stay open, and each switch starts from how things are now
    const phraseBox = el("div", {class:"phrase", hidden: true}, r.phrase);
    roomSec.append(el("div", {class:"setrow"}, rname, el("button", {class:"btn", onclick: async () => { await Sync.put(r, "meta", {...r.meta, name: rname.value.trim() || r.title}); await Rooms.save(); renderAll(); toast("Renamed for everyone."); }}, "Rename")),
      fsw("Forum tab (posts, pictures and status updates for everyone in the room)", "forum"), fsw("Shared notebook", "notebook"), fsw("Whiteboard", "board"), fsw("Journal tab (your private journal, and entries shared here)", "diary"), fsw("Watch tab (videos from the server)", "watch"), fsw("Read tab (comics and ebooks from the server)", "read"), fsw("Files tab (files shared in this room)", "files"),
      el("p", {class:"note"}, "In the room now: " + (r.profiles().map(p => p.name).join(", ") || "just you so far")),
      el("div", {class:"setrow"}, Server.open ? "" : el("button", {class:"btn", onclick: e => { phraseBox.hidden = !phraseBox.hidden; e.currentTarget.textContent = phraseBox.hidden ? "Show the room's phrase" : "Hide the phrase"; }}, "Show the room's phrase"),
        el("button", {class:"btn danger", onclick: async () => {
          if (!await ask(Server.open ? `Leave “${r.title}”? Someone in it can add you back.` : `Leave “${r.title}” on this device? Everything stays for the others, and you can come back with the phrase.`, "Leave")) return;
          if (Server.open){ try { await Server.api("/hub/rooms/leave", {id: r.id}); } catch (x){ return toast(x.message); } }
          await Rooms.remove(r); closeModal(); Rooms.list.length ? selectRoom(Rooms.current) : showFirstRoom(); }}, "Leave this room")),
      Server.open ? "" : phraseBox);
    roomMembersSection(r).then(sec => { if (!sec) return; const now = page.scrollTop; roomSec.append(sec); if (at && now >= 1) page.scrollTop = at; }); // it comes a moment later, above the place that was kept
    const meSec = el("section", {}, el("h3", {}, "Your account"),
      el("div", {class:"setrow"}, el("span", {}, `${Me.name} (${Server.me?.login || Me.login || ""}) on ${Server.cfg?.name || "your server"}`),
        el("button", {class:"btn", onclick: () => openProfile()}, "Profile and password")),
      el("div", {class:"setrow"}, el("label", {}, "Let my friends see what I've been watching, listening to and reading (on my profile and name card)"),
        el("input", {type:"checkbox", class:"switch", checked: !Server.me?.hideHistory, onchange: async e => {
          const hide = !e.target.checked;
          try { const j = await Server.api("/hub/me", {hideHistory: hide}); Server.me = j.me; if (hide){ await Server.api("/hub/history", undefined, {method: "DELETE"}).catch(() => {}); toast("Your friends won't see it, and what was there is cleared."); } }
          catch (x){ toast(x.message); e.target.checked = !hide; }
          drawAll();
        }})),
      el("div", {class:"setrow"}, el("label", {}, "Show it to everyone on this server too, not only my friends"),
        el("input", {type:"checkbox", class:"switch", checked: !!Server.me?.historyAll, disabled: !!Server.me?.hideHistory, onchange: async e => {
          try { const j = await Server.api("/hub/me", {historyAll: e.target.checked}); Server.me = j.me; }
          catch (x){ toast(x.message); e.target.checked = !e.target.checked; }
        }})));
    const drawAll = () => { const b = meSec.querySelectorAll("input.switch")[1]; if (b){ b.disabled = !!Server.me?.hideHistory; } };
    const helpSec = el("section", {}, el("h3", {}, "Help and updates"),
      el("p", {class:"note"}, `This app: ${Server.editionName} ${APP_VERSION}, build ${APP_BUILD} · Server: ${Server.cfg?.version || "?"}, build ${Server.cfg?.build || "older than Dec 22"}`),
      el("div", {class:"setrow", style:"justify-content:flex-start"},
        el("button", {class:"btn", title: "Ctrl+Shift+B on a PC", onclick: () => { closeModal(); setTimeout(() => BugReport.open(), 150); }}, "🐞 Report a bug"),
        Server.on("feedback") ? el("button", {class:"btn", onclick: () => openFeedback()}, "Suggest something, or tell the admins about a problem") : null,
        el("button", {class:"btn", onclick: () => Server.checkUpdate(true)}, "Check for updates"),
        COMMUNITY_URL ? el("button", {class:"btn", title: COMMUNITY_URL, onclick: () => Links.open(COMMUNITY_URL)}, "💬 Sol Light on Discord") : null));
    const devSec = el("section", {}, el("h3", {}, "This device"));
    const v = Vault.room, diaryPhrase = el("div", {class:"phrase", hidden: true}, v ? v.phrase : "");
    const diarySec = !Server.on("journal") ? el("span") : el("section", {}, el("h3", {}, "Journal"),
      v ? el("p", {class:"note", style:"margin:0 0 8px"}, "Your journal has its own key that only your devices have. To open it on your phone or another computer: there, go to the Journal tab › “I already have a journal on another device” and type this phrase.")
        : el("p", {class:"note"}, "You haven't started a journal on this device yet. Open the Journal tab to begin."),
      v ? el("div", {class:"setrow"}, el("button", {class:"btn", onclick: e => { diaryPhrase.hidden = !diaryPhrase.hidden; e.currentTarget.textContent = diaryPhrase.hidden ? "Show my journal's phrase" : "Hide it"; }}, "Show my journal's phrase"),
          el("button", {class:"btn", onclick: async e => { const done = busy(e.currentTarget, "Gathering…"); try { await exportRoom(true, true, v); } catch (x){ toast(x.message); } done(); }}, icon("save"), "Save my journal (locked .json)")) : null,
      diaryPhrase);
    fillDevice(devSec);
    // at the top closing the app and signing out, told apart clearly
    const quickSec = Device.desktop || Server.token ? el("section", {class: "set-quick"},
      el("div", {class:"setrow", style:"justify-content:flex-start;gap:10px;flex-wrap:wrap"},
        Device.desktop ? el("button", {class:"btn", title: "Stops Sol Light on this computer (no notifications until it's opened again). You stay signed in.", onclick: closeApp}, "⏻ Close Sol Light") : null,
        Server.token ? el("button", {class:"btn danger", title: "Signs you out of your account on this device. You'll need your password to come back.", onclick: async () => { if (await ask(`Sign out of ${Server.me?.login || "your account"} on this device? You'll need your password to sign in again.`, "Sign out", "Stay signed in", "Sign out")) Server.signOut(); }}, "Sign out") : null),
      el("p", {class:"note", style:"margin:4px 0 0"}, Device.desktop ? "Close Sol Light stops the app on this computer and keeps you signed in. Sign out logs your account off this device." : "Sign out logs your account off this device.")) : null;
    body.append(quickSec, roomSec,
      el("section", {}, el("h3", {}, "Theme"), sw),
      accentSection(t),
      TabOrder.section(),
      el("section", {}, el("h3", {}, "Your colours"), color("Your message bubbles", "mine", mix(t.a, t.silver, .14)), color("Everyone else's bubbles", "theirs", t.velvet2),
        el("div", {class:"setrow"}, el("span", {class:"note", style:"margin:0"}, "The look stays on this device."), el("button", {class:"btn", onclick: () => { s.accent = s.mine = s.theirs = ""; saveSettings(); applyLook(); openSettings(); }}, "Back to theme colours"))),
      el("section", {}, el("h3", {}, "Glass & sky"), range("Frost (blur)", "blur", 0, 40, 1), range("Panel tint", "glass", .15, .9, .01), range("Nebula glow", "glow", 0, 1, .01), toggle("Stars", "stars"), toggle("Stars twinkle (off saves battery)", "twinkle"), range("How many stars", "density", .2, 2.5, .1)),
      el("section", {}, el("h3", {}, "Background picture"),
        el("div", {class:"setrow"}, el("button", {class:"btn", onclick: () => pickImage(async f => { try { s.bgLocal = await shrinkImage(f); saveSettings(); applyLook(); } catch { toast("That picture couldn't be used."); } })}, icon("image"), "Pick a picture"),
          s.bgLocal ? el("button", {class:"btn", onclick: () => { s.bgLocal = ""; saveSettings(); applyLook(); openSettings(); }}, "Just the sky") : null),
        range("Darken the picture", "bgDim", 0, .9, .01)),
      el("section", {}, el("h3", {}, "Writing"),
        el("div", {class:"setrow"}, el("label", {}, "Lettering"), fontPicker(s.font, v => set("font", v))),
        range("Text size", "size", 14, 24, 1),
        el("div", {class:"setrow"}, el("label", {}, "Notebook paper"), el("select", {onchange: e => set("paper", e.target.value)}, el("option", {value:"glass", selected: s.paper === "glass"}, "Glass"), el("option", {value:"parchment", selected: s.paper === "parchment"}, "Parchment")))),
      el("section", {}, el("h3", {}, "Chat"), toggle("Enter sends (Shift+Enter for a new line)", "enter"), toggle("Soft chime for new messages", "sound"),
        typeof Gifs !== "undefined" && Gifs.on() ? el("div", {class:"setrow"}, el("label", {title: "GIFs load from GIPHY, which then sees this device's internet address"}, "Show GIFs straight away (on: every GIF on screen loads from GIPHY, which sees this device's internet address; off: GIFs from others wait for a click, so GIPHY only sees the ones you open)"), el("input", {type:"checkbox", class:"switch", checked: Gifs.auto(), onchange: e => { localStorage.setItem("sl.gifauto", e.target.checked ? "1" : "0"); renderMessages(); }})) : null,
        el("div", {class:"setrow"}, el("label", {}, "Show the music I play in Sol Light in my status"), el("input", {type:"checkbox", class:"switch", checked: s.shareMusic !== false, onchange: e => { set("shareMusic", e.target.checked); checkActivity(false); }})),
        el("div", {class:"setrow"}, el("label", {}, Net.native() ? "Chat bubbles over videos (new messages pop up while you watch)" : "Chat over videos in big screen and full screen (bubbles and an answer box)"), el("input", {type:"checkbox", class:"switch", checked: localStorage.getItem("sl.wchat") === "1" || (localStorage.getItem("sl.wchat") === null && Net.native()), onchange: e => localStorage.setItem("sl.wchat", e.target.checked ? "1" : "0")})),
        el("div", {class:"setrow"}, el("label", {}, "Glow around the chat (and the room's tab) when a message arrives"), el("input", {type:"checkbox", class:"switch", checked: s.msgGlow !== false, onchange: e => set("msgGlow", e.target.checked)})),
        Device.desktop ? el("div", {class:"setrow"}, el("label", {}, "Flash the taskbar icon when a message arrives and Sol Light isn't in front"), el("input", {type:"checkbox", class:"switch", checked: s.flash !== false, onchange: e => set("flash", e.target.checked)})) : null,
        Device.desktop ? el("div", {class:"setrow"}, el("label", {}, "Show new messages on top of the screen (over games and videos) when Sol Light isn't in front"), el("input", {type:"checkbox", class:"switch", checked: s.overlay === true, onchange: e => set("overlay", e.target.checked)}),
          el("button", {class: "btn", onclick: () => { const r = R(); overlay("Sol Light", "This is how new messages will look over your game. Drag a bubble to move it.", {room: r?.id || "", roomName: r?.title || ""}); }}, "Try it")) : null,
        Device.desktop ? el("div", {class:"setrow"}, el("label", {}, "Keep the chat box on top of the screen while Sol Light isn't in front, so you can start a chat from a game"), el("input", {type:"checkbox", class:"switch", checked: s.overlayKeep === true, onchange: e => { set("overlayKeep", e.target.checked); keepLast = ""; overlayKeepSync(); }})) : null,
        Device.desktop ? el("div", {class:"setrow"}, el("label", {}, "Show the music player on top of the screen (over games) while music is on and Sol Light isn't in front. Drag it to move it."), el("input", {type:"checkbox", class:"switch", checked: s.musicOverlay !== false, onchange: e => { set("musicOverlay", e.target.checked); Music.overlaySync(); }})) : null,
        Device.desktop ? el("div", {class:"setrow"}, el("label", {}, "Where the message bubbles show"),
          el("button", {class: "btn", onclick: e => {
            const b = e.currentTarget, on = b.dataset.on !== "1";
            fetch("/api/local/overlay-move", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify({on})}).catch(() => {});
            b.dataset.on = on ? "1" : ""; b.textContent = on ? "Done" : "Move";
            if (on) toast("Drag the box on your screen to where you'd like it, then press Done.");
          }}, "Move"),
          el("button", {class: "btn", onclick: () => { fetch("/api/local/overlay-move", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify({reset: true})}).catch(() => {}); overlay("Sol Light", "Back in the middle."); }}, "Back to the middle")) : null,
        el("div", {class:"setrow"}, el("label", {}, "Picture size next to messages"), el("select", {onchange: e => { set("avSize", +e.target.value); }},
          ...[[32, "Small"], [46, "Medium"], [62, "Large"], [84, "Extra large"]].map(([v, l]) => el("option", {value: v, selected: (s.avSize || 46) === v}, l)))),
        Device.desktop ? Links.browserRow() : null,
        Links.can() ? el("div", {class:"setrow"}, el("label", {}, "Show a preview (title and picture) under links I send"), el("input", {type:"checkbox", class:"switch", checked: s.previews !== false, onchange: e => set("previews", e.target.checked)})) : null,
        BG.ok() ? bgRow() : null,
        notifyOK ? toggle("Desktop notifications", "notify", async (on, box) => { if (on && Notification.permission !== "granted"){ const p = await Notification.requestPermission(); if (p !== "granted"){ box.checked = false; set("notify", false); } } }) : null),
      Intercom.section(),
      Server.on("watch") ? el("section", {}, el("h3", {}, "Videos"),
        audioLangRow(),
        Net.native() && window.SolLightAndroid?.playVideo ? [
          el("div", {class:"setrow"}, el("label", {}, "Play videos in"), playerPicker()),
          el("p", {class:"note"}, "Watching together and the chat bubbles over the video only work in Sol Light's in-app player. Other apps (VLC, MX Player…) get a link to that one video that works for 12 hours.")] : null) : null,
      meSec, diarySec, helpSec, devSec);
  });
  if (at) page.scrollTop = at;
}
async function closeApp(){
  if (S.dirty){ clearTimeout(markDirty.t); await savePage(); }
  await fetch("/api/local/quit", {method:"POST", credentials:"same-origin"});
  document.body.replaceChildren(el("p", {style:"text-align:center;margin-top:40vh;font-family:var(--f-display);font-size:24px;color:var(--silver)"}, "Sol Light is closed. You can close this window."));
}
async function fillDevice(sec){
  const via = h => "at " + String(h || location.host).replace(/^https?:\/\//, "");
  const status = el("p", {class:"note"}, Sync.online ? `Connected to the server ${via(Device.server)}.` : Device.hubs.length ? "Not connected to the server right now." : "No server yet.");
  if (!Device.multiHub){ sec.append(status); }
  else {
    const ts = el("input", {class:"field", value: Device.hubs[0] || "", placeholder:"https://chat.example.com", style:"flex:1 1 240px"});
    const home = el("input", {class:"field", value: Device.hubs[1] || "", placeholder:"optional, like 192.168.1.50", style:"flex:1 1 240px"});
    sec.append(el("label", {class:"lab"}, "Server address"), el("div", {class:"setrow"}, ts),
      el("label", {class:"lab"}, "Second address for the same server"), el("div", {class:"setrow"}, home,
        el("button", {class:"btn", onclick: async () => {
          Device.setHubs([ts.value, home.value]);
          status.textContent = "Testing…";
          const res = []; for (const h of Device.hubs) res.push(`${via(h)}: ${await Device.ping(h) ? "answers ✓" : "no answer"}`);
          status.textContent = res.length ? res.join(" · ") : "No addresses set.";
          await Device.pickHub(); Sync.kick(); Sync.flush(); renderNet();
        }}, "Save & test")), status,
      el("p", {class:"note"}, "Sol Light uses the first address that answers."));
  }
  if (Device.desktop){
    const i = Device.info;
    const sw = (label, key, on) => el("div", {class:"setrow"}, el("label", {}, label), el("input", {type:"checkbox", class:"switch", checked: on, onchange: async e => {
      await fetch("/api/local/settings", {method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json"}, body: JSON.stringify({[key]: e.target.checked})}); Device.info[key] = e.target.checked; checkActivity(); }}));
    // which browser shows Sol Light's window (Chromium-based ones installed here)
    const wbs = i.windowBrowsers || [], curWB = i.windowBrowser || i.windowDefault;
    const wbPick = wbs.length > 1 ? el("select", {class: "field", style: "flex:0 1 220px", onchange: async e => {
      const id = e.target.value, name = wbs.find(x => x.id === id)?.name || id;
      if (!await ask(`Sol Light will close this window and open again in ${name}. Your rooms, settings and sign-in come along; messages and pictures load again from the server.`, "Switch", "Keep " + (wbs.find(x => x.id === curWB)?.name || "this one"), "Use " + name + "?")){ e.target.value = curWB; return; }
      try {
        if (S.dirty){ clearTimeout(markDirty.t); await savePage(); }
        await Sync.flush().catch(() => {});
        const carry = await Device.carry();
        const r = await fetch("/api/local/window-browser", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify({browser: id, carry})});
        if (!r.ok) throw new Error(safeErr(await r.text()) || "Couldn't switch.");
        document.body.replaceChildren(el("p", {style: "text-align:center;margin-top:40vh;font-family:var(--f-display);font-size:24px;color:var(--silver)"}, `Opening Sol Light in ${name}…`));
      } catch (x){ toast(x.message, 6000); e.target.value = curWB; }
    }}, ...wbs.map(x => el("option", {value: x.id, selected: x.id === curWB || null}, x.name + (x.id === i.windowDefault ? " (usual)" : "")))) : null;
    sec.append(
      ...(wbPick ? [el("div", {class: "setrow"}, el("label", {}, "Sol Light's window opens in"), wbPick),
        el("p", {class: "note"}, "Web pages you open in a Sol Light window (right-click a link) use the same browser.")] : []),
      i.activitySupported ? sw("Show the game I'm playing (Steam, Epic, GOG, Xbox, Battle.net, Riot, EA, Ubisoft and other PC games)", "games", i.games) : null,
      i.activitySupported ? sw("Show the movie or show I'm watching (Netflix, Plex, YouTube and others)", "media", i.media) : null,
      i.activitySupported ? el("p", {class:"note"}, "Only the game's or show's name is shared, with the people in your rooms, and only while Sol Light is open. Nothing else about your computer is.") : null,
      sw("Open Sol Light when you sign in to this computer", "startup", i.startup),
      el("p", {class:"note"}, "Everything on this computer is kept, encrypted, in ", el("span", {class:"codebox"}, i.dataDir), i.protected ? " and its key is locked to your Windows account." : "."),
      el("p", {class:"note"}, "To close Sol Light all the way (before putting in a new SolLight.exe, say), use ⏻ Close Sol Light at the top of Settings."));
  } else {
    const mode = await Device.lockState();
    sec.append(el("div", {class:"setrow"}, el("span", {}, mode === "pin" ? "This phone's copy is locked with a PIN." : "This phone's copy opens without a PIN."),
      el("button", {class:"btn", onclick: async () => {
        if (mode === "pin"){ await Device.setPin(""); toast("PIN removed."); }
        else { const p = prompt("Choose a PIN (at least 4 characters):"); if (!p || p.trim().length < 4) return toast("That PIN is too short."); await Device.setPin(p); toast("Locked with a PIN."); }
        closeModal();
      }}, mode === "pin" ? "Remove the PIN" : "Lock with a PIN")),
      Device.app ? null : S.installPrompt ? el("div", {class:"setrow"}, el("span", {}, "Put Sol Light on this device as its own app."),
        el("button", {class:"btn primary", onclick: async () => { S.installPrompt.prompt(); await S.installPrompt.userChoice; S.installPrompt = null; closeModal(); }}, "Install the app"))
      : matchMedia("(display-mode: standalone)").matches ? el("p", {class:"note"}, "Installed as an app on this device.")
      : el("p", {class:"note"}, "To install it as an app: Chrome's ⋮ menu › Install app (or Add to Home screen)."));
  }
}

addEventListener("beforeinstallprompt", e => { e.preventDefault(); S.installPrompt = e; });
applyLook();
// start once every script has loaded (server.js and the rest come after this file)
const startBoot = () => boot().catch(e => { console.error(e); const b = gate("Something went wrong starting up."); b.append(el("p", {class:"err"}, e.message)); });
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startBoot, {once: true}); else startBoot();

/* Copying text out of Sol Light: give other programs (Word, email) the words and their formatting,
   not the app's look. Browsers otherwise copy the dark theme's white text and glass background,
   which shows up as a grey or white highlight once pasted. */
document.addEventListener("copy", e => cleanCopy(e, false));
document.addEventListener("cut", e => cleanCopy(e, true));
function cleanCopy(e, cut){
  const sel = getSelection(); if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const anchor = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
  if (!anchor || anchor.closest("input, textarea")) return; // plain boxes copy plain text already
  const box = document.createElement("div");
  for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents());
  for (const n of box.querySelectorAll("*")){
    if (/^(BUTTON|SVG|svg|SCRIPT|STYLE|INPUT|SELECT)$/.test(n.tagName)){ n.remove(); continue; }
    const st = n.getAttribute("style") || "";
    // keep what the writer chose (alignment, and highlights or colours set by hand inside the notebook); drop the rest
    const keep = anchor.closest("[contenteditable]") ? st.split(";").filter(x => {
      const m = /^\s*([a-z-]+)\s*:\s*(.+)$/i.exec(x); if (!m) return false;
      const k = m[1].toLowerCase(), l = copyLum(m[2]);
      if (k === "color") return l !== null && l < 0.6;            // pale text would vanish on white paper
      if (k === "background-color") return l !== null && l > 0.35 && l < 0.97; // dark or white backgrounds are the theme's, not a highlight
      return /^(text-align|font-weight|font-style|text-decoration)$/.test(k);
    }).join(";") : "";
    for (const a of [...n.attributes]) if (!["href", "src", "alt", "colspan", "rowspan"].includes(a.name)) n.removeAttribute(a.name);
    if (keep) n.setAttribute("style", keep);
  }
  e.clipboardData.setData("text/html", box.innerHTML);
  e.clipboardData.setData("text/plain", sel.toString());
  e.preventDefault();
  if (cut && anchor.closest("[contenteditable=true]")) document.execCommand("delete");
}
function copyLum(v){
  const c = document.createElement("canvas").getContext("2d"); c.fillStyle = "#010203"; c.fillStyle = v.trim();
  const f = c.fillStyle; if (f === "#010203" && !/010203/.test(v)) return null;
  let r, g, b, a = 1;
  if (f[0] === "#"){ r = parseInt(f.slice(1, 3), 16); g = parseInt(f.slice(3, 5), 16); b = parseInt(f.slice(5, 7), 16); }
  else { const m = f.match(/[\d.]+/g); if (!m) return null; [r, g, b, a = 1] = m.map(Number); }
  if (a < 0.2) return null;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/* Android: which player plays videos. sl.vnative: "0" in the app's page, "1" Sol Light's phone
   player (the default), "2" another app on the phone (sl.vapp = its package, "" = ask each time) */
function playerChoice(){
  const n = localStorage.getItem("sl.vnative");
  if (n === "0") return "app";
  if (n === "2" && window.SolLightAndroid?.playIn) return "x:" + (localStorage.getItem("sl.vapp") || "");
  return "phone";
}
function setPlayerChoice(v){
  if (v === "app") localStorage.setItem("sl.vnative", "0");
  else if (v.startsWith("x:")){ localStorage.setItem("sl.vnative", "2"); localStorage.setItem("sl.vapp", v.slice(2)); }
  else localStorage.setItem("sl.vnative", "1");
}
function playerPicker(after){
  let apps = [];
  try { apps = window.SolLightAndroid?.videoApps ? JSON.parse(SolLightAndroid.videoApps()) : []; } catch {}
  const cur = playerChoice();
  const opt = (v, label) => el("option", {value: v, selected: cur === v}, label);
  const known = apps.some(a => cur === "x:" + a.pkg);
  return el("select", {class:"field", onchange: e => { setPlayerChoice(e.target.value); if (after) after(e.target.value); else toast("Videos open that way from the next one you play."); }},
    opt("phone", "Sol Light's phone player (smoothest, plays the most files)"),
    opt("app", "Sol Light's in-app player (watch together and chat bubbles work)"),
    window.SolLightAndroid?.playIn ? [
      ...apps.map(a => opt("x:" + a.pkg, a.name)),
      cur.startsWith("x:") && cur !== "x:" && !known ? opt(cur, "The app picked before (not found now)") : null,
      opt("x:", "Ask me which app each time")] : null);
}

/* the sound language videos start in (watch.js picks the track, the server picks it out) */
function audioLangRow(){
  const dev = (navigator.language || "en").slice(0, 2).toLowerCase(), cur = localStorage.getItem("sl.alang") || "";
  const name = c => { try { return new Intl.DisplayNames([navigator.language || "en"], {type: "language"}).of(c) || c; } catch { return c; } };
  const langs = ["en", "es", "fr", "de", "it", "pt", "nl", "sv", "no", "da", "fi", "pl", "cs", "hu", "ro", "el", "tr", "ru", "uk", "ar", "he", "hi", "ja", "ko", "zh", "th", "vi", "id", "tl"];
  const opts = [["", `This device's language (${name(dev)})`], ...langs.map(c => [c, name(c)]).sort((a, b) => a[1].localeCompare(b[1])), ["-", "The track the file marks as its main one"]];
  return el("div", {class:"setrow"}, el("label", {}, "Sound language"),
    el("select", {class:"field", onchange: e => { e.target.value ? localStorage.setItem("sl.alang", e.target.value) : localStorage.removeItem("sl.alang"); toast("Videos start in that language when they have it, from the next one you open."); }},
      ...opts.map(([v, l]) => el("option", {value: v, selected: cur === v}, l))));
}

/* the clipboard couldn't be read (the right-click menu's Paste): say why and
   what still works. In the Windows and Linux app the window allows it by itself from the next start. */
// put text on the clipboard, whichever way this device allows; true if it worked
async function copyText(t){
  if (!t) return false;
  if (window.SolLightAndroid?.clipSet){ try { if (SolLightAndroid.clipSet(t)) return true; } catch {} }
  if (Device.desktop){ try { const r = await fetch("/api/local/clipboard", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify({text: t})}); if (r.ok) return true; } catch {} }
  try { await navigator.clipboard.writeText(t); return true; } catch {}
  try { // the old way, which works without the clipboard permission
    const ta = el("textarea", {style: "position:fixed;left:-9999px;top:0", readonly: ""}); ta.value = t; document.body.append(ta); ta.select();
    const ok = document.execCommand("copy"); ta.remove(); return ok;
  } catch { return false; }
}
async function clipboardBlocked(){
  let denied = false;
  try { denied = (await navigator.permissions.query({name: "clipboard-read"})).state === "denied"; } catch {}
  if (Device.desktop) return toast("Sol Light couldn't read the clipboard. Ctrl+V still pastes. Closing Sol Light (⏻ Close Sol Light at the top of Settings) and opening it again allows it.", 9000);
  if (denied) return toast("This browser was told not to let Sol Light read the clipboard. Ctrl+V (or long-press › Paste) still works. To allow it again: click the icon left of the address bar › Site settings › Clipboard › Allow, then reload.", 12000);
  toast("Sol Light couldn't read the clipboard. Ctrl+V (or long-press › Paste) still works.", 7000);
}
// the clipboard's text: in the Windows app and on Android the app reads it itself (no browser
// permission needed), elsewhere the browser does
async function clipboardText(){
  if (window.SolLightAndroid?.clipText){ try { return SolLightAndroid.clipText(); } catch {} }
  if (Device.desktop){ try { const r = await fetch("/api/local/clipboard", {credentials: "same-origin"}); if (r.ok) return (await r.json()).text || ""; } catch {} }
  try { return await navigator.clipboard.readText(); }
  catch (e){ throw e; }
}
