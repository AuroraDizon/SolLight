/* Keeps the app itself (not your data) on the device so it opens instantly and installs as an app.
   Nothing from the hub is ever cached here: messages stay encrypted in the app's own storage. */
const CACHE = "sollight-app-51";
const SHELL = ["/", "/style.css", "/style3.css", "/core.js", "/app.js", "/board.js", "/media.js", "/links.js", "/split.js", "/ctxmenu.js", "/watch.js", "/music.js", "/linkplay.js", "/intercom.js", "/speak.js", "/gifs.js", "/forum.js", "/journal.js", "/read.js", "/files.js", "/bookmarks.js", "/server.js", "/profile.js", "/voice.js", "/serverfiles.js", "/shrink.js", "/terminal.js", "/browse.js", "/bugreport.js", "/logo.webp", "/icon-tiny.svg", "/vendor/jszip.min.js", "/vendor/epub.min.js", "/icon.svg", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest",
  "/fonts/eb-garamond-latin-400-normal.woff2", "/fonts/eb-garamond-latin-400-italic.woff2", "/fonts/im-fell-english-sc-latin-400-normal.woff2", "/fonts/inter-latin-400-normal.woff2"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/hub/")) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok){ const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match("/"))));
});
