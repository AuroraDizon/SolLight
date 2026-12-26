"use strict";
/* Report a bug: Settings › Help and updates, or Ctrl+Shift+B on a PC. When the app catches an
   error it offers it in a small bar at the top ("Something went wrong. Report it?"); it never sends
   anything by itself. The person sees everything first: the screenshot (of the app only, with chat
   messages blurred unless they show them, and black boxes they can drag over anything), the logs
   (with passwords, keys and tokens already taken out), and the details about the device. Reports
   go only to this person's own Sol Light server, where only its admins can read them.

   This file loads first so it can keep the last lines of the console and the errors from the start. */
const BugReport = (() => {
  const lines = [], nets = [], MAX = 200;
  let lastError = null, offeredAt = 0, reporting = false;
  const stamp = () => new Date().toTimeString().slice(0, 8);
  const text = a => a.map(x => { if (x instanceof Error) return x.stack || x.message; if (typeof x === "string") return x; try { return JSON.stringify(x); } catch { return String(x); } }).join(" ");
  const keep = (lvl, s) => { lines.push(`${stamp()} ${lvl} ${String(s).slice(0, 2000)}`); if (lines.length > MAX) lines.shift(); };

  /* passwords, keys, tokens, room phrases and Tailscale keys come out before anyone sees the logs */
  function scrub(s){
    return String(s)
      .replace(/([?&#](?:token|key|as|sig|session|password|pass|pw|secret|auth|code|phrase|exp)=)[^&\s"'<>]*/gi, "$1[hidden]")
      .replace(/("(?:password|pass|pw|token|key|keyRaw|secret|session|phrase|credential|auth|sig)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"[hidden]"')
      .replace(/\b(password|passphrase|phrase|token|secret|session|sig|auth|pass|pw|key)\s*[:=]\s*(?!\[hidden\])\S+/gi, "$1: [hidden]")
      .replace(/\btskey-[A-Za-z0-9_-]+/g, "tskey-[hidden]")
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [hidden]")
      .replace(/\b(X-HL-Session|X-SL-Session)\s*:\s*\S+/gi, "$1: [hidden]")
      .replace(/\b[a-f0-9]{24,}\b/gi, "[hidden]")
      .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, "[hidden]");
  }

  // the console's last lines
  for (const lvl of ["log", "info", "warn", "error"]){
    const orig = console[lvl].bind(console);
    console[lvl] = (...a) => { try { keep(lvl.toUpperCase(), text(a)); } catch {} orig(...a); };
  }
  // errors the app didn't catch
  const noise = /ResizeObserver loop|Script error\.?$|AbortError|The play\(\) request was interrupted|NotAllowedError: play/;
  function caught(message, stack, code){
    if (!message || noise.test(message)) return;
    lastError = {message: String(message).slice(0, 2000), stack: String(stack || "").slice(0, 8000), code: code || "", at: new Date().toISOString()};
    keep("ERROR", message + (stack ? "\n" + stack : ""));
    offer();
  }
  addEventListener("error", e => { if (e.message) caught(e.message, e.error && e.error.stack || `${e.filename || ""}:${e.lineno || ""}:${e.colno || ""}`, e.error && e.error.code); });
  addEventListener("unhandledrejection", e => { const r = e.reason; caught(r && r.message || String(r), r && r.stack, r && (r.code || r.name)); });
  // network requests that failed
  function netFail(method, url, status){
    nets.push(`${stamp()} ${method || "GET"} ${String(url).slice(0, 300)} → ${status}`);
    if (nets.length > 40) nets.shift();
  }
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input, opts = {}) => {
    const url = typeof input === "string" ? input : input && input.url;
    try { const r = await origFetch(input, opts); if (!r.ok && r.status !== 304) netFail(opts.method, url, r.status); return r; }
    catch (e){ if (e && e.name !== "AbortError") netFail(opts.method, url, "no answer (" + (e && e.message || e) + ")"); throw e; }
  };
  // the Android app's requests go through Net.fetch's own bridge: watch those too
  addEventListener("DOMContentLoaded", () => {
    if (typeof Net === "undefined" || !Net.fetch || Net.fetch._bug) return;
    const nf = Net.fetch.bind(Net);
    Net.fetch = async (url, opts = {}) => {
      try { const r = await nf(url, opts); if (r && !r.ok && r.status !== 304 && window.SolLightAndroid) netFail(opts.method, url, r.status); return r; }
      catch (e){ if (window.SolLightAndroid) netFail(opts.method, url, "no answer (" + (e && e.message || e) + ")"); throw e; }
    };
    Net.fetch._bug = true;
  });
  addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "B" || e.key === "b") && !window.SolLightAndroid){ e.preventDefault(); open(); }
  });

  /* "Something went wrong. Report it?": at most once every few minutes, and never while reporting */
  function offer(){
    if (reporting || typeof el !== "function" || !document.body || Date.now() - offeredAt < 3 * 60000) return;
    if (typeof Server !== "undefined" && !Server.token) return;
    offeredAt = Date.now();
    document.getElementById("bugBar")?.remove();
    const bar = el("div", {class: "ring glass", id: "bugBar", role: "alert"}, "🐞",
      el("span", {}, "Something went wrong. Report it?"),
      el("button", {class: "btn primary", onclick: () => { bar.remove(); open(); }}, "Report…"),
      el("button", {class: "btn", onclick: () => bar.remove()}, "No thanks"));
    document.body.append(bar);
    setTimeout(() => bar.remove(), 30000);
  }

  /* ---- what goes in a report */
  const VIEWS = {chat: "Chat", note: "Notebook", diary: "Journal", board: "Board", watch: "Watch", read: "Read", files: "Files", forum: "Forum", bookmarks: "Bookmarks"};
  function context(){
    const ua = navigator.userAgent;
    const os = /Android ([\d.]+)/.exec(ua)?.[0] || (/Windows NT 10/.test(ua) ? "Windows 10/11" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "unknown");
    let server = ""; try { server = new URL(Sync.hubURL("/hub/ping")).host; } catch {}
    const room = typeof R === "function" ? R() : null;
    const tabs = [];
    try { if (S.view) tabs.push(VIEWS[S.view] || S.view); if (S.side && (innerWidth >= 900 || S.view !== "chat")) tabs.push(VIEWS[S.side] || S.side); } catch {}
    if (document.getElementById("fmView")) tabs.push("Server files");
    if (document.getElementById("termView")) tabs.push("Terminal");
    return {
      "App version": typeof APP_VERSION !== "undefined" ? APP_VERSION + (typeof APP_BUILD !== "undefined" ? " (build " + APP_BUILD + ")" : "") : "?",
      "Server build": (typeof Server !== "undefined" && Server.cfg?.build) || "?",
      "Edition": typeof Server !== "undefined" ? Server.editionName : "",
      "Running as": typeof Device !== "undefined" && Device.desktop ? "Desktop app" : window.SolLightAndroid ? "Android app" : "Browser",
      "System": os,
      "Browser engine": (/(Edg|Chrome|Firefox|Version)\/[\d.]+/.exec(ua) || [""])[0],
      "Server": server,
      "Room": room && room.title || "",
      "Open": [...new Set(tabs)].join(", "),
      "Window": `${innerWidth}×${innerHeight} at ${devicePixelRatio || 1}×`,
      "Time": new Date().toString().replace(/ \(.*\)$/, ""),
    };
  }
  function logText(){
    const parts = [];
    if (lastError) parts.push("== Error ==", lastError.message + (lastError.code ? `  (code: ${lastError.code})` : ""), lastError.stack || "", "");
    if (nets.length) parts.push("== Failed requests ==", ...nets, "");
    parts.push("== Last lines of the log ==", ...lines.slice(-60));
    return scrub(parts.join("\n"));
  }

  /* ---- the screenshot: the app's own window (drawn from the page itself, so nothing else on the screen) */
  let h2c = null;
  function loadShooter(){
    return h2c || (h2c = new Promise((ok, no) => {
      if (window.html2canvas) return ok();
      const s = document.createElement("script"); s.src = "/vendor/html2canvas.min.js"; s.onload = ok; s.onerror = () => { h2c = null; no(new Error("couldn't load")); };
      document.head.append(s);
    }));
  }
  const MSG_SEL = ".bubble, .w-bubbles > *, .fo-post .fo-text, .fo-post p, .fo-com, .watch-bubble, .msgs .text";
  async function shoot(over){
    await loadShooter();
    const scale = Math.min(devicePixelRatio || 1, 1.5);
    const canvas = await html2canvas(document.body, {
      backgroundColor: getComputedStyle(document.body).backgroundColor || "#000", scale, logging: false, useCORS: true,
      width: innerWidth, height: innerHeight, windowWidth: innerWidth, windowHeight: innerHeight, x: scrollX, y: scrollY,
      // the copy that's drawn starts its fade-in again, and would be caught still invisible
      onclone: d => { for (const n of d.querySelectorAll("#overlay .scrim")) n.style.animation = "none"; },
      ignoreElements: n => n.id === "overlay" && !over || n.id === "bugBar" || n.id === "toast",
    });
    // where the chat messages are, to blur them unless the person chooses to show them
    const msgs = [...document.querySelectorAll(MSG_SEL)].map(n => n.getBoundingClientRect())
      .filter(r => r.width > 2 && r.height > 2 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth)
      .map(r => ({x: r.left * scale, y: r.top * scale, w: r.width * scale, h: r.height * scale}));
    return {canvas, msgs, scale};
  }
  // blur by making it tiny and stretching it back: works everywhere, unlike canvas filters
  function pixelate(ctx, src, r){
    const x = Math.max(0, r.x | 0), y = Math.max(0, r.y | 0), w = Math.min(src.width - x, Math.ceil(r.w)), h = Math.min(src.height - y, Math.ceil(r.h));
    if (w < 1 || h < 1) return;
    const t = document.createElement("canvas"); t.width = Math.max(1, w / 14 | 0); t.height = Math.max(1, h / 14 | 0);
    t.getContext("2d").drawImage(src, x, y, w, h, 0, 0, t.width, t.height);
    ctx.imageSmoothingEnabled = true; ctx.drawImage(t, 0, 0, t.width, t.height, x, y, w, h);
  }

  /* ---- the review screen. from: opened from a button in a window over the app: that window is in the
     picture too (its name goes along), and from.back brings it back afterwards */
  async function open(from){
    if (reporting) return;
    if (typeof Server !== "undefined" && !Server.token) return toast("Sign in to your server first; reports go there.");
    reporting = true;
    document.getElementById("bugBar")?.remove();
    let shot = null;
    try { shot = await shoot(!!from); } catch (e){ console.warn("bug report: no screenshot", e && e.message); }
    const ctx = context(); if (from) ctx.Open += (ctx.Open ? ", " : "") + from.name;
    const logs = logText();
    let showMsgs = false, withShot = !!shot, withLogs = true, withCtx = true;
    const boxes = []; // black boxes, in screenshot pixels
    const view = document.createElement("canvas");
    function paint(){
      if (!shot) return;
      const src = shot.canvas; view.width = src.width; view.height = src.height;
      const g = view.getContext("2d"); g.drawImage(src, 0, 0);
      if (!showMsgs) for (const r of shot.msgs) pixelate(g, src, r);
      g.fillStyle = "#000"; for (const b of boxes) g.fillRect(b.x, b.y, b.w, b.h);
    }
    paint();
    // drag over the picture to black out a part of it
    let drag = null;
    const at = e => { const r = view.getBoundingClientRect(); return {x: (e.clientX - r.left) * view.width / r.width, y: (e.clientY - r.top) * view.height / r.height}; };
    view.addEventListener("pointerdown", e => { e.preventDefault(); view.setPointerCapture(e.pointerId); const p = at(e); drag = {x0: p.x, y0: p.y, b: {x: p.x, y: p.y, w: 0, h: 0}}; boxes.push(drag.b); });
    view.addEventListener("pointermove", e => { if (!drag) return; const p = at(e); Object.assign(drag.b, {x: Math.min(p.x, drag.x0), y: Math.min(p.y, drag.y0), w: Math.abs(p.x - drag.x0), h: Math.abs(p.y - drag.y0)}); paint(); });
    const end = () => { if (drag && (drag.b.w < 4 || drag.b.h < 4)) boxes.splice(boxes.indexOf(drag.b), 1); drag = null; paint(); undo.disabled = !boxes.length; };
    view.addEventListener("pointerup", end); view.addEventListener("pointercancel", end);
    const undo = el("button", {class: "btn", disabled: true, onclick: () => { boxes.pop(); paint(); undo.disabled = !boxes.length; }}, "↶ Undo box");
    const tick = (label, on, set, hint) => el("label", {class: "setrow bug-tick", title: hint || ""}, el("span", {}, label), el("input", {type: "checkbox", class: "switch", checked: on, onchange: e => set(e.target.checked)}));
    const what = el("textarea", {class: "field", rows: 3, maxlength: 5000, placeholder: "What were you doing? (optional)"});
    const shotBox = el("div", {class: "bug-shot"}, view);
    const err = formErr();
    S.onModalClose = () => { reporting = false; if (from) setTimeout(() => { if (!$("#overlay").children.length) from.back(); }); };
    modal("Report a bug", body => {
      put(body,
        el("p", {class: "note"}, "Look it over first. This goes only to your own server, where only its admins can read it. Nothing is sent until you press Send."),
        shot ? [
          shotBox,
          el("div", {class: "setrow", style: "justify-content:flex-start;gap:8px;flex-wrap:wrap"},
            el("span", {class: "note", style: "margin:0;flex:1;min-width:180px"}, "Drag over anything you don't want seen to black it out."), undo),
          tick("Show chat messages in the picture", false, v => { showMsgs = v; paint(); }, "Messages are blurred, since other people's words may be in them"),
          tick("Send the screenshot", true, v => { withShot = v; shotBox.classList.toggle("off", !v); }),
        ] : el("p", {class: "note"}, "A screenshot couldn't be taken on this device, so the report goes without one."),
        tick("Send the log and errors", true, v => withLogs = v),
        el("details", {class: "bug-more"}, el("summary", {}, "See the log (passwords and keys already taken out)"), el("pre", {class: "bug-log"}, logs)),
        tick("Send details about this device", true, v => withCtx = v),
        el("details", {class: "bug-more"}, el("summary", {}, "See the details"),
          el("table", {class: "bug-ctx"}, ...Object.entries(ctx).map(([k, v]) => el("tr", {}, el("th", {}, k), el("td", {}, v || "—"))))),
        what, err,
        el("div", {class: "setrow", style: "justify-content:flex-end;gap:8px"},
          el("button", {class: "btn", onclick: closeModal}, "Cancel"),
          el("button", {class: "btn primary", onclick: async e => {
            const done = busy(e.currentTarget, "Sending…");
            let image = "";
            if (shot && withShot){
              // a big window makes a big picture: keep it under ~1600 px wide
              const k = Math.min(1, 1600 / view.width), out = document.createElement("canvas");
              out.width = Math.round(view.width * k); out.height = Math.round(view.height * k);
              out.getContext("2d").drawImage(view, 0, 0, out.width, out.height);
              try { image = out.toDataURL("image/jpeg", 0.85); } catch {}
            }
            const body = {text: what.value.trim(), shot: image,
              error: withLogs && lastError ? scrub(lastError.message + (lastError.code ? ` (code: ${lastError.code})` : "") + (lastError.stack ? "\n" + lastError.stack : "")) : "",
              logs: withLogs ? logs : "", context: withCtx ? ctx : {}};
            try { await Server.api("/hub/bugs", body); lastError = null; closeModal(); toast("Sent to your server's admins. Thank you."); }
            catch (x){ err.textContent = x.message; done(); }
          }}, "Send")));
    }, {wide: true});
  }

  /* ---- admins: new reports. A toast when the app starts (and every few minutes) if new ones came in */
  const notifyOn = () => localStorage.getItem("sl.bugnotify") !== "0";
  let seen = -1;
  async function checkNew(){
    if (typeof Server === "undefined" || !Server.isAdmin() || !notifyOn()) return;
    let n = 0; try { n = (await Server.api("/hub/bugs/count")).new || 0; } catch { return; }
    if (n > 0 && n !== seen && (seen < 0 || n > seen)){
      toast(`🐞 ${n} new bug ${n === 1 ? "report" : "reports"}. See Admin › Bug reports.`, 7000);
      if (seen >= 0 && window.SolLightAndroid) try { SolLightAndroid.notify("New bug report", `${n} waiting in Admin › Bug reports`); } catch {}
    }
    seen = n;
  }
  setTimeout(checkNew, 8000); setInterval(checkNew, 5 * 60000);

  // Admin › Bug reports
  const STATUS = [["new", "New"], ["looking", "Looking"], ["fixed", "Fixed"], ["wontfix", "Won't fix"]];
  const shotURL = id => { const u = Sync.hubURL("/hub/bugs/shot?" + new URLSearchParams({id, key: Server.token})); return Net.native() ? "https://sollight.app/_hub/?u=" + encodeURIComponent(u) : u; };
  // the screenshot at full size, over the admin page
  function bigShot(r){
    const v = el("div", {class: "scrim bug-big", onclick: () => v.remove()}, el("img", {alt: "Screenshot", src: shotURL(r.id)}));
    document.body.append(v);
  }
  async function adminTab(sec){
    let list; try { list = (await Server.api("/hub/bugs/list")).reports || []; } catch (x){ sec.replaceChildren(el("p", {class: "err"}, x.message)); return; }
    let filter = "open";
    const draw = () => {
      const shown = list.filter(r => filter === "all" || (filter === "open" ? r.status === "new" || r.status === "looking" : r.status === filter));
      sec.replaceChildren(...[
        el("div", {class: "setrow", style: "justify-content:flex-start;gap:6px;flex-wrap:wrap"},
          ...[["open", "Open"], ...STATUS, ["all", "All"]].map(([k, l]) => el("button", {class: "btn" + (filter === k ? " on" : ""), "aria-pressed": filter === k, onclick: () => { filter = k; draw(); }},
            l, el("small", {}, " " + list.filter(r => k === "all" || (k === "open" ? r.status === "new" || r.status === "looking" : r.status === k)).length)))),
        el("label", {class: "setrow"}, el("span", {}, "Tell me when new reports come in"), el("input", {type: "checkbox", class: "switch", checked: notifyOn(), onchange: e => localStorage.setItem("sl.bugnotify", e.target.checked ? "1" : "0")})),
        el("p", {class: "note"}, "People send these from Settings › Help and updates › Report a bug, or after the app hits an error. Fixed reports are deleted by themselves after 30 days."),
        !shown.length ? el("p", {class: "note"}, "Nothing here.") : null,
        ...shown.map(r => el("div", {class: "bug-card" + (r.status === "new" ? " new" : "")},
          el("div", {class: "setrow", style: "gap:8px;flex-wrap:wrap"},
            el("b", {style: "flex:1"}, r.name || "Someone", el("small", {class: "note"}, "  " + new Date(r.at * 1000).toLocaleString())),
            el("select", {class: "field", style: "width:auto", "aria-label": "Status", onchange: async e => {
              try { await Server.api("/hub/bugs/set", {id: r.id, status: e.target.value}); r.status = e.target.value; draw(); } catch (x){ toast(x.message); }
            }}, ...STATUS.map(([k, l]) => el("option", {value: k, selected: r.status === k}, l))),
            el("button", {class: "btn danger", onclick: async () => { if (!await ask("Delete this bug report?", "Delete")) return; try { await Server.api("/hub/bugs/delete", {id: r.id}); list = list.filter(x => x !== r); draw(); } catch (x){ toast(x.message); } }}, "Delete")),
          r.text ? el("p", {class: "bug-text"}, r.text) : null,
          r.error ? el("pre", {class: "bug-log err"}, r.error) : null,
          r.shot ? el("img", {class: "bug-thumb", alt: "Screenshot", loading: "lazy", src: shotURL(r.id), onclick: () => bigShot(r)}) : null,
          r.context && Object.keys(r.context).length ? el("table", {class: "bug-ctx"}, ...Object.entries(r.context).map(([k, v]) => el("tr", {}, el("th", {}, k), el("td", {}, v)))) : null,
          r.logs ? el("details", {class: "bug-more"}, el("summary", {}, "Log"), el("pre", {class: "bug-log"}, r.logs)) : null)),
      ].filter(Boolean));
    };
    draw();
  }

  return {open, adminTab, scrub, error: caught};
})();
