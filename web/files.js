"use strict";
/* Files: everything shared in a room, in folders. Locked on this device before it leaves, like
   chat attachments (they show here too), so the server stores them but can't read them.
   Folders are just names: "Recipes", "Recipes/Soups". */
const Files = (() => {
  let folder = "", query = "", busyUp = false;
  const view = () => $("#filesView");
  const visible = () => { const v = view(); return v && !v.hidden && v.offsetParent !== null; };
  const parentOf = p => p.split("/").slice(0, -1).join("/");
  const baseOf = p => p.split("/").pop();
  function all(r = R()){ return r.list("f:").filter(f => !f.deleted && !f.hidden).sort((a, b) => (b.ts || 0) - (a.ts || 0)); }
  function folders(r = R()){
    const set = new Set();
    for (const d of r.list("ff:")) if (!d.deleted && d.path) set.add(d.path);
    for (const f of all(r)) if (f.folder) set.add(f.folder);
    for (const p of [...set]){ let q = parentOf(p); while (q){ set.add(q); q = parentOf(q); } }
    return [...set].sort(natural);
  }
  const kids = (list, at) => list.filter(p => parentOf(p) === at);
  const typeIcon = f => isImg(f) ? null : /^video\//.test(f.type) ? "🎞" : /^audio\//.test(f.type) ? "🎵" : /pdf$/.test(f.type) ? "📕" : /zip|rar|7z|tar/.test(f.type + f.name) ? "🗜" : "📄";

  async function upload(files){
    if (!files.length) return;
    const r = R(); busyUp = true;
    let ok = 0;
    const bar = el("div", {class: "ph-upbar glass", id: "flUpBar"}), prog = el("i"), label = el("span");
    bar.append(label, el("div", {class: "w-prog"}, prog)); document.body.append(bar);
    for (let i = 0; i < files.length; i++){
      const f = files[i];
      label.replaceChildren(`Sharing ${i + 1} of ${files.length}`, el("small", {}, f.name)); prog.style.width = "0%";
      try { await Sync.upload(r, f, p => { prog.style.width = Math.round(p * 100) + "%"; }, folder ? {folder} : {}); ok++; }
      catch (e){ toast(`${f.name}: ${e.message}`); }
    }
    bar.remove(); busyUp = false;
    if (ok) toast(`Shared ${ok} ${ok === 1 ? "file" : "files"} in ${r.title}.`);
    draw();
  }
  function pick(){
    const i = el("input", {type: "file", multiple: true, style: "display:none"});
    i.onchange = () => { upload([...i.files]); i.remove(); };
    document.body.append(i); i.click();
  }
  async function newFolder(){
    const n = (await askText("New folder", "", "Folder name") || "").replace(/[\/\\]/g, "-").trim(); if (!n) return;
    const p = folder ? folder + "/" + n : n;
    await Sync.put(R(), "ff:" + hashKey("ff|" + p), {path: p, by: Me.name, ts: Date.now() / 1000});
    folder = p; draw();
  }
  async function moveTo(f){
    const list = ["", ...folders()];
    modal(`Move “${f.name}”`, body => body.append(el("div", {class: "m-list"}, ...list.map(p => el("button", {class: "m-row dir" + ((f.folder || "") === p ? " on" : ""), onclick: async () => {
      closeModal(); await Sync.put(R(), "f:" + f.id, {...f, folder: p}); draw(); }}, p ? "📁 " + p : "📁 (top)")))));
  }
  async function rename(f){
    const n = (await askText("Rename", f.name) || "").trim(); if (!n || n === f.name) return;
    await Sync.put(R(), "f:" + f.id, {...f, name: n.slice(0, 180)}); draw();
  }
  async function removeFolder(p){
    const inside = all().filter(f => (f.folder || "") === p || (f.folder || "").startsWith(p + "/"));
    if (inside.length) return toast("Move or delete the files in it first.");
    if (!await ask(`Remove the folder “${baseOf(p)}”?`, "Remove")) return;
    for (const d of R().list("ff:")) if (d.path === p || d.path.startsWith(p + "/")) await Sync.put(R(), "ff:" + hashKey("ff|" + d.path), {...d, deleted: true});
    folder = parentOf(p); draw();
  }

  function draw(){
    const v = view(); if (!v || !visible()) return;
    const r = R(); if (!r) return;
    const fl = folders();
    if (folder && !fl.includes(folder)) folder = "";
    const q = query.trim().toLowerCase();
    const files = q ? all(r).filter(f => f.name.toLowerCase().includes(q)) : all(r).filter(f => (f.folder || "") === folder);
    const subs = q ? [] : kids(fl, folder);
    const parts = folder ? folder.split("/") : [];
    const crumbs = el("nav", {class: "w-crumbs"},
      el("button", {class: "wcrumb", onclick: () => { folder = ""; draw(); }}, "Files in " + r.title),
      ...parts.flatMap((x, i) => [el("span", {}, "›"), el("button", {class: "wcrumb", onclick: () => { folder = parts.slice(0, i + 1).join("/"); draw(); }}, x)]));
    const search = el("input", {class: "field fl-search", type: "search", placeholder: "Find a file…", value: query, oninput: e => { query = e.target.value; clearTimeout(draw.t); draw.t = setTimeout(() => { draw(); const s = view().querySelector(".fl-search"); s?.focus(); s?.setSelectionRange(s.value.length, s.value.length); }, 200); }});
    const row = f => el("div", {class: "fl-row", draggable: true, ondragstart: e => { e.dataTransfer.setData("text/hl-file", f.id); }},
      isImg(f) ? el("button", {class: "fl-thumb", onclick: () => openLightbox(f.id)}, fileImg(r, f.id, {alt: ""}, {thumb: 240, lazy: true})) : el("span", {class: "fl-ico"}, typeIcon(f)),
      el("div", {class: "nm"}, el("b", {}, f.name), el("small", {}, `${fmtSize(f.size || 0)} · ${f.author || "?"} · ${fmtDay(f.ts)}${q && f.folder ? " · 📁 " + f.folder : ""}`)),
      fileChip(r, {...f, name: "Download"}),
      el("button", {class: "btn icon", title: "Rename", "aria-label": "Rename", onclick: () => rename(f)}, "✎"),
      el("button", {class: "btn icon", title: "Move to a folder", "aria-label": "Move", onclick: () => moveTo(f)}, "📁"),
      el("button", {class: "btn icon danger", title: "Delete", "aria-label": "Delete", onclick: async () => { await delFile(f); draw(); }}, icon("trash")));
    const folderRow = p => {
      const n = all(r).filter(f => (f.folder || "") === p).length;
      const d = el("div", {class: "fl-row fl-dir", onclick: e => { if (!e.target.closest("button.btn")){ folder = p; query = ""; draw(); } }},
        el("span", {class: "fl-ico"}, "📁"), el("div", {class: "nm"}, el("b", {}, baseOf(p)), el("small", {}, n ? `${n} ${n === 1 ? "file" : "files"}` : "")),
        el("button", {class: "btn icon", title: "Remove folder", "aria-label": "Remove folder", onclick: () => removeFolder(p)}, "✕"));
      d.addEventListener("dragover", e => { if ([...e.dataTransfer.types].includes("text/hl-file")){ e.preventDefault(); d.classList.add("drop"); } });
      d.addEventListener("dragleave", () => d.classList.remove("drop"));
      d.addEventListener("drop", async e => { const id = e.dataTransfer.getData("text/hl-file"); d.classList.remove("drop"); if (!id) return; e.preventDefault(); e.stopPropagation(); const f = r.get("f:" + id); if (f) { await Sync.put(r, "f:" + id, {...f, folder: p}); draw(); } });
      return d;
    };
    const wrap = el("div", {class: "w-wrap fl-wrap"},
      el("div", {class: "ph-head"}, crumbs, el("span", {style: "flex:1"}), search,
        el("button", {class: "btn", onclick: newFolder}, "+ Folder"), el("button", {class: "btn primary", onclick: pick}, "Upload")),
      folder && !q ? el("div", {class: "fl-row fl-dir", onclick: () => { folder = parentOf(folder); draw(); }}, el("span", {class: "fl-ico"}, "↩"), el("div", {class: "nm"}, el("b", {}, "Up a folder"))) : null,
      ...subs.map(folderRow),
      ...files.map(row),
      !subs.length && !files.length ? el("p", {class: "note"}, q ? "Nothing matches." : folder ? "This folder is empty. Upload, or drag files here from your computer." : "Nothing shared in this room yet. Upload files, or drag them here from your computer. Files sent in the chat show up here too.") : null,
      el("p", {class: "note", style: "margin-top:12px"}, "Locked on your device before they leave it: the server keeps them but can't open them. " + (Sync.limitText() ? `Largest file: ${Sync.limitText()} (the admin sets this).` : "Any size: big files go up in pieces, and carry on if the connection drops.")),
      el("div", {class: "ph-drop"}, "Drop files here to share them in " + r.title));
    let depth = 0;
    wrap.addEventListener("dragenter", e => { if ([...e.dataTransfer.types].includes("Files")){ depth++; wrap.classList.add("dropping"); } });
    wrap.addEventListener("dragleave", () => { if (--depth <= 0){ depth = 0; wrap.classList.remove("dropping"); } });
    wrap.addEventListener("dragover", e => { if ([...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
    wrap.addEventListener("drop", e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); depth = 0; wrap.classList.remove("dropping"); upload([...e.dataTransfer.files]); });
    v.replaceChildren(wrap);
  }
  return {
    render: draw,
    changed(k){ if ((k.startsWith("f:") || k.startsWith("ff:")) && visible() && !busyUp){ clearTimeout(Files.t); Files.t = setTimeout(draw, 300); } },
    roomChanged(){ folder = ""; query = ""; draw(); },
  };
})();
