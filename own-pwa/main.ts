import { LavaCore } from '../src/own-core/core';
import type { Note } from '../src/own-core/model';
import { IndexedDbStorage } from '../src/own-core/indexedDbStorage';
import { PluginHost } from '../src/own-core/plugins';
import { ThemeHost, type ThemeManifest } from '../src/own-core/theme';
import { renderMarkdown } from './markdown-view';
import { icons } from './icons';
import './theme.css';

type Kind = 'notes' | 'audio' | 'images' | 'videos';
type Mode = 'read' | 'edit';
const KINDS: [Kind, string][] = [
  ['notes', 'Заметки'],
  ['audio', 'Аудио'],
  ['images', 'Изображения'],
  ['videos', 'Видео'],
];
const KIND_ICON: Record<Kind, string> = { notes: icons.notes, audio: icons.audio, images: icons.images, videos: icons.videos };

const app = document.querySelector<HTMLDivElement>('#app')!;
const layers = document.querySelector<HTMLDivElement>('#layers')!;
const core = new LavaCore(new IndexedDbStorage());
/** Плагины и темы: свои хранилища (БД lava-own-extensions); регистрируются встроенные расширения позже. */
const plugins = new PluginHost(core);
const themes = new ThemeHost();
let activePath: string | null = null;
let reading = false;
let drawerOpen = false;
let moreOpen = false;
let searchOpen = false;
let extOpen = false;
let kindMenuOpen = false;
let drawerMenuOpen = false;
let folderMenu: string | null = null;
let newMenuOpen = false;
let query = '';
let kind: Kind = 'notes';
let saveTimer: number | undefined;
/** Немедленно сохранить правки открытого редактора (пока его DOM жив). */
let flushEditor: (() => Promise<void>) | null = null;
/** Раскрытые папки дерева (состояние в памяти). */
const expanded = new Set<string>();
/** Object URL'ы медиа-embed'ов текущего экрана (ревокаем при перерисовке/уходе). */
const embedUrls: string[] = [];
/** Промис гидратации embed'ов текущего экрана (чтение или редактор) — чтобы доскроллить до нового вложения. */
let embedDone: Promise<void> = Promise.resolve();
/** Однократный автофокус #title для только что созданной заметки. */
let focusTitleOnce = false;

const esc = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));

/* ───────────────────────── темы и плагины (оболочка) ───────────────────────── */

/** Какие CSS-переменные выставила текущая тема (снимаем их при смене). */
let appliedThemeVars: string[] = [];
let appliedThemeId: string | undefined;

/** Токен манифеста → имя CSS-переменной: onAccent → --on-accent, pillActive → --pill-active, bg → --bg. */
const themeVarName = (token: string) => `--${token.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()}`;

/** Применить тему: все её цвета → CSS-переменные на <html>; остальное берётся из :root в theme.css. */
function applyTheme(theme: ThemeManifest): void {
  const style = document.documentElement.style;
  for (const name of appliedThemeVars) style.removeProperty(name);
  appliedThemeVars = [];
  for (const [token, value] of Object.entries(theme.colors)) {
    const name = themeVarName(token);
    style.setProperty(name, value);
    appliedThemeVars.push(name);
  }
  appliedThemeId = theme.id;
}

/** Применить активную тему, если она уже зарегистрирована (при старте и когда тема появилась позже). */
function applyActiveTheme(): void {
  const theme = themes.getActive();
  if (theme && theme.id !== appliedThemeId) applyTheme(theme);
}

// Хук для QA и регистрации расширений: списки/состояние живут в самих хостах (БД lava-own-extensions).
(window as unknown as { __lavaExt: { plugins: PluginHost; themes: ThemeHost; applyActiveTheme: () => void } }).__lavaExt = { plugins, themes, applyActiveTheme };

/** Иконка пункта «Плагины и темы» (ползунки; icons.ts не трогаем). */
const extIcon = '<svg class="ic" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 7h8M16 7h4M4 17h4M12 17h8"/><circle cx="14" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>';

/** Скрытый input для плашек «Фото/Видео/Файл» у FAB «+»; accept меняется под выбранный чип. */
const picker = document.createElement('input');
picker.type = 'file';
picker.id = 'new-input';
picker.hidden = true;
document.body.appendChild(picker);
picker.addEventListener('change', () => {
  const file = picker.files && picker.files[0];
  picker.value = '';
  if (file) void attachFile(file);
});

/** "a/b/c.md" → "a/b"; "c.md" → "". */
function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}
function baseOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? path : path.slice(i + 1);
}
function stemOf(path: string): string {
  return baseOf(path).replace(/\.md$/i, '');
}
function isUnder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder + '/');
}
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
function expandPath(folder: string): void {
  let current = '';
  for (const part of folder.split('/')) {
    if (!part) continue;
    current = current ? `${current}/${part}` : part;
    expanded.add(current);
  }
}
function remapExpanded(from: string, to: string): void {
  const next: string[] = [];
  for (const folder of expanded) {
    if (folder === from) next.push(to);
    else if (folder.startsWith(from + '/')) next.push(to + folder.slice(from.length));
    else next.push(folder);
  }
  expanded.clear();
  for (const folder of next) expanded.add(folder);
}
/** Имя одного сегмента пути (без слэшей); null — некорректное или пустое. */
function leafName(value: string, stripMd: boolean): string | null {
  let name = value.trim();
  if (stripMd) name = name.replace(/\.md$/i, '');
  if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) return null;
  return name;
}
function folderTaken(path: string): boolean {
  const lower = path.toLowerCase();
  return core.allFolders().some((folder) => folder.toLowerCase() === lower);
}

/** Заметки для дерева панели: фильтр категории (поиск живёт в отдельном оверлее). */
function visibleNotes(): Note[] {
  return kind === 'notes' ? core.list() : core.filter(kind);
}

/** Блоки редактора: текст (textarea) и вложение (нередактируемая карточка) в порядке note.body. */
type EditBlock = { type: 'text'; text: string } | { type: 'embed'; path: string };

/** Разобрать note.body на чередующиеся текстовые блоки и embed-токены (порядок сохраняется). */
function parseBlocks(body: string): EditBlock[] {
  const blocks: EditBlock[] = [];
  const re = /!\[\[([^\]|\n]+?)(?:\|[^\]\n]+?)?\]\]/g;
  let last = 0;
  let had = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    let text = body.slice(last, m.index);
    // Ровно один перевод строки у токена — разделитель блоков; остальные остаются в тексте.
    if (had && text.startsWith('\n')) text = text.slice(1);
    if (text.endsWith('\n')) text = text.slice(0, -1);
    blocks.push({ type: 'text', text });
    blocks.push({ type: 'embed', path: m[1].trim() });
    last = m.index + m[0].length;
    had = true;
  }
  let tail = body.slice(last);
  if (had && tail.startsWith('\n')) tail = tail.slice(1);
  blocks.push({ type: 'text', text: tail });
  return blocks;
}

/** Текст заметки для сниппетов: без embed-токенов; embed-only строки и лишние пустые строки убираются. */
function plainBody(body: string): string {
  const out: string[] = [];
  for (const line of body.split('\n')) {
    if (!line.includes('![[')) { out.push(line); continue; }
    const cleaned = line.replace(/!\[\[[^\]\n]*\]\]/g, '').replace(/[ \t]{2,}/g, ' ').trimEnd();
    if (!cleaned.trim()) continue;
    out.push(line.startsWith('![[') ? cleaned.replace(/^[ \t]+/, '') : cleaned);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n+$/, '');
}

