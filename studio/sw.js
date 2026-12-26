/* 先用网络上的新版本，断网时用上次存下的。只存 app 自己的文件，不碰 GitHub 的数据。 */
const CACHE = 'studio-shell';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // 从相册分享过来的照片：先放进本机的收件箱，页面读走之后就删掉
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname === '/studio/share-target') {
    e.respondWith((async () => {
      const files = (await e.request.formData()).getAll('photos').filter(f => f instanceof File), box = await caches.open('studio-inbox');
      await Promise.all(files.map((f, i) => box.put(`/studio/inbox/${Date.now()}-${i}`, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Name': encodeURIComponent(f.name) } }))));
      return Response.redirect('/studio/', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request, { cache: 'no-cache' });
      if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
      return r;
    } catch (err) {
      const hit = await caches.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
