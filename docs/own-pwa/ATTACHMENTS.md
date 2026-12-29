# Lava Own v0.5 — вложение видео/фото из галереи в заметку (решение Андрея 29.12.2026)

Андрей: «ну добавь видео из галереи телефона в заметку, пройди сценарий как нажимал бы я».
Нужно: (1) научить Lava Own сохранять видео/фото из системного выбора файлов в заметку,
(2) выложить, обновить PWA на телефоне, (3) самой пройти сценарий на телефоне как
пользователь (тапы по кнопкам, системный пикер галереи, выбор видео) и показать.

## Ядро (src/own-core) — зона core-eng

Сейчас `Note.attachments` уже вычисляется из тела (`attachments/...`), но бинарных
данных нет. Добавить минимальное хранилище вложений в IndexedDB (без base64 в заметке!):

- `CoreStorage` (model.ts): добавить **опциональные** методы
  `loadAttachment?(path: string): Promise<Blob | undefined>`,
  `saveAttachment?(path: string, blob: Blob): Promise<void>`,
  `deleteAttachment?(path: string): Promise<void>`,
  `listAttachments?(): Promise<string[]>` (старые реализации не ломаются).
- `IndexedDbStorage` (indexedDbStorage.ts): БД `lava-own-core` поднять до **version 2**;
  `onupgradeneeded` создаёт `vault` (если нет) и новый store **`attachments`** (ключ —
  путь, значение — Blob; без keyPath или с keyPath — на твой вкус). Существующая БД v1
  на телефоне должна обновиться без потери vault. Реализовать 4 метода.
  `listAttachments()` → все ключи. Blob кладём как есть (Chrome/IDB умеет), не читать
  в память при старте — только по запросу.
