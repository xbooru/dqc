# Lava Own — тонкая Lava

Новая, лёгкая Lava: локальный заметочник-PWA на собственном TypeScript-ядре.
Без React, CodeMirror, UI-библиотек и бэкенда. Выросла из прототипа `own-pwa`
ветки `rewrite/own-core` (решение Андрея от 29.12.2026); старая Lava на форке
open-obsidian осталась legacy.

**Живая версия:** <https://xbooru.github.io/dqc/>

## Цифры

| | Lava Own | Старая Lava |
|---|---|---|
| JS первого экрана (gzip) | **14,31 КБ** + SW 1,86 КБ = **16,17 КБ** | 316,9 КБ |
| CSS (gzip) | **3,40 КБ** | 14,3 КБ |
| Исходники | ~3,1 тыс. строк (ядро + оболочка + тесты) | ~14 тыс. строк |

Сборка 29.12.2026 (v0.5): JS `46 287 Б` raw (`14 655 Б` gzip) + `sw.js` (`1 905 Б` gzip);
CSS `14 052 Б` raw (`3 486 Б` gzip). Бюджет жёсткий: **JS ≤ 25 КБ gzip,
CSS ≤ 8 КБ gzip** — проверяется на каждой сборке.

## Что умеет (v0.5)

- **Светлая оболочка в духе Obsidian Mobile 1.16.2** (clean-room: свои inline-SVG иконки, без ассетов, шрифтов и логотипа Obsidian): старт сразу в заметке в режиме чтения, сверху иконки «файлы» и «Ещё», снизу плавающая капсула со счётчиком вкладки и поиском, фиолетовая FAB «+».
- **Плашки от «+» как в Obsidian:** «Заметка», «Фото», «Видео», «Файл». «Заметка» создаёт новую заметку; «Фото»/«Видео»/«Файл» открывают системный пикер и вкладывают выбранный файл в текущую открытую заметку (фото и видео играют локально; прочие файлы — карточка-ссылка).
- **Вложения:** `![[attachments/имя]]` в Markdown; бинарные данные (Blob) лежат в IndexedDB (`lava-own-core`, store `attachments`, БД v2), а не base64 в заметке; в редакторе — превью вложений и кнопка-скрепка `#attach`; видео `controls/playsinline`, картинки, аудио; работают офлайн и после reload.
- **Файловый менеджер:** дерево папок и заметок в левой панели (сворачивание/разворачивание, вложенность, пустые папки); создание папок и заметок в корне и внутри папок; переименование и перемещение заметок и папок; удаление папок (с подтверждением содержимого); состояние хранится в IndexedDB и переживает reload.
- Меню «Ещё» текущей заметки: переключение чтение ↔ редактирование, переименовать, переместить, поиск, удаление файла (красным).
- Поиск-оверлей: поле ввода без потери символов, выдача по заметкам, открытие по клику.
- Светлый редактор: заголовок и текст на белом, автосохранение (450 мс), сохранение перед переходами. Категории «Аудио/Изображения/Видео» в панели фильтруют заметки с такими вложениями.
- Безопасный рендер Markdown (заголовки, абзацы, жирный, курсив, код, блоки кода, списки, ссылки http(s)) и кликабельные вики-ссылки `[[Имя]]`, `[[Имя|алиас]]`, `[[Имя#раздел]]`.
- Локальное хранилище IndexedDB (`lava-own-core`); PWA: manifest, service worker с precache всех ассетов и cache-first, офлайн-перезагрузка.
- API ядра: `allFolders()`, `createFolder()`, `moveFolder()`, `removeFolder()`, `move()`, `resolveLink()`, `incomingLinks()`, `addAttachment()`, `getAttachment()`, `deleteAttachment()`.

Чего пока нет: плагинов, синхронизации, графа, тёмной темы, экспорта/импорта,
редактирования Markdown в режиме live preview, очистки осиротевших вложений.
Ссылки при переименовании/перемещении не переписываются автоматически.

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

`tests/own-pwa/smoke.mjs` (v0.4, ~22 с, 15 сценариев / 90 проверок на 390×844 и 1440×900,
включая файловый менеджер; актуальный отчёт — [docs/own-pwa/QA-REPORT-v0.4.md](docs/own-pwa/QA-REPORT-v0.4.md),
скриншоты — `tests/own-pwa/screens/`) и `scripts/own-offline-check.mjs` используют внешний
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

Подробнее: [docs/own-pwa/SPEC.md](docs/own-pwa/SPEC.md), [docs/own-pwa/OBSIDIAN-LOOK.md](docs/own-pwa/OBSIDIAN-LOOK.md), [docs/own-pwa/FILE-MANAGER.md](docs/own-pwa/FILE-MANAGER.md), [docs/own-pwa/ATTACHMENTS.md](docs/own-pwa/ATTACHMENTS.md).
