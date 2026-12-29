import { LavaCore } from '../src/own-core/core';
import type { Note } from '../src/own-core/model';
import { IndexedDbStorage } from '../src/own-core/indexedDbStorage';
import { renderMarkdown } from './markdown-view';
import './theme.css';

type Kind = 'notes' | 'audio' | 'images' | 'videos';
type Mode = 'read' | 'edit';
const KINDS: [Kind, string, string][] = [
  ['notes', 'Заметки', '▤'],
  ['audio', 'Аудио', '♪'],
  ['images', 'Изображения', '▧'],
  ['videos', 'Видео', '▶'],
];
const app = document.querySelector<HTMLDivElement>('#app')!;
const core = new LavaCore(new IndexedDbStorage());
let activePath: string | null = null;
let reading = false;
let drawerOpen = false;
let query = '';
let kind: Kind = 'notes';
let saveTimer: number | undefined;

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

function notesForView() {
  if (query.trim()) return core.search(query).filter((note) => kind === 'notes' || note.attachments.some((a) => a.kind === (kind === 'images' ? 'image' : kind === 'videos' ? 'video' : 'audio')));
  return core.filter(kind);
}

function noteListHtml(notes: readonly Note[]) {
  const heading = KINDS.find(([id]) => id === kind)?.[1] ?? 'Заметки';
  return `<div class="list-head"><span>${heading}</span><button class="text-btn" id="search-open">Найти</button></div>
      ${notes.length ? `<div class="list">${notes.map((note) => `
        <button class="note" data-path="${esc(note.path)}">
          <span class="note-icon">${note.attachments.length ? '▣' : '▤'}</span>
          <span class="note-text"><strong>${esc(note.title)}</strong><small>${esc(plain(note.body) || 'Пустая заметка')}</small></span>
        </button>`).join('')}</div>` : `<div class="empty"><div class="empty-art">L</div><h2>${query ? 'Ничего не найдено' : 'Пусто'}</h2><p>${kind === 'notes' ? 'Нажми «＋», чтобы создать первую заметку.' : 'В этой категории пока нет файлов.'}</p></div>`}`;
}

function drawerNotesHtml(notes: readonly Note[]) {
  return notes.map((note) => `<button class="kind ${activePath === note.path ? 'on' : ''}" data-path="${esc(note.path)}"><span class="kind-icon">▤</span><span class="truncate">${esc(note.title)}</span></button>`).join('') || '<div class="drawer-empty">Нет заметок</div>';
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 6) return 'Доброй ночи!';
  if (hour < 12) return 'Доброе утро!';
  if (hour < 18) return 'Добрый день!';
  return 'Добрый вечер!';
}

function openNote(path: string, mode: Mode) {
  activePath = path;
  reading = mode === 'read';
  drawerOpen = false;
  render();
}

function render() {
  if (activePath) return reading ? renderReader(activePath) : renderEditor(activePath);
  const notes = notesForView();
  app.innerHTML = `
    <header class="top">
      <button class="icon-btn" id="menu" aria-label="Открыть меню">☰</button>
      <div class="logo">L</div>
      <div class="brand"><div class="brand-name">Lava</div><div class="sub">своё ядро · локально</div></div>
      <div class="spacer"></div>
      <button class="icon-btn accent" id="new" aria-label="Новая заметка">＋</button>
    </header>
    <section class="hero"><h1>${greeting()}</h1><p>${notes.length} ${notes.length === 1 ? 'запись' : 'записей'} · всё хранится на этом устройстве</p></section>
    <div class="content">
      ${noteListHtml(notes)}
    </div>
    <div class="drawer-scrim ${drawerOpen ? 'on' : ''}" id="scrim"></div>
    <aside class="drawer ${drawerOpen ? 'on' : ''}" aria-label="Меню Lava">
      <div class="drawer-head"><div><div class="drawer-title">Мои записи</div><div class="sub">Lava</div></div><button class="icon-btn" id="close-drawer" aria-label="Закрыть">×</button></div>
      <input class="search" id="search" type="search" placeholder="Найти в заметках" value="${esc(query)}" />
      <div class="drawer-section">Файлы</div>
      <div class="kind-list">${KINDS.map(([id, label, icon]) => `<button class="kind ${kind === id ? 'on' : ''}" data-kind="${id}"><span class="kind-icon">${icon}</span>${label}</button>`).join('')}</div>
      <div class="drawer-section">Заметки <em>${notes.length}</em></div>
      <div class="kind-list">${drawerNotesHtml(notes)}</div>
    </aside>`;
  bindList();
}

function bindList() {
  app.querySelector('#new')!.addEventListener('click', createNote);
  app.querySelector('#menu')!.addEventListener('click', () => { drawerOpen = true; render(); });
  app.querySelector('#scrim')!.addEventListener('click', () => { drawerOpen = false; render(); });
  app.querySelector('#close-drawer')!.addEventListener('click', () => { drawerOpen = false; render(); });
  bindNoteList();
  bindDrawerNotes();
  app.querySelectorAll<HTMLButtonElement>('.kind[data-kind]').forEach((button) => button.addEventListener('click', () => { kind = button.dataset.kind as Kind; query = ''; render(); }));
  const search = app.querySelector<HTMLInputElement>('#search')!;
  // Ввод поиска обновляет только списки: перерисовка всего экрана ломала бы фокус и набор.
  search.addEventListener('input', () => { query = search.value; kind = 'notes'; refreshSearch(); });
}

