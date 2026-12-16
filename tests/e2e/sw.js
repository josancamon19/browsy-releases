const key='offline-editor';
self.addEventListener('install',event=>event.waitUntil(
  caches.open(key).then(cache=>cache.addAll(['/','/editor.js','/math.js']))
));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  if (event.request.method==='GET') {
    event.respondWith(caches.match(event.request).then(hit=>hit||fetch(event.request)));
  }
});
