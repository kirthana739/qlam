import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import manifest from "../app/manifest";
import nextConfig from "../next.config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(WEB_DIR, "public");
const SW_PATH = path.join(PUBLIC_DIR, "sw.js");
const OFFLINE_PATH = path.join(PUBLIC_DIR, "offline.html");

interface MockRequestInit {
  url: string;
  method?: string;
  mode?: string;
  headers?: Record<string, string>;
}

interface MockResponse {
  status: number;
  type: string;
  headers: Headers;
  body: string;
  clone(): MockResponse;
}

function makeMockResponse(body: string, status = 200, type = "basic"): MockResponse {
  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8" });
  const resp: MockResponse = {
    status,
    type,
    headers,
    body,
    clone() {
      return makeMockResponse(body, status, type);
    },
  };
  return resp;
}

function createSwHarness(options?: {
  initialCaches?: Record<string, Record<string, MockResponse>>;
  fetchImpl?: (req: MockRequestInit) => Promise<MockResponse>;
}) {
  const swSource = fs.readFileSync(SW_PATH, "utf8");
  const cacheStore = new Map<string, Map<string, MockResponse>>();

  if (options?.initialCaches) {
    for (const [cacheName, entries] of Object.entries(options.initialCaches)) {
      cacheStore.set(cacheName, new Map(Object.entries(entries)));
    }
  }

  const putCalls: Array<{ cacheName: string; url: string }> = [];
  const addAllCalls: Array<{ cacheName: string; urls: string[] }> = [];
  const deletedCaches: string[] = [];

  const getOrCreateCache = (cacheName: string) => {
    let map = cacheStore.get(cacheName);
    if (!map) {
      map = new Map<string, MockResponse>();
      cacheStore.set(cacheName, map);
    }
    return {
      async match(req: string | { url: string }) {
        const key = typeof req === "string" ? req : new URL(req.url).pathname;
        return map.get(key) ?? map.get(typeof req === "string" ? req : req.url) ?? undefined;
      },
      async put(req: string | { url: string }, res: MockResponse) {
        const key = typeof req === "string" ? req : new URL(req.url).pathname;
        putCalls.push({ cacheName, url: key });
        map.set(key, res);
      },
      async addAll(urls: string[]) {
        addAllCalls.push({ cacheName, urls: [...urls] });
        for (const u of urls) {
          map.set(u, makeMockResponse(`cached:${u}`, 200));
        }
      },
    };
  };

  const caches = {
    async open(cacheName: string) {
      return getOrCreateCache(cacheName);
    },
    async keys() {
      return Array.from(cacheStore.keys());
    },
    async delete(cacheName: string) {
      deletedCaches.push(cacheName);
      return cacheStore.delete(cacheName);
    },
    async match(req: string | { url: string }) {
      const key = typeof req === "string" ? req : new URL(req.url).pathname;
      for (const map of cacheStore.values()) {
        const hit = map.get(key);
        if (hit) return hit;
      }
      return undefined;
    },
  };

  const listeners = new Map<string, Array<(event: unknown) => void>>();

  const fetchImpl =
    options?.fetchImpl ??
    (async (req: MockRequestInit) => makeMockResponse(`network:${req.url}`, 200));

  const selfObj = {
    location: { origin: "https://qlam.app" },
    addEventListener(type: string, cb: (event: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
    },
    skipWaiting: async () => {},
    clients: {
      claim: async () => {},
    },
  };

  const context = vm.createContext({
    self: selfObj,
    caches,
    URL,
    Headers,
    Response: class {
      body: string;
      status: number;
      headers: Headers;
      constructor(body = "", init?: { status?: number; headers?: Record<string, string> }) {
        this.body = body;
        this.status = init?.status ?? 200;
        this.headers = new Headers(init?.headers);
      }
    },
    fetch: (req: MockRequestInit) => fetchImpl(req),
  });

  vm.runInContext(swSource, context);

  async function dispatchLifecycle(type: "install" | "activate") {
    const promises: Promise<unknown>[] = [];
    for (const cb of listeners.get(type) ?? []) {
      cb({
        waitUntil(p: Promise<unknown>) {
          promises.push(p);
        },
      });
    }
    await Promise.all(promises);
  }

  async function dispatchFetch(reqInit: MockRequestInit) {
    const headers = new Headers(reqInit.headers);
    const request = {
      url: reqInit.url,
      method: (reqInit.method ?? "GET").toUpperCase(),
      mode: reqInit.mode ?? "cors",
      headers,
    };

    let intercepted = false;
    let responsePromise: Promise<MockResponse> | undefined;

    for (const cb of listeners.get("fetch") ?? []) {
      cb({
        request,
        respondWith(p: Promise<MockResponse> | MockResponse) {
          intercepted = true;
          responsePromise = Promise.resolve(p);
        },
      });
    }

    const response: MockResponse | null = responsePromise
      ? await (responsePromise as Promise<MockResponse>)
      : null;
    return { intercepted, response };
  }

  return {
    cacheStore,
    putCalls,
    addAllCalls,
    deletedCaches,
    dispatchLifecycle,
    dispatchFetch,
  };
}

describe("PWA manifest, icons, headers, and service worker", () => {
  test("manifest returns required Qlam fields and valid PNG icon files exist", () => {
    const data = manifest();

    assert.equal(data.id, "/");
    assert.equal(data.name, "Qlam");
    assert.equal(data.short_name, "Qlam");
    assert.equal(data.start_url, "/app");
    assert.equal(data.scope, "/");
    assert.equal(data.display, "standalone");
    assert.equal(data.orientation, "portrait");
    assert.equal(data.lang, "en");
    assert.equal(data.background_color, "#0A0A0A");
    assert.equal(data.theme_color, "#0A0A0A");

    const icons = data.icons ?? [];
    const icon192 = icons.find((i) => i.sizes === "192x192" && i.type === "image/png");
    const icon512 = icons.find(
      (i) => i.sizes === "512x512" && i.type === "image/png" && i.purpose === "any"
    );
    const iconMaskable = icons.find(
      (i) => i.sizes === "512x512" && i.type === "image/png" && i.purpose === "maskable"
    );

    assert.ok(icon192, "192x192 PNG icon is required");
    assert.ok(icon512, "512x512 PNG icon is required");
    assert.ok(iconMaskable, "512x512 maskable PNG icon is required");

    const expectedFiles = [
      "icons/icon-192.png",
      "icons/icon-512.png",
      "icons/icon-512-maskable.png",
      "icons/apple-touch-icon.png",
    ];

    for (const relPath of expectedFiles) {
      const fullPath = path.join(PUBLIC_DIR, relPath);
      assert.ok(fs.existsSync(fullPath), `${relPath} must exist`);
      const buf = fs.readFileSync(fullPath);
      assert.equal(buf.subarray(0, 4).toString("hex"), "89504e47", `${relPath} must be PNG`);
    }

    assert.ok(fs.existsSync(OFFLINE_PATH), "public/offline.html must exist");
    const offlineHtml = fs.readFileSync(OFFLINE_PATH, "utf8");
    assert.ok(offlineHtml.includes("You're offline"));
    assert.ok(offlineHtml.includes("Retry"));
  });

  test("next.config serves /sw.js with Cache-Control: no-cache", async () => {
    assert.equal(typeof nextConfig.headers, "function");
    const headerRules = await nextConfig.headers!();
    const swRule = headerRules.find((r) => r.source === "/sw.js");
    assert.ok(swRule, "/sw.js header rule must be defined");
    const cacheControl = swRule.headers.find(
      (h) => h.key.toLowerCase() === "cache-control"
    );
    assert.equal(cacheControl?.value, "no-cache");
  });

  test("sw.js precaches /offline.html and deletes old caches on activate", async () => {
    const harness = createSwHarness({
      initialCaches: {
        "qlam-static-v0": { "/old.js": makeMockResponse("old") },
      },
    });

    await harness.dispatchLifecycle("install");
    assert.ok(
      harness.addAllCalls.some((c) => c.urls.includes("/offline.html")),
      "install must precache /offline.html"
    );

    await harness.dispatchLifecycle("activate");
    assert.ok(
      harness.deletedCaches.includes("qlam-static-v0"),
      "activate must delete old caches"
    );
    assert.equal(harness.cacheStore.has("qlam-static-v0"), false);
  });

  test("sw.js never intercepts non-GET requests", async () => {
    const harness = createSwHarness();
    await harness.dispatchLifecycle("install");

    for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
      const res = await harness.dispatchFetch({
        url: "https://qlam.app/_next/static/chunks/main.js",
        method,
      });
      assert.equal(res.intercepted, false, `${method} must pass through untouched`);
    }
    assert.equal(harness.putCalls.length, 0);
  });

  test("sw.js never caches /api/*, cross-origin Supabase/storage, or Authorization requests", async () => {
    const harness = createSwHarness();
    await harness.dispatchLifecycle("install");

    const blockedRequests: MockRequestInit[] = [
      { url: "https://qlam.app/api/apply" },
      { url: "https://qlam.app/api/applications/assets?applicationId=123" },
      { url: "https://qlam.app/auth/callback" },
      { url: "https://xyz.supabase.co/storage/v1/object/sign/resumes/a.pdf?token=abc" },
      {
        url: "https://qlam.app/_next/static/chunks/app.js",
        headers: { Authorization: "Bearer secret-token" },
      },
      { url: "https://qlam.app/_next/data/build-1/app/jobs.json" },
    ];

    for (const req of blockedRequests) {
      const res = await harness.dispatchFetch(req);
      assert.equal(
        res.intercepted,
        false,
        `Request ${req.url} should not be intercepted/cached`
      );
    }

    assert.equal(harness.putCalls.length, 0);
  });

  test("sw.js navigating to /app/* never writes to any cache and falls back to /offline.html offline", async () => {
    let shouldFail = false;
    const harness = createSwHarness({
      fetchImpl: async (req) => {
        if (shouldFail) {
          throw new Error("Network error");
        }
        return makeMockResponse(`<html>Auth page ${req.url}</html>`, 200);
      },
    });
    await harness.dispatchLifecycle("install");

    // Online navigation to /app/jobs must use network and never write to cache
    const onlineNav = await harness.dispatchFetch({
      url: "https://qlam.app/app/jobs",
      mode: "navigate",
    });
    assert.equal(onlineNav.intercepted, true);
    assert.ok(onlineNav.response?.body.includes("Auth page https://qlam.app/app/jobs"));
    assert.equal(harness.putCalls.length, 0, "Navigation HTML must never be cached");

    // Offline navigation must serve cached /offline.html
    shouldFail = true;
    const offlineNav = await harness.dispatchFetch({
      url: "https://qlam.app/app/applications",
      mode: "navigate",
    });
    assert.equal(offlineNav.intercepted, true);
    assert.equal(offlineNav.response?.body, "cached:/offline.html");
    assert.equal(harness.putCalls.length, 0);
  });

  test("sw.js caches only static assets under /_next/static and /icons", async () => {
    const harness = createSwHarness();
    await harness.dispatchLifecycle("install");

    const staticAsset = await harness.dispatchFetch({
      url: "https://qlam.app/_next/static/chunks/app.js",
    });
    assert.equal(staticAsset.intercepted, true);
    assert.equal(harness.putCalls.length, 1);
    assert.equal(harness.putCalls[0]?.url, "/_next/static/chunks/app.js");

    const iconAsset = await harness.dispatchFetch({
      url: "https://qlam.app/icons/icon-192.png",
    });
    assert.equal(iconAsset.intercepted, true);
    assert.equal(harness.putCalls.length, 2);
    assert.equal(harness.putCalls[1]?.url, "/icons/icon-192.png");
  });
});
