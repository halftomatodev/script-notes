// 대본 필기장 서비스 워커: 앱 파일을 기기에 저장해 두고 오프라인에서도 연다.
// 앱 파일을 고쳐서 배포할 때는 VERSION을 올려야 기기에 새 파일이 내려간다.
const VERSION = 'v5';
const CACHE = 'script-notes-' + VERSION;
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'vendor/pdf.min.js',
  'vendor/pdf.worker.min.js',
  'vendor/pdf-lib.min.js',
  'vendor/fonts/overpass-latin.woff2'
];

// 인터넷이 불안정하면 응답이 끝없이 늦어질 수 있어서, 기다리는 시간에 상한을 둔다.
// 저장소 조회가 멈춰도 앱이 시작 화면에 갇히지 않게 저장소 조회에도 상한을 둔다.
const NET_WAIT = 6000, CACHE_WAIT = 3000, INSTALL_WAIT = 30000;

const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
const fromNet = (req, ms) => {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  return fetch(req, { signal: ac.signal }).finally(() => clearTimeout(t));
};
// 저장해 둔 파일 찾기. 저장소가 비었거나 멈추면 undefined
const fromCache = (req, opt) => timeout(caches.match(req, opt), CACHE_WAIT).catch(() => undefined);
// 저장소가 비워졌을 때 인터넷으로 받은 앱 파일을 다시 저장해 둔다
const keep = (key, r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(key, copy)).catch(() => {}); } return r; };

self.addEventListener('install', e => {
  // 파일을 모두 받아야 새 버전으로 바꾼다. 중간에 끊기면 설치를 포기하고 다음에 다시 받는다
  // (그동안은 이전 버전이 그대로 동작한다).
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.all(FILES.map(f =>
      fromNet(new Request(f, { cache: 'reload' }), INSTALL_WAIT).then(r => {
        if (!r.ok) throw new Error(f + ' ' + r.status);
        return c.put(f, r);
      })
    ))).then(() => self.skipWaiting())
      .catch(err => caches.delete(CACHE).then(() => { throw err; }))
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('script-notes-') && k !== CACHE).map(k => caches.delete(k))))
      .catch(() => {})
      .then(() => self.clients.claim())
  );
});

// 저장소가 비었고 인터넷도 안 될 때 띄우는 화면. 시작 화면에서 멈추는 대신 이 화면이 뜨고,
// 몇 초마다 다시 시도한다.
const OFFLINE_PAGE = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>대본 필기장</title>
<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;
background:#bfe3ee;color:#13242e;font:17px/1.5 system-ui,sans-serif;text-align:center;padding:24px;box-sizing:border-box}
button{font:inherit;padding:10px 22px;border:0;border-radius:999px;background:#13242e;color:#fff}</style></head><body>
<p>인터넷 연결이 불안정해서 앱을 불러오지 못했어요.<br>연결되면 자동으로 다시 열어요.</p>
<button onclick="location.reload()">다시 시도</button>
<script>setInterval(()=>{if(navigator.onLine)location.reload()},8000);addEventListener('online',()=>location.reload())</script>
</body></html>`;

// 저장해 둔 파일을 먼저 쓰고, 없을 때만 네트워크에서 받는다.
// 페이지 주소는 ?뒤의 값과 상관없이 저장해 둔 index.html로 연다.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const hit = (await fromCache('index.html')) || (await fromCache('./'));
      if (hit) return hit;
      try { return keep('index.html', await fromNet(req, NET_WAIT)); }
      catch (err) { return new Response(OFFLINE_PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }); }
    })());
    return;
  }
  e.respondWith((async () => {
    const hit = await fromCache(req, { ignoreSearch: true });
    if (hit) return hit;
    try { return keep(req, await fromNet(req, NET_WAIT * 3)); }
    catch (err) { return new Response('', { status: 504, statusText: 'offline' }); }
  })());
});
