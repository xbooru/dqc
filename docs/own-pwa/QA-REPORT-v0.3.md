# Lava Own v0.3 — e2e smoke

- Запуск: 2026-12-29T09:35:19.169Z
- Длительность: 8.98 с
- Сборка: C:\Users\Chuwi\Downloads\dqc\lava-own\own-pwa-dist
- Итог: PASS 55 / FAIL 0; сценариев PASS 9/9
- Скриншоты: screens/read.png, screens/editor.png, screens/more.png, screens/drawer.png, screens/search.png, screens/desktop-read.png

## 01 · Первая загрузка — PASS (0.84 с)

- PASS старт сразу в чтении: #app .reader, без #body, заголовок и текст welcome — h1="Добро пожаловать"
- PASS компоновка v0.3: сверху #menu/#more, снизу .dock, счётчик «1» не кнопка, фиолетовый #new — menu,more / dock + SPAN 1 / #new rgb(152,115,247)
- PASS светлая тема: фон body rgb(255, 255, 255) — rgb(255, 255, 255)
- PASS SVG-иконки .ic на месте и видимы — 4 кнопки с .ic, всего svg.ic=4
- PASS 390px: нет горизонтального скролла — scrollWidth=390 ≤ 390
- PASS manifest.webmanifest → HTTP 200 — 200 · GET /manifest.webmanifest
- PASS скриншот read.png — screens/read.png
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 02 · Создание, автосохранение, reload — PASS (0.90 с)

- PASS #new → редактор: #title, #body, #status, #save; в шапке #menu/#save/#more — title/body/status/save, шапка menu,save,more
- PASS ввод уникальных title/body (zephyr8ig0ht) → статус «Сохранено» (IndexedDB) — «Сохранено локально» · zephyr8ig0ht
- PASS скриншот editor.png — screens/editor.png
- PASS online reload → снова чтение; заголовок и текст из IndexedDB на месте — reload → .reader: H1 и текст совпали
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 03 · Ещё: режим, правка, удаление — PASS (1.58 с)

- PASS подготовка: welcome + две новые заметки через UI; перейти в чтение B — alf-8ig0ht, bet-8ig0ht
- PASS #more → #more-menu: 3 .menu-row; #mode «Редактировать»; #delete.danger — Редактировать · Найти · Удалить файл (.danger)
- PASS скриншот more.png — screens/more.png
- PASS #more → #mode открывает редактор; там #mode = «Чтение»; Escape закрывает меню — редактор B открыт; label «Чтение»; Escape закрывает «Ещё»
- PASS правка текста → #more → #mode (сохраняет) → чтение с обновлённым текстом — сохранено при переключении (до клика: Сохраняю…)
- PASS #delete → confirm cancel: B и её текст остаются, переживают reload — cancel: B осталась и пережила reload
- PASS #delete → confirm accept: B исчезает (в т.ч. после reload), открывается свежайшая A — B удалена (и после reload); открыта A; осталось 2
- PASS удалить A, затем welcome → .empty-vault с #new, счётчик 0 — A → welcome → .empty-vault + #new (0 вкладок)
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 04 · Drawer: список, категории, закрытие — PASS (1.09 с)

- PASS подготовка: вторая заметка и #menu → #drawer.drawer.on + #scrim, .drawer-title = Lava — .drawer.drawer.on + #scrim, заголовок Lava
- PASS #drawer-list .note[data-path]: 2 заметки, ровно одна активная .on с aria-current — список-8ig0ht | Добро пожаловать
- PASS скриншот drawer.png — screens/drawer.png
- PASS #kind-toggle → .kind-menu из 4 .kind; Аудио → .drawer-empty; назад в Заметки → 2 заметки — notes/audio/images/videos → Аудио пусто → Заметки снова 2
- PASS выбор заметки в #drawer-list → чтение выбранной, drawer закрыт, .on переехал — открыта выбранная; активная .on обновилась
- PASS drawer закрывается Escape (без #drawer и #scrim) — Escape → закрыт
- PASS drawer закрывается кликом по видимой части #scrim — клик по #scrim правее drawer → закрыт
- PASS #drawer-search → #search-screen (drawer закрыт); #search-close → чтение — #drawer-search → #search-screen → #search-close → .reader
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 05 · Поиск: посимвольный ввод, clear, входы — PASS (1.35 с)

- PASS подготовка: заметка с уникальным словом; #search-open → #search-screen, поле пустое, 2 результата — поле пустое, 2 заметки, #search-clear скрыт
- PASS pressSequentially: посимвольный ввод сохраняет все символы; фильтр → ровно 1 результат — 12 символов → 1 результат «zephyr8ig0ht»
- PASS скриншот search.png — screens/search.png
- PASS #search-clear очищает поле и фильтр: снова 2 результата, #search-clear скрыт — clear: поле пустое → 2 заметки, кнопка скрыта
- PASS клик по .search-result → заметка открывается в чтении, #search-screen закрыт — поиск → чтение найденной заметки
- PASS нет совпадений → #search-empty; #search-close закрывает и возвращает чтение — #search-empty; #search-close → .reader на месте
- PASS #more → #more-search открывает #search-screen; Escape закрывает — #more-search → поиск → Escape → чтение
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 06 · Markdown и wikilink — PASS (0.69 с)

- PASS подготовка: две заметки — цель и источник с H1/bold/списком/[[wikilink]]; переход в чтение — цель и источник сохранены; включено чтение
- PASS Markdown в .reader: H1, <strong>, список <ul><li> — H1 + <strong> + 2×<li>
- PASS .wikilink — активная <button> на существующую заметку; клик открывает цель — клик [[Цель-8ig0ht]] → цель открыта в чтении
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 07 · Service worker и офлайн — PASS (0.47 с)

- PASS SW: дождаться controller; в Cache Storage есть оболочка, manifest, JS и CSS — controller=sw.js · lava-own-b6a39a6851cc · 7 URL
- PASS создать заметку и сохранить; online reload под SW → она читается, controller на месте — online reload: SW контролирует, заметка из IndexedDB читается
- PASS setOffline(true) + reload → оболочка из кэша, созданная заметка читается, onLine=false — onLine=false, controller есть, H1 и текст на месте
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 08 · Desktop: чтение — PASS (0.28 с)

- PASS desktop 1440×900: старт в чтении, .reader и h1 «Добро пожаловать», без #body — h1 «Добро пожаловать»
- PASS desktop: белый фон, .ic, #app ≤ 760px, нет горизонтального скролла — bg=white, #app=760px, scrollWidth=1440≤1440, svg.ic=4
- PASS скриншот desktop-read.png — screens/desktop-read.png
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 09 · Desktop: создание, «Ещё», поиск — PASS (1.02 с)

- PASS desktop: #new → ввод → «Сохранено» → online reload читает заметку — desk-8ig0ht
- PASS desktop: #more-scrim закрывает «Ещё»; #more → #mode открывает редактор — #more-scrim → закрыто; #mode → редактор
- PASS desktop: #more → #more-search → ввод → 1 результат → чтение — 1 результат → чтение
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0
