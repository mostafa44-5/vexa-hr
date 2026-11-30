// ============================================================================
// Vexa HR – Security-First Service Worker (PWA Static Shell + Offline Fallback)
// STRICT PRIVACY RULE:
//   - NEVER caches Supabase API, Auth, Storage, Payroll, or Employee PII!
//   - Caches ONLY static UI shell files and offline.html fallback.
// ============================================================================

const CACHE_NAME = "vexa-hr-shell-v1";
const STATIC_SHELL = [
  "./offline.html",
  "./manifest.json",
  "./ui-enhancements.css",
  "./ui-enhancements.js",
  "./mobile-experience.css",
  "./mobile-experience.js",
  "./icons/vexa-icon-192.png",
  "./icons/vexa-icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // STRICT SECURITY BYPASS: Never cache Supabase APIs, Auth, Storage, Edge Functions, or dynamic data!
  if (
    url.hostname.includes("supabase.co") ||
    url.pathname.includes("/rest/v1/") ||
    url.pathname.includes("/auth/v1/") ||
    url.pathname.includes("/storage/v1/") ||
    url.pathname.includes("/functions/v1/")
  ) {
    return; // Network-only
  }

  // Navigation requests: Network-first with offline.html fallback
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => caches.match("./offline.html"))
    );
    return;
  }

  // Static shell assets only: Cache-first with network fallback
  const isStaticAsset = /\.(css|js|png|svg|ico|json)$/i.test(url.pathname) && url.origin === self.location.origin;
  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((resp) => {
        if (resp && resp.status === 200) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone));
        }
        return resp;
      }))
    );
  }
});
