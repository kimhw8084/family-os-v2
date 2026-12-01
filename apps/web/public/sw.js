/* Fingerprinted public icons and a generic offline page only; never cache private responses. */
const CACHE = "family-os-public-shell-v2";
const OFFLINE_DOCUMENT = "/family-os-offline-shell-9e84ed809b4094.html";
const PUBLIC_ASSETS = [
  "/family-os-icon-180-1be062467735.png",
  "/family-os-icon-192-0482459b474e.png",
  "/family-os-icon-512-327f7582f97a.png",
  OFFLINE_DOCUMENT,
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PUBLIC_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("family-os-") && key !== CACHE).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (PUBLIC_ASSETS.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(request)) || fetch(request)));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => {
      const cachedOfflineDocument = await (await caches.open(CACHE)).match(OFFLINE_DOCUMENT);
      return cachedOfflineDocument ?? new Response("Private data is unavailable offline.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }));
  }
});

self.addEventListener("push", (event) => {
  if (!event.data) return;
  // Never render preview text from a push payload. Even a malformed or
  // unexpectedly expanded payload is reduced to one fixed, generic message.
  let route = "/actions";
  try {
    const data = event.data.json();
    if (data?.url === "/calendar" || data?.url === "/actions") route = data.url;
  } catch { /* A data-less or malformed push is not shown. */ return; }
  event.waitUntil(
    self.registration.showNotification("Family OS", {
      body: "You have a household action to review.",
      icon: "/family-os-icon-192-0482459b474e.png",
      data: { url: route },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const route = event.notification.data?.url === "/calendar" ? "/calendar" : "/actions";
  const url = new URL(route, self.location.origin).toString();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing) {
      try {
        await existing.navigate(url);
        return await existing.focus();
      } catch { /* Fall through to the same-origin app window. */ }
    }
    return self.clients.openWindow(url);
  }));
});
