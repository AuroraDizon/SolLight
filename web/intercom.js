"use strict";
/* Intercom: press and hold the big button to talk (let go to send), or tap it once to start and
   tap again to send. It goes to the rooms you've picked and plays out loud on everyone's
   Sol Light there: PCs, and phones too (even with the screen off, when "Notify me when
   Sol Light is closed" is on). Each room gets its own sealed copy, like any file. */
const Intercom = (() => {
  let open = false, rec = null, stream = null, chunks = [], startAt = 0, pressAt = 0, mode = "", tick = 0, cancelled = false;
  const heard = new Set(), queue = [];
  let playing = false, nowFrom = "";
  const MAX = 60;
  const box = () => $("#icBox");
  const st = k => { try { return JSON.parse(localStorage.getItem("sl.ic") || "{}")[k]; } catch { return undefined; } };
  const setSt = (k, v) => { try { const o = JSON.parse(localStorage.getItem("sl.ic") || "{}"); o[k] = v; localStorage.setItem("sl.ic", JSON.stringify(o)); } catch {} };
  const loud = () => st("loud") !== false;
  const on = () => st("on") === true; // off until someone turns it on in Settings › Intercom
  const rooms = () => visibleRooms().filter(r => !isVault(r));
  function targets(){
    const saved = st("to") || [], ok = rooms().filter(r => saved.includes(r.id));
    return ok.length ? ok : R() && !isVault(R()) ? [R()] : rooms().slice(0, 1);
  }

  /* ---- talking */
  async function start(){
    if (rec) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder){ toast("This device can't record sound here."); return; }
    try { stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}}); }
    catch { toast("Sol Light needs the microphone for the intercom. Allow it and try again."); mode = ""; draw(); return; }
    const type = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"].find(t => MediaRecorder.isTypeSupported(t)) || "";
    chunks = []; cancelled = false;
    rec = new MediaRecorder(stream, type ? {mimeType: type, audioBitsPerSecond: 32000} : undefined);
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => finish();
    rec.start(250);
    startAt = Date.now();
    clearInterval(tick); tick = setInterval(() => { draw(); if ((Date.now() - startAt) / 1000 >= MAX) stop(); }, 250);
    blip(880);
    draw();
  }
  function stop(cancel){
    cancelled = !!cancel;
    clearInterval(tick);
    if (rec && rec.state !== "inactive") rec.stop(); else finish();
  }
  async function finish(){
    const r = rec, dur = (Date.now() - startAt) / 1000;
    rec = null; mode = "";
    stream?.getTracks().forEach(t => t.stop()); stream = null;
    draw();
    if (!r || cancelled) return;
    if (dur < 0.6){ toast("That was too short to send. Hold the button while you talk, or tap once to start and again to send."); return; }
    const blob = new Blob(chunks, {type: (r.mimeType || "audio/webm").split(";")[0]});
    const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
    blip(660);
    const to = targets();
    let sent = 0;
    for (const room of to){
      try {
        const meta = await Sync.upload(room, new File([blob], `intercom.${ext}`, {type: blob.type}), null, {hidden: true, intercom: true});
        heard.add(room.id + "|" + meta.id);
        await Sync.put(room, "ic:" + meta.id, {file: meta.id, author: Me.name, pid: Me.pid, ts: Date.now() / 1000, dur: Math.round(dur * 10) / 10, type: blob.type});
        sent++;
      } catch (e){ toast(`Couldn't send to ${room.title}: ${e.message}`); }
    }
    if (sent) toast(`📢 Sent to ${to.map(r => r.title).join(", ")}.`);
    draw();
  }
  function press(e){
    e.preventDefault();
    if (mode === "tap"){ stop(); return; } // the second tap sends
    pressAt = Date.now(); mode = "hold";
    e.currentTarget.setPointerCapture?.(e.pointerId);
    start();
  }
  function release(){
    if (mode !== "hold") return;
    if (Date.now() - pressAt < 350){ mode = "tap"; draw(); return; } // a quick tap: keep listening until the next tap
    stop();
  }

  /* ---- hearing */
  function onRecord(room, k, d, local){
    if (!on() || !k.startsWith("ic:") || !d || local || d.pid === Me.pid) return;
    const id = room.id + "|" + d.file;
    if (heard.has(id)) return;
    heard.add(id);
    if (Math.abs(Date.now() / 1000 - (d.ts || 0)) > 600) return; // old, from history (clocks can be a little apart)
    addLog(room, d);
    if (!loud() || isVault(room)) return;
    if (nativeIC() || (Net.native() && document.hidden)) return; // the phone's own player says it (as an alarm, so it gets through silent mode)
    queue.push({room, d}); playNext();
  }
  function nativeIC(){ try { return !!window.SolLightAndroid?.intercomNative?.(); } catch { return false; } }
  const pcLoud = on => { if (!Net.native()) fetch("/api/local/loud?on=" + (on ? 1 : 0), {method: "POST", credentials: "same-origin"}).catch(() => {}); };
  async function playNext(){
    if (playing || !queue.length) return;
    const {room, d} = queue.shift();
    playing = true; nowFrom = d.author; draw();
    toast(`📢 ${d.author} on the intercom (${room.title})`);
    try {
      pcLoud(true); // speakers on and up while it plays, then back how they were
      blip(990);
      const a = new Audio(await Sync.fileURL(room, d.file));
      a.volume = 1;
      await new Promise(res => { a.onended = a.onerror = res; a.play().catch(res); setTimeout(res, (d.dur || MAX) * 1000 + 5000); });
    } catch {}
    pcLoud(false);
    playing = false; nowFrom = ""; draw();
    playNext();
  }
  const log = [];
  function addLog(room, d){ log.unshift({room, d}); log.length = Math.min(log.length, 12); draw(); }
  async function replay(room, d){ try { const a = new Audio(await Sync.fileURL(room, d.file)); a.play(); } catch { toast("Couldn't play that one."); } }
  function blip(f){
    try {
      const ac = blip.ac || (blip.ac = new AudioContext()), o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = f; g.gain.setValueAtTime(0.0001, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.15, ac.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.18);
      o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.2);
    } catch {}
  }

  /* ---- the little window */
  function draw(){
    const b = box(); if (!b) return;
    $("#icBtn")?.classList.toggle("on", open || !!rec || playing);
    b.hidden = !open;
    if (!open) return;
    const secs = rec ? Math.floor((Date.now() - startAt) / 1000) : 0;
    const to = targets(), toIds = new Set(to.map(r => r.id));
    const talk = el("button", {class: "ic-talk" + (rec ? " live" : "") + (mode === "tap" ? " tap" : ""), "aria-label": rec ? "Send" : "Hold to talk",
      onpointerdown: press, onpointerup: release, onpointercancel: release, oncontextmenu: e => e.preventDefault()},
      el("span", {class: "ic-mic"}), el("b", {}, rec ? (mode === "tap" ? "Tap to send" : "Let go to send") : "Hold to talk"),
      el("small", {}, rec ? `${secs}s of ${MAX}` : "or tap to start"));
    b.replaceChildren(...[
      el("div", {class: "ic-head"}, el("b", {}, "📢 Intercom"), el("span", {style: "flex:1"}),
        el("button", {class: "btn icon", "aria-label": "Close", title: "Close", onclick: () => { if (rec) stop(true); open = false; draw(); }}, "✕")),
      el("div", {class: "ic-to"}, el("small", {}, "Send to:"), ...rooms().map(r => el("button", {class: "ic-chip" + (toIds.has(r.id) ? " on" : ""), onclick: () => {
        const cur = new Set(targets().map(x => x.id)); cur.has(r.id) ? cur.delete(r.id) : cur.add(r.id);
        if (!cur.size) return toast("Pick at least one room.");
        setSt("to", [...cur]); draw();
      }}, r.title))),
      talk,
      rec ? el("button", {class: "btn", onclick: () => stop(true)}, "Cancel") : null,
      playing ? el("p", {class: "ic-now"}, `🔊 ${nowFrom} is talking…`) : null,
      log.length ? el("div", {class: "ic-log"}, ...log.map(({room, d}) => el("button", {class: "m-row", title: "Play again", onclick: () => replay(room, d)},
        "▶ ", d.author, el("small", {}, `  ${room.title} · ${new Date(d.ts * 1000).toLocaleTimeString([], {hour: "numeric", minute: "2-digit"})} · ${Math.round(d.dur || 0)}s`)))) : null,
      el("label", {class: "ic-loud"}, el("input", {type: "checkbox", class: "switch", checked: loud(), onchange: e => { setSt("loud", e.target.checked); tellPhone(); draw(); }}),
        el("span", {}, "Play intercom messages out loud on this device")),
      dndRow()].filter(Boolean));
  }
  function dndRow(){
    let ok = true; try { ok = !window.SolLightAndroid?.dndAccess || SolLightAndroid.dndAccess(); } catch {}
    if (ok || !loud()) return null;
    return el("p", {class: "ic-dnd"}, "It already plays through silent mode and normal Do Not Disturb. To get through “Total silence” too, ",
      el("button", {class: "btn small", onclick: () => { try { SolLightAndroid.askDndAccess(); } catch {} }}, "allow Sol Light"), " in the Do Not Disturb access list.");
  }
  function tellPhone(){ if (window.SolLightAndroid?.intercomPlay) try { SolLightAndroid.intercomPlay(on() && loud()); } catch {} }
  function showBtn(){ const b = $("#icBtn"); if (b) b.hidden = !on(); if (!on() && open){ if (rec) stop(true); open = false; draw(); } }
  const WARN = "How the intercom works: anyone in your rooms who has it on can talk to this device, and it plays out loud straight away, like an emergency intercom. " +
    "On a phone it plays as an alarm, so it comes through silent mode and Do Not Disturb, and it plays loud even when your volume is turned down. " +
    "On a Windows PC it turns the speakers on and up while it plays, then puts them back. You can still turn off “Play intercom messages out loud on this device” in the intercom window later.";
  async function setOn(want){
    if (want && !(await ask(WARN, "Turn the intercom on", "Not now", "Turn on the intercom?"))) return false;
    setSt("on", !!want); if (want && st("loud") === undefined) setSt("loud", true);
    showBtn(); tellPhone();
    if (want) toast("📢 Intercom is on. Open the › menu at the top and press Intercom to talk.");
    return true;
  }
  function section(){
    const box = el("input", {type: "checkbox", class: "switch", checked: on(), onchange: async e => { const want = e.target.checked; e.target.checked = !want; await setOn(want); openSettings(); }});
    return el("section", {}, el("h3", {}, "Intercom"),
      el("p", {class: "note", style: "margin:0 0 8px"}, "Hold a button and talk: it plays out loud on the devices of people in the rooms you pick. It's off until you turn it on here, on each device."),
      el("div", {class: "setrow"}, el("label", {}, "Use the intercom on this device (plays through Do Not Disturb and low volume)"), box));
  }
  return {
    init(){ $("#icBtn").onclick = () => { open = !open; draw(); }; showBtn(); tellPhone(); },
    onRecord, section, isOn: on,
  };
})();
