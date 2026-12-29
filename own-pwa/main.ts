import { LavaCore } from '../src/own-core/core';
import type { Note } from '../src/own-core/model';
import { IndexedDbStorage } from '../src/own-core/indexedDbStorage';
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
let activePath: string | null = null;
let reading = false;
let drawerOpen = false;
let moreOpen = false;
let searchOpen = false;
let kindMenuOpen = false;
let query = '';
let kind: Kind = 'notes';
let saveTimer: number | undefined;
/** Немедленно сохранить правки открытого редактора (пока его DOM жив). */
let flushEditor: (() => Promise<void>) | null = null;

const esc = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const plain = (body: string) => body.replace(/^---[\s\S]*?---\s*/u, '').replace(/^#{1,6}\s+/gm, '').replace(/\s+/g, ' ').trim();

/** Нормализация ссылки: значение из ядра может быть путём, заметкой или пустым. */
function linkPath(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (value && typeof value === 'object' && typeof (value as { path?: unknown }).path === 'string') return (value as { path: string }).path;
  return null;
}

/** Локальный резолв на случай, когда в ядре ещё нет resolveLink/resolveWikilink. */
function localResolve(target: string): string | null {
  const norm = (value: string) => value.trim().replace(/\\/g, '/').replace(/\.md$/i, '').replace(/^\/+/, '').toLowerCase();
  const wanted = norm(target);
  if (!wanted) return null;
  const notes = core.list();
  const byPath = notes.find((note) => norm(note.path) === wanted);
  if (byPath) return byPath.path;
  const byTitle = notes.find((note) => norm(note.title) === wanted);
  if (byTitle) return byTitle.path;
  const byName = notes.find((note) => norm(note.path.split('/').pop() ?? '') === wanted);
  return byName?.path ?? null;
}

/** Ссылка на заметку: сначала метод ядра (resolveLink или resolveWikilink), затем локальный резолв. */
function resolveLink(target: string, fromPath?: string): string | null {
  const name = target.split('#')[0].trim();
  if (!name) return null;
  const methods = core as unknown as { resolveLink?: (value: string, from?: string) => unknown; resolveWikilink?: (value: string, from?: string) => unknown };
  for (const method of [methods.resolveLink, methods.resolveWikilink]) {
    if (typeof method !== 'function') continue;
    try {
      const hit = linkPath(method.call(core, name, fromPath));
      const note = hit ? core.get(hit) : undefined;
      if (note) return note.path;
    } catch { /* метод ядра недоступен или бросил — уходим в локальный резолв */ }
  }
  const local = localResolve(name);
  return local ? core.get(local)?.path ?? null : null;
}

function notesForView(): Note[] {
  const kindFilter = (note: Note) => kind === 'notes' || note.attachments.some((a) => a.kind === (kind === 'images' ? 'image' : kind === 'videos' ? 'video' : 'audio'));
  if (query.trim()) return core.search(query).filter(kindFilter);
  return core.filter(kind);
}

/* ───────────────────────── базовая разметка ───────────────────────── */

function topBarHtml(editing = false): string {
  return `<header class="note-top">
      <button class="icon-btn" id="menu" aria-label="Открыть файлы" title="Файлы">${icons.sidebar}</button>
      <div class="spacer"></div>
      ${editing ? `<button class="icon-btn" id="save" aria-label="Сохранить" title="Сохранить">${icons.check}</button>` : ''}
      <button class="icon-btn" id="more" aria-label="Ещё" title="Ещё" aria-haspopup="menu">${icons.dots}</button>
    </header>`;
}

function dockHtml(tabs: number): string {
  return `<div class="dock" role="toolbar" aria-label="Вкладки и поиск">
      <span class="tab-count" role="img" aria-label="Открыто вкладок: ${tabs}" title="Открыто вкладок: ${tabs}"><span>${tabs}</span></span>
      <button class="dock-search" id="search-open" aria-label="Поиск" title="Поиск">${icons.search}</button>
    </div>
    <button class="fab" id="new" aria-label="Новая заметка" title="Новая заметка">${icons.plus}</button>`;
}

function bindTop(): void {
  app.querySelector('#menu')?.addEventListener('click', openDrawer);
  app.querySelector('#more')?.addEventListener('click', openMore);
}

function bindDock(): void {
  app.querySelector('#search-open')?.addEventListener('click', openSearch);
  app.querySelector('#new')?.addEventListener('click', () => { void createNote(); });
}

function render(): void {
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
  let html = renderMarkdown(note.body, (target) => resolveLink(target, note.path));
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
    render();
    if (section) {
      const wanted = section.trim().toLowerCase();
      const heading = [...app.querySelectorAll<HTMLElement>('.reader h1, .reader h2, .reader h3, .reader h4, .reader h5, .reader h6')].find((el) => (el.textContent ?? '').trim().toLowerCase() === wanted);
      heading?.scrollIntoView({ block: 'start' });
    }
  }));
}

