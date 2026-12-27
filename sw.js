const CACHE = "tockstead-v2-20261227";
const ASSETS = [
  "/",
  "/subdivision-metronome",
  "/speed-trainer",
  "/silent-bar-metronome",
  "/polyrhythm-metronome",
  "/tap-tempo",
  "/tempo-markings",
  "/click-track-maker",
  "/guitar-tuner",
  "/ukulele-tuner",
  "/violin-tuner",
  "/bass-tuner",
  "/chromatic-tuner",
  "/about",
  "/privacy",
  "/styles/tockstead.css",
  "/js/app.js",
  "/js/scheduler.js",
  "/js/timer-worker.js",
  "/js/audio-synth.js",
  "/js/pitch-mcleod.js",
  "/js/storage.js",
  "/fonts/unbounded.woff2",
  "/fonts/instrument-sans.woff2",
  "/favicon.svg",
  "/manifest.webmanifest"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_vercel/")) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
