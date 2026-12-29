// Lava Own: dev-заглушка. Этот файл отдаёт только vite dev (HMR не должен кэшироваться).
// Боевой service worker генерируется из scripts/own-sw-template.mjs командой `npm run own:build`
// в own-pwa-dist/sw.js и перезаписывает эту заглушку в сборке.
'use strict';

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Подчищаем кэши предыдущего dev-запуска (боевые имена начинаются с lava-own-).
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('lava-own-')).map((key) => caches.delete(key)));
    // Снимаем регистрацию: в dev service worker не должен перехватывать запросы и HMR.
    await self.registration.unregister();
  })());
});
