# Lava Own v0.4 — e2e smoke

- Запуск: 2026-12-29T09:50:09.880Z
- Длительность: 21.90 с
- Сборка: C:\Users\Chuwi\Downloads\dqc\lava-own\own-pwa-dist
- Итог: PASS 90 / FAIL 0; сценариев PASS 15/15
- Скриншоты: screens/read.png, screens/editor.png, screens/more.png, screens/drawer.png, screens/search.png, screens/desktop-read.png, screens/drawer-menu.png, screens/folder-menu.png, screens/tree.png

## 01 · Первая загрузка — PASS (1.26 с)

- PASS старт сразу в чтении: #app .reader, без #body, заголовок и текст welcome — h1="Добро пожаловать"
- PASS компоновка v0.3: сверху #menu/#more, снизу .dock, счётчик «1» не кнопка, фиолетовый #new — menu,more / dock + SPAN 1 / #new rgb(152,115,247)
- PASS светлая тема: фон body rgb(255, 255, 255) — rgb(255, 255, 255)
- PASS SVG-иконки .ic на месте и видимы — 4 кнопки с .ic, всего svg.ic=4
- PASS 390px: нет горизонтального скролла — scrollWidth=390 ≤ 390
- PASS manifest.webmanifest → HTTP 200 — 200 · GET /manifest.webmanifest
- PASS скриншот read.png — screens/read.png
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 02 · Создание, автосохранение, reload — PASS (1.08 с)

- PASS #new → редактор: #title, #body, #status, #save; в шапке #menu/#save/#more — title/body/status/save, шапка menu,save,more
- PASS ввод уникальных title/body (zephyr8iz3rs) → статус «Сохранено» (IndexedDB) — «Сохранено локально» · zephyr8iz3rs
- PASS скриншот editor.png — screens/editor.png
- PASS online reload → снова чтение; заголовок и текст из IndexedDB на месте — reload → .reader: H1 и текст совпали
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 03 · Ещё: режим, правка, удаление — PASS (1.94 с)

- PASS подготовка: welcome + две новые заметки через UI; перейти в чтение B — alf-8iz3rs, bet-8iz3rs
- PASS #more → #more-menu: 5 .menu-row в порядке v0.4; #mode «Редактировать»; #delete.danger — Редактировать | Переименовать · Переместить · Найти | Удалить файл (.danger)
- PASS скриншот more.png — screens/more.png
- PASS #more → #mode открывает редактор; там #mode = «Чтение»; Escape закрывает меню — редактор B открыт; label «Чтение»; Escape закрывает «Ещё»
- PASS правка текста → #more → #mode (сохраняет) → чтение с обновлённым текстом — сохранено при переключении (до клика: Сохраняю…)
- PASS #delete → confirm cancel: B и её текст остаются, переживают reload — cancel: B осталась и пережила reload
- PASS #delete → confirm accept: B исчезает (в т.ч. после reload), открывается свежайшая A — B удалена (и после reload); открыта A; осталось 2
- PASS удалить A, затем welcome → .empty-vault с #new, счётчик 0 — A → welcome → .empty-vault + #new (0 вкладок)
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 04 · Drawer: список, категории, закрытие — PASS (1.31 с)

