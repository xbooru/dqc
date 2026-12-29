# Lava Own — тонкая Lava

Новая, лёгкая Lava: локальный заметочник-PWA на собственном TypeScript-ядре.
Без React, CodeMirror, UI-библиотек и бэкенда. Выросла из прототипа `own-pwa`
ветки `rewrite/own-core` (решение Андрея от 29.12.2026); старая Lava на форке
open-obsidian осталась legacy.

**Живая версия:** <https://xbooru.github.io/dqc/>

## Цифры

| | Lava Own | Старая Lava |
|---|---|---|
| JS первого экрана (gzip) | **7,05 КБ** + SW 1,86 КБ = **8,91 КБ** | 316,9 КБ |
| CSS (gzip) | **2,03 КБ** | 14,3 КБ |
| Исходники | ~2,5 тыс. строк (ядро + оболочка) | ~14 тыс. строк |

Сборка 29.12.2026: JS `19 934 Б` raw (`7 221 Б` gzip) + `sw.js` (`1 905 Б` gzip);
CSS `6 819 Б` raw (`2 075 Б` gzip). Бюджет жёсткий: **JS ≤ 25 КБ gzip,
CSS ≤ 8 КБ gzip** — проверяется на каждой сборке.

## Что умеет (v0.2)

- заметки в локальном хранилище IndexedDB (снапшот хранилища `lava-own-core`), черновик приветственной заметки;
- список, категории «Заметки / Аудио / Изображения / Видео», полнотекстовый поиск;
- создать / редактировать / удалить, автосохранение (450 мс);
- **режим чтения** (открывается по умолчанию у существующей заметки) и переключение чтение ↔ редактирование;
- безопасный рендер Markdown: заголовки, абзацы, жирный, курсив, код, блоки кода, списки, ссылки http(s);
- кликабельные вики-ссылки `[[Имя]]`, `[[Имя|алиас]]`, `[[Имя#раздел]]` — открывают существующую заметку;
- PWA: manifest, иконки, service worker с precache всех ассетов и cache-first; офлайн-перезагрузка работает;
- API ядра (пока без UI): `allFolders()`, `move()`, `resolveLink()`, `incomingLinks()`.

Чего пока нет: папок в интерфейсе, вложений (фото/видео) в заметках, плагинов,
синхронизации, графа, тем оформления, экспорта/импорта, редактирования Markdown
в режиме live preview.

## Структура

```
own-pwa/            оболочка: main.ts, markdown-view.ts, theme.css, index.html, public/
src/own-core/       чистое TS-ядро без DOM: модель, frontmatter/теги/вики-ссылки,
                    поиск, LavaCore, адаптеры IndexedDB и памяти, unit-тесты
scripts/own-*.mjs   сборка, SW-шаблон, бюджет веса, офлайн-смоук
tests/own-pwa/      Playwright e2e (smoke.mjs) + скриншоты
docs/own-pwa/       ТЗ и правила спринта
```

## Запуск

```bash
npm install
npm run dev          # Vite dev (own-pwa)
npm test             # unit-тесты ядра (vitest)
npm run own:build    # сборка own-pwa-dist + генерация sw.js + проверка бюджета
npm run own:budget   # только таблица веса и проверка лимитов
npm run test:e2e     # Playwright smoke (нужен playwright-core + Chrome, см. ниже)
```

Собирать **только** `npm run own:build`: голый `vite build` кладёт в `own-pwa-dist/sw.js`
dev-заглушку вместо боевого service worker.

### e2e

`tests/own-pwa/smoke.mjs` и `scripts/own-offline-check.mjs` используют внешний
`playwright-core` и установленный Chrome. По умолчанию взят путь с машины, где
делалась Lava; переопределяется переменными `OWN_PLAYWRIGHT` / `OWN_CHROME`
(в `own-offline-check.mjs` — `PLAYWRIGHT_CORE` / `CHROME_PATH`).

## Деплой

GitHub Pages отдаёт ветку `gh-pages` (содержимое `own-pwa-dist`: `index.html`,
`assets/`, `sw.js`, `manifest.webmanifest`, иконки). После `npm run own:build`
опубликуйте новый `own-pwa-dist` в `gh-pages`. Основная ветка `main` — исходники.

## Правила

- только TypeScript + HTML + CSS; новые зависимости — только через владельца (Андрей);
- ядро минимальное, всё остальное — плагины/лениво;
- не ломать существующие id/классы, на которые опираются e2e (`#new`, `#menu`, `#back`,
  `#delete`, `#save`, `#title`, `#body`, `#status`, `#search`, `.note`, `.kind`, `.drawer`, `.list`);
- бюджет веса не поднимать; feature, которая не влезает, — повод обсудить, а не тихо расширить лимит.

Подробнее: [docs/own-pwa/SPEC.md](docs/own-pwa/SPEC.md).