/** Сниппет поиска: чистый текст без embed-токенов и markdown; найденное совпадение оборачивается в <mark>. */
function searchSnippet(body: string, q: string): string {
  const text = plainBody(body).replace(/[#*_`>\[\]()~|]/g, ' ').replace(/\s+/g, ' ').trim();
  const needle = q.trim().toLocaleLowerCase();
  const at = needle ? text.toLocaleLowerCase().indexOf(needle) : -1;
  const from = at > 48 ? at - 48 : 0;
  const win = text.slice(from, from + 120);
  const hit = needle ? win.toLocaleLowerCase().indexOf(needle) : -1;
  const lead = from > 0 ? '…' : '';
  const trail = from + 120 < text.length ? '…' : '';
  if (hit < 0) return esc(lead + win + trail);
  return `${esc(lead + win.slice(0, hit))}<mark>${esc(win.slice(hit, hit + needle.length))}</mark>${esc(win.slice(hit + needle.length) + trail)}`;
}

/** Markdown из DOM редактора: textarea-блоки и embed-блоки строго в их текущем порядке. */
function readEditorBlocks(): string {
  const root = app.querySelector<HTMLElement>('#editor-blocks');
  if (!root) return '';
  const parts: string[] = [];
  for (const child of root.children) {
    if (child instanceof HTMLTextAreaElement) parts.push(child.value);
    else if (child instanceof HTMLElement && child.classList.contains('embed')) parts.push(`![[${child.dataset.embed ?? ''}]]`);
  }
  return parts.join('\n');
}

/** Подпись строки заметки в дереве: сниппет текста без разметки/embed-токенов, иначе «Пустая заметка · дата». */
function noteSubtitle(note: Note): string {
  const text = plainBody(note.body).replace(/[#*_`>\[\]()~|]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text) return text.length > 56 ? `${text.slice(0, 56).trimEnd()}…` : text;
  const date = new Date(note.updatedAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return `Пустая заметка · ${date}`;
}

/** Фокус в textarea и курсор в конец текста. */
function focusBodyEnd(bodyEl: HTMLTextAreaElement): void {
  bodyEl.focus();
  const end = bodyEl.value.length;
  try { bodyEl.setSelectionRange(end, end); } catch { /* ignore */ }
}

/** Textarea растёт по контенту: карточки вложений идут сразу под последней строкой, длинный текст скроллит страница. */
function autoGrow(bodyEl: HTMLTextAreaElement): void {
  bodyEl.style.height = 'auto';
  bodyEl.style.height = `${bodyEl.scrollHeight}px`;
}

/** После вложения: доскроллить так, чтобы новый блок не прятался под доком/FAB (с учётом открытой клавиатуры). */
function revealBlock(el: Element, until?: Element | null): void {
  const vv = window.visualViewport;
  const visibleBottom = vv ? vv.height + vv.offsetTop : window.innerHeight;
  const overlap = (until ?? el).getBoundingClientRect().bottom - (visibleBottom - 98);
  if (overlap > 0) window.scrollBy({ top: overlap + 10, behavior: 'smooth' });
}

/** Дождаться раскладки медиа (img.decode / loadedmetadata), чтобы scrollIntoView и scrollTo считали финальные высоты. */
async function settleMedia(container: ParentNode): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  for (const img of container.querySelectorAll<HTMLImageElement>('img.embed-media')) tasks.push(img.decode().catch(() => undefined));
  for (const video of container.querySelectorAll<HTMLVideoElement>('video.embed-media')) {
    if (video.readyState >= 1) continue;
    tasks.push(new Promise<void>((resolve) => {
      const done = () => resolve();
      video.addEventListener('loadedmetadata', done, { once: true });
      video.addEventListener('error', done, { once: true });
      setTimeout(done, 700);
    }));
  }
  await Promise.all(tasks);
}

/* ───────────────────────── базовая разметка ───────────────────────── */

function topBarHtml(editing = false): string {
  return `<header class="note-top">
      <button class="icon-btn" id="menu" aria-label="Открыть файлы" title="Файлы">${icons.sidebar}</button>
      <div class="spacer"></div>
      ${editing ? `<button class="icon-btn" id="attach" aria-label="Добавить вложение" title="Добавить вложение">${icons.paperclip}</button><button class="icon-btn" id="save" aria-label="Готово" title="Готово">${icons.check}</button>` : ''}
      <button class="icon-btn" id="more" aria-label="Ещё" title="Ещё" aria-haspopup="menu">${icons.dots}</button>
      ${editing ? '' : `<button class="icon-btn" id="edit" aria-label="Редактировать" title="Редактировать">${icons.pencil}</button>`}
    </header>`;
}

function dockHtml(tabs: number): string {
  return `<div class="dock" role="toolbar" aria-label="Вкладки и поиск">
      ${tabs > 0 ? `<span class="tab-count" role="img" aria-label="Открыто вкладок: ${tabs}" title="Открыто вкладок: ${tabs}"><span>${tabs}</span></span>` : ''}
      <button class="dock-search" id="search-open" aria-label="Поиск" title="Поиск">${icons.search}</button>
    </div>
    <button class="fab" id="new" aria-label="Создать" title="Создать" aria-haspopup="menu">${newMenuOpen ? icons.x : icons.plus}</button>`;
}

function bindTop(): void {
  app.querySelector('#menu')?.addEventListener('click', openDrawer);
  app.querySelector('#more')?.addEventListener('click', openMore);
  app.querySelector('#edit')?.addEventListener('click', () => { void toggleMode(); });
}

function bindDock(): void {
  app.querySelector('#search-open')?.addEventListener('click', openSearch);
  app.querySelector('#new')?.addEventListener('click', toggleNewMenu);
}

function render(): void {
  releaseEmbeds();
  embedDone = Promise.resolve();
  flushEditor = null;
  if (activePath) {
    const note = core.get(activePath);
    if (!note) activePath = null;
    else {
      if (reading) renderReader(note);
      else renderEditor(note);
      renderLayers();
      return;
    }
  }
  renderEmpty();
  renderLayers();
}

/* ───────────────────────── чтение ───────────────────────── */

function renderReader(note: Note): void {
  let html = renderMarkdown(note.body, (target) => core.resolveLink(target, note.path)?.path ?? null);
  if (!html.trim()) html = `<h1>${esc(note.title)}</h1><p class="reader-empty">Пустая заметка</p>`;
  else if (!html.trimStart().startsWith('<h1>')) html = `<h1>${esc(note.title)}</h1>${html}`;
  app.innerHTML = `
    ${topBarHtml()}
    <article class="reader">${html}</article>
    ${dockHtml(1)}`;
  bindTop();
  bindDock();
  app.querySelectorAll<HTMLButtonElement>('.reader .wikilink[data-path]').forEach((button) => button.addEventListener('click', () => {
    const path = button.dataset.path!;
    if (!core.get(path)) return;
    const section = button.dataset.section;
    activePath = path;
    reading = true;
    expandPath(dirOf(path));
    render();
    if (section) {
      const wanted = section.trim().toLowerCase();
      const heading = [...app.querySelectorAll<HTMLElement>('.reader h1, .reader h2, .reader h3, .reader h4, .reader h5, .reader h6')].find((el) => (el.textContent ?? '').trim().toLowerCase() === wanted);
      heading?.scrollIntoView({ block: 'start' });
    }
  }));
  const reader = app.querySelector<HTMLElement>('.reader');
  if (reader) { embedDone = hydrateEmbeds(reader); void embedDone; }
}

/* ───────────────────────── редактор ───────────────────────── */

function renderEditor(note: Note): void {
  const blocksHtml = parseBlocks(note.body).map((block) => block.type === 'embed'
    ? `<div class="embed" data-embed="${esc(block.path)}"></div>`
    : `<textarea class="edit-text" rows="1" placeholder="Пиши здесь…" aria-label="Текст заметки">${esc(block.text)}</textarea>`).join('');
  app.innerHTML = `
    ${topBarHtml(true)}
    <main class="editor">
      <input id="title" value="${esc(note.title)}" placeholder="Название" aria-label="Название" enterkeyhint="done" />
      <div class="editor-status"><span class="sub" id="status">Сохранено локально</span></div>
      <div class="editor-blocks" id="editor-blocks" role="group" aria-label="Текст и вложения заметки">${blocksHtml}</div>
    </main>
    <input type="file" id="attach-input" accept="video/*,image/*" hidden />
    ${dockHtml(1)}`;
  bindTop();
  bindDock();
  const title = app.querySelector<HTMLInputElement>('#title')!;
  const root = app.querySelector<HTMLElement>('#editor-blocks')!;
  const status = app.querySelector<HTMLSpanElement>('#status')!;
  const attachInput = app.querySelector<HTMLInputElement>('#attach-input')!;
  const save = async () => {
    const path = activePath;
    if (!path || !core.get(path)) return;
    await core.update(path, { title: title.value.trim() || 'Без названия', body: readEditorBlocks() });
    if (!root.isConnected || activePath !== path || reading) return;
    status.textContent = 'Сохранено локально';
    status.className = 'sub ok';
  };
  const changed = () => {
    clearTimeout(saveTimer);
    status.textContent = 'Сохраняю…';
    status.className = 'sub';
    saveTimer = window.setTimeout(() => { void save(); }, 450);
  };
  flushEditor = async () => { clearTimeout(saveTimer); await save(); };
  title.addEventListener('input', changed);
  root.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLTextAreaElement)) return;
    changed();
    autoGrow(target);
  });
  for (const area of root.querySelectorAll<HTMLTextAreaElement>('textarea')) autoGrow(area);
  app.querySelector('#save')!.addEventListener('click', async () => {
    try { await flushEditor?.(); } catch (error) { alert(errorText(error)); return; }
    if (!activePath || !core.get(activePath)) return;
    reading = true;
    render();
  });
  app.querySelector('#attach')!.addEventListener('click', () => { attachInput.click(); });
  attachInput.addEventListener('change', () => {
    const file = attachInput.files && attachInput.files[0];
    attachInput.value = '';
    if (file) void attachFile(file);
  });
  embedDone = hydrateEmbeds(root);
  void embedDone;
  if (focusTitleOnce) {
    focusTitleOnce = false;
    title.focus();
    title.select();
  }
}

