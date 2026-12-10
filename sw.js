// Offline support: keep a copy of every file of the site, so it opens at a competition without internet.
// Network first (always fresh when online), cache when offline. Bump VERSION when the file list changes.
const VERSION = 'rb-v6';
const FILES = [
  './', 'index.html', 'manifest.json', 'icon.svg', 'css/app.css',
  'js/app.js', 'js/i18n.js', 'js/projects.js', 'js/home.js', 'js/myblocks.js', 'js/blocks.js', 'js/compiler.js', 'js/runner.js', 'js/link.js', 'js/sim.js',
  'vendor/blockly/blockly_compressed.js', 'vendor/blockly/blocks_compressed.js',
  'vendor/blockly/msg/ar.js', 'vendor/blockly/msg/en.js',
  ...['1x1.gif', 'click.mp3', 'delete-icon.svg', 'delete.mp3', 'disconnect.mp3', 'drop.mp3', 'dropdown-arrow.svg',
    'foldout-icon.svg', 'handclosed.cur', 'handdelete.cur', 'handopen.cur', 'pilcrow.png', 'quote0.png', 'quote1.png',
    'resize-handle.svg', 'sprites.svg'].map((f) => `vendor/blockly/media/${f}`),
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(VERSION).then((c) => Promise.all(FILES.map((f) => c.add(f).catch(() => {})))));
  self.skipWaiting();
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  ev.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 4000);
      // no-cache: always ask the server whether the file changed (a 304 is cheap), so a new version shows at once
      const res = req.mode === 'navigate' ? await fetch(req.url, { signal: ctl.signal, cache: 'no-cache' })
        : await fetch(req, { signal: ctl.signal, cache: 'no-cache' });
      clearTimeout(t);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) || Response.error();
    }
  })());
});
