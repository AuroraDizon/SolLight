/* Sol Light: Server files › Make smaller / convert… (videos)
   The work runs either on this PC (the Windows app, on its graphics card when it has one that can)
   or on the server. Each video gets a quick estimate first; nothing is made until Start, and the
   original stays until the person picks "Use the new one" in the list. */
const Shrink = (() => {
  const VIDEO = /\.(mkv|mp4|m4v|avi|mov|wmv|webm|ts|m2ts|mts|mpg|mpeg|vob|flv|divx|rmvb|3gp)$/i;
  const FORMATS = {
    hevc: {name: "H.265 (HEVC)", note: "About a third to half smaller than H.264 and looks the same. Plays on most phones, tablets and PCs from the last several years; for any that can't, Sol Light converts it as it plays."},
    av1: {name: "AV1", note: "The smallest: often another 20 to 30% smaller than H.265. Plays in up-to-date browsers and newer phones; older phones and TVs can struggle with it."},
    h264: {name: "H.264", note: "Plays on everything, but takes the most space. Pick it for a device that can't play the others; the new copy may be bigger."},
  };
  const QUALITY = [["smaller", "Smaller files"], ["balanced", "Balanced (recommended)"], ["best", "Best quality"]];
  const fmt = n => n < 1048576 ? (n / 1024).toFixed(0) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(n < 104857600 ? 1 : 0) + " MB" : (n / 1073741824).toFixed(2) + " GB";

  // the two places the work can run
  const eng = {
    pc: {label: "This PC", get: () => fetch("/api/local/shrink", {credentials: "same-origin"}).then(r => r.json()),
      post: b => fetch("/api/local/shrink", {method: "POST", credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify(b)})
        .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "This PC answered " + r.status); return j; })},
    server: {label: "The server", get: () => Server.api("/hub/shrink"), post: b => Server.api("/hub/shrink", b)},
  };
  // 🐞 beside a window's ✕: the report shows that window, and it comes back afterwards
  const bugBtn = (box, name, back) => { if (typeof BugReport !== "undefined") box.querySelector("header .btn.icon")?.before(el("button", {class: "btn small shr-bug", title: "Report a bug (Ctrl+Shift+B)", onclick: () => BugReport.open({name, back})}, "🐞 Report a bug")); };
  // the list may be open in its own window: Server files, in another one, hears about what's done there
  const chan = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("sl-shrink") : null;
  if (chan) chan.onmessage = e => e.data === "changed" ? Shrink.changed?.() : Shrink.closed?.();
  const isVideo = e => !e.dir && VIDEO.test(e.name);

  function ffmpegBox(info, redraw){ // not async: it goes straight into the window, and a promise would show as "[object Promise]"
    const box = el("div", {class: "shr-ff"});
    const draw = async () => {
      let s; try { s = await (await fetch("/api/local/ffmpeg", {credentials: "same-origin"})).json(); } catch { return; }
      if (s.have) return redraw();
      box.replaceChildren(...[el("p", {class: "note"}, "This PC needs ffmpeg for this: a free video program (GPL licence), not part of Sol Light. " +
          (s.os === "windows" ? "It downloads from GitHub (about 200 MB) into Sol Light's own folder." : "Install it with: sudo apt install ffmpeg")),
        s.error ? el("p", {class: "err"}, "Didn't work: " + s.error) : null,
        s.busy ? el("p", {class: "note"}, `Downloading… ${fmt(s.done)}${s.total > 0 ? " of " + fmt(s.total) : ""}`)
          : s.os === "windows" ? el("button", {class: "btn primary", onclick: async () => { await fetch("/api/local/ffmpeg", {method: "POST", credentials: "same-origin"}); draw(); }}, "Get ffmpeg") : null].filter(Boolean));
      if (s.busy) setTimeout(() => box.isConnected && draw(), 1500);
    };
    draw();
    return box;
  }

  /* ---- the choices: where, what format, how good */
  async function open(ctx){
    // ctx: {pc: the files are on this PC, root, path, entries (picked), hub-side root number when on the server}
    const vids = ctx.entries.filter(isVideo);
    if (!vids.length) return toast("Pick some videos first.");
    const places = ctx.pc ? ["pc"] : [Device.desktop ? "pc" : null, "server"].filter(Boolean);
    const info = {};
    await Promise.all(places.map(async k => { try { info[k] = await eng[k].get(); } catch (e){ info[k] = {error: e.message}; } }));
    // where by default: a PC with a graphics card that can, otherwise the server
    let where = places.includes("pc") && info.pc?.ffmpeg && !/processor/.test(info.pc?.labels?.hevc || "processor") ? "pc" : places.includes("server") ? "server" : "pc";
    if (ctx.pc) where = "pc";
    let format = "hevc", quality = "balanced";
    modal(`Make ${vids.length === 1 ? `"${vids[0].name}"` : vids.length + " videos"} smaller`, (body, box) => {
      bugBtn(box, "Make smaller (choices)", () => open(ctx));
      const draw = () => {
        const i = info[where] || {}, labels = i.labels || {};
        const fmts = Object.keys(FORMATS).filter(f => labels[f] && !(f === "av1" && /processor/.test(labels[f]))); // AV1 on a processor takes far too long
        if (!fmts.includes(format)) format = fmts[0] || "hevc";
        const who = f => labels[f] ? (/processor/.test(labels[f]) ? "on the processor: slow, a movie can take hours" : "on the " + (f === "hevc" && i.worker && !/processor/.test(i.worker) ? i.worker : labels[f]) + ": fast") : "";
        body.replaceChildren(
          places.length > 1 ? el("section", {}, el("h3", {}, "Where the work is done"),
            ...places.map(k => el("label", {class: "chk"}, el("input", {type: "radio", name: "shw", checked: where === k, onchange: () => { where = k; draw(); }}),
              el("span", {}, k === "pc" ? `This PC${info.pc && !info.pc.error && !info.pc.ffmpeg ? " (needs ffmpeg first)" : info.pc?.worker ? ", using its " + info.pc.worker : ""}` : `The server${info.server?.worker ? ", using its " + info.server.worker : ""}`))),
            el("p", {class: "note"}, where === "pc" && !ctx.pc ? "This PC reads each video from the server, converts it here and sends the new copy back, so keep Sol Light open on this PC until it's done." : "It keeps going on the server even when nobody has Sol Light open, so it's good for leaving overnight.")) : null,
          i.error ? el("p", {class: "err"}, i.error) : null,
          i.gpu ? el("p", {class: "note"}, `There's a graphics card here (${i.gpu}), but ${i.gpuWhy}, so the processor would do the work, which is slow.${/driver/.test(i.gpuWhy) ? " Update the graphics driver from NVIDIA's website or the NVIDIA app, start Sol Light again, and try again." : ""}`) : null,
          where === "pc" && info.pc && !info.pc.ffmpeg ? ffmpegBox(info.pc, async () => { info.pc = await eng.pc.get(); draw(); }) : null,
          where === "server" && info.server && !info.server.ffmpeg ? el("p", {class: "err"}, "The server doesn't have ffmpeg. See Admin › Media folders for how to add it.") : null,
          !fmts.length ? null : el("section", {}, el("h3", {}, "Format"),
            ...fmts.map(f => el("label", {class: "chk shr-fmt"}, el("input", {type: "radio", name: "shf", checked: format === f, onchange: () => { format = f; draw(); }}),
              el("span", {}, el("b", {}, FORMATS[f].name + (f === "hevc" ? " (recommended)" : "")), el("small", {class: "note"}, " " + who(f)), el("br"), el("small", {class: "note"}, FORMATS[f].note)))),
            labels.av1 === undefined && fmts.length ? el("p", {class: "note"}, "AV1 needs a newer graphics card (NVIDIA 40 series, Intel Arc, AMD 7000 series), so it isn't offered here.") : null),
          el("section", {}, el("h3", {}, "Quality"),
            el("div", {class: "setrow shr-q", style: "justify-content:flex-start"}, ...QUALITY.map(([k, l]) => el("button", {class: "btn", "aria-pressed": quality === k, onclick: () => { quality = k; draw(); }}, l)))),
          el("p", {class: "note"}, "Sound tracks, subtitles and chapters are kept as they are. Each video is checked first to see how much it would save; nothing is made until you press Start. The new copy is saved beside the original and checked, and the original stays until you choose."),
          el("div", {class: "setrow", style: "justify-content:flex-end"},
            el("button", {class: "btn primary", disabled: !fmts.length || (where === "pc" ? !info.pc?.ffmpeg : !info.server?.ffmpeg), onclick: async e => {
              const done = busy(e.currentTarget, "Adding…");
              const b = {action: "add", root: ctx.root, path: ctx.path, names: vids.map(v => v.name), format, quality};
              if (where === "pc" && !ctx.pc) Object.assign(b, {remote: true, hub: Device.hub, session: Server.token});
              try { await eng[where].post(b); closeModal(); panel(where); } catch (x){ toast(x.message, 6000); done(); }
            }}, "Check how much it saves")));
      };
      draw();
    }, {wide: true});
  }

  /* ---- the list: estimates, progress, Stop, and the choice at the end */
  const STATE = {estimating: "Checking how much it saves…", estimated: "Ready to start", queued: "Waiting its turn", working: "Converting", checking: "Checking the new copy plays",
    sending: "Sending the new copy to the server", ready: "Done: choose what to keep", done: "Using the new one", kept: "Kept both", discarded: "New copy thrown away",
    skipped: "Skipped", notworth: "Not worth it", failed: "Didn't work", stopped: "Stopped"};
  const DECIDED = ["done", "kept", "discarded"]; // off the list (older servers still send them)
  function panel(where){
    const own = POP.startsWith("conv-");
    let timer = 0, picked = null, seq = 0, moved = 0, others = []; // others: the other place has a list too
    modal("Make smaller · " + eng[where].label, (body, box) => {
      box.classList.add("shr-modal");
      if (own) box.parentElement.dataset.stay = ""; // in its own window, a click beside the list isn't "close"
      else if (!Device.app) box.querySelector("header .btn.icon")?.before(el("button", {class: "btn small", title: "Keep this list open in its own window, beside Server files", onclick: () => { if (popOut("conv-" + where, "width=820,height=700")){ S.onModalClose = () => Shrink.closed?.(); closeModal(); } }}, "⧉ Pop out"));
      bugBtn(box, "Make smaller · " + eng[where].label, () => panel(where));
      const draw = async () => {
        clearTimeout(timer);
        if (!box.isConnected) return;
        const my = ++seq; // an answer that a newer one has overtaken would put decided videos back
        let s; try { s = await eng[where].get(); } catch (e){ if (my === seq) body.replaceChildren(el("p", {class: "err"}, e.message)); return; }
        if (my !== seq) return;
        const items = (s.items || []).filter(i => !DECIDED.includes(i.state));
        if (!picked) picked = new Set(items.filter(i => i.state === "estimated").map(i => i.id));
        for (const i of items) if (i.state === "estimated" && !picked.has(i.id) && !picked.has("-" + i.id)) picked.add(i.id);
        const est = items.filter(i => i.state === "estimated"), ready = items.filter(i => i.state === "ready" && !i.gone);
        const act = async (b, btn) => { const d = btn ? busy(btn, "…") : () => {}; try { const r = await eng[where].post(b); if (r?.gone) toast((r.gone === 1 ? "That new copy had" : r.gone + " of the new copies had") + " been renamed, moved or deleted already, so no file was touched. It's off the list now.", 7000); } catch (x){ toast(x.message, 7000); } d(); await draw(); if (b.action === "decide" || b.action === "remove"){ moved = Date.now(); Shrink.changed?.(); chan?.postMessage("changed"); } else chan?.postMessage("list"); };
        // the next video moves up under the pointer: the second half of a double click isn't meant for it
        const choose = (i, choice, btn) => { if (Date.now() - moved > 400) act({action: "decide", ids: [i.id], choice}, btn); };
        const off = (i, btn) => { if (Date.now() - moved > 400) act({action: "remove", ids: [i.id]}, btn); };
        // a question over the list, which comes back at the same place and carries on
        const sure = async (...q) => { const at = body.scrollTop, ok = await ask(...q); body.scrollTop = at; if (!ok) draw(); return ok; };
        const saved = (s.saved || 0) + (s.items || []).filter(i => i.state === "done").reduce((n, i) => n + i.size - i.newSize, 0);
        const row = i => {
          const pct = Math.round((i.progress || 0) * 100);
          const sizes = i.newSize ? `${fmt(i.size)} → ${fmt(i.newSize)} (${Math.round(100 - i.newSize * 100 / i.size)}% smaller)`.replace(/\(-(\d+)% smaller\)/, "($1% bigger)")
            : i.est ? `${fmt(i.size)} → about ${fmt(i.est)} (about ${Math.round(100 - i.est * 100 / i.size)}% ${i.est > i.size ? "bigger" : "smaller"})`.replace(/about -(\d+)% bigger/, "about $1% bigger") : fmt(i.size);
          return el("div", {class: "shr-row shr-" + i.state},
            i.state === "estimated" ? el("input", {type: "checkbox", checked: picked.has(i.id), "aria-label": "Include", onchange: e => { e.target.checked ? (picked.add(i.id), picked.delete("-" + i.id)) : (picked.delete(i.id), picked.add("-" + i.id)); }}) : el("span", {class: "shr-dot"}),
            el("div", {class: "shr-main"},
              el("b", {}, i.name), el("small", {class: "note"}, `  ${i.where || ""}${i.codec ? " · " + i.codec.toUpperCase().replace("HEVC", "H.265").replace("H264", "H.264") : ""}${i.height ? " · " + i.height + "p" : ""} → ${FORMATS[i.format]?.name || i.format}`),
              el("div", {class: "shr-st"}, i.gone ? "Done. The new copy has been renamed, moved or deleted since, so there's nothing left to choose" : STATE[i.state] || i.state, ["working", "checking", "sending"].includes(i.state) ? ` · ${pct}%${i.left ? " · " + timeLeft(i.left) : ""}${i.speed && i.state === "working" ? " · " + i.speed.replace("x", "× real time") : ""}${i.by && i.state === "working" ? " · " + i.by : ""}` : "", i.why ? " · " + i.why : "", "  ", el("small", {class: "note"}, sizes)),
              ["working", "checking", "sending"].includes(i.state) ? el("div", {class: "shr-bar"}, el("i", {style: `width:${pct}%`})) : null,
              i.state === "ready" && !i.gone ? el("div", {class: "setrow", style: "justify-content:flex-start;margin-top:4px"},
                el("button", {class: "btn small primary", title: "The original is deleted and the new copy takes its name", onclick: async e => { if (await sure(`Delete the original "${i.name}" and use the new copy (${fmt(i.newSize)}) in its place?`, "Use the new one", "Not yet")) act({action: "decide", ids: [i.id], choice: "use"}, e.currentTarget); }}, "Use the new one"),
                el("button", {class: "btn small", title: `Both stay: the new one is "${i.newName}"`, onclick: e => choose(i, "keep", e.currentTarget)}, "Keep both"),
                el("button", {class: "btn small", onclick: e => choose(i, "discard", e.currentTarget)}, "Throw the new one away")) : null,
              i.state === "notworth" && !i.newSize ? el("button", {class: "btn small", style: "margin-top:4px", onclick: e => act({action: "start", ids: [i.id]}, e.currentTarget)}, "Do it anyway") : null),
            ["working", "checking", "sending"].includes(i.state) ? null : el("button", {class: "btn small shr-x", title: "Take it off the list. No file is changed or deleted.", "aria-label": "Take " + i.name + " off the list", onclick: e => off(i, e.currentTarget)}, "✕"));
        };
        body.replaceChildren(
          el("div", {class: "setrow", style: "justify-content:flex-start;gap:8px"},
            est.length ? el("button", {class: "btn primary", title: "Videos still being checked go in line too, once they're checked", onclick: e => {
              const ids = items.filter(i => i.state === "estimated" && picked.has(i.id) || i.state === "estimating" && !picked.has("-" + i.id)).map(i => i.id);
              if (!ids.length) return toast("Tick the videos to do first."); act({action: "start", ids}, e.currentTarget); }}, `▶ Start (${est.filter(i => picked.has(i.id)).length + items.filter(i => i.state === "estimating").length})`) : null,
            s.busy ? el("button", {class: "btn danger", onclick: async e => { if (await sure("Stop? The video being converted now is thrown away (its original isn't touched), and the ones waiting don't start.", "Stop", "Keep going")) act({action: "stop"}, e.currentTarget); }}, "■ Stop") : null,
            ready.length > 1 ? el("button", {class: "btn", onclick: async e => { if (await sure(`Delete the ${ready.length} originals and use the new copies in their place? They save ${fmt(ready.reduce((n, i) => n + i.size - i.newSize, 0))}.`, "Use all new ones", "Not yet")) act({action: "decide", ids: ready.map(i => i.id), choice: "use"}, e.currentTarget); }}, `Use all ${ready.length} new ones`) : null,
            items.some(i => i.gone || !["estimating", "queued", "working", "checking", "sending", "ready", "estimated"].includes(i.state)) ? el("button", {class: "btn", onclick: e => act({action: "clear"}, e.currentTarget)}, "Clear finished") : null,
            ...others.map(k => el("button", {class: "btn", onclick: () => panel(k)}, k === "pc" ? "See this PC's list" : "See the server's list")),
            el("span", {style: "flex:1"}),
            s.listLeft && items.filter(i => ["queued", "working"].includes(i.state)).length > 1 ? el("span", {class: "note", style: "margin:0"}, `The whole list: ${timeLeft(s.listLeft)}`) : null,
            saved > 0 ? el("span", {class: "note", style: "margin:0"}, `Saved so far: ${fmt(saved)}`) : null),
          s.worker ? el("p", {class: "note"}, `Working on: ${s.worker}. ${where === "pc" ? "Keep Sol Light open on this PC until it's done." : "It carries on even with the app closed."}`) : null,
          items.length ? el("div", {class: "shr-list"}, ...items.map(row)) : el("p", {class: "note"}, "Nothing here. Pick videos in Server files and press Make smaller."));
        const live = s.busy || items.some(i => ["estimating", "queued", "working", "checking", "sending"].includes(i.state));
        timer = setTimeout(draw, live ? 1500 : 6000);
      };
      draw();
      any().then(l => { others = l.filter(k => k !== where); if (others.length) draw(); });
    }, {wide: true});
    // closing this only hides it: the way back is the 🗜 Conversions button, so make sure that's there
    S.onModalClose = own ? popClosed : () => { Shrink.closed?.(); eng[where].get().then(s => { if (s.busy) toast("Still converting. 🗜 Conversions at the top of Server files opens the list again.", 6000); }).catch(() => {}); };
  }

  // is anything going on or waiting for a choice? (for the button in Server files' header)
  async function any(){
    const out = [];
    for (const k of ["pc", "server"]){
      if (k === "pc" && !Device.desktop) continue;
      if (k === "server" && !Server.isAdmin()) continue;
      try { const s = await eng[k].get(); if ((s.items || []).some(i => !DECIDED.includes(i.state))) out.push(k); } catch {}
    }
    return out;
  }
  return {open, panel, any, isVideo, changed: null, closed: null};
})();