/* ───────────────────────── пустое хранилище ───────────────────────── */

function renderEmpty(): void {
  app.innerHTML = `
    <header class="note-top">
      <button class="icon-btn" id="menu" aria-label="Открыть файлы" title="Файлы">${icons.sidebar}</button>
      <div class="spacer"></div>
    </header>
    <section class="empty-vault"><h1>Здесь пока пусто</h1><p>Нажмите «+», чтобы создать заметку.</p></section>
    ${dockHtml(0)}`;
  bindTop();
  bindDock();
}

/* ───────────────────────── overlays: слои ───────────────────────── */

function closeLayers(): void {
  drawerOpen = false;
  moreOpen = false;
  searchOpen = false;
  extOpen = false;
  kindMenuOpen = false;
  drawerMenuOpen = false;
  folderMenu = null;
  newMenuOpen = false;
  document.body.classList.remove('new-menu-open');
  syncFab();
  unsealHistory();
}

/* Аппаратная «Назад» закрывает верхний оверлей вместо ухода приложения в фон (History API). */
let historySealed = false;
let programmaticBack = false;

function sealHistory(): void {
  if (historySealed) return;
  historySealed = true;
  history.pushState({ lava: true }, '');
}

function unsealHistory(): void {
  if (!historySealed) return;
  historySealed = false;
  programmaticBack = true;
  history.back();
}

function closeTopOverlay(): void {
  if (extOpen) extOpen = false;
  else if (searchOpen) { searchOpen = false; query = ''; }
  else if (moreOpen) moreOpen = false;
  else if (drawerOpen) { drawerOpen = false; kindMenuOpen = false; drawerMenuOpen = false; folderMenu = null; }
  else if (newMenuOpen) { newMenuOpen = false; document.body.classList.remove('new-menu-open'); syncFab(); }
  renderLayers();
}

window.addEventListener('popstate', () => {
  if (programmaticBack) { programmaticBack = false; return; }
  if (historySealed) { historySealed = false; closeTopOverlay(); }
});

function openDrawer(): void {
  drawerOpen = true;
  moreOpen = false;
  searchOpen = false;
  extOpen = false;
  kindMenuOpen = false;
  drawerMenuOpen = false;
  folderMenu = null;
  newMenuOpen = false;
  document.body.classList.remove('new-menu-open');
  syncFab();
  query = '';
  sealHistory();
  renderLayers();
}

function closeDrawer(): void {
  drawerOpen = false;
  kindMenuOpen = false;
  drawerMenuOpen = false;
  folderMenu = null;
  unsealHistory();
  renderLayers();
}

function closeMore(): void {
  moreOpen = false;
  unsealHistory();
  renderLayers();
}

function openMore(): void {
  moreOpen = true;
  drawerOpen = false;
  searchOpen = false;
  extOpen = false;
  kindMenuOpen = false;
  drawerMenuOpen = false;
  folderMenu = null;
  newMenuOpen = false;
  document.body.classList.remove('new-menu-open');
  syncFab();
  sealHistory();
  renderLayers();
}

function closeSearch(): void {
  searchOpen = false;
  query = '';
  unsealHistory();
  renderLayers();
}

function openSearch(): void {
  query = '';
  searchOpen = true;
  drawerOpen = false;
  moreOpen = false;
  extOpen = false;
  kindMenuOpen = false;
  drawerMenuOpen = false;
  folderMenu = null;
  newMenuOpen = false;
  document.body.classList.remove('new-menu-open');
  syncFab();
  sealHistory();
  renderLayers();
}

/** Открыть экран «Плагины и темы» (закрывает остальные слои). */
function openExt(): void {
  extOpen = true;
  drawerOpen = false;
  moreOpen = false;
  searchOpen = false;
  kindMenuOpen = false;
  drawerMenuOpen = false;
  folderMenu = null;
  newMenuOpen = false;
  document.body.classList.remove('new-menu-open');
  syncFab();
  applyActiveTheme();
  sealHistory();
  renderLayers();
}

function closeExt(): void {
  extOpen = false;
  unsealHistory();
  renderLayers();
}

/** Выбор темы: сохранить активную в ThemeHost (БД расширений) → применить → перерисовать панель. */
async function pickTheme(id: string): Promise<void> {
  try { await themes.setActive(id); } catch (error) { alert(errorText(error)); return; }
  applyActiveTheme();
  renderLayers();
}

/** Переключатель «Вкл» плагина: ошибка активации/несовместимость остаётся в plugins.list()[i].reason. */
async function togglePlugin(id: string, on: boolean): Promise<void> {
  try { if (on) await plugins.enable(id); else await plugins.disable(id); } catch { /* причина уже в info.reason */ }
  renderLayers();
}

/** Экран «Плагины и темы»: темы (радио) + плагины (чекбокс «Вкл», причина блокировки, если есть). */
function extPanelHtml(): string {
  const activeTheme = themes.getActiveId();
  const themeRows = themes.list().map((theme) => {
    const on = theme.id === activeTheme;
    return `<button class="ext-theme${on ? ' on' : ''}" type="button" role="radio" aria-checked="${on}" data-theme="${esc(theme.id)}"><span class="ext-radio" aria-hidden="true"></span><span class="ext-item-main"><span class="ext-name">${esc(theme.name)}</span><span class="ext-version">v${esc(theme.version)}</span></span></button>`;
  }).join('');
  const pluginRows = plugins.list().map((info) => {
    const { id, name, version, description } = info.manifest;
    const blocked = !info.enabled && (!!info.reason || !info.compatible);
    return `<div class="ext-plugin${info.active ? ' on' : ''}" data-plugin="${esc(id)}">
          <label class="ext-plugin-row">
            <span class="ext-item-main"><span class="ext-name">${esc(name)}</span><span class="ext-version">v${esc(version)}</span></span>
            <span class="ext-check-text">${info.enabled ? 'Вкл' : 'Выкл'}</span>
            <input class="ext-check" type="checkbox" data-plugin="${esc(id)}" aria-label="Включить плагин ${esc(name)}"${info.enabled ? ' checked' : ''}${blocked ? ' disabled' : ''} />
          </label>
          ${description ? `<div class="ext-desc">${esc(description)}</div>` : ''}
          ${info.reason ? `<div class="ext-reason">${esc(info.reason)}</div>` : ''}
        </div>`;
  }).join('');
  return `<div class="ext-screen" id="ext-panel" role="dialog" aria-modal="true" aria-label="Плагины и темы">
      <div class="ext-sheet" role="document">
        <div class="ext-head"><h2 class="ext-heading">Плагины и темы</h2><div class="spacer"></div><button class="icon-btn" id="ext-close" type="button" aria-label="Закрыть" title="Закрыть">${icons.x}</button></div>
        <div class="ext-body">
          <section class="ext-section" id="ext-themes" aria-label="Темы">
            <h3 class="ext-section-title">Темы</h3>
            ${themeRows ? `<div class="ext-group" role="radiogroup" aria-label="Темы">${themeRows}</div>` : '<div class="ext-empty" id="ext-themes-empty">Тем пока нет</div>'}
          </section>
          <section class="ext-section" id="ext-plugins" aria-label="Плагины">
            <h3 class="ext-section-title">Плагины</h3>
            ${pluginRows || '<div class="ext-empty" id="ext-plugins-empty">Плагинов пока нет</div>'}
          </section>
        </div>
      </div>
    </div>`;
}

