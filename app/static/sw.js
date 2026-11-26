self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open("uterm-markirovka-v1").then((cache) =>
      cache.addAll(["/", "/static/css/app.css", "/static/js/app.js", "/static/img/logo.jpg"])
    )
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
