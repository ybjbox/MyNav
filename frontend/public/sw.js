/* MyNav Service Worker：App Shell 离线秒开 + 局域网书签离线兜底 + Web Push 原生推送 + Badging 角标 */
const SHELL_CACHE = "mynav-shell-v1";
const API_CACHE = "mynav-api-v1";
const PRECACHE_URLS = ["/", "/manifest.json", "/favicon.svg", "/apple-touch-icon.png"];
const STATIC_PATHS = new Set(["/manifest.json", "/favicon.svg", "/apple-touch-icon.png"]);
const CACHEABLE_API_PATHS = new Set(["/api/config", "/api/icons"]);

function networkWithTimeout(req, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("network-timeout")), timeoutMs);
    fetch(req).then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url))))
      .finally(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  const keep = new Set([SHELL_CACHE, API_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_API_CACHE") {
    event.waitUntil(caches.delete(API_CACHE));
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js") return;

  // 1. Vite 构建带内容哈希的静态资源：Cache-First
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res && res.ok) {
          cache.put(req, res.clone()).catch(() => {});
        }
        return res;
      }),
    );
    return;
  }

  // 2. 图标与清单：Stale-While-Revalidate
  if (STATIC_PATHS.has(url.pathname)) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(url.pathname);
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              cache.put(url.pathname, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => null);
        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        const live = await networkPromise;
        return live || Response.error();
      }),
    );
    return;
  }

  // 3. 页面导航请求：网络优先（2.5s 超时回退缓存的 App Shell，断外网仍可秒开）
  if (req.mode === "navigate") {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match("/");
        const netReq = fetch(req).then((res) => {
          if (res && res.ok) {
            cache.put("/", res.clone()).catch(() => {});
          }
          return res;
        });
        if (!cached) {
          return netReq;
        }
        event.waitUntil(netReq.catch(() => {}));
        try {
          const res = await networkWithTimeout(req, 2500);
          if (res && res.ok) {
            cache.put("/", res.clone()).catch(() => {});
          }
          return res;
        } catch {
          return cached;
        }
      }),
    );
    return;
  }

  // 4. 仅缓存导航配置与图标库，确保外网中断时仍可查看书签并访问内网服务
  if (CACHEABLE_API_PATHS.has(url.pathname)) {
    event.respondWith(
      caches.open(API_CACHE).then(async (cache) => {
        const cached = await cache.match(url.pathname);
        const updateCache = (res) => {
          if (res && res.ok) {
            cache.put(url.pathname, res.clone()).catch(() => {});
          }
          return res;
        };
        if (!cached) {
          return fetch(req).then(updateCache);
        }
        try {
          const res = await networkWithTimeout(req, 3000);
          return updateCache(res);
        } catch {
          return cached;
        }
      }),
    );
    return;
  }

  // 5. 其他 /api/*（如 /api/session、/api/login、/api/latest、/api/push/*、/api/ai/*）永不缓存，直接走网络
});

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let payload = { title: "MyNav 通知", body: "", tag: "mynav", url: "/" };
      if (event.data) {
        try {
          const parsed = event.data.json();
          if (parsed && typeof parsed === "object") {
            payload = { ...payload, ...parsed };
          }
        } catch {
          try {
            payload.body = event.data.text();
          } catch {
            // ignore
          }
        }
      }

      const title = payload.title || "MyNav 通知";
      const tag = payload.tag || undefined;
      await self.registration.showNotification(title, {
        body: payload.body || "",
        icon: "/apple-touch-icon.png",
        badge: "/favicon.svg",
        tag,
        renotify: Boolean(tag),
        data: { url: payload.url || "/" },
      });

      if (typeof payload.badge === "number" && self.navigator) {
        try {
          if (payload.badge > 0 && typeof self.navigator.setAppBadge === "function") {
            await self.navigator.setAppBadge(Math.min(99, Math.floor(payload.badge)));
          } else if (payload.badge <= 0 && typeof self.navigator.clearAppBadge === "function") {
            await self.navigator.clearAppBadge();
          }
        } catch {
          // 忽略部分平台不支持 Badging API 的异常
        }
      }
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || "/";
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          await client.focus();
          try {
            const cur = new URL(client.url);
            const target = new URL(targetUrl);
            if ((cur.pathname !== target.pathname || cur.hash !== target.hash) && "navigate" in client) {
              await client.navigate(targetUrl);
            }
          } catch {
            // ignore
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
