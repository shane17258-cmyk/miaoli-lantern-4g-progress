/* 苗栗燈會｜基地台部署監控 PWA Service Worker
 *
 * 策略：
 *   - 安裝時預先快取 App 殼層與 vendor 檔案
 *   - 線上優先（network-first），離線時退回快取
 *   - 只處理同源請求；Supabase API、Storage、地圖圖磚維持直接連網
 */
'use strict';

const CACHE_VERSION = 'miaoli-lantern-v1';
const SCOPE = self.registration.scope;
const APP_SHELL = [
  './',
  './index.html',
  './site.css',
  './site.js',
  './db.js',
  './pwa.js',
  './data.js',
  './supabase-config.js',
  './site.xlsx',
  './manifest.webmanifest',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './vendor/xlsx/xlsx.full.min.js',
  './vendor/supabase/supabase.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
].map((url) => new URL(url, SCOPE).href);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    await Promise.allSettled(APP_SHELL.map(async (url) => {
      try {
        const response = await fetch(new Request(url, { cache: 'reload' }));
        if (response && response.ok) {
          await cache.put(new Request(url), response);
        }
      } catch (err) {
        /* 單一檔案失敗不影響其他快取 */
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

function canonicalUrl(request) {
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (url.pathname.endsWith('/site.xlsx') || url.pathname.endsWith('/data.js')) {
    url.search = '';
  }
  return url.href;
}

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(CACHE_VERSION);
  const key = canonicalUrl(request) || request;
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      try {
        await cache.put(key, response.clone());
      } catch (err) {
        /* 快取寫入失敗不影響回傳 */
      }
    }
    return response;
  } catch (err) {
    const cached = await cache.match(key, { ignoreSearch: true });
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl, { ignoreSearch: true });
      if (fallback) return fallback;
    }
    return new Response('離線中，且沒有可用的快取資料。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, new URL('index.html', SCOPE).href));
    return;
  }

  event.respondWith(networkFirst(request));
});
