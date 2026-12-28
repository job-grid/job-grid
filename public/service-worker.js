const CACHE_PREFIX = "job-grid-public-v1";
const APP_SHELL = ["/offline.html", "/manifest.webmanifest", "/icons/job-grid-192.svg", "/icons/job-grid-512.svg", "/icons/job-grid-maskable-512.svg", "/job-grid-logo.png"];
const PUBLIC_PAGES = new Set([
  "/", "/index.html", "/job-types.html", "/vacancies.html", "/countries.html",
  "/country.html", "/for-employers.html", "/overseas-jobs-documents-and-fees.html",
  "/country-costs-and-processing-times.html", "/documents.html"
]);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_PREFIX).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith("job-grid-public-") && key !== CACHE_PREFIX).map((key) => caches.delete(key))
  )).then(() => self.clients.claim()));
});
function isPublicPage(url) {
  return PUBLIC_PAGES.has(url.pathname) || /^\/(job-types|countries)\/[^/]+\.html$/.test(url.pathname);
}
function isPublicStaticAsset(url, request) {
  if (url.origin !== self.location.origin || request.method !== "GET") return false;
  if (/^\/(api|auth|payments|identity|uploads|staff|account|apply|submit-job)(\/|$)/i.test(url.pathname)) return false;
  return ["style", "script", "image", "font"].includes(request.destination) ||
    url.pathname.startsWith("/data/") || url.pathname.startsWith("/icons/");
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // Cache only explicitly public browsing pages. Never cache applicant or staff HTML.
    event.respondWith(fetch(request).then((response) => {
      if (response.ok && isPublicPage(url)) {
        const copy = response.clone();
        caches.open(CACHE_PREFIX).then((cache) => cache.put(request, copy));
      }
      return response;
    }).catch(() => isPublicPage(url) ? caches.match(request).then((cached) => cached || caches.match("/offline.html")) : caches.match("/offline.html")));
    return;
  }
  if (!isPublicStaticAsset(url, request)) return;
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
    if (response.ok && response.type === "basic") {
      const copy = response.clone();
      caches.open(CACHE_PREFIX).then((cache) => cache.put(request, copy));
    }
    return response;
  })));
});