type AskOptions = { prompt?: boolean; defaultValue?: string; okText?: string; danger?: boolean; choices?: { value: string; label: string }[] };

/**
 * Свой confirm/prompt в светлой карточке поверх всех слоёв (вместо системных диалогов).
 * confirm → Promise<boolean>, prompt → Promise<string | null>; отмена (Escape / клик по фону / «Отмена») — false/null.
 */
function uiAsk(message: string, opts: AskOptions = {}): Promise<string | boolean | null> {
  return new Promise((resolve) => {
    const askPrompt = !!opts.prompt;
    const choices = opts.choices;
    let picked = opts.defaultValue ?? choices?.[0]?.value ?? '';
    const host = document.createElement('div');
    host.id = 'ask';
    host.className = 'ask';
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');
    host.setAttribute('aria-labelledby', 'ask-text');
    host.innerHTML = `<div class="ask-card">
        <p class="ask-text" id="ask-text">${esc(message)}</p>
        ${choices ? `<div class="ask-list" role="radiogroup" aria-labelledby="ask-text">${choices.map((c) => `<button type="button" class="ask-radio${c.value === picked ? ' on' : ''}" role="radio" aria-checked="${c.value === picked}" data-value="${esc(c.value)}"><span class="ask-radio-dot"></span><span>${esc(c.label)}</span></button>`).join('')}</div>`
          : askPrompt ? `<input class="ask-input" id="ask-input" type="text" value="${esc(opts.defaultValue ?? '')}" autocomplete="off" enterkeyhint="done" aria-label="Значение" />` : ''}
        <div class="ask-actions">
          <button type="button" class="ask-btn" id="ask-cancel">Отмена</button>
          <button type="button" class="ask-btn ${opts.danger ? 'danger' : 'primary'}" id="ask-ok">${esc(opts.okText ?? 'ОК')}</button>
        </div>
      </div>`;
    const input = host.querySelector<HTMLInputElement>('#ask-input');
    host.querySelectorAll<HTMLButtonElement>('.ask-radio').forEach((button) => button.addEventListener('click', () => {
      picked = button.dataset.value ?? '';
      host.querySelectorAll<HTMLButtonElement>('.ask-radio').forEach((other) => { other.classList.toggle('on', other === button); other.setAttribute('aria-checked', String(other === button)); });
    }));
    let settled = false;
    const close = (value: string | boolean | null) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      host.remove();
      resolve(value);
    };
    const accept = () => close(choices ? picked : askPrompt ? input?.value ?? '' : true);
    const cancel = () => close(askPrompt || choices ? null : false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); return; }
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault(); event.stopPropagation();
      if (document.activeElement instanceof HTMLElement && document.activeElement.id === 'ask-cancel') cancel();
      else accept();
    };
    host.addEventListener('click', (event) => { if (event.target === host) cancel(); });
    host.querySelector('#ask-cancel')!.addEventListener('click', cancel);
    host.querySelector('#ask-ok')!.addEventListener('click', accept);
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(host);
    if (input) { input.focus(); input.select(); } else { host.querySelector<HTMLButtonElement>('#ask-ok')!.focus(); }
  });
}

/** FAB при открытом меню плашек показывает ×, при закрытом — снова +. */
function syncFab(): void {
  const fab = app.querySelector('#new');
  if (fab) fab.innerHTML = newMenuOpen ? icons.x : icons.plus;
}

/** Закрыть стек плашек «+» (тап вне, повторный +, Escape). */
function closeNewMenu(): void {
  if (!newMenuOpen) return;
  newMenuOpen = false;
  document.body.classList.remove('new-menu-open');
  syncFab();
  unsealHistory();
  renderLayers();
}

/** FAB «+»: открыть/закрыть стек плашек «Заметка / Фото / Видео / Файл». */
function toggleNewMenu(): void {
  newMenuOpen = !newMenuOpen;
  if (newMenuOpen) {
    drawerOpen = false;
    moreOpen = false;
    searchOpen = false;
    kindMenuOpen = false;
    drawerMenuOpen = false;
    folderMenu = null;
  }
  document.body.classList.toggle('new-menu-open', newMenuOpen);
  syncFab();
  if (newMenuOpen) sealHistory(); else unsealHistory();
  renderLayers();
}

/**
 * Плашка «+»: «Заметка» создаёт заметку; «Фото/Видео/Файл» открывают системный пикер.
 * Для «Файла» — application/octet-stream: так Chrome на HyperOS открывает DocumentsUI напрямую,
 * без шторки «Камера / Фото и видео». Это обход шторки, а не медиа-трюк: у «Фото»/«Видео» чистые accept работают.
 */
function newChipAction(action: string): void {
  closeNewMenu();
  if (action === 'note') { void createFreshNote(); return; }
  picker.accept = action === 'photo' ? 'image/*' : action === 'video' ? 'video/*' : 'application/octet-stream';
  picker.value = '';
  picker.click();
}

function searchResultsHtml(): string {
  const notes = query.trim() ? core.search(query) : core.list();
  if (!notes.length) {
    const empty = query.trim() ? 'Ничего не найдено' : 'Заметок пока нет';
    const hint = query.trim() ? 'Попробуйте другое слово' : 'Создайте первую заметку кнопкой «+»';
    return `<div class="search-empty" id="search-empty"><strong>${empty}</strong><span>${hint}</span></div>`;
  }
  return notes.map((note) => {
    const snippet = searchSnippet(note.body, query);
    return `<button class="search-result" data-path="${esc(note.path)}">
        <span class="search-result-title">${esc(note.title)}</span>
        ${note.path !== `${note.title}.md` ? `<span class="search-result-path">${esc(note.path)}</span>` : ''}
        ${snippet ? `<span class="search-result-snippet">${snippet}</span>` : ''}
      </button>`;
  }).join('');
}

function bindSearchResults(): void {
  layers.querySelectorAll<HTMLButtonElement>('.search-result').forEach((button) => button.addEventListener('click', () => { void openNote(button.dataset.path!, 'read'); }));
}

/** Ввод поиска обновляет только выдачу: поле не перерисовывается, фокус и символы не теряются. */
function refreshSearchResults(): void {
  const box = layers.querySelector<HTMLElement>('#search-results');
  if (!box) return;
  box.innerHTML = searchResultsHtml();
  bindSearchResults();
  box.scrollTop = 0;
  const clear = layers.querySelector<HTMLButtonElement>('#search-clear');
  if (clear) clear.hidden = !query;
}

/* ───────────────────────── дерево файлов ───────────────────────── */

function folderRowHtml(folder: string, depth: number): string {
  const open = expanded.has(folder);
  const name = baseOf(folder);
  const actionsOpen = folderMenu === folder;
  return `<div class="folder-row" data-folder="${esc(folder)}" style="--d:${depth}">
      <button type="button" class="folder-main" data-folder="${esc(folder)}" aria-expanded="${open}">
        <span class="chev${open ? ' open' : ''}">${icons.chevronRight}</span>${open ? icons.folderOpen : icons.folder}<span class="folder-name">${esc(name)}</span>
      </button>
      <button type="button" class="row-more${actionsOpen ? ' on' : ''}" data-folder="${esc(folder)}" aria-label="Действия с папкой ${esc(name)}" title="Действия с папкой" aria-haspopup="menu" aria-expanded="${actionsOpen}">${icons.dots}</button>
    </div>`;
}

function drawerTreeHtml(): string {
  const byParent = new Map<string, string[]>();
  for (const folder of core.allFolders()) {
    const parent = dirOf(folder);
    const siblings = byParent.get(parent);
    if (siblings) siblings.push(folder); else byParent.set(parent, [folder]);
  }
  const notesByParent = new Map<string, Note[]>();
  for (const note of visibleNotes()) {
    const parent = dirOf(note.path);
    const siblings = notesByParent.get(parent);
    if (siblings) siblings.push(note); else notesByParent.set(parent, [note]);
  }
  const out: string[] = [];
  const walk = (parent: string, depth: number) => {
    const folders = (byParent.get(parent) ?? []).slice().sort((a, b) => baseOf(a).localeCompare(baseOf(b), 'ru'));
    for (const folder of folders) {
      out.push(folderRowHtml(folder, depth));
      if (expanded.has(folder)) walk(folder, depth + 1);
    }
    const notes = (notesByParent.get(parent) ?? []).slice().sort((a, b) => a.title.localeCompare(b.title, 'ru') || a.path.localeCompare(b.path, 'ru'));
    for (const note of notes) {
      out.push(`<button class="note ${note.path === activePath ? 'on' : ''}" data-path="${esc(note.path)}" style="--d:${depth}" title="${esc(note.path)}"${note.path === activePath ? ' aria-current="true"' : ''}><span class="note-title">${esc(note.title)}</span><span class="note-sub">${esc(noteSubtitle(note))}</span></button>`);
    }
  };
  walk('', 0);
  return out.join('') || `<div class="drawer-empty">${kind === 'notes' ? 'Нет заметок' : 'Нет файлов'}</div>`;
}

