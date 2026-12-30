const CACHE_VERSION = "qlam-static-v1";
const OFFLINE_URL = "/offline.html";
const PRECACHE_URLS = [OFFLINE_URL];

const BLOCKED_PATH_PREFIXES = ["/api/", "/auth/", "/_next/data/", "/_next/image"];
const SENSITIVE_PATTERN = /(resume|screenshot|email|supabase|signed|token|signature)/i;
const STATIC_ASSET_PREFIXES = ["/_next/static/", "/icons/"];
const STATIC_FONT_PATTERN = /\.(?:woff2?|ttf|otf)$/i;

function isSensitiveOrDynamic(url, request) {
  if (request.headers.has("authorization")) {
    return true;
  }
  for (const prefix of BLOCKED_PATH_PREFIXES) {
    if (url.pathname.startsWith(prefix)) {
      return true;
    }
  }
  if (SENSITIVE_PATTERN.test(url.pathname) || SENSITIVE_PATTERN.test(url.search)) {
    return true;
  }
  return false;
}

function isCacheableStaticAsset(url, request) {
  if (url.origin !== self.location.origin) {
    return false;
  }
  if (isSensitiveOrDynamic(url, request)) {
    return false;
  }
  if (url.pathname === OFFLINE_URL) {
    return true;
  }
  for (const prefix of STATIC_ASSET_PREFIXES) {
    if (url.pathname.startsWith(prefix)) {
      return true;
    }
  }
  if (url.pathname.startsWith("/fonts/") && STATIC_FONT_PATTERN.test(url.pathname)) {
    return true;
  }
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => name !== CACHE_VERSION)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Handle GET only; let all other methods pass through untouched.
  if (request.method !== "GET") {
    return;
  }

  // Never intercept or cache requests carrying an Authorization header.
  if (request.headers.has("authorization")) {
    return;
  }

  const url = new URL(request.url);

  // Never intercept cross-origin requests (e.g. Supabase, storage, signed URLs).
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never intercept API or auth routes.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) {
    return;
  }

  // Navigation requests: network-first, never cache HTML, fallback to /offline.html.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cachedOffline = await caches.match(OFFLINE_URL);
        if (cachedOffline) {
          return cachedOffline;
        }
        return new Response("You're offline", {
          status: 503,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      })
    );
    return;
  }

  // Static assets only: cache-first within the versioned static cache.
  if (isCacheableStaticAsset(url, request)) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) {
          return cached;
        }
        const response = await fetch(request);
        if (
          response &&
          response.status === 200 &&
          response.type === "basic" &&
          !request.headers.has("authorization")
        ) {
          await cache.put(request, response.clone());
        }
        return response;
      })
    );
  }
});
