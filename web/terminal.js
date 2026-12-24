"use strict";
/* Terminal: SSH into the server's machine (or another one it can reach) from inside Sol Light, like
   PuTTY. Only for the server's admins, and off until switched on in Admin › Features. The server
   makes the SSH connection; this screen shows it with xterm.js (loaded the first time it's opened).
   The SSH password is asked for every time and never saved. Several sessions open as tabs. */

const Term = (() => {
  const THEMES = {
    sollight: {name: "Sol Light", background: "#08080a", foreground: "#e6e6ea", cursor: "#d4a94a", cursorAccent: "#08080a", selectionBackground: "#3a3528",
      black: "#16161a", red: "#ff6b6b", green: "#8be9a8", yellow: "#e8c170", blue: "#8ab4ff", magenta: "#d59bff", cyan: "#7fe3e0", white: "#c9c9d0",
      brightBlack: "#5f5f6a", brightRed: "#ff8f8f", brightGreen: "#a8f5c0", brightYellow: "#f5d48f", brightBlue: "#aecbff", brightMagenta: "#e6bcff", brightCyan: "#a6f0ee", brightWhite: "#ffffff"},
    dracula: {name: "Dracula", background: "#282a36", foreground: "#f8f8f2", cursor: "#f8f8f2", selectionBackground: "#44475a",
      black: "#21222c", red: "#ff5555", green: "#50fa7b", yellow: "#f1fa8c", blue: "#bd93f9", magenta: "#ff79c6", cyan: "#8be9fd", white: "#f8f8f2",
      brightBlack: "#6272a4", brightRed: "#ff6e6e", brightGreen: "#69ff94", brightYellow: "#ffffa5", brightBlue: "#d6acff", brightMagenta: "#ff92df", brightCyan: "#a4ffff", brightWhite: "#ffffff"},
    tokyo: {name: "Tokyo Night", background: "#1a1b26", foreground: "#c0caf5", cursor: "#c0caf5", selectionBackground: "#33467c",
      black: "#15161e", red: "#f7768e", green: "#9ece6a", yellow: "#e0af68", blue: "#7aa2f7", magenta: "#bb9af7", cyan: "#7dcfff", white: "#a9b1d6",
      brightBlack: "#414868", brightRed: "#f7768e", brightGreen: "#9ece6a", brightYellow: "#e0af68", brightBlue: "#7aa2f7", brightMagenta: "#bb9af7", brightCyan: "#7dcfff", brightWhite: "#c0caf5"},
    nord: {name: "Nord", background: "#2e3440", foreground: "#d8dee9", cursor: "#d8dee9", selectionBackground: "#434c5e",
      black: "#3b4252", red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b", blue: "#81a1c1", magenta: "#b48ead", cyan: "#88c0d0", white: "#e5e9f0",
      brightBlack: "#4c566a", brightRed: "#bf616a", brightGreen: "#a3be8c", brightYellow: "#ebcb8b", brightBlue: "#81a1c1", brightMagenta: "#b48ead", brightCyan: "#8fbcbb", brightWhite: "#eceff4"},
    gruvbox: {name: "Gruvbox", background: "#282828", foreground: "#ebdbb2", cursor: "#ebdbb2", selectionBackground: "#504945",
      black: "#282828", red: "#cc241d", green: "#98971a", yellow: "#d79921", blue: "#458588", magenta: "#b16286", cyan: "#689d6a", white: "#a89984",
      brightBlack: "#928374", brightRed: "#fb4934", brightGreen: "#b8bb26", brightYellow: "#fabd2f", brightBlue: "#83a598", brightMagenta: "#d3869b", brightCyan: "#8ec07c", brightWhite: "#ebdbb2"},
    solarized: {name: "Solarized Dark", background: "#002b36", foreground: "#93a1a1", cursor: "#93a1a1", selectionBackground: "#073642",
      black: "#073642", red: "#dc322f", green: "#859900", yellow: "#b58900", blue: "#268bd2", magenta: "#d33682", cyan: "#2aa198", white: "#eee8d5",
      brightBlack: "#586e75", brightRed: "#cb4b16", brightGreen: "#859900", brightYellow: "#b58900", brightBlue: "#839496", brightMagenta: "#6c71c4", brightCyan: "#2aa198", brightWhite: "#fdf6e3"},
    matrix: {name: "Matrix", background: "#030a03", foreground: "#39ff6a", cursor: "#39ff6a", selectionBackground: "#14501f",
      black: "#030a03", red: "#3cbf5a", green: "#39ff6a", yellow: "#a8ff60", blue: "#2fae55", magenta: "#5dff8c", cyan: "#7dffa8", white: "#b8ffc8",
      brightBlack: "#1e5a2a", brightRed: "#5dff8c", brightGreen: "#7dffa8", brightYellow: "#c8ffa0", brightBlue: "#4fd27a", brightMagenta: "#8dffb0", brightCyan: "#aaffc8", brightWhite: "#e8ffee"},
    paper: {name: "Paper (light)", background: "#fbf8f1", foreground: "#2d2a33", cursor: "#6a3fb5", selectionBackground: "#e3d8f5",
      black: "#2d2a33", red: "#c3283e", green: "#2e7d32", yellow: "#9a6b00", blue: "#2f5fb3", magenta: "#7b3fb5", cyan: "#00838f", white: "#8a8594",
      brightBlack: "#5f5a69", brightRed: "#e0405a", brightGreen: "#43a047", brightYellow: "#b88a00", brightBlue: "#4a7bd0", brightMagenta: "#9a5fd5", brightCyan: "#0097a7", brightWhite: "#2d2a33"},
  };
  const FONTS = {jetbrains: ["JetBrains Mono", "'JetBrains Mono', monospace"], fira: ["Fira Code", "'Fira Code', monospace"], device: ["This device's monospace", "ui-monospace, 'Cascadia Mono', Consolas, 'DejaVu Sans Mono', 'Roboto Mono', monospace"]};
  const pref = (k, d) => { try { return localStorage.getItem("sl.term." + k) ?? d; } catch { return d; } };
  const setPref = (k, v) => { try { localStorage.setItem("sl.term." + k, v); } catch {} };

  let view = null, sessions = [], active = null, loaded = null, ctrl = false, alt = false;

  function enabled(){ return isAdmin() && Server.on("terminal"); }
  function isAdmin(){ return Server.isAdmin(); }
  function showButton(){ const b = $("#termBtn"); if (b) b.hidden = !enabled(); }

  function load(){
    if (loaded) return loaded;
    const add = (tag, attrs) => new Promise((res, rej) => { const x = el(tag, attrs); x.onload = res; x.onerror = () => rej(new Error("Couldn't load " + (attrs.src || attrs.href))); document.head.append(x); });
    loaded = add("link", {rel: "stylesheet", href: "/vendor/xterm/xterm.css"})
      .then(() => add("script", {src: "/vendor/xterm/xterm.js"}))
      .then(() => Promise.all([add("script", {src: "/vendor/xterm/addon-fit.js"}), add("script", {src: "/vendor/xterm/addon-web-links.js"})]))
      .then(() => document.fonts?.load?.("16px 'JetBrains Mono'").catch(() => {}))
      .catch(e => { loaded = null; throw e; });
    return loaded;
  }

  async function api(what, body, timeout = 30000){
    let r;
    try { r = await Net.fetch(Sync.hubURL("/hub/term/" + what + (MediaHub.key() ? "?key=" + encodeURIComponent(MediaHub.key()) : "")), {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body), timeout}); }
    catch { throw new Error("Couldn't reach the server."); }
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw Object.assign(new Error(j.error || "The server answered " + r.status), {status: r.status});
    return j;
  }

  async function open(){
    if (!enabled()) return toast("The terminal is only for the server's admins, once it's switched on in Admin › Features.");
    if (!view){
      view = el("div", {id: "termView", role: "dialog", "aria-label": "Terminal"});
      document.body.append(view);
      addEventListener("resize", fitActive);
    }
    view.hidden = false;
    draw();
    try { await load(); } catch (e){ toast(e.message, 6000); return; }
    if (!sessions.length) newSession(); else show(active || sessions[0]);
  }
  function hide(){ if (POP) return popClosed(); if (view) view.hidden = true; }

  function theme(){ return THEMES[pref("theme", "sollight")] || THEMES.sollight; }
  function font(){ return (FONTS[pref("font", "jetbrains")] || FONTS.jetbrains)[1]; }
  function size(){ return Math.min(28, Math.max(9, +pref("size", innerWidth < 600 ? 13 : 15) || 15)); }

  function draw(){
    if (!view) return;
    const th = theme();
    view.style.setProperty("--tbg", th.background); view.style.setProperty("--tfg", th.foreground); view.style.setProperty("--tacc", th.cursor);
    const tabs = el("div", {class: "tm-tabs"},
      ...sessions.map(s => el("div", {class: "tm-tab" + (s === active ? " on" : "") + (s.state === "live" ? " live" : s.state === "ended" ? " ended" : ""), onclick: () => show(s)},
        el("i", {class: "tm-dot"}), el("span", {}, s.title),
        el("button", {class: "tm-x", "aria-label": "Close " + s.title, onclick: e => { e.stopPropagation(); closeSession(s); }}, "×"))),
      el("button", {class: "tm-new", title: "New session", "aria-label": "New session", onclick: () => newSession()}, "+"));
    const sel = (k, opts, cur, label) => el("select", {class: "tm-sel", "aria-label": label, title: label, onchange: e => { setPref(k, e.target.value); restyle(); active?.term?.focus(); }}, ...opts.map(([v, n]) => el("option", {value: v, selected: v === cur}, n)));
    const top = el("div", {class: "tm-top"},
      el("span", {class: "tm-logo"}, el("b", {}, ">_"), " Terminal"),
      tabs,
      el("div", {class: "tm-tools"},
        sel("theme", Object.entries(THEMES).map(([k, t]) => [k, t.name]), pref("theme", "sollight"), "Colours"),
        sel("font", Object.entries(FONTS).map(([k, f]) => [k, f[0]]), pref("font", "jetbrains"), "Lettering"),
        el("button", {class: "tm-btn", title: "Smaller", onclick: () => { setPref("size", size() - 1); restyle(); }}, "A−"),
        el("button", {class: "tm-btn", title: "Bigger", onclick: () => { setPref("size", size() + 1); restyle(); }}, "A+"),
        el("button", {class: "tm-btn", title: touch() ? "Pick text to copy" : "Copy what's selected (or select and right-click)", onclick: copySel}, "Copy"),
        el("button", {class: "tm-btn", title: "Paste", onclick: paste}, "Paste"),
        Device.app || POP ? null : el("button", {class: "tm-btn", title: "Open the terminal in its own window (a new session there)", onclick: () => { if (popOut("term")) hide(); }}, "⧉ Pop out"),
        el("button", {class: "tm-btn tm-close", title: "Hide the terminal (sessions keep running)", "aria-label": "Hide the terminal", onclick: hide}, icon("x"))));
    const stage = el("div", {class: "tm-stage"});
    for (const s of sessions){ s.box.hidden = s !== active; stage.append(s.box); }
    view.replaceChildren(top, stage, ...(Device.app || matchMedia("(pointer: coarse)").matches ? [keyBar()] : []));
    fitActive();
  }

  /* a row of the keys phones don't have */
  function keyBar(){
    const send = s => { if (active?.state === "live") active.send(s); active?.term?.focus(); };
    const k = (label, seq, title) => el("button", {class: "tm-key", title: title || label, onpointerdown: e => e.preventDefault(), onclick: () => send(seq)}, label);
    const mod = (label, get, set) => { const b = el("button", {class: "tm-key mod" + (get() ? " on" : ""), onpointerdown: e => e.preventDefault(), onclick: () => { set(!get()); b.classList.toggle("on", get()); active?.term?.focus(); }}, label); return b; };
    return el("div", {class: "tm-keys"},
      k("Esc", "\x1b"), k("Tab", "\t"), mod("Ctrl", () => ctrl, v => ctrl = v), mod("Alt", () => alt, v => alt = v),
      k("←", "\x1b[D"), k("↓", "\x1b[B"), k("↑", "\x1b[A"), k("→", "\x1b[C"),
      k("Home", "\x1b[H"), k("End", "\x1b[F"), k("PgUp", "\x1b[5~"), k("PgDn", "\x1b[6~"),
      k("|", "|"), k("~", "~"), k("/", "/"), k("-", "-"), k("^C", "\x03", "Ctrl+C (stop)"), k("^D", "\x04", "Ctrl+D (log out)"));
  }

  function restyle(){
    for (const s of sessions) if (s.term){ s.term.options.theme = theme(); s.term.options.fontFamily = font(); s.term.options.fontSize = size(); }
    draw(); active?.term?.focus();
  }
  function fitActive(){
    const s = active; if (!s || !s.fit || !view || view.hidden) return;
    requestAnimationFrame(() => { try { s.fit.fit(); } catch {} });
  }
  const touch = () => Device.app || matchMedia("(pointer: coarse)").matches;
  async function copySel(){
    const t = active?.term?.getSelection();
    if (!t) return touch() ? pickText() : toast("Select some text first (drag over it).");
    toast(await copyText(t) ? "Copied." : "Couldn't copy."); active.term.clearSelection();
  }
  /* phones can't drag over the terminal to select, so show its text where the phone's own
     long-press selection works, with a button to copy all of it */
  function pickText(){
    const term = active?.term; if (!term) return;
    const b = term.buffer.active, lines = [];
    for (let i = Math.max(0, b.length - 500); i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const text = lines.join("\n");
    modal("Copy from the terminal", body => {
      const ta = el("textarea", {class: "field tm-pick", readonly: "", rows: 14, spellcheck: "false"}); ta.value = text;
      body.append(el("p", {class: "note"}, "Press and hold to select the part you want, then Copy. Or copy it all."), ta,
        el("div", {class: "setrow", style: "justify-content:flex-end;gap:8px"},
          el("button", {class: "btn", onclick: async () => { const t = ta.value.slice(ta.selectionStart, ta.selectionEnd); if (!t) return toast("Select some text first."); toast(await copyText(t) ? "Copied." : "Couldn't copy."); closeModal(); }}, "Copy selected"),
          el("button", {class: "btn primary", onclick: async () => { toast(await copyText(text) ? "Copied it all." : "Couldn't copy."); closeModal(); }}, "Copy all")));
      setTimeout(() => { ta.scrollTop = ta.scrollHeight; }, 50);
    });
  }
  // term.paste: like typing it, and wrapped as a paste when the program asks (bracketed paste)
  async function paste(){ try { const t = await clipboardText(); if (t && active?.state === "live") active.term ? active.term.paste(t) : active.send(t.replace(/\r?\n/g, "\r")); } catch { clipboardBlocked(); } active?.term?.focus(); }

  function show(s){ active = s; draw(); if (s.term) setTimeout(() => s.term.focus(), 30); else s.box.querySelector("input:not([value]), input")?.focus(); }

  /* ---- one session: first the sign-in card, then the terminal */
  function newSession(){
    const s = {title: "New session", state: "form", box: el("div", {class: "tm-box"}), id: "", at: 0};
    sessions.push(s);
    form(s);
    show(s);
  }
  function form(s, why = ""){
    s.state = "form";
    const host = el("input", {class: "field", value: pref("host", ""), placeholder: "this server's own machine", spellcheck: "false", autocapitalize: "off", style: "flex:1;min-width:0"});
    const port = el("input", {class: "field", value: pref("port", "22"), inputmode: "numeric", style: "width:80px"});
    const user = el("input", {class: "field", value: pref("user", ""), placeholder: "your login on that machine", spellcheck: "false", autocapitalize: "off", autocomplete: "username"});
    const pw = el("input", {class: "field", type: "password", placeholder: "asked every time, never saved", autocomplete: "current-password"});
    const err = el("p", {class: "err", style: "min-height:1.2em;margin:8px 0 0"}, why);
    const go = el("button", {class: "btn primary"}, "Connect");
    const submit = async trust => {
      err.textContent = "";
      if (!user.value.trim() || !pw.value) return err.textContent = "Type your SSH name and password.";
      setPref("host", host.value.trim()); setPref("port", port.value.trim() || "22"); setPref("user", user.value.trim());
      const fin = busy(go, "Connecting…");
      let j;
      try { j = await api("open", {host: host.value.trim(), port: +port.value || 22, user: user.value.trim(), password: pw.value, trust: trust || "", cols: 100, rows: 30}, 30000); }
      catch (e){ fin(); err.textContent = e.message; return; }
      if (j.trust){
        fin();
        if (await ask(`This is the first time the server connects to ${j.host}. Its key's fingerprint is:\n\n${j.trust}\n\nIf you know it's the right machine, trust it. The server remembers it, and refuses to connect if it ever changes.`, "Trust and connect", "Cancel", "New machine")) return submit(j.trust);
        return;
      }
      pw.value = "";
      s.id = j.id; s.title = j.title; s.at = 0;
      await start(s);
    };
    go.onclick = () => submit();
    for (const f of [host, port, user, pw]) f.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); submit(); } });
    s.box.replaceChildren(el("div", {class: "tm-card"},
      el("div", {class: "tm-prompt"}, el("span", {}, "ssh"), " ", el("b", {}, pref("user", "you") + "@" + (pref("host", "") || "server"))),
      el("div", {class: "tm-grid"},
        el("label", {}, "Machine"), el("div", {class: "setrow", style: "gap:8px;flex-wrap:nowrap"}, host, port),
        el("label", {}, "SSH name"), user,
        el("label", {}, "Password"), pw),
      el("div", {class: "setrow", style: "justify-content:flex-end;margin-top:12px"}, go), err,
      el("p", {class: "note", style: "margin:8px 0 0"}, "Leave Machine empty for the machine the Sol Light server runs on (it needs an SSH server, like OpenSSH). The server makes the connection, so your password goes through it for this connection only and isn't saved anywhere.")));
    draw();
    setTimeout(() => (user.value ? pw : user).focus(), 40);
  }

  async function start(s){
    s.state = "live";
    s.box.replaceChildren();
    const term = new Terminal({theme: theme(), fontFamily: font(), fontSize: size(), lineHeight: 1.15, cursorBlink: true, cursorStyle: "bar", allowProposedApi: true, scrollback: 5000, macOptionIsMeta: true, rightClickSelectsWord: false});
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon.WebLinksAddon((e, uri) => { if (window.SolLightAndroid?.openUrl) SolLightAndroid.openUrl(uri); else window.open(uri, "_blank", "noopener"); }));
    const host = el("div", {class: "tm-term"});
    s.box.append(host);
    s.term = term; s.fit = fit;
    draw();
    term.open(host);
    // Ctrl+V / Ctrl+Shift+V / Shift+Insert paste; Ctrl+C copies when text is selected (else it's the usual Ctrl+C)
    term.attachCustomKeyEventHandler(e => {
      if (e.type !== "keydown") return true;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey && !e.altKey && k === "v") || (e.shiftKey && k === "insert")){ e.preventDefault(); paste(); return false; }
      if (e.ctrlKey && !e.altKey && k === "c" && (e.shiftKey || term.hasSelection())){ e.preventDefault(); const t = term.getSelection(); if (t) copyText(t); term.clearSelection(); return false; }
      return true;
    });
    // right click: copies the selection if there is one, otherwise pastes (like PuTTY)
    host.addEventListener("contextmenu", e => {
      e.preventDefault(); e.stopPropagation();
      if (term.hasSelection()){ const t = term.getSelection(); copyText(t).then(ok => toast(ok ? "Copied." : "Couldn't copy.")); term.clearSelection(); }
      else paste();
    }, true);
    try { fit.fit(); } catch {}
    term.focus();
    // keystrokes: sent in order, a few at a time
    let queue = "", sending = false;
    s.send = data => { queue += data; if (!sending) flush(); };
    async function flush(){
      sending = true;
      while (queue && s.state === "live"){
        const d = queue; queue = "";
        try { await api("write", {id: s.id, data: b64(te.encode(d))}, 15000); } catch { break; }
      }
      sending = false;
    }
    term.onData(d => {
      if (ctrl && d.length === 1){ const c = d.toLowerCase().charCodeAt(0); if (c >= 97 && c <= 122) d = String.fromCharCode(c - 96); else if (d === " ") d = "\x00"; ctrl = false; view?.querySelector(".tm-key.mod")?.classList.remove("on"); }
      if (alt && d.length === 1){ d = "\x1b" + d; alt = false; view?.querySelectorAll(".tm-key.mod")[1]?.classList.remove("on"); }
      if (s.state === "live") s.send(d);
    });
    let rt;
    term.onResize(({cols, rows}) => { clearTimeout(rt); rt = setTimeout(() => s.state === "live" && api("resize", {id: s.id, cols, rows}).catch(() => {}), 150); });
    if (window.ResizeObserver) new ResizeObserver(() => { if (s === active) try { fit.fit(); } catch {} }).observe(host);
    api("resize", {id: s.id, cols: term.cols, rows: term.rows}).catch(() => {});
    // the screen: ask the hub for whatever's new, over and over
    let fails = 0;
    while (s.state === "live"){
      let j;
      try { j = await api("read", {id: s.id, at: s.at}, 30000); fails = 0; }
      catch { if (++fails > 5){ end(s, "Lost the connection to the server."); break; } await new Promise(r => setTimeout(r, 1000 * fails)); continue; }
      if (j.data){ const bytes = unb64(j.data), skip = Math.max(0, s.at - (j.from ?? s.at)); term.write(skip ? bytes.subarray(skip) : bytes); }
      if (j.next != null) s.at = j.next;
      if (j.closed){ end(s, j.why || "The session ended."); break; }
    }
  }
  function end(s, why){
    if (s.state !== "live") return;
    s.state = "ended";
    s.term?.write(`\r\n\x1b[38;2;212;169;74m── ${why} ──\x1b[0m  \x1b[2mPress Enter to connect again.\x1b[0m\r\n`);
    const d = s.term?.onData(k => { if (k === "\r" && s.state === "ended"){ d.dispose(); s.term.dispose(); s.term = null; s.fit = null; form(s); } });
    draw();
  }
  async function closeSession(s){
    if (s.state === "live" && !await ask(`Close ${s.title}? Anything running in it stops.`, "Close", "Keep it", "Close session")) return;
    if (s.state === "live"){ s.state = "ended"; api("close", {id: s.id}).catch(() => {}); }
    s.term?.dispose();
    sessions = sessions.filter(x => x !== s);
    if (active === s) active = sessions[sessions.length - 1] || null;
    if (!sessions.length) return hide();
    draw(); if (active) show(active);
  }

  return {open, hide, showButton, enabled};
})();

$("#termBtn")?.addEventListener("click", () => Term.open());
setTimeout(() => Term.showButton(), 4000);