function kindMenuHtml(): string {
  return `<div class="kind-menu foot-pop" id="kind-menu" role="listbox" aria-label="Категория">${KINDS.map(([id, label]) => `<button class="kind ${kind === id ? 'on' : ''}" data-kind="${id}" role="option" aria-selected="${kind === id}">${KIND_ICON[id]}<span>${label}</span></button>`).join('')}</div>`;
}

function drawerMenuHtml(): string {
  return `<div class="drawer-menu-card foot-pop" id="drawer-menu" role="menu" aria-label="Новое">
      <button class="pop-item drawer-menu" id="new-root-folder" role="menuitem" data-action="new-root-folder">${icons.folderPlus}<span>Новая папка в корне</span></button>
      <button class="pop-item drawer-menu" id="new-root-note" role="menuitem" data-action="new-root-note">${icons.notePlus}<span>Новая заметка в корне</span></button>
    </div>`;
}

function folderMenuHtml(folder: string): string {
  const item = (id: string, action: string, label: string, icon: string, cls = '') => `<button class="pop-item folder-action${cls}" id="${id}" role="menuitem" data-action="${action}">${icon}<span>${label}</span></button>`;
  return `<div class="folder-menu foot-pop" id="folder-menu" role="menu" aria-label="Действия с папкой">
      <div class="pop-caption">${esc(baseOf(folder))}</div>
      ${item('folder-new-note', 'new-note', 'Новая заметка', icons.notePlus)}
      ${item('folder-new-folder', 'new-folder', 'Новая папка', icons.folderPlus)}
      ${item('folder-rename', 'rename', 'Переименовать', icons.pencil)}
      ${item('folder-move', 'move', 'Переместить', icons.move)}
      <div class="menu-sep" role="separator"></div>
      ${item('folder-delete', 'delete', 'Удалить', icons.trash, ' danger')}
    </div>`;
}

/** При открытой панели прокрутить список к активной заметке (и не трогать скролл страницы под ней). */
function revealActiveNote(): void {
  const active = layers.querySelector<HTMLElement>('.drawer-list .note.on');
  if (!active) return;
  const y = window.scrollY;
  active.scrollIntoView({ block: 'center' });
  if (window.scrollY !== y) window.scrollTo(0, y);
}

function renderLayers(): void {
  let html = '';
  if (drawerOpen) {
    const heading = KINDS.find(([id]) => id === kind)?.[1] ?? 'Заметки';
    html += `<div class="scrim" id="scrim"></div>
      <aside class="drawer on" id="drawer" aria-label="Файлы">
        <div class="drawer-head"><div class="drawer-title">Lava</div></div>
        <div class="drawer-list list" id="drawer-list">${drawerTreeHtml()}</div>
        <div class="drawer-foot">
          ${drawerMenuOpen ? drawerMenuHtml() : ''}
          ${folderMenu ? folderMenuHtml(folderMenu) : ''}
          ${kindMenuOpen ? kindMenuHtml() : ''}
          <button class="pill-btn" id="kind-toggle" aria-haspopup="listbox" aria-expanded="${kindMenuOpen}">${KIND_ICON[kind]}<span>${heading}</span>${icons.chevrons}</button>
          <button class="round-btn" id="drawer-more" aria-label="Ещё" title="Ещё" aria-haspopup="menu" aria-expanded="${drawerMenuOpen}">${icons.dots}</button>
          <button class="round-btn" id="drawer-search" aria-label="Поиск" title="Поиск">${icons.search}</button>
        </div>
      </aside>`;
  }
  if (moreOpen) {
    const editing = !!activePath && core.get(activePath) !== undefined && !reading;
    html += `<div class="more-scrim" id="more-scrim"></div>
      <div class="more-menu" id="more-menu" role="menu" aria-label="Ещё">
        <button class="menu-row" id="mode" role="menuitem" data-action="${editing ? 'read' : 'edit'}" aria-label="${editing ? 'Чтение' : 'Редактировать'}">${editing ? icons.book : icons.pencil}<span>${editing ? 'Чтение' : 'Редактировать'}</span></button>
        <div class="menu-sep" role="separator"></div>
        <button class="menu-row" id="rename-note" role="menuitem" data-action="rename">${icons.pencil}<span>Переименовать</span></button>
        <button class="menu-row" id="move-note" role="menuitem" data-action="move">${icons.move}<span>Переместить</span></button>
        <button class="menu-row" id="more-search" role="menuitem" data-action="search">${icons.search}<span>Искать везде</span></button>
        <button class="menu-row" id="settings-ext" role="menuitem" data-action="settings">${extIcon}<span>Плагины и темы</span></button>
        <div class="menu-sep" role="separator"></div>
        <button class="menu-row danger" id="delete" role="menuitem" data-action="delete">${icons.trash}<span>Удалить файл</span></button>
      </div>`;
  }
  if (extOpen) html += extPanelHtml();
  if (searchOpen) {
    html += `<div class="search-screen" id="search-screen" role="dialog" aria-modal="true" aria-label="Поиск по заметкам">
        <div class="search-top">
          <button class="icon-btn" id="search-close" aria-label="Закрыть поиск" title="Назад">${icons.arrowLeft}</button>
          <div class="search-field">
            ${icons.search}
            <input id="search" type="search" placeholder="Поиск по заметкам" aria-label="Поиск по заметкам" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" value="${esc(query)}" />
            <button class="clear-btn" id="search-clear" aria-label="Очистить" title="Очистить"${query ? '' : ' hidden'}>${icons.x}</button>
          </div>
        </div>
        <div class="search-results" id="search-results">${searchResultsHtml()}</div>
      </div>`;
  }
  if (newMenuOpen) {
    html += `<div class="new-scrim" id="new-scrim"></div>
      <div class="new-chips" id="new-chips" role="menu" aria-label="Создать">
        <button class="new-chip" id="new-note" role="menuitem" data-action="note" style="--i:0">${icons.notePlus}<span>Заметка</span></button>
        <button class="new-chip" id="new-photo" role="menuitem" data-action="photo" style="--i:1">${icons.images}<span>Фото</span></button>
        <button class="new-chip" id="new-video" role="menuitem" data-action="video" style="--i:2">${icons.videos}<span>Видео</span></button>
        <button class="new-chip" id="new-file" role="menuitem" data-action="file" style="--i:3">${icons.file}<span>Файл</span></button>
      </div>`;
  }
  layers.innerHTML = html;
  bindLayers();
  if (drawerOpen) revealActiveNote();
}

