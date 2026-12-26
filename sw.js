// Service Worker: offline (erst Netz, nach 3 s Zwischenspeicher) und Mitteilungen.
// Der Speicher wird mit den anderen Apps auf rizziapps.github.io geteilt: nur eigene Einträge („bvb-“) anfassen.
const SPEICHER = "bvb-v2";
const DATEIEN = ["./", "index.html", "manifest.webmanifest", "bilder/logos.webp", "bilder/sonnenkoenige.webp", "bilder/bvblu.webp", "bilder/icon-180.png", "bilder/icon-192.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(SPEICHER).then(c => c.addAll(DATEIEN)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("bvb-") && k !== SPEICHER).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  const lager = caches.open(SPEICHER);
  const netz = fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); lager.then(c => c.put(e.request, k)).catch(() => {}); } return r; });
  const alt = () => lager.then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || (e.request.mode === "navigate" ? lager.then(c => c.match("index.html")) : undefined));
  e.waitUntil(netz.catch(() => {}));
  e.respondWith(new Promise(gib => {
    const uhr = setTimeout(() => alt().then(r => r && gib(r)), 3000);
    netz.then(r => { clearTimeout(uhr); gib(r); }, () => { clearTimeout(uhr); alt().then(r => gib(r || Response.error())); });
  }));
});
// iOS verlangt: jede Mitteilung wird angezeigt
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { /* Standardtext */ }
  e.waitUntil(self.registration.showNotification(d.titel || "BVB-Karten", { body: d.text || "", icon: "bilder/icon-192.png", badge: "bilder/icon-192.png", data: { spiel: d.spiel || "" } }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const spiel = String(e.notification.data?.spiel || "");
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    const c = cs.find(x => x.url.startsWith(self.registration.scope));
    if (!c) return self.clients.openWindow("./" + (spiel ? "?spiel=" + encodeURIComponent(spiel) : ""));
    c.postMessage({ spiel }); return c.focus();
  }));
});
