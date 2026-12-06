// HMDB : service worker minimal, pour que le site puisse s'installer comme une appli.
// Il ne met rien en cache : le site est toujours chargé à jour depuis le réseau.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () {});