function bindLayers(): void {
  // Плашки «+»: заметка / фото / видео / файл
  layers.querySelector('#new-scrim')?.addEventListener('click', closeNewMenu);
  layers.querySelectorAll<HTMLButtonElement>('.new-chip').forEach((button) => button.addEventListener('click', () => newChipAction(button.dataset.action || '')));
  // Левая панель: дерево папок и заметок
  layers.querySelector('#scrim')?.addEventListener('click', closeDrawer);
  layers.querySelectorAll<HTMLButtonElement>('#drawer-list .folder-main').forEach((button) => button.addEventListener('click', () => {
    const folder = button.dataset.folder!;
    if (expanded.has(folder)) expanded.delete(folder); else expanded.add(folder);
    drawerMenuOpen = false;
    kindMenuOpen = false;
    folderMenu = null;
    renderLayers();
  }));
  layers.querySelectorAll<HTMLButtonElement>('#drawer-list .row-more').forEach((button) => button.addEventListener('click', () => {
    const folder = button.dataset.folder!;
    folderMenu = folderMenu === folder ? null : folder;
    drawerMenuOpen = false;
    kindMenuOpen = false;
    renderLayers();
  }));
  layers.querySelectorAll<HTMLButtonElement>('#drawer-list .note[data-path]').forEach((button) => button.addEventListener('click', () => { void openNote(button.dataset.path!, 'read'); }));
  layers.querySelector('#drawer-list')?.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if ((target && target.closest('button')) || !(drawerMenuOpen || kindMenuOpen || folderMenu)) return;
    drawerMenuOpen = false;
    kindMenuOpen = false;
    folderMenu = null;
    renderLayers();
  });
  // Футер панели: категории, «Ещё» (новое в корне), поиск
  layers.querySelector('#kind-toggle')?.addEventListener('click', () => {
    kindMenuOpen = !kindMenuOpen;
    drawerMenuOpen = false;
    folderMenu = null;
    renderLayers();
  });
  layers.querySelectorAll<HTMLButtonElement>('.kind[data-kind]').forEach((button) => button.addEventListener('click', () => { kind = button.dataset.kind as Kind; kindMenuOpen = false; renderLayers(); }));
  layers.querySelector('#drawer-more')?.addEventListener('click', () => {
    drawerMenuOpen = !drawerMenuOpen;
    kindMenuOpen = false;
    folderMenu = null;
    renderLayers();
  });
  layers.querySelector('#drawer-menu')?.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('.drawer-menu');
    if (!button) return;
    if (button.dataset.action === 'new-root-folder') void createFolderIn('');
    else if (button.dataset.action === 'new-root-note') void createNoteIn('');
  });
  layers.querySelector('#folder-menu')?.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('.folder-action');
    if (!button || !folderMenu) return;
    const folder = folderMenu;
    const action = button.dataset.action;
    if (action === 'new-note') void createNoteIn(folder);
    else if (action === 'new-folder') void createFolderIn(folder);
    else if (action === 'rename') void renameFolder(folder);
    else if (action === 'move') void moveFolderAction(folder);
    else if (action === 'delete') void deleteFolderAction(folder);
  });
  layers.querySelector('#drawer-search')?.addEventListener('click', openSearch);
  // Меню «Ещё» текущей заметки
  layers.querySelector('#more-scrim')?.addEventListener('click', closeMore);
  layers.querySelector('#mode')?.addEventListener('click', () => { void toggleMode(); });
  layers.querySelector('#rename-note')?.addEventListener('click', () => { void renameActiveNote(); });
  layers.querySelector('#move-note')?.addEventListener('click', () => { void moveActiveNote(); });
  layers.querySelector('#more-search')?.addEventListener('click', openSearch);
  // «Плагины и темы»: открытие из меню «Ещё», закрытие, выбор темы, переключатели плагинов
  layers.querySelector('#settings-ext')?.addEventListener('click', openExt);
  layers.querySelector('#ext-close')?.addEventListener('click', closeExt);
  layers.querySelector('#ext-panel')?.addEventListener('click', (event) => { if (event.target === event.currentTarget) closeExt(); });
  layers.querySelectorAll<HTMLButtonElement>('.ext-theme[data-theme]').forEach((button) => button.addEventListener('click', () => { void pickTheme(button.dataset.theme!); }));
  layers.querySelectorAll<HTMLInputElement>('.ext-check[data-plugin]').forEach((box) => box.addEventListener('change', () => { void togglePlugin(box.dataset.plugin!, box.checked); }));
  layers.querySelector('#delete')?.addEventListener('click', () => { void deleteActive(); });
  // Поиск
  const input = layers.querySelector<HTMLInputElement>('#search');
  if (input) {
    input.addEventListener('input', () => { query = input.value; refreshSearchResults(); });
    input.focus();
  }
  layers.querySelector('#search-close')?.addEventListener('click', closeSearch);
  layers.querySelector('#search-clear')?.addEventListener('click', () => {
    query = '';
    if (input) { input.value = ''; input.focus(); }
    refreshSearchResults();
  });
  bindSearchResults();
}

/* ───────────────────────── действия с заметками ───────────────────────── */

/** Открыть заметку в чтении (или редакторе), сохранив правки текущего редактора. */
async function openNote(path: string, mode: Mode): Promise<void> {
  if (!core.get(path)) return;
  if (flushEditor) await flushEditor();
  if (!core.get(path)) return;
  activePath = path;
  reading = mode === 'read';
  query = '';
  expandPath(dirOf(path));
  closeLayers();
  render();
}

async function toggleMode(): Promise<void> {
  if (!activePath || !core.get(activePath)) return;
  if (!reading) {
    if (flushEditor) await flushEditor();
    if (!core.get(activePath)) return;
    reading = true;
  } else {
    reading = false;
  }
  moreOpen = false;
  render();
}

async function deleteActive(): Promise<void> {
  const path = activePath;
  if (!path || !core.get(path)) return;
  moreOpen = false;
  renderLayers();
  if (!(await uiAsk('Удалить заметку?', { okText: 'Удалить', danger: true }))) return;
  clearTimeout(saveTimer);
  flushEditor = null;
  await core.remove(path);
  activePath = null;
  reading = true;
  const next = core.list()[0];
  if (next) { activePath = next.path; expandPath(dirOf(next.path)); }
  render();
}

/** Плашка «Заметка»: «Заметка <дата>.md» в корне → редактор (то, что раньше делал FAB «+»). */
async function createFreshNote(): Promise<Note | null> {
  if (flushEditor) await flushEditor();
  const stamp = new Date().toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  // Путь с точностью до минуты может быть занят — тогда добавляем номер, чтобы не терять новую заметку.
  let path = `Заметка ${stamp}.md`;
  for (let n = 2; core.get(path); n++) path = `Заметка ${stamp} (${n}).md`;
  try {
    const note = await core.create({ path, title: 'Новая заметка', body: '' });
    activePath = note.path;
    reading = false;
    query = '';
    focusTitleOnce = true;
    closeLayers();
    render();
    return note;
  } catch { return null; }
}

/** «Новая заметка» в папке ('' — корень): «Новая заметка.md», при коллизии номер, открыть редактор. */
async function createNoteIn(folder: string): Promise<void> {
  drawerMenuOpen = false;
  folderMenu = null;
  kindMenuOpen = false;
  if (flushEditor) await flushEditor();
  const prefix = folder ? `${folder}/` : '';
  let path = `${prefix}Новая заметка.md`;
  for (let n = 2; core.get(path); n++) path = `${prefix}Новая заметка ${n}.md`;
  try {
    const note = await core.create({ path, title: 'Новая заметка', body: '' });
    expandPath(folder);
    activePath = note.path;
    reading = false;
    query = '';
    focusTitleOnce = true;
    closeLayers();
    render();
  } catch (error) { alert(errorText(error)); renderLayers(); }
}

/* ───────────────────────── вложения (v0.5) ───────────────────────── */

/** Освободить object URL'ы медиа текущего экрана (при перерисовке/уходе). */
function releaseEmbeds(): void {
  for (const url of embedUrls) URL.revokeObjectURL(url);
  embedUrls.length = 0;
}

/** Гидратация placeholder'ов .embed[data-embed]: кнопка удаления сразу, затем blob из ядра → object URL → медиа. */
async function hydrateEmbeds(container: HTMLElement): Promise<void> {
  const nodes = [...container.querySelectorAll<HTMLElement>('.embed[data-embed]')];
  // 1) Синхронно: у каждого embed есть кнопка удаления ещё до прихода blob (и у отсутствующих вложений тоже).
  for (const el of nodes) {
    if (el.querySelector('.embed-remove')) continue;
    const path = el.dataset.embed ?? '';
    const name = path.split('/').pop() || path;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'embed-remove';
    button.dataset.embed = path;
    button.setAttribute('aria-label', `Удалить вложение ${name}`);
    button.title = 'Удалить вложение';
    button.innerHTML = icons.x;
    button.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); void removeEmbed(path, el); });
    el.appendChild(button);
  }
  // 2) Асинхронно: медиа / заглушка (в .embed-body, чтобы не затереть кнопку).
  for (const el of nodes) {
    if (el.dataset.hydrated) continue;
    el.dataset.hydrated = '1';
    const path = el.dataset.embed ?? '';
    const body = document.createElement('div');
    body.className = 'embed-body';
    try {
      const blob = await core.getAttachment(path);
      if (!el.isConnected) continue;
      if (!blob) {
        body.classList.add('embed-missing');
        body.textContent = 'Вложение не найдено';
      } else {
        const name = path.split('/').pop() || path;
        const ext = name.split('.').pop()?.toLowerCase() ?? '';
        const type = blob.type.toLowerCase();
        const kind = type.startsWith('video/') || (!type && /^(mp4|webm|mov|mkv|m4v)$/.test(ext)) ? 'video'
          : type.startsWith('image/') || (!type && /^(png|jpe?g|webp|gif|bmp|svg)$/.test(ext)) ? 'image'
          : type.startsWith('audio/') || (!type && /^(mp3|wav|ogg|m4a|aac|flac)$/.test(ext)) ? 'audio'
          : 'file';
        const url = URL.createObjectURL(blob);
        embedUrls.push(url);
        if (kind === 'video') body.innerHTML = `<video class="embed-media" controls playsinline preload="metadata" src="${url}"></video>`;
        else if (kind === 'image') body.innerHTML = `<img class="embed-media" alt="${esc(name)}" src="${url}" loading="lazy" />`;
        else if (kind === 'audio') body.innerHTML = `<audio class="embed-media" controls preload="metadata" src="${url}"></audio>`;
        else body.innerHTML = `<a class="embed-file" href="${url}" target="_blank" rel="noopener" download="${esc(name)}">${esc(name)}</a>`;
      }
    } catch {
      body.classList.add('embed-missing');
      body.textContent = 'Вложение не найдено';
    }
    el.appendChild(body);
  }
}

