const EXTERNAL_AUDIO_CACHE = "pokedle-external-audio";
const CACHE_PREFIX = "pokedle-";
const EXTERNAL_AUDIO_ORIGIN = "https://maxm33.github.io";
const EXTERNAL_AUDIO_PATH_PREFIX = "/remote/audio/";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter(
            (name) =>
              name.startsWith(CACHE_PREFIX) &&
              name !== EXTERNAL_AUDIO_CACHE,
          )
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const isExternalAudio =
    url.origin === EXTERNAL_AUDIO_ORIGIN &&
    url.pathname.startsWith(EXTERNAL_AUDIO_PATH_PREFIX);

  if (!isExternalAudio) return;

  event.respondWith(
    (async () => {
      const headers = new Headers(request.headers);
      headers.delete("range");
      const audioRequest = new Request(request, {
        headers,
        cache: "no-store",
      });

      let cache;
      try {
        cache = await caches.open(EXTERNAL_AUDIO_CACHE);
        const cached = await cache.match(audioRequest, {
          ignoreVary: true,
        });
        if (cached && cached.type !== "opaque") return cached;
      } catch (error) {
        console.error("Could not read cached external audio.", error);
      }

      let response;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          response = await fetch(audioRequest);
        } catch (error) {
          if (attempt === 1) throw error;
          continue;
        }

        if (response.ok && response.status === 200) {
          if (cache) {
            try {
              await cache.put(audioRequest, response.clone());
            } catch (error) {
              console.error("Could not cache external audio.", error);
            }
          }
          return response;
        }
      }

      return response;
    })(),
  );
});
