# Lava Own v0.7.1 — e2e smoke

- Запуск: 2026-12-29T13:03:14.233Z
- Длительность: 45.00 с
- Сборка: C:\Users\Chuwi\Downloads\dqc\lava-own\own-pwa-dist
- Итог: PASS 151 / FAIL 0; сценариев PASS 27/27
- Скриншоты: screens/read.png, screens/editor.png, screens/more.png, screens/drawer.png, screens/search.png, screens/desktop-read.png, screens/drawer-menu.png, screens/folder-menu.png, screens/tree.png, screens/chips.png, screens/read-video.png, screens/editor-attachments.png, screens/read-edit-remove.png, screens/editor-preview-remove.png

## 01 · Первая загрузка — PASS (0.76 с)

- PASS старт сразу в чтении: #app .reader, без #body, заголовок и текст welcome — h1="Добро пожаловать"
- PASS компоновка v0.6: сверху #menu/#more/#edit, снизу .dock, счётчик «1» не кнопка, фиолетовый #new — menu,more,edit / dock + SPAN 1 / #new rgb(152,115,247)
- PASS светлая тема: фон body rgb(255, 255, 255) — rgb(255, 255, 255)
- PASS SVG-иконки .ic на месте и видимы — 4 кнопки с .ic, всего svg.ic=5
- PASS 390px: нет горизонтального скролла — scrollWidth=390 ≤ 390
- PASS manifest.webmanifest → HTTP 200 — 200 · GET /manifest.webmanifest
- PASS скриншот read.png — screens/read.png
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 02 · Создание, автосохранение, reload — PASS (1.23 с)

- PASS #new → #new-note → редактор: #title/#body/#status/#save/#attach; шапка menu/attach/save/more — title/body/status/save(Готово)/attach; шапка menu,attach,save,more
- PASS ввод уникальных title/body (zephyr8pvebd) → статус «Сохранено» (IndexedDB) — «Сохранено локально» · zephyr8pvebd
- PASS скриншот editor.png — screens/editor.png
- PASS online reload → снова чтение; заголовок и текст из IndexedDB на месте — reload → .reader: H1 и текст совпали
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 03 · Ещё: режим, правка, удаление — PASS (3.15 с)

- PASS подготовка: welcome + две новые заметки через UI; перейти в чтение B — alf-8pvebd, bet-8pvebd
- PASS #more → #more-menu: 5 .menu-row в порядке v0.4; #mode «Редактировать»; #delete.danger — Редактировать | Переименовать · Переместить · Найти | Удалить файл (.danger)
- PASS скриншот more.png — screens/more.png
- PASS #more → #mode открывает редактор; там #mode = «Чтение»; Escape закрывает меню — редактор B открыт; label «Чтение»; Escape закрывает «Ещё»
- PASS правка текста → #more → #mode (сохраняет) → чтение с обновлённым текстом — сохранено при переключении (до клика: Сохраняю…)
- PASS #delete → confirm cancel: B и её текст остаются, переживают reload — cancel: B осталась и пережила reload
- PASS #delete → confirm accept: B исчезает (в т.ч. после reload), открывается свежайшая A — B удалена (и после reload); открыта A; осталось 2
- PASS удалить A, затем welcome → .empty-vault с #new, счётчик 0 — A → welcome → .empty-vault + #new (0 вкладок)
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 04 · Drawer: список, категории, закрытие — PASS (1.75 с)