function bindNoteList() {
  app.querySelector('#search-open')!.addEventListener('click', () => { drawerOpen = true; render(); app.querySelector<HTMLInputElement>('#search')?.focus(); });
  app.querySelectorAll<HTMLButtonElement>('.note').forEach((button) => button.addEventListener('click', () => openNote(button.dataset.path!, 'read')));
}

function bindDrawerNotes() {
  app.querySelectorAll<HTMLButtonElement>('.drawer .kind[data-path]').forEach((button) => button.addEventListener('click', () => openNote(button.dataset.path!, 'read')));
}

function refreshSearch() {
  const notes = notesForView();
  app.querySelector('.content')!.innerHTML = noteListHtml(notes);
  bindNoteList();
  const count = app.querySelector('.hero p');
  if (count) count.textContent = `${notes.length} ${notes.length === 1 ? 'запись' : 'записей'} · всё хранится на этом устройстве`;
  const total = app.querySelector('.drawer-section em');
  if (total) total.textContent = String(notes.length);
  const drawerList = app.querySelectorAll<HTMLElement>('.drawer .kind-list')[1];
  if (drawerList) {
    drawerList.innerHTML = drawerNotesHtml(notes);
    bindDrawerNotes();
  }
}

function renderEditor(path: string) {
  const note = core.get(path);
  if (!note) { activePath = null; render(); return; }
  app.innerHTML = `
    <header class="editor-top">
      <button class="icon-btn" id="back" aria-label="Назад">←</button>
      <div class="editor-meta"><div class="brand-name">${esc(note.title)}</div><div class="sub" id="status">Сохранено локально</div></div>
      <div class="spacer"></div>
      <button class="icon-btn danger" id="delete" aria-label="Удалить">🗑</button>
      <button class="icon-btn" id="mode" aria-label="Чтение" title="Чтение">▤</button>
      <button class="icon-btn accent" id="save" aria-label="Сохранить">✓</button>
    </header>
    <main class="editor"><input id="title" value="${esc(note.title)}" placeholder="Название" aria-label="Название" /><textarea id="body" placeholder="Пиши здесь…" aria-label="Текст заметки">${esc(note.body)}</textarea></main>`;
  const title = app.querySelector<HTMLInputElement>('#title')!;
  const body = app.querySelector<HTMLTextAreaElement>('#body')!;
  const status = app.querySelector<HTMLSpanElement>('#status')!;
  const save = async () => {
    if (!core.get(activePath!)) return;
    await core.update(activePath!, { title: title.value.trim() || 'Без названия', body: body.value });
    status.textContent = 'Сохранено локально'; status.className = 'sub ok';
  };
  const changed = () => { clearTimeout(saveTimer); status.textContent = 'Сохраняю…'; status.className = 'sub'; saveTimer = window.setTimeout(() => { void save(); }, 450); };
  title.addEventListener('input', changed); body.addEventListener('input', changed);
  app.querySelector('#save')!.addEventListener('click', () => { clearTimeout(saveTimer); void save(); });
  app.querySelector('#back')!.addEventListener('click', async () => { clearTimeout(saveTimer); await save(); activePath = null; render(); });
  app.querySelector('#delete')!.addEventListener('click', async () => { if (!confirm('Удалить заметку?')) return; clearTimeout(saveTimer); await core.remove(activePath!); activePath = null; render(); });
  app.querySelector('#mode')!.addEventListener('click', async () => {
    // Переход в чтение сначала сохраняет несохранённые правки — как #back.
    clearTimeout(saveTimer);
    await save();
    if (!core.get(activePath!)) return;
    reading = true;
    render();
  });
}

function renderReader(path: string) {
  const note = core.get(path);
  if (!note) { activePath = null; render(); return; }
  const html = renderMarkdown(note.body, (target) => resolveLink(target, note.path));
  app.innerHTML = `
    <header class="editor-top">
      <button class="icon-btn" id="back" aria-label="Назад">←</button>
      <div class="editor-meta"><div class="brand-name">${esc(note.title)}</div><div class="sub" id="status">Сохранено локально</div></div>
      <div class="spacer"></div>
      <button class="icon-btn danger" id="delete" aria-label="Удалить">🗑</button>
      <button class="icon-btn accent" id="mode" aria-label="Редактировать" title="Редактировать">✎</button>
    </header>
    <article class="reader">${html || '<p class="reader-empty">Пустая заметка</p>'}</article>`;
  app.querySelector('#back')!.addEventListener('click', () => { activePath = null; render(); });
  app.querySelector('#mode')!.addEventListener('click', () => { reading = false; render(); });
  app.querySelector('#delete')!.addEventListener('click', async () => { if (!confirm('Удалить заметку?')) return; await core.remove(activePath!); activePath = null; render(); });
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

async function createNote() {
  const stamp = new Date().toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  // Путь с точностью до минуты может быть занят — тогда добавляем номер, чтобы не терять новую заметку.
  let path = `Заметка ${stamp}.md`;
  for (let n = 2; core.get(path); n++) path = `Заметка ${stamp} (${n}).md`;
  try { const note = await core.create({ path, title: 'Новая заметка', body: '# Новая заметка\n\n' }); activePath = note.path; reading = false; drawerOpen = false; render(); }
  catch { activePath = null; render(); }
}

void (async () => {
  await core.init();
  if (core.list().length === 0) await core.create({ path: 'Добро пожаловать.md', title: 'Добро пожаловать', body: '# Добро пожаловать\n\nЭто первая PWA на новом ядре Lava. Заметки хранятся локально в IndexedDB.\n\nНажми «＋», чтобы создать свою.' });
  render();
  if ('serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js');
})();