/** Убрать из body все вхождения ![[path]] / ![[path|алиас]]; строки, где был только embed, удаляются целиком. */
function stripEmbeds(body: string, path: string): string {
  const re = new RegExp('!\\[\\[' + path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\|[^\\]\\n]*)?\\]\\]', 'g');
  const out: string[] = [];
  for (const line of body.split('\n')) {
    if (!line.includes('![[')) { out.push(line); continue; }
    const replaced = line.replace(re, '');
    if (replaced === line) { out.push(line); continue; }
    if (!replaced.trim()) continue;
    const cleaned = replaced.replace(/[ \t]{2,}/g, ' ').trimEnd();
    out.push(line.startsWith('![[') ? cleaned.replace(/^[ \t]+/, '') : cleaned);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Удалить вложение: в чтении — все вхождения пути; в редакторе — только нажатый embed-блок. Blob — если ссылок не осталось. */
async function removeEmbed(path: string, block?: Element | null): Promise<void> {
  const notePath = activePath;
  if (!notePath || !core.get(notePath)) return;
  const name = path.split('/').pop() || path;
  if (!(await uiAsk(`Удалить вложение «${name}»?`, { okText: 'Удалить', danger: true }))) return;
  try {
    if (!reading) {
      // Редактор: убираем ровно этот блок вложения; соседние текстовые блоки склеиваем через перевод строки.
      const root = app.querySelector<HTMLElement>('#editor-blocks');
      let embedEl: HTMLElement | null = block instanceof HTMLElement && block.classList.contains('embed') && block.isConnected ? block : null;
      if (!embedEl && root) {
        for (const child of root.children) {
          if (child instanceof HTMLElement && child.classList.contains('embed') && child.dataset.embed === path) { embedEl = child; break; }
        }
      }
      if (!root || !embedEl) return;
      const prev = embedEl.previousElementSibling;
      const next = embedEl.nextElementSibling;
      let merged: HTMLTextAreaElement | null = null;
      if (prev instanceof HTMLTextAreaElement) merged = prev;
      if (next instanceof HTMLTextAreaElement) {
        if (merged) { merged.value = `${merged.value}\n${next.value}`; next.remove(); }
        else merged = next;
      }
      embedEl.remove();
      if (!merged) {
        merged = document.createElement('textarea');
        merged.className = 'edit-text';
        merged.rows = 1;
        merged.placeholder = 'Пиши здесь…';
        merged.setAttribute('aria-label', 'Текст заметки');
        root.appendChild(merged);
      }
      autoGrow(merged);
      await flushEditor?.();
    } else {
      // Чтение: обновляем body в ядре, перерисовываем чтение и возвращаем прежний scroll.
      const note = core.get(notePath);
      if (!note) return;
      const next = stripEmbeds(note.body, path);
      if (next === note.body) return;
      const scrollTop = window.scrollY;
      await core.update(notePath, { title: note.title, body: next });
      render();
      await embedDone;
      await settleMedia(app);
      window.scrollTo(0, scrollTop);
      // Если восстановленный скролл оставил шапку частично скрытой — встаём в начало (читаем, не редактор).
      if (window.scrollY > 0 && window.scrollY < 120) window.scrollTo(0, 0);
    }
    // Blob удаляем только если на путь больше не ссылается ни одна заметка.
    const referenced = core.list().some((note) => note.attachments.some((a) => a.path === path));
    if (!referenced) await core.deleteAttachment(path);
  } catch (error) {
    alert(errorText(error));
  }
}

function appendEmbed(body: string, path: string): string {
  const sep = body.length && !body.endsWith('\n') ? '\n' : '';
  return `${body}${sep}![[${path}]]\n`;
}

/**
 * Вложение из любого пикера (#attach в редакторе; плашки «Фото/Видео/Файл» у FAB):
 * в редакторе — добавляем embed-блок в конец и новый пустой текстовый блок под ним;
 * в чтении — сохраняем и переходим в редактор с фокусом в текстовом блоке под вложением;
 * если открытой заметки нет — создаём новую и вкладываем туда.
 */
async function attachFile(file: File): Promise<void> {
  try {
    if (!activePath || !core.get(activePath)) {
      const created = await createFreshNote();
      if (!created) return;
    }
    const path = activePath!;
    const editing = !reading;
    const status = editing ? app.querySelector<HTMLSpanElement>('#status') : null;
    if (status) { status.textContent = 'Добавляю вложение…'; status.className = 'sub'; }
    const ref = await core.addAttachment(file.name || 'attachment', file);
    if (activePath !== path) {
      // Пока файл сохранялся, пользователь ушёл с заметки: дописываем ссылку в сохранённую версию.
      const note = core.get(path);
      if (note) await core.update(path, { title: note.title, body: appendEmbed(note.body, ref.path) });
      return;
    }
    if (!reading) {
      const root = app.querySelector<HTMLElement>('#editor-blocks');
      if (root && root.isConnected && flushEditor) {
        // Вложение — в конец: после последнего текстового блока + новый пустой блок под ним (чтобы печатать ниже).
        const embedEl = document.createElement('div');
        embedEl.className = 'embed';
        embedEl.dataset.embed = ref.path;
        const tail = document.createElement('textarea');
        tail.className = 'edit-text';
        tail.rows = 1;
        tail.placeholder = 'Пиши здесь…';
        tail.setAttribute('aria-label', 'Текст заметки');
        root.append(embedEl, tail);
        autoGrow(tail);
        await hydrateEmbeds(root);
        await flushEditor();
        await settleMedia(root);
        focusBodyEnd(tail);
        revealBlock(embedEl, tail);
        return;
      }
      const note = core.get(path);
      if (!note) return;
      await core.update(path, { title: note.title, body: appendEmbed(note.body, ref.path) });
      render();
      return;
    }
    // Режим чтения: вкладываем в заметку и переходим в редактор — можно сразу печатать под вложением.
    const note = core.get(path);
    if (!note) return;
    await core.update(path, { title: note.title, body: appendEmbed(note.body, ref.path) });
    reading = false;
    render();
    const root = app.querySelector<HTMLElement>('#editor-blocks');
    await embedDone;
    await settleMedia(root ?? app);
    const areas = root ? [...root.querySelectorAll<HTMLTextAreaElement>('.edit-text')] : [];
    const tail = areas[areas.length - 1];
    if (tail) focusBodyEnd(tail);
    const lastEmbed = root ? [...root.querySelectorAll<HTMLElement>('.embed')].pop() : null;
    if (lastEmbed) revealBlock(lastEmbed, tail);
  } catch (error) {
    const status = app.querySelector<HTMLSpanElement>('#status');
    if (status && status.isConnected) { status.textContent = 'Не удалось добавить вложение'; status.className = 'sub err'; }
    alert(`Не удалось добавить вложение: ${errorText(error)}`);
  }
}

/** Переименовать текущую заметку: новый базовый имя файла, title = новое имя; заметка остаётся открытой. */
async function renameActiveNote(): Promise<void> {
  const path = activePath;
  if (!path || !core.get(path)) return;
  moreOpen = false;
  renderLayers();
  const dir = dirOf(path);
  const current = stemOf(path);
  const raw = await uiAsk('Новое имя заметки', { prompt: true, defaultValue: current, okText: 'Переименовать' });
  if (typeof raw !== 'string') { renderLayers(); return; }
  const name = leafName(raw, true);
  if (!name) { alert('Некорректное имя заметки'); renderLayers(); return; }
  if (name === current) { renderLayers(); return; }
  const next = dir ? `${dir}/${name}.md` : `${name}.md`;
  if (core.get(next)) { alert(`Заметка уже есть: ${next}`); renderLayers(); return; }
  try {
    if (flushEditor) await flushEditor();
    if (!core.get(path)) { renderLayers(); return; }
    await core.move(path, next);
    activePath = next;
    expandPath(dir);
    await core.update(next, { title: name });
  } catch (error) { alert(errorText(error)); }
  render();
}

/** Переместить текущую заметку: выбор папки назначения из списка (Корень + все папки). */
async function moveActiveNote(): Promise<void> {
  const path = activePath;
  if (!path || !core.get(path)) return;
  moreOpen = false;
  renderLayers();
  const file = baseOf(path);
  const dest = await uiAsk('Куда переместить?', {
    choices: [{ value: '', label: 'Корень' }, ...core.allFolders().map((folder) => ({ value: folder, label: folder }))],
    defaultValue: dirOf(path),
    okText: 'Переместить',
  });
  if (typeof dest !== 'string') { renderLayers(); return; }
  const next = dest ? `${dest}/${file}` : file;
  if (next === path) { renderLayers(); return; }
  if (core.get(next)) { alert(`Заметка уже есть: ${next}`); renderLayers(); return; }
  try {
    if (flushEditor) await flushEditor();
    if (!core.get(path)) { renderLayers(); return; }
    await core.move(path, next);
    activePath = next;
    expandPath(dirOf(next));
  } catch (error) { alert(errorText(error)); }
  render();
}

/* ───────────────────────── действия с папками ───────────────────────── */

/** Новая папка в parentFolder ('' — корень): prompt с именем одного сегмента. */
async function createFolderIn(parentFolder: string): Promise<void> {
  drawerMenuOpen = false;
  folderMenu = null;
  kindMenuOpen = false;
  renderLayers();
  const raw = await uiAsk(parentFolder ? `Имя новой папки в «${baseOf(parentFolder)}»` : 'Имя новой папки', { prompt: true, defaultValue: 'Новая папка', okText: 'Создать папку' });
  if (typeof raw !== 'string') { renderLayers(); return; }
  const name = leafName(raw, false);
  if (!name) { alert('Некорректное имя папки'); renderLayers(); return; }
  const path = parentFolder ? `${parentFolder}/${name}` : name;
  if (folderTaken(path)) { alert(`Папка уже есть: ${path}`); renderLayers(); return; }
  try {
    await core.createFolder(path);
    expandPath(parentFolder);
    expandPath(path);
  } catch (error) { alert(errorText(error)); }
  renderLayers();
}

/** Переименовать папку: prompt нового basename. */
async function renameFolder(folder: string): Promise<void> {
  folderMenu = null;
  drawerMenuOpen = false;
  kindMenuOpen = false;
  renderLayers();
  const parent = dirOf(folder);
  const oldName = baseOf(folder);
  const raw = await uiAsk('Новое имя папки', { prompt: true, defaultValue: oldName, okText: 'Переименовать' });
  if (typeof raw !== 'string') { renderLayers(); return; }
  const name = leafName(raw, false);
  if (!name) { alert('Некорректное имя папки'); renderLayers(); return; }
  const next = parent ? `${parent}/${name}` : name;
  if (next === folder) { renderLayers(); return; }
  if (folderTaken(next)) { alert(`Папка уже есть: ${next}`); renderLayers(); return; }
  const affected = !!activePath && isUnder(activePath, folder);
  try {
    if (affected && flushEditor) await flushEditor();
    await core.moveFolder(folder, next);
    remapExpanded(folder, next);
    if (affected && activePath) activePath = next + activePath.slice(folder.length);
  } catch (error) { alert(errorText(error)); }
  if (affected) render(); else renderLayers();
}

/** Переместить папку: выбор папки назначения из списка (Корень + все папки, кроме себя и своих подпапок). */
async function moveFolderAction(folder: string): Promise<void> {
  folderMenu = null;
  drawerMenuOpen = false;
  kindMenuOpen = false;
  renderLayers();
  const name = baseOf(folder);
  const dest = await uiAsk(`Куда переместить папку «${name}»?`, {
    choices: [{ value: '', label: 'Корень' }, ...core.allFolders().filter((f) => f !== folder && !f.startsWith(folder + '/')).map((f) => ({ value: f, label: f }))],
    defaultValue: dirOf(folder),
    okText: 'Переместить',
  });
  if (typeof dest !== 'string') { renderLayers(); return; }
  const next = dest ? `${dest}/${name}` : name;
  if (next === folder) { renderLayers(); return; }
  if (folderTaken(next)) { alert(`Папка уже есть: ${next}`); renderLayers(); return; }
  const affected = !!activePath && isUnder(activePath, folder);
  try {
    if (affected && flushEditor) await flushEditor();
    await core.moveFolder(folder, next);
    remapExpanded(folder, next);
    if (affected && activePath) activePath = next + activePath.slice(folder.length);
    expandPath(dirOf(next));
  } catch (error) { alert(errorText(error)); }
  if (affected) render(); else renderLayers();
}

/** Удалить папку: пустую — confirm без содержимого; непустую — предупреждение и recursive=true. */
async function deleteFolderAction(folder: string): Promise<void> {
  folderMenu = null;
  drawerMenuOpen = false;
  kindMenuOpen = false;
  renderLayers();
  const inside = core.list().filter((note) => note.path.startsWith(folder + '/'));
  const subfolders = core.allFolders().filter((sub) => sub.startsWith(folder + '/'));
  const hasContent = inside.length > 0 || subfolders.length > 0;
  const question = hasContent
    ? `Удалить папку «${baseOf(folder)}» вместе со всем содержимым (заметок: ${inside.length}, подпапок: ${subfolders.length})?`
    : `Удалить пустую папку «${baseOf(folder)}»?`;
  if (!(await uiAsk(question, { okText: 'Удалить', danger: true }))) { renderLayers(); return; }
  const affected = !!activePath && activePath.startsWith(folder + '/');
  if (affected) clearTimeout(saveTimer);
  try {
    await core.removeFolder(folder, hasContent);
  } catch (error) { alert(errorText(error)); renderLayers(); return; }
  for (const path of [...expanded]) if (path === folder || path.startsWith(folder + '/')) expanded.delete(path);
  if (affected) {
    activePath = null;
    reading = true;
    const next = core.list()[0];
    if (next) { activePath = next.path; expandPath(dirOf(next.path)); }
    render();
    return;
  }
  renderLayers();
}

window.addEventListener('pagehide', releaseEmbeds);

/* Плавающие док и FAB прячем при прокрутке вниз (не перекрывают контент), показываем при прокрутке вверх/у верха. */
let lastScrollY = window.scrollY;
window.addEventListener('scroll', () => {
  const y = window.scrollY;
  if (y > lastScrollY + 8 && y > 140) document.body.classList.add('dock-hidden');
  else if (y < lastScrollY - 8 || y < 40) document.body.classList.remove('dock-hidden');
  lastScrollY = y;
}, { passive: true });

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (extOpen) { closeExt(); return; }
  if (newMenuOpen) { closeNewMenu(); return; }
  if (searchOpen) closeSearch();
  else if (moreOpen) { closeMore(); }
  else if (drawerOpen) {
    if (drawerMenuOpen || kindMenuOpen || folderMenu) {
      drawerMenuOpen = false;
      kindMenuOpen = false;
      folderMenu = null;
      renderLayers();
    } else closeDrawer();
  }
});

const WELCOME = [
  '# Добро пожаловать',
  '',
  'Это ваше хранилище **Lava** — заметки живут локально, на этом устройстве.',
  '',
  'Нажмите «+», чтобы создать заметку. Список всех заметок — по иконке слева, поиск — по лупе внизу.',
].join('\n');

void (async () => {
  await core.init();
  await plugins.init();
  await themes.init();
  applyActiveTheme();
  if (core.list().length === 0) await core.create({ path: 'Добро пожаловать.md', title: 'Добро пожаловать', body: WELCOME });
  const first = core.list()[0];
  activePath = first?.path ?? null;
  reading = true;
  if (activePath) expandPath(dirOf(activePath));
  render();
  if ('serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js');
})();