- PASS подготовка: вторая заметка и #menu → #drawer.drawer.on + #scrim, .drawer-title = Lava — .drawer.drawer.on + #scrim, заголовок Lava
- PASS #drawer-list .note[data-path]: 2 заметки, ровно одна активная .on с aria-current — Добро пожаловать | список-8pvebd
- PASS скриншот drawer.png — screens/drawer.png
- PASS #kind-toggle → .kind-menu из 4 .kind; Аудио → .drawer-empty; назад в Заметки → 2 заметки — notes/audio/images/videos → Аудио пусто → Заметки снова 2
- PASS выбор заметки в #drawer-list → чтение выбранной, drawer закрыт, .on переехал — открыта выбранная; активная .on обновилась
- PASS drawer закрывается Escape (без #drawer и #scrim) — Escape → закрыт
- PASS drawer закрывается кликом по видимой части #scrim — клик по #scrim правее drawer → закрыт
- PASS #drawer-search → #search-screen (drawer закрыт); #search-close → чтение — #drawer-search → #search-screen → #search-close → .reader
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 05 · Поиск: посимвольный ввод, clear, входы — PASS (2.03 с)

- PASS подготовка: заметка с уникальным словом; #search-open → #search-screen, поле пустое, 2 результата — поле пустое, 2 заметки, #search-clear скрыт
- PASS pressSequentially: посимвольный ввод сохраняет все символы; фильтр → ровно 1 результат — 12 символов → 1 результат «zephyr8pvebd»
- PASS скриншот search.png — screens/search.png
- PASS #search-clear очищает поле и фильтр: снова 2 результата, #search-clear скрыт — clear: поле пустое → 2 заметки, кнопка скрыта
- PASS клик по .search-result → заметка открывается в чтении, #search-screen закрыт — поиск → чтение найденной заметки
- PASS нет совпадений → #search-empty; #search-close закрывает и возвращает чтение — #search-empty; #search-close → .reader на месте
- PASS #more → #more-search открывает #search-screen; Escape закрывает — #more-search → поиск → Escape → чтение
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 06 · Markdown и wikilink — PASS (2.02 с)

- PASS подготовка: две заметки — цель и источник с H1/bold/списком/[[wikilink]]; переход в чтение — цель и источник сохранены; включено чтение
- PASS Markdown в .reader: H1, <strong>, список <ul><li> — H1 + <strong> + 2×<li>
- PASS .wikilink — активная <button> на существующую заметку; клик открывает цель — клик [[Цель-8pvebd]] → цель открыта в чтении
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 07 · Service worker и офлайн — PASS (1.14 с)

- PASS SW: дождаться controller; в Cache Storage есть оболочка, manifest, JS и CSS — controller=sw.js · lava-own-0ca3f32084ff · 7 URL
- PASS создать заметку и сохранить; online reload под SW → она читается, controller на месте — online reload: SW контролирует, заметка из IndexedDB читается
- PASS setOffline(true) + reload → оболочка из кэша, созданная заметка читается, onLine=false — onLine=false, controller есть, H1 и текст на месте
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 08 · Desktop: чтение — PASS (0.28 с)

- PASS desktop 1440×900: старт в чтении, .reader и h1 «Добро пожаловать», без #body — h1 «Добро пожаловать»
- PASS desktop: белый фон, .ic, #app ≤ 760px, нет горизонтального скролла — bg=white, #app=760px, scrollWidth=1440≤1440, svg.ic=5
- PASS скриншот desktop-read.png — screens/desktop-read.png
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 09 · Desktop: создание, «Ещё», поиск — PASS (1.62 с)

- PASS desktop: #new → ввод → «Сохранено» → online reload читает заметку — desk-8pvebd
- PASS desktop: #more-scrim закрывает «Ещё»; #more → #mode открывает редактор — #more-scrim → закрыто; #mode → редактор
- PASS desktop: #more → #more-search → ввод → 1 результат → чтение — 1 результат → чтение
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 10 · Дерево: папки, вложенность, создание, reload — PASS (2.08 с)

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

## 11 · Корень: меню drawer, новые заметки и коллизии — PASS (0.81 с)

- PASS #drawer-more → #new-root-note (без prompt) → редактор; сохранить RootOne → Новая заметка.md — Новая заметка.md → RootOne; редактор открыт без prompt
- PASS повторно #new-root-note → Новая заметка 2.md; первая цела; reload сохраняет обе — Новая заметка 2.md → RootTwo; обе сохранены после reload
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 12 · Заметка: переименовать и переместить — PASS (1.30 с)

- PASS подготовка: Work/Новая заметка.md с текстом Old; чтение, drawer — Work/Новая заметка.md · Old-8pvebd
- PASS #more → #rename-note: prompt «Новое имя заметки», default «Новая заметка»; путь и title обновлены, чтение остаётся — default=«Новая заметка» → Work/Renamed-8pvebd.md; .reader h1=«Renamed-8pvebd»
- PASS #more → #move-note: prompt/default «Work»; переместить в несуществующую Archive/Deep, active читается — Archive/Deep/Renamed-8pvebd.md · Archive/Deep созданы неявно; пустая Work видна
- PASS reload после move: Renamed читается из Archive/Deep; Archive и Deep раскрыты, Work свёрнута — Archive/Deep open, Work closed; Renamed активна и читается
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 13 · Папка: переименовать и переместить — PASS (1.28 с)

- PASS подготовка: Work/Sub/Новая заметка.md с активной FolderNote (чтение, drawer) — Work/Sub/Новая заметка.md · FolderNote
- PASS #folder-rename Work → «Studio»: prompt/default «Work»; activePath и expanded обновлены, чтение остаётся — Studio/Sub/Новая заметка.md · Work→Studio; activePath и expanded обновлены; чтение на месте
- PASS #folder-move Studio → «Archive»: prompt/default «», путь Archive/Studio/Sub/…; activePath и expanded переехали — Archive/Studio/Sub/Новая заметка.md · Archive/Studio/Sub раскрыты; чтение на месте
- PASS reload: папки и заметка читаются из Archive/Studio/Sub; все предки раскрыты — reload: FolderNote активна; Archive/Studio/Sub раскрыты
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 14 · Удаление папок: пустая и непустая — PASS (2.37 с)

- PASS удалить пустую папку: prompt Empty; confirm «Удалить пустую папку «Empty»?» → строка исчезла — Empty удалена; confirm без «вместе со всем содержимым»
- PASS подготовка: корневая Keep + активная Box/Inner/Новая заметка.md (BoxNote) — Keep (корень) + Box/Inner/Новая заметка.md · BoxNote-8pvebd
- PASS #folder-delete Box: confirm с counts (заметок: 1, подпапок: 1) → Box исчезла, открыта свежайшая Keep — Box + Inner + BoxNote удалены; вместо них открыта свежайшая Keep
- PASS reload после удаления папки: Box/BoxNote не вернулись, Keep читается, осталось 2 заметки — reload: Box и BoxNote не вернулись; Keep активна, 2 заметки
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 15 · Удаление папки с последней заметкой → пусто — PASS (1.11 с)

- PASS подготовка: папка Last с активной заметкой LastNote — Last/Новая заметка.md · LastNote
- PASS удалить welcome-заметку → активной остаётся свежайшая LastNote — welcome удалена; открыта LastNote-8pvebd
- PASS #folder-delete Last: confirm (заметок: 1, подпапок: 0) → active удалена → .empty-vault с #new — Last + LastNote удалены → .empty-vault + #new; 0 вкладок
- PASS reload из пустого хранилища снова создаёт welcome и открывает чтение — после reload пустого vault создан welcome
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 16 · FAB «+»: плашки Заметка/Фото/Видео/Файл — PASS (1.19 с)

- PASS #new → #new-chips[role=menu]: 4 .new-chip — Заметка/Фото/Видео/Файл, .ic у каждой, стек над FAB — role=menu; new-note,new-photo,new-video,new-file; 4 SVG .ic; стек над FAB
- PASS скриншот chips.png — screens/chips.png
- PASS v0.7: .new-chip bg #9873f7 / text+icon #fff / hover #8a63ee; FAB ×↔+ — bg=rgb(152, 115, 247), color=rgb(255, 255, 255), icon=rgb(255, 255, 255), hover=rgb(138, 99, 238); #new = ×
- PASS плашки закрываются #new-scrim, повторным #new и Escape; body.new-menu-open снимается — scrim / повторный #new / Escape → закрыто; заметок по-прежнему 1 (welcome)
- PASS #new → #new-note создаёт заметку и открывает редактор; после сохранения и reload она читается — #new-note → редактор → ChipsNote-8pvebd; reload → чтение
- PASS #new → #new-photo: accept=image/*; фото из чтения → редактор, preview img blob: и фокус #body в конец — accept=image/* → редактор; preview img blob: 96×72; #body без токенов, фокус в конце
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 17 · Вложения: v1→v2, видео из чтения, reload, повтор, Видео — PASS (1.78 с)

- PASS v1→v2: IndexedDB v1 (Legacy.md) → приложение открывает v2, старая заметка читается, store attachments создан — v1 vault прочитан; DB version=2, stores=vault,attachments
- PASS #new → #new-video (accept=video/*) из чтения → редактор: preview video blob: с metadata, #body без токенов и фокус в конце, title/Blob сохранены — редактор; video readyState=4, duration=1.00с, blob:; #body plain 31 симв., фокус в конце; note.body с токеном, title «Legacy v1», Blob 1750 Б
- PASS ✓ #save (aria/title «Готово») → чтение Legacy v1 с video blob: и metadata; скриншот read-video.png — screens/read-video.png
- PASS категория «Видео» показывает Legacy.md; возврат «Заметки» — Видео: Legacy.md видна; Заметки возвращены
- PASS reload: Legacy v1 читается; video снова hydrated из IndexedDB, blob:, readyState≥1, duration>0 — после reload: blob: video, readyState=4, duration=1.00с
- PASS повтор clip.mp4 → attachments/clip-2.mp4: в редакторе два preview video с разными blob: и metadata, #body plain, оба Blob в IDB; ✓→чтение с двумя video — editor: 2 video preview (clip.mp4, clip-2.mp4), blob: src, metadata, body plain, фокус в конце; IDB оба Blob; ✓→чтение: 2 video
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 18 · Вложения в редакторе: #attach фото, Файл, повтор, reload — PASS (1.56 с)

- PASS подготовка: #new → #new-note → заметка Media сохранена в редакторе — Media-8pvebd · редактор, сохранено
- PASS #attach → filechooser → #attach-input (accept video/*,image/*) photo.png: редактор остаётся, preview img blob:, #body plain без токенов, фокус #body в конец, note.body с токеном — img 96×72 blob: в #editor-embeds; #body plain «Текст заметки с вложениями.», фокус в конце; note.body с токеном; Blob в IDB
- PASS #new → #new-file (accept=application/octet-stream) report.txt → .embed-file c href blob: и download; превью в редакторе, #body plain и фокус в конце — accept=application/octet-stream; a.embed-file blob: download=report.txt; 2 embed; #body plain, фокус в конце
- PASS повтор photo.png через #attach → attachments/photo-2.png; обе img и три embed, заметки не размножились — photo.png + photo-2.png + report.txt; 3 preview; #body plain без дублей; note.body с 3 токенами; все Blob в IDB v2, заметок 2
- PASS скриншот editor-attachments.png — screens/editor-attachments.png
- PASS reload: Media читается; в .reader две img blob: и a.embed-file blob:, заметок 2 и активна Media — reload → .reader: 2 img blob: + a.embed-file blob:; заметок 2, активна Media
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 19 · #edit, ввод текста, удаление embed в чтении — PASS (2.58 с)

- PASS подготовка: заметка Edit в чтении; #new-photo photo.png → редактор: preview img blob:, .embed-remove[data-embed] с SVG ×, #body plain и фокус в конце — editor preview img blob: 96×72; .embed-remove BUTTON aria/title/svg ×; #body plain, фокус в конце
- PASS ✓ #save → чтение Edit; .reader .embed-body img blob: + .embed-remove aria/title/SVG ×; скриншот read-edit-remove.png — screens/read-edit-remove.png
- PASS #edit в чтении: 44×44, aria «Редактировать», SVG-карандаш, справа от #more; тап → сразу редактор — #edit 44×44 → редактор; #edit нет; превью img + .embed-remove
- PASS скриншот editor-preview-remove.png — screens/editor-preview-remove.png
- PASS набор текста в #body (pressSequentially после Ctrl+End) → #save → reload: текст и вложение на месте; #edit и × снова в чтении — набрано «Typed-8pvebd.» (13 симв.); reload → текст + img + #edit + ×
- PASS .embed-remove в чтении: cancel → embed и Blob живы; accept → embed/× и Blob удалены, чтение и #edit остаются; «Изображения» обновляются — cancel: embed+Blob живы; accept: embed/× и Blob удалены, .reader/#edit на месте; Изображения → пусто
- PASS reload после удаления вложения: текст Edit на месте, embed/× отсутствуют, #edit виден — reload: текст сохранён, embed/× нет, #edit на месте
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 20 · Удаление embed в редакторе: алиас, #body, превью, Blob — PASS (2.00 с)

- PASS подготовка: photo.png + ручные ![[...]] и |алиас в #body → note.body с 2 вхождениями; ✓→чтение 2 embed; #edit → #body plain без токенов, 1 превью × — note.body: 2 вхождения (прямое + |фото); чтение: 2 embed; редактор: #body plain «до/после», 1 превью .embed с ×
- PASS × в #editor-embeds → confirm cancel: #body, превью и Blob не меняются — cancel: #body plain, note.body с обоими вхождениями, превью и Blob на месте
- PASS × в #editor-embeds → confirm accept: оба вхождения (включая алиас) убраны из #body, превью скрыто, Blob удалён, редактор остаётся — accept: убраны оба вхождения (включая alias) из note.body, превью пусто, Blob нет, #body plain, редактор остаётся
- PASS reload после удаления в редакторе: текст до/после на месте, embed и .embed-remove отсутствуют, #edit виден — reload: текст сохранён, embed/× нет, #edit на месте
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 21 · Общий Blob двух заметок: удаление до последней ссылки — PASS (3.13 с)

- PASS подготовка: A с shared.png (blob + embed), B со ссылкой ![[attachments/shared.png]] и своим превью — SharedA-8pvebd (создала Blob) + SharedB-8pvebd (ссылается на attachments/shared.png); обе читают img
- PASS удалить из A: A без embed, но Blob остаётся (B ещё ссылается); «Изображения» показывают только B — A очищена; Blob жив (249 Б); «Изображения» показывают только SharedB-8pvebd
- PASS удалить из B (последняя ссылка): Blob исчезает из attachments; «Изображения» пусты; reload сохраняет очистку — B очищена → Blob удалён; «Изображения» пусты; reload: текст B без embed
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 22 · S3-регрессия: title «Мой заголовок» при attach/remove в чтении — PASS (1.71 с)

- PASS S3-регрессия: «Мой заголовок» + body без H1 → #new-photo из чтения: редактор сохраняет title, #body plain и фокус в конце; ✓→чтение: h1/drawer «Мой заголовок», img/blob на месте — attach из чтения → редактор (#title «Мой заголовок», #body plain, фокус в конце); ✓→чтение: h1/drawer «Мой заголовок», img blob:, title в IDB и Blob 249 Б
- PASS S3-регрессия: .embed-remove в чтении → .reader h1 и drawer сохраняют «Мой заголовок»; body сохранён, embed/Blob удалены — remove из чтения: .reader h1 и drawer = «Мой заголовок»; body сохранён, embed/Blob удалены
- PASS S3-регрессия: reload — title «Мой заголовок» и body без H1 сохранены, embed/× отсутствуют — reload: «Мой заголовок» и body без H1 на месте; embed/× нет
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 23 · Живая новая заметка: пустая, фокус/выделение, sub, ✓→чтение — PASS (1.89 с)

- PASS новая заметка пустая: title «Новая заметка», #body === "", #title в фокусе и выделен целиком; body в IndexedDB пуст — title «Новая заметка» выделен целиком (0…13); #body пуст; activeElement=title; note.body === ""
- PASS первый набранный текст заменяет выделение в #title; .note-title/.note-sub пустой заметки = «Пустая заметка · дата» — ввод «Live-8pvebd» заменил выделение; .note-sub «Пустая заметка · 29.12, 16:03»
- PASS #body plain + автосохранение; .note-sub — сниппет; #save «Готово» → чтение; #edit существующей заметки не автофокусит #title — .note-sub «Текст живой заметки.»; ✓ «Готово» → чтение; #edit → редактор без автофокуса #title (active=body)
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 24 · Удаление embed в чтении сохраняет scrollY (не наверх) — PASS (1.85 с)

- PASS подготовка: длинная заметка Scroll; #attach photo.png в редакторе → preview; ✓→чтение с img blob: и высокой страницей — длинная заметка 2200px > 1519px; img blob: в чтении
- PASS .embed-remove в чтении: accept → scrollY не прыгает на 0 (сохраняется или клампится к max), Blob удалён, чтение остаётся — scrollY: 1356 → 1065 (max 1065); не 0, сохранён/клампится; Blob удалён; .reader остался
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 25 · Свой #ask: confirm/prompt, отмены, Enter, пустое значение — PASS (1.79 с)

- PASS confirm: #ask — .ask-card, role=dialog, aria-modal, #ask-text «Удалить заметку?», #ask-cancel «Отмена», #ask-ok «Удалить».danger; отмена кнопкой оставляет заметку — свой confirm: .ask-card, role=dialog, aria-modal, text/cancel/ok/danger; #ask-cancel → заметка цела
- PASS confirm отменяется Escape, кликом по фону #ask и Enter на #ask-cancel; каждый раз возвращает false и не удаляет — Escape / фон #ask / Enter на #ask-cancel → false, заметка на месте
- PASS prompt новой папки: #ask-input с «Новая папка» в фокусе и выделен; ОК «ОК».primary; Escape отменяет, ввод+Enter создаёт — prompt: default «Новая папка» выделен целиком, ОК primary; Escape → null; «AskFolder-8pvebd» + Enter → папка создана
- PASS prompt перемещения: defaultValue = текущая папка; пустое значение валидно — Enter переносит заметку в корень — default «AskFolder-8pvebd»; пусто + Enter → Новая заметка.md в корне, title «AskMove-8pvebd»; папка осталась
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 26 · Авто-высота #body, превью под текстом, верхний снап скролла после удаления — PASS (1.34 с)

- PASS новая заметка: #body rows=1, overflow hidden, авто-высота пусто ~84px → одна строка ~28px → длинный текст растёт; внутреннего скролла нет — rows=1, overflow=hidden; height 84 → 28 → 753px; scrollHeight≤clientHeight
- PASS #attach photo.png в редакторе: карточка превью сразу под текстом (gap <40px), #body без внутреннего скролла, фокус/курсор в конце; ✓→чтение — gap=16px (<40), #body 753px без внутреннего скролла; фокус/курсор в конце; ✓→чтение
- PASS .embed-remove последнего вложения в чтении: при 0<scrollY<120 после удаления scrollY=0, шапка #edit видна; Blob удалён — scrollY 60 → 0 при max=36px; .note-top [0…50] в viewport 844; #edit виден; Blob удалён
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0

## 27 · Drawer reveal активной заметки + padding-bottom 28px — PASS (0.29 с)

- PASS подготовка: 25 заметок в IndexedDB; активна 13-я по title «Note 12 Active», страница прокручена на 220px — 25 заметок; активна «Note 12 Active»; window.scrollY=220, max=784px
- PASS открытие drawer: .drawer-list прокручивается к активной .note.on (в центре видимой зоны), padding-bottom 28px, window.scrollY остаётся 220 — scrollTop=367, active center offset=0px, padding-bottom=28px; window.scrollY=220 (220 сохранён)
- PASS console errors=0 / pageerrors=0 — console=0, pageerror=0
