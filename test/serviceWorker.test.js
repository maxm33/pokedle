const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { Headers, Request, Response } = globalThis;

const serviceWorkerSource = fs.readFileSync(
  path.join(__dirname, "..", "service-worker.js"),
  "utf8",
);

function createServiceWorker(fetchImpl) {
  const listeners = new Map();
  const cachedResponses = [];
  const cache = {
    async match() {
      return null;
    },
    async put(request, response) {
      cachedResponses.push({
        url: request.url,
        status: response.status,
        body: await response.clone().text(),
      });
    },
  };
  const self = {
    location: { href: "https://pokedle.example/service-worker.js?v=1" },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
  };
  const caches = {
    open: async () => cache,
    keys: async () => [],
    delete: async () => true,
  };
  vm.runInNewContext(
    serviceWorkerSource,
    { self, caches, URL, Headers, Request, fetch: fetchImpl, console },
    { filename: "service-worker.js" },
  );
  return { fetchListener: listeners.get("fetch"), cachedResponses };
}

async function requestExternalAudio(serviceWorker) {
  let responsePromise;
  const request = new Request(
    "https://maxm33.github.io/remote/audio/track.opus",
    {
      mode: "cors",
      headers: { range: "bytes=0-" },
    },
  );
  serviceWorker.fetchListener({
    request,
    respondWith(response) {
      responsePromise = response;
    },
  });
  return responsePromise;
}

test("retries a failed external audio response and caches only success", async () => {
  const responses = [
    new Response("temporarily unavailable", { status: 503 }),
    new Response("audio bytes", { status: 200 }),
  ];
  const fetchRequests = [];
  const serviceWorker = createServiceWorker(async (request) => {
    fetchRequests.push(request);
    return responses.shift();
  });

  const response = await requestExternalAudio(serviceWorker);

  assert.equal(fetchRequests.length, 2);
  assert.equal(fetchRequests[0].headers.has("range"), false);
  assert.equal(response.status, 200);
  assert.deepEqual(serviceWorker.cachedResponses, [
    {
      url: "https://maxm33.github.io/remote/audio/track.opus",
      status: 200,
      body: "audio bytes",
    },
  ]);
});

test("does not cache external audio after both attempts fail", async () => {
  let attempts = 0;
  const serviceWorker = createServiceWorker(async () => {
    attempts += 1;
    return new Response("temporarily unavailable", { status: 503 });
  });

  const response = await requestExternalAudio(serviceWorker);

  assert.equal(attempts, 2);
  assert.equal(response.status, 503);
  assert.deepEqual(serviceWorker.cachedResponses, []);
});

test("retries an external audio network error", async () => {
  let attempts = 0;
  const serviceWorker = createServiceWorker(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("temporary network error");
    return new Response("audio bytes", { status: 200 });
  });

  const response = await requestExternalAudio(serviceWorker);

  assert.equal(attempts, 2);
  assert.equal(response.status, 200);
  assert.equal(serviceWorker.cachedResponses.length, 1);
});