- PASS подготовка: вторая заметка и #menu → #drawer.drawer.on + #scrim, .drawer-title = Lava — .drawer.drawer.on + #scrim, заголовок Lava
- PASS #drawer-list .note[data-path]: 2 заметки, ровно одна активная .on с aria-current — Добро пожаловать | список-8iz3rs
- PASS скриншот drawer.png — screens/drawer.png
- PASS #kind-toggle → .kind-menu из 4 .kind; Аудио → .drawer-empty; назад в Заметки → 2 заметки — notes/audio/images/videos → Аудио пусто → Заметки снова 2
- PASS выбор заметки в #drawer-list → чтение выбранной, drawer закрыт, .on переехал — открыта выбранная; активная .on обновилась
- PASS drawer закрывается Escape (без #drawer и #scrim) — Escape → закрыт
- PASS drawer закрывается кликом по видимой части #scrim — клик по #scrim правее drawer → закрыт
- PASS #drawer-search → #search-screen (drawer закрыт); #search-close → чтение — #drawer-search → #search-screen → #search-close → .reader
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 05 · Поиск: посимвольный ввод, clear, входы — PASS (1.57 с)

- PASS подготовка: заметка с уникальным словом; #search-open → #search-screen, поле пустое, 2 результата — поле пустое, 2 заметки, #search-clear скрыт
- PASS pressSequentially: посимвольный ввод сохраняет все символы; фильтр → ровно 1 результат — 12 символов → 1 результат «zephyr8iz3rs»
- PASS скриншот search.png — screens/search.png
- PASS #search-clear очищает поле и фильтр: снова 2 результата, #search-clear скрыт — clear: поле пустое → 2 заметки, кнопка скрыта
- PASS клик по .search-result → заметка открывается в чтении, #search-screen закрыт — поиск → чтение найденной заметки
- PASS нет совпадений → #search-empty; #search-close закрывает и возвращает чтение — #search-empty; #search-close → .reader на месте
- PASS #more → #more-search открывает #search-screen; Escape закрывает — #more-search → поиск → Escape → чтение
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 06 · Markdown и wikilink — PASS (0.88 с)

- PASS подготовка: две заметки — цель и источник с H1/bold/списком/[[wikilink]]; переход в чтение — цель и источник сохранены; включено чтение
- PASS Markdown в .reader: H1, <strong>, список <ul><li> — H1 + <strong> + 2×<li>
- PASS .wikilink — активная <button> на существующую заметку; клик открывает цель — клик [[Цель-8iz3rs]] → цель открыта в чтении
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 07 · Service worker и офлайн — PASS (0.71 с)

- PASS SW: дождаться controller; в Cache Storage есть оболочка, manifest, JS и CSS — controller=sw.js · lava-own-0bd8a19af9c0 · 7 URL
- PASS создать заметку и сохранить; online reload под SW → она читается, controller на месте — online reload: SW контролирует, заметка из IndexedDB читается
- PASS setOffline(true) + reload → оболочка из кэша, созданная заметка читается, onLine=false — onLine=false, controller есть, H1 и текст на месте
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 08 · Desktop: чтение — PASS (0.37 с)

- PASS desktop 1440×900: старт в чтении, .reader и h1 «Добро пожаловать», без #body — h1 «Добро пожаловать»
- PASS desktop: белый фон, .ic, #app ≤ 760px, нет горизонтального скролла — bg=white, #app=760px, scrollWidth=1440≤1440, svg.ic=4
- PASS скриншот desktop-read.png — screens/desktop-read.png
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 09 · Desktop: создание, «Ещё», поиск — PASS (1.20 с)

- PASS desktop: #new → ввод → «Сохранено» → online reload читает заметку — desk-8iz3rs
- PASS desktop: #more-scrim закрывает «Ещё»; #more → #mode открывает редактор — #more-scrim → закрыто; #mode → редактор
- PASS desktop: #more → #more-search → ввод → 1 результат → чтение — 1 результат → чтение
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 10 · Дерево: папки, вложенность, создание, reload — PASS (2.93 с)

- PASS подготовка: #menu → #drawer-more → #drawer-menu, два пункта .drawer-menu — ••• → «Новая папка в корне» / «Новая заметка в корне»
- PASS скриншот drawer-menu.png — screens/drawer-menu.png
- PASS создать пустые папки Projects и Zeta через prompt (default «Новая папка»); порядок по имени — Projects → Zeta; обе пустые видны и раскрыты
- PASS .row-more[data-folder=Projects] → #folder-menu: 5 пунктов, #folder-delete.danger; скриншот folder-menu.png — screens/folder-menu.png
- PASS #folder-new-note → редактор Projects/Новая заметка.md; сохранить Alpha → чтение, активная строка --d=1 — Projects/Новая заметка.md · .on · --d=1
- PASS повторно #folder-new-note → Projects/Новая заметка 2.md; Alpha не перезаписана — Projects/Новая заметка 2.md ← коллизия; обе сохранены
- PASS row-more Projects → #folder-new-folder: prompt «Имя новой папки в «Projects»» → Projects/Sub; сортировка — Projects/Sub (--d=1) перед заметками Projects; корень: Projects → Zeta → welcome
- PASS row-more Projects/Sub → #folder-new-note → Gamma: активная на глубине 2; скриншот tree.png — Projects/Sub/Новая заметка.md · --d=2 · screens/tree.png
- PASS свернуть/развернуть Projects; раскрытие хранится в памяти после закрытия drawer — collapse → дети скрыты; expand + reopen → дерево раскрыто
- PASS категория Аудио фильтрует заметки, папки остаются; возврат Заметки → 4 заметки — Аудио: 3 папки / 0 заметок; Заметки: 3 папки / 4 заметки
- PASS reload: Gamma читается; 3 папки/4 заметки на месте; Projects и Sub раскрыты, Zeta свёрнута — Gamma читается; Projects/Sub open, Zeta closed; заметки и папки из IndexedDB
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 11 · Корень: меню drawer, новые заметки и коллизии — PASS (1.36 с)

- PASS #drawer-more → #new-root-note (без prompt) → редактор; сохранить RootOne → Новая заметка.md — Новая заметка.md → RootOne; редактор открыт без prompt
- PASS повторно #new-root-note → Новая заметка 2.md; первая цела; reload сохраняет обе — Новая заметка 2.md → RootTwo; обе сохранены после reload
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 12 · Заметка: переименовать и переместить — PASS (1.46 с)

- PASS подготовка: Work/Новая заметка.md с текстом Old; чтение, drawer — Work/Новая заметка.md · Old-8iz3rs
- PASS #more → #rename-note: prompt «Новое имя заметки», default «Новая заметка»; путь и title обновлены, чтение остаётся — default=«Новая заметка» → Work/Renamed-8iz3rs.md; .reader h1=«Renamed-8iz3rs»
- PASS #more → #move-note: prompt/default «Work»; переместить в несуществующую Archive/Deep, active читается — Archive/Deep/Renamed-8iz3rs.md · Archive/Deep созданы неявно; пустая Work видна
- PASS reload после move: Renamed читается из Archive/Deep; Archive и Deep раскрыты, Work свёрнута — Archive/Deep open, Work closed; Renamed активна и читается
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 13 · Папка: переименовать и переместить — PASS (1.44 с)

- PASS подготовка: Work/Sub/Новая заметка.md с активной FolderNote (чтение, drawer) — Work/Sub/Новая заметка.md · FolderNote
- PASS #folder-rename Work → «Studio»: prompt/default «Work»; activePath и expanded обновлены, чтение остаётся — Studio/Sub/Новая заметка.md · Work→Studio; activePath и expanded обновлены; чтение на месте
- PASS #folder-move Studio → «Archive»: prompt/default «», путь Archive/Studio/Sub/…; activePath и expanded переехали — Archive/Studio/Sub/Новая заметка.md · Archive/Studio/Sub раскрыты; чтение на месте
- PASS reload: папки и заметка читаются из Archive/Studio/Sub; все предки раскрыты — reload: FolderNote активна; Archive/Studio/Sub раскрыты
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 14 · Удаление папок: пустая и непустая — PASS (1.83 с)

- PASS удалить пустую папку: prompt Empty; confirm «Удалить пустую папку «Empty»?» → строка исчезла — Empty удалена; confirm без «вместе со всем содержимым»
- PASS подготовка: корневая Keep + активная Box/Inner/Новая заметка.md (BoxNote) — Keep (корень) + Box/Inner/Новая заметка.md · BoxNote-8iz3rs
- PASS #folder-delete Box: confirm с counts (заметок: 1, подпапок: 1) → Box исчезла, открыта свежайшая Keep — Box + Inner + BoxNote удалены; вместо них открыта свежайшая Keep
- PASS reload после удаления папки: Box/BoxNote не вернулись, Keep читается, осталось 2 заметки — reload: Box и BoxNote не вернулись; Keep активна, 2 заметки
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 15 · Удаление папки с последней заметкой → пусто — PASS (1.31 с)

- PASS подготовка: папка Last с активной заметкой LastNote — Last/Новая заметка.md · LastNote
- PASS удалить welcome-заметку → активной остаётся свежайшая LastNote — welcome удалена; открыта LastNote-8iz3rs
- PASS #folder-delete Last: confirm (заметок: 1, подпапок: 0) → active удалена → .empty-vault с #new — Last + LastNote удалены → .empty-vault + #new; 0 вкладок
- PASS reload из пустого хранилища снова создаёт welcome и открывает чтение — после reload пустого vault создан welcome
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0