- `MemoryStorage`: реализовать те же методы на Map (для unit-тестов; Node 26 имеет Blob).
- `LavaCore` (core.ts):
  - `async addAttachment(fileName: string, blob: Blob): Promise<AttachmentRef>` —
    санитизировать имя: только basename (без `/ \`), убрать управляющие символы,
    заменить недопустимые `:*?"<>|` на `-`, обрезать до разумной длины (напр. 120),
    сохранить расширение. Если имя пустое → `attachment` (+ расширение по mime, если
    можно). Итоговый путь `attachments/<name>`; при коллизии с уже существующим
    вложением — `имя-2.ext`, `-3`… (проверять `listAttachments`). Сохранить blob
    через storage.saveAttachment; вернуть `AttachmentRef { path, kind, mime: blob.type, size: blob.size }`,
    kind — image/video/audio/file по расширению (или mime). Сохранение заметки не делать —
    это сделает UI (добавит `![[attachments/...]]` в body и вызовет update).
  - `async getAttachment(path: string): Promise<Blob | undefined>` — по нормализованному
    пути (`attachments/...`), через storage.loadAttachment.
  - `async deleteAttachment(path: string): Promise<void>` — через storage.deleteAttachment (если есть).
  - Если storage не поддерживает методы — понятная ошибка.
  - Существующие методы/события/формат снапшота не менять (version снапшота 1).
  - Опционально (если дёшево): при `remove(note)`/`update(note)` не удалять вложения
    (очистка-сирота — не в этом спринте; опиши как ограничение).
- Тесты: `addAttachment` (путь, kind, mime/size; санитизация имени; коллизия -2/-3;
  пустое имя), `getAttachment` (roundtrip Blob через MemoryStorage), `deleteAttachment`,
  stable; прежние 38 тестов зелёные. (IDB-версию тестировать не обязательно, но
  убедись, что код компилируется strict; если есть fake-indexeddb в node_modules —
  можно добавить тест v1→v2, но в clean repo этой зависимости нет — не тащи её.)

## Уточнение Андрея (13:12): плашки от «+» как в Obsidian

«я жму на главной + выходят плашки как в обсидиан: заметка / фото / видео / файл».
Значит `#new` (FAB «+») открывает стек плашек **«Заметка», «Фото», «Видео», «Файл»**
(светлая тема, всплывают над FAB, закрываются тапом вне/повторным +):
- «Заметка» → как раньше: новая заметка, редактор;
- «Фото» (accept image/*), «Видео» (accept video/*), «Файл» (accept */*) → системный
  пикер → выбранный файл прикрепляется к **текущей открытой заметке** (append
  `![[attachments/…]]`, core.update, превью); если активной заметки нет/пусто —
  сначала создать новую заметку и вложить туда. Не создавать каждый раз новую заметку.
- Кнопку `#attach` в редакторе можно оставить (тот же выбор вложения).

## UI (own-pwa) — зона ui-eng

- В шапке редактора (экран с #title/#body/#status/#save/#more/#menu) добавить кнопку
  **`#attach`** с иконкой скрепки/плюс-картинки (свой inline SVG в icons.ts),
  aria-label напр. «Добавить вложение», рядом с #save/#more. Скрытый
  `<input type="file" id="attach-input" accept="video/*,image/*">`. Тап #attach →
  input.click(). После выбора файла:
  - `const ref = await core.addAttachment(file.name, file)`;
  - дописать в `#body` (textarea) с новой строки `![[ref.path]]` (если нужно — с
    пустой строкой до/после), обновить значение и запустить автосохранение/сохранение
    (status «Сохранено…»), показывая ошибку, если не вышло; input.value = '' чтобы
    можно было выбрать тот же файл снова;
  - после сохранения в редакторе показать превью вложений (см. ниже) — чтобы Андрей
    сразу видел, что видео добавилось (карточка видео/плеер под текстом или в области
    `.editor-embeds`). Не переключать принудительно режим, но можно оставить редактор.
- **Рендер embeds**: `![[attachments/name.mp4]]` (и `![[...|алиас]]`) — это вложение,
  НЕ wikilink. В `markdown-view.ts` заменить такие вхождения на безопасный
  placeholder вида `<div class="embed" data-embed="attachments/name.mp4"></div>`
  (путь экранировать!). `[[...]]` без `!` остаются кликабельными вики-ссылками как раньше.
- **Гидратация**: функция `hydrateEmbeds(container)` — для каждого `[data-embed]`:
  `const blob = await core.getAttachment(path)`; если video/* → `<video class="embed-media" controls playsinline preload="metadata" src=blobURL>`; если image/* → `<img class="embed-media" alt=...>`; audio → `<audio controls>`; нет blob → `<div class="embed-missing">Вложение не найдено</div>`; прочее → ссылка/подпись. Object URL создавать через URL.createObjectURL(blob) и освобождать старые при перерисовке/уходе. Вызывать в чтении после рендера `.reader` и в редакторе для превью. Никаких внешних URL/сети; видео играет локально из IndexedDB (в т.ч. офлайн).
- CSS: светлая тема, видео на всю ширину колонки, скругление ~12–16px, без гигантских полей; карточка/плеер в стиле Obsidian. Иконка #attach и превью — в общей стилистике v0.4.
- Бюджет: JS ≤ 25 КБ gzip, CSS ≤ 8 КБ gzip (сейчас 13,42 / 3,02); сборка только `npm run own:build`. Без новых зависимостей. Чужие зоны (src/own-core, scripts, tests, package.json) не трогать.
- Проверить: `npm run own:build`, `npm run own:budget`; свой Playwright-смоук: в редакторе нажать #attach и подсунуть файл через `setInputFiles` (сгенерируй маленький валидный mp4 или используй тестовый файл; для чтения достаточно blob type video/mp4 — плеер покажет элемент) → `![[attachments/...]]` в теле, `note.attachments` содержит video, после reload/чтения в `.reader` есть `video.embed-media[controls]` с blob: src; картинка — img; файл с тем же именем дважды → суффикс; категория «Видео» показывает заметку; старые сценарии не сломаны.

## DoD

unit-тесты зелёные; сборка/бюджет ok; скриншоты новых экранов; отчёт с новыми id/классами и размерами; затем QA и живой прогон на телефоне оркестратором.

## Проверка на реальном телефоне (29.12, v0.5.1)

Телефон 25797b587d7a (Redmi 23053RN02Y, Android 15, Chrome 131, WebAPK). Сценарий: тап FAB «+» через ADB → плашки «Заметка / Фото / Видео / Файл» → «Видео» → системный выбор. Обнаружено: чистый `accept="video/*"` (или `image/*`) открывает Google Photo Picker, но выбор любого элемента возвращает в input `cancel` (change не приходит) — проверено логом на #new-input в WebAPK и Chrome-вкладке, для видео и фото. Обход: accept с добавкой не-медиа типа (`video/*,application/octet-stream`, `image/*,application/octet-stream`, у #attach — `video/*,image/*,application/octet-stream`). Тогда Chrome открывает chooser HyperOS («Камера / Камера / Фото и видео»): первый раз просит разрешение камеры («При использовании приложения»), затем «Фото и видео» → DocumentsUI «Недавние» с фильтрами Изображения/Аудио/Видео → «Видео» → выбор файла → change срабатывает.

Живой прогон: «Заметка 29.12, 13:02» (открытая заметка) → «+» → «Видео» → разрешение камеры → chooser → «Фото и видео» → фильтр «Видео» → tuff-settings.mp4 (3,36 МБ) → вложение добавлено; в заметке два видео: tuff-demo.mp4 (0:26.12) и tuff-settings.mp4 (0:17.58), blob:URL, readyState 4; тап Play — воспроизведение пошло (currentTime 5.5 c, paused=false). Скриншоты: phone-shots/v05-20-phone-chips.png … v05-25-playing.png.