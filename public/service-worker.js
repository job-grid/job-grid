const CACHE_PREFIX = "job-grid-public-v1";
const APP_SHELL = ["/offline.html", "/manifest.webmanifest", "/icons/job-grid-192.svg", "/icons/job-grid-512.svg", "/icons/job-grid-maskable-512.svg", "/job-grid-logo.png"];
self.addEventListener("install", (event) => { event.waitUntil(caches.open(CACHE_PREFIX).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("job-grid-public-") && key !== CACHE_PREFIX).map((key) => caches.delete(key)))).then(() => self.clients.claim())); });
function isPublicStaticAsset(url, request) {
  if (url.origin !== self.location.origin || request.method !== "GET") return false;
  if (/^\/(api|auth|payments|identity|uploads|staff|account)(\/|$)/i.test(url.pathname)) return false;
  return ["style", "script", "image", "font"].includes(request.destination) || url.pathname.startsWith("/data/") || url.pathname.startsWith("/icons/");
}
self.addEventListener("fetch", (event) => {
  const request = event.request; const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") { event.respondWith(fetch(request).catch(() => caches.match("/offline.html"))); return; }
  if (!isPublicStaticAsset(url, request)) return;
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => { if (response.ok && response.type === "basic") { const copy = response.clone(); caches.open(CACHE_PREFIX).then((cache) => cache.put(request, copy)); } return response; })));
});