/* ───────────────────────── редактор ───────────────────────── */

function renderEditor(note: Note): void {
  app.innerHTML = `
    ${topBarHtml(true)}
    <main class="editor">
      <input id="title" value="${esc(note.title)}" placeholder="Название" aria-label="Название" enterkeyhint="done" />
      <div class="editor-status"><span class="sub" id="status">Сохранено локально</span></div>
      <textarea id="body" placeholder="Пиши здесь…" aria-label="Текст заметки">${esc(note.body)}</textarea>
    </main>
    ${dockHtml(1)}`;
  bindTop();
  bindDock();
  const title = app.querySelector<HTMLInputElement>('#title')!;
  const body = app.querySelector<HTMLTextAreaElement>('#body')!;
  const status = app.querySelector<HTMLSpanElement>('#status')!;
  const save = async () => {
    if (!core.get(activePath!)) return;
    await core.update(activePath!, { title: title.value.trim() || 'Без названия', body: body.value });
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
  body.addEventListener('input', changed);
  app.querySelector('#save')!.addEventListener('click', () => { void flushEditor?.(); });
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
  kindMenuOpen = false;
}

function openDrawer(): void {
  drawerOpen = true;
  moreOpen = false;
  searchOpen = false;
  kindMenuOpen = false;
  query = '';
  renderLayers();
}

function closeDrawer(): void {
  drawerOpen = false;
  kindMenuOpen = false;
  renderLayers();
}

function openMore(): void {
  moreOpen = true;
  drawerOpen = false;
  searchOpen = false;
  kindMenuOpen = false;
  renderLayers();
}

function closeMore(): void {
  moreOpen = false;
  renderLayers();
}

function openSearch(): void {
  query = '';
  searchOpen = true;
  drawerOpen = false;
  moreOpen = false;
  kindMenuOpen = false;
  renderLayers();
}

function closeSearch(): void {
  searchOpen = false;
  query = '';
  renderLayers();
}

function searchResultsHtml(): string {
  const notes = query.trim() ? core.search(query) : core.list();
  if (!notes.length) {
    const empty = query.trim() ? 'Ничего не найдено' : 'Заметок пока нет';
    const hint = query.trim() ? 'Попробуйте другое слово' : 'Создайте первую заметку кнопкой «+»';
    return `<div class="search-empty" id="search-empty"><strong>${empty}</strong><span>${hint}</span></div>`;
  }
  return notes.map((note) => {
    const snippet = plain(note.body).slice(0, 110);
    return `<button class="search-result" data-path="${esc(note.path)}">
        <span class="search-result-title">${esc(note.title)}</span>
        ${note.path !== `${note.title}.md` ? `<span class="search-result-path">${esc(note.path)}</span>` : ''}
        ${snippet ? `<span class="search-result-snippet">${esc(snippet)}</span>` : ''}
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

function renderLayers(): void {
  let html = '';
  if (drawerOpen) {
    const notes = notesForView();
    const heading = KINDS.find(([id]) => id === kind)?.[1] ?? 'Заметки';
    html += `<div class="scrim" id="scrim"></div>
      <aside class="drawer on" id="drawer" aria-label="Файлы">
        <div class="drawer-head"><div class="drawer-title">Lava</div></div>
        <div class="drawer-list list" id="drawer-list">${notes.map((note) => `<button class="note ${note.path === activePath ? 'on' : ''}" data-path="${esc(note.path)}"${note.path === activePath ? ' aria-current="true"' : ''}>${esc(note.title)}</button>`).join('') || '<div class="drawer-empty">Нет заметок</div>'}</div>
        <div class="drawer-foot">
          ${kindMenuOpen ? `<div class="kind-menu" role="listbox" aria-label="Категория">${KINDS.map(([id, label]) => `<button class="kind ${kind === id ? 'on' : ''}" data-kind="${id}" role="option" aria-selected="${kind === id}">${KIND_ICON[id]}<span>${label}</span></button>`).join('')}</div>` : ''}
          <button class="pill-btn" id="kind-toggle" aria-haspopup="listbox" aria-expanded="${kindMenuOpen}">${KIND_ICON[kind]}<span>${heading}</span>${icons.chevrons}</button>
          <button class="round-btn" id="drawer-search" aria-label="Поиск" title="Поиск">${icons.search}</button>
        </div>
      </aside>`;
  }
  if (moreOpen) {
    const editing = !!activePath && core.get(activePath) !== undefined && !reading;
    html += `<div class="more-scrim" id="more-scrim"></div>
      <div class="more-menu" id="more-menu" role="menu" aria-label="Ещё">
        <button class="menu-row" id="mode" role="menuitem" data-action="${editing ? 'read' : 'edit'}" aria-label="${editing ? 'Чтение' : 'Редактировать'}">${editing ? icons.book : icons.pencil}<span>${editing ? 'Чтение' : 'Редактировать'}</span></button>
        <button class="menu-row" id="more-search" role="menuitem" data-action="search">${icons.search}<span>Найти</span></button>
        <div class="menu-sep" role="separator"></div>
        <button class="menu-row danger" id="delete" role="menuitem" data-action="delete">${icons.trash}<span>Удалить файл</span></button>
      </div>`;
  }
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
  layers.innerHTML = html;
  bindLayers();
}

function bindLayers(): void {
  // Левая панель
  layers.querySelector('#scrim')?.addEventListener('click', closeDrawer);
  layers.querySelectorAll<HTMLButtonElement>('#drawer-list .note[data-path]').forEach((button) => button.addEventListener('click', () => { void openNote(button.dataset.path!, 'read'); }));
  layers.querySelector('#kind-toggle')?.addEventListener('click', () => { kindMenuOpen = !kindMenuOpen; renderLayers(); });
  layers.querySelectorAll<HTMLButtonElement>('.kind[data-kind]').forEach((button) => button.addEventListener('click', () => { kind = button.dataset.kind as Kind; kindMenuOpen = false; renderLayers(); }));
  layers.querySelector('#drawer-search')?.addEventListener('click', openSearch);
  // Меню «Ещё»
  layers.querySelector('#more-scrim')?.addEventListener('click', closeMore);
  layers.querySelector('#mode')?.addEventListener('click', () => { void toggleMode(); });
  layers.querySelector('#more-search')?.addEventListener('click', openSearch);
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

/* ───────────────────────── действия ───────────────────────── */

/** Открыть заметку в чтении (или редакторе), сохранив правки текущего редактора. */
async function openNote(path: string, mode: Mode): Promise<void> {
  if (!core.get(path)) return;
  if (flushEditor) await flushEditor();
  if (!core.get(path)) return;
  activePath = path;
  reading = mode === 'read';
  query = '';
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
  if (!confirm('Удалить заметку?')) return;
  clearTimeout(saveTimer);
  flushEditor = null;
  await core.remove(path);
  activePath = null;
  reading = true;
  moreOpen = false;
  const next = core.list()[0];
  if (next) activePath = next.path;
  render();
}

async function createNote(): Promise<void> {
  if (flushEditor) await flushEditor();
  const stamp = new Date().toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  // Путь с точностью до минуты может быть занят — тогда добавляем номер, чтобы не терять новую заметку.
  let path = `Заметка ${stamp}.md`;
  for (let n = 2; core.get(path); n++) path = `Заметка ${stamp} (${n}).md`;
  try {
    const note = await core.create({ path, title: 'Новая заметка', body: '# Новая заметка\n\n' });
    activePath = note.path;
    reading = false;
    query = '';
    closeLayers();
    render();
  } catch { /* не удалось — остаёмся на текущем экране */ }
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (searchOpen) closeSearch();
  else if (moreOpen) { moreOpen = false; renderLayers(); }
  else if (drawerOpen) { drawerOpen = false; kindMenuOpen = false; renderLayers(); }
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
  if (core.list().length === 0) await core.create({ path: 'Добро пожаловать.md', title: 'Добро пожаловать', body: WELCOME });
  const first = core.list()[0];
  activePath = first?.path ?? null;
  reading = true;
  render();
  if ('serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js');
})();
