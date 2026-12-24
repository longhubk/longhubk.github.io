// Service worker for the installed app.
//
// It only touches the quick-capture page and the few files that page needs,
// and always asks the network first: when online you get the newest copy,
// exactly as without a service worker. The saved copy is used only when the
// network fails (offline, or no signal), so the capture page still opens and
// keeps what you type until you are back online. Every other page and every
// call to the server goes straight to the network, untouched.
const CACHE = "vsb-quick-v2";
const VERSION = "20261224-2"; // keep in step with the ?v= on the pages
const SHELL = [
  "/quick.html",
  "/scripts/axios.js",
  "/scripts/remarkable.js",
  "/scripts/auth.js",
  `/scripts/index.js?v=${VERSION}`,
  `/styles/main.css?v=${VERSION}`,
];
const SHELL_PATHS = new Set(SHELL.map((u) => u.split("?")[0]));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => { }) // offline copy is a bonus; never block the install
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !SHELL_PATHS.has(url.pathname)) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((hit) => hit || caches.match(url.pathname, { ignoreSearch: true }))
          .then((hit) => hit || Response.error())
      )
  );
});
