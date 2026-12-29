/* Service worker do Round UTI.
   Este app divide a origem (github.io) com outros apps, como o minhas-financas e o diario-de-treinos.
   Por isso: todo cache daqui começa com PREFIX, só caches com esse prefixo são apagados,
   e os arquivos são buscados apenas nos caches deste app, nunca em caches.match global.

   A cada nova versão do app, mude VERSION (aqui e em APP_VERSION no app.js):
   é a mudança deste arquivo que faz o navegador baixar a versão nova e mostrar o aviso. */
const VERSION = '2026.12.29-1';
const PREFIX = 'round-uti-';
const CACHE = PREFIX + 'app-' + VERSION;
const FONTS = PREFIX + 'fontes';
const KEEP = [CACHE, FONTS];
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './style.css',
  './dados.js',
  './regras.js',
  './importa.js',
  './balanco.js',
  './sync.js',
  './app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

// Guarda as fontes já na instalação, para o primeiro uso sem internet. Se falhar, o app usa a fonte do sistema.
async function saveFonts() {
  const html = await (await fetch('./index.html')).text(), m = html.match(/https:\/\/fonts\.googleapis\.com\/css2[^"]+/);
  if (!m) return;
  const url = m[0].replace(/&amp;/g, '&'), c = await caches.open(FONTS), res = await fetch(url), css = await res.clone().text();
  await c.put(url, res);
  // Só os blocos "latin" (o português não precisa dos outros).
  const urls = [...css.matchAll(/\/\* latin \*\/[^}]*?url\(([^)]+)\)/g)].map(x => x[1]);
  await Promise.all([...new Set(urls)].map(async u => c.put(u, await fetch(u))));
}

self.addEventListener('install', e => {
  e.waitUntil(saveFonts().catch(() => {}));
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
  // Não ativa sozinho: a página mostra o aviso e pede para atualizar.
});

self.addEventListener('message', e => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k.startsWith(PREFIX) && !KEEP.includes(k)).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// Busca só no cache deste app (nunca caches.match global, que veria os caches de outros apps da origem).
const fromApp = (req, opts) => caches.open(CACHE).then(c => c.match(req, opts));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Supabase (login e dados sincronizados): nunca passa pelo cache, segue direto para a rede.
  if (url.hostname.endsWith('.supabase.co')) return;

  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate') {
      e.respondWith(fromApp('./index.html').then(hit => hit || fetch(req)));
      return;
    }
    e.respondWith(fromApp(req, { ignoreSearch: true }).then(hit => hit || fetch(req)));
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(res => { if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    }));
  }
});
