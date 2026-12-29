import type { AttachmentRef, CoreEvent, CoreStorage, Listener, Note, NoteInput } from './model';
import { extractTags, extractWikilinks, inferAttachments, parseFrontmatter } from './markdown';
import { searchNotes } from './search';
export { inferAttachments } from './markdown';

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
}

/** Регистр имён и путей не важен: сравниваем в нижнем регистре. */
function fold(value: string): string {
  return value.toLocaleLowerCase('ru');
}

function stripMd(path: string): string {
  return path.replace(/\.md$/i, '');
}

/** Свежайшая заметка первая; при равном времени — путь по алфавиту. */
function compareFresh(a: Note, b: Note): number {
  return (
    b.updatedAt - a.updatedAt ||
    a.path.localeCompare(b.path, 'ru') ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  );
}

/** Цель ссылки без обёртки [[…]], алиаса и якоря: «Имя#раздел|алиас» → «Имя». */
function linkName(raw: string): string {
  let value = raw.trim();
  if (value.startsWith('[[') && value.endsWith(']]')) value = value.slice(2, -2).trim();
  return (value.split('|')[0] ?? '').split('#')[0]?.trim() ?? '';
}

/**
 * Путь, по которому ищем заметку. Обычный путь считается от корня хранилища,
 * а «./» и «../» — от папки исходной заметки (fromPath), если она известна.
 */
function targetPath(target: string, fromPath?: string): string | undefined {
  if (/[\\/]$/.test(target)) return undefined;
  const raw = normalizePath(target);
  if (!raw) return undefined;
  const last = raw.split('/').filter(Boolean).pop();
  if (!last || last === '.' || last === '..') return undefined;
  const relative = raw === '.' || raw === '..' || raw.startsWith('./') || raw.startsWith('../');
  if (!relative) return raw;
  if (!fromPath) return normalizePath(raw.replace(/^(\.\/)+/, '')) || undefined;
  const segments = normalizePath(fromPath).split('/').slice(0, -1).filter(Boolean);
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return segments.join('/') || undefined;
}

/** Путь папки: слеши как у заметок, сегменты без крайних пробелов, пустые отброшены. */
function normalizeFolderPath(path: string): string {
  return normalizePath(path)
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
    .join('/');
}

/** Путь папки и все её родители: «A/B/C» → [«A», «A/B», «A/B/C»]. */
function folderLineage(path: string): string[] {
  const out: string[] = [];
  let current = '';
  for (const part of path.split('/').filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    out.push(current);
  }
  return out;
}

const MAX_ATTACHMENT_NAME = 120;

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/3gpp': '3gp',
  'video/mpeg': 'mpeg',
  'video/ogg': 'ogv',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'weba',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'application/zip': 'zip',
};

const IMAGE_FILE = /\.(png|jpe?g|webp|gif|bmp|svg|avif|heic|heif|tiff?)$/i;
const VIDEO_FILE = /\.(mp4|m4v|webm|mov|mkv|avi|3gp|mpe?g|ogv)$/i;
const AUDIO_FILE = /\.(mp3|wav|ogg|m4a|aac|flac|opus|weba)$/i;

function mimeBase(mime: string): string {
  return mime.split(';')[0]?.trim().toLowerCase() ?? '';
}

function extensionForMime(mime: string): string {
  return MIME_EXTENSIONS[mimeBase(mime)] ?? '';
}

/** Делит имя файла на основу и расширение (включая точку): «a.b.mp4» → «a.b» + «.mp4». */
function splitAttachmentName(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1
    ? { stem: name.slice(0, dot), ext: name.slice(dot) }
    : { stem: name, ext: '' };
}

/**
 * Имя вложения: только basename, без управляющих символов, запрещённые :*?"<>| → «-»,
 * не длиннее 120 символов с сохранением расширения. Пустое имя → «attachment» (+ расширение по mime).
 */
function sanitizeAttachmentName(fileName: string, mime: string): string {
  const raw = fileName
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(/[:*?"<>|]/g, '-')
    .trim()
    .replace(/[. ]+$/, '');
  if (!raw) {
    const ext = extensionForMime(mime);
    return ext ? `attachment.${ext}` : 'attachment';
  }
  if (raw.length <= MAX_ATTACHMENT_NAME) return raw;
  let { stem, ext } = splitAttachmentName(raw);
  if (ext.length > MAX_ATTACHMENT_NAME / 2) {
    stem = raw;
    ext = '';
  }
  stem = stem.slice(0, MAX_ATTACHMENT_NAME - ext.length).trimEnd() || 'attachment';
  return stem + ext;
}

/** «photo.jpg» + 2 → «photo-2.jpg»; длинная основа подрезается, чтобы имя осталось ≤ 120. */
function attachmentNameWithCounter(baseName: string, counter: number): string {
  const { stem, ext } = splitAttachmentName(baseName);
  const suffix = `-${counter}`;
  const room = Math.max(1, MAX_ATTACHMENT_NAME - ext.length - suffix.length);
  return `${stem.slice(0, room).trimEnd() || 'attachment'}${suffix}${ext}`;
}

/** kind вложения: по расширению, неизвестное расширение — по mime, иначе file. */
function attachmentKind(name: string, mime: string): AttachmentRef['kind'] {
  if (IMAGE_FILE.test(name)) return 'image';
  if (VIDEO_FILE.test(name)) return 'video';
  if (AUDIO_FILE.test(name)) return 'audio';
  const type = mimeBase(mime);
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  return 'file';
}

type AttachmentStorage = CoreStorage &
  Required<Pick<CoreStorage, 'loadAttachment' | 'saveAttachment' | 'deleteAttachment' | 'listAttachments'>>;

export function noteTitle(path: string, rawBody: string, explicit?: string): string {
  if (explicit?.trim()) return explicit.trim();
  const { data, body } = parseFrontmatter(rawBody);
  const fmTitle = typeof data.title === 'string' ? data.title.trim() : '';
  const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
  return fmTitle || heading || normalizePath(path).split('/').pop()!.replace(/\.md$/i, '') || 'Без названия';
}

export class LavaCore {
  private notes = new Map<string, Note>();
  private explicitFolders = new Set<string>();
  private listeners = new Set<Listener>();

  constructor(private readonly storage: CoreStorage) {}

  async init(): Promise<void> {
    const saved = await this.storage.load();
    for (const note of saved?.notes ?? []) this.notes.set(note.path, note);
    for (const folder of saved?.folders ?? []) this.rememberFolders(folder);
    this.emit({ type: 'ready' });
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  list(): Note[] {
    return [...this.notes.values()].sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title, 'ru'));
  }

  /**
   * Все папки хранилища: явные (с родителями) плюс неявные — родители путей заметок.
   * Каждый уровень вложенности, без корня и дублей, сортировка localeCompare('ru').
   */
  allFolders(): string[] {
    const folders = new Set<string>();
    for (const folder of this.explicitFolders) {
      for (const path of folderLineage(folder)) folders.add(path);
    }
    for (const note of this.notes.values()) {
      const parts = normalizePath(note.path).split('/').filter(Boolean);
      parts.pop();
      for (const path of folderLineage(parts.join('/'))) folders.add(path);
    }
    return [...folders].sort((a, b) => a.localeCompare(b, 'ru'));
  }

  /** Псевдоним allFolders (имя из SPEC.md). */
  folders(): string[] {
    return this.allFolders();
  }

  get(path: string): Note | undefined {
    return this.notes.get(normalizePath(path));
  }

  search(query: string): Note[] {
    return searchNotes(this.list(), query);
  }

  filter(kind: 'notes' | 'audio' | 'images' | 'videos'): Note[] {
    if (kind === 'notes') return this.list();
    const wanted = kind === 'audio' ? 'audio' : kind === 'images' ? 'image' : 'video';
    return this.list().filter((note) => note.attachments.some((a) => a.kind === wanted));
  }

  async create(input: NoteInput): Promise<Note> {
    const path = normalizePath(input.path);
    if (this.notes.has(path)) throw new Error(`Заметка уже есть: ${path}`);
    const now = Date.now();
    const body = input.body ?? '';
    const fm = parseFrontmatter(body);
    const note: Note = {
      path,
      title: noteTitle(path, body, input.title),
      body,
      tags: [...(input.tags ?? extractTags(body, fm.data))],
      attachments: input.attachments ? [...input.attachments] : inferAttachments(body),
      createdAt: now,
      updatedAt: now,
    };
    this.notes.set(path, note);
    await this.persist();
    this.emit({ type: 'changed', path });
    return note;
  }

  async update(path: string, patch: Partial<Pick<Note, 'title' | 'body' | 'tags' | 'attachments'>>): Promise<Note> {
    const key = normalizePath(path);
    const old = this.notes.get(key);
    if (!old) throw new Error(`Нет заметки: ${key}`);
    const nextBody = patch.body ?? old.body;
    const fm = parseFrontmatter(nextBody);
    const note: Note = {
      ...old,
      ...patch,
      title: patch.title ?? noteTitle(key, nextBody),
      tags: patch.tags ? [...patch.tags] : patch.body !== undefined ? extractTags(nextBody, fm.data) : old.tags,
      attachments: patch.attachments ? [...patch.attachments] : patch.body !== undefined ? inferAttachments(nextBody) : old.attachments,
      updatedAt: Date.now(),
    };
    this.notes.set(key, note);
    await this.persist();
    this.emit({ type: 'changed', path: key });
    return note;
  }

  /**
   * Переименование/перенос без переписывания ссылок в других заметках.
   * Конфликт с занятым путём — ошибка; тот же путь — no-op без persist и событий.
   * После persist: changed для нового пути, затем deleted для старого.
   */
  async move(path: string, newPath: string): Promise<Note> {
    const from = normalizePath(path);
    const to = normalizePath(newPath);
    const old = this.notes.get(from);
    if (!old) throw new Error(`Нет заметки: ${from}`);
    if (to === from) return old;
    if (!to) throw new Error('Пустой путь заметки');
    if (this.notes.has(to)) throw new Error(`Заметка уже есть: ${to}`);
    const note: Note = { ...old, path: to, updatedAt: Date.now() };
    this.notes.delete(from);
    this.notes.set(to, note);
    await this.persist();
    this.emit({ type: 'changed', path: to });
    this.emit({ type: 'deleted', path: from });
    return note;
  }

  async remove(path: string): Promise<void> {
    const key = normalizePath(path);
    if (!this.notes.delete(key)) return;
    await this.persist();
    this.emit({ type: 'deleted', path: key });
  }

  /**
   * Создаёт явную папку и всех её родителей.
   * Пустой путь → Error; папка уже есть в allFolders() (явная или из заметок) → Error.
   */
  async createFolder(path: string): Promise<void> {
    const key = normalizeFolderPath(path);
    if (!key) throw new Error('Пустой путь папки');
    if (this.allFolders().includes(key)) throw new Error(`Папка уже есть: ${key}`);
    this.rememberFolders(key);
    await this.persist();
    this.emit({ type: 'folders' });
  }

  /**
   * Переименование/перенос папки. Все заметки под «from/» переезжают под «to/»
   * с сохранением вложенности; явные папки (включая вложенные) обновляются.
   * Ошибки: нет from; пустой путь; to внутри from; to уже существует.
   * persist один раз; события: для каждой заметки changed(new) + deleted(old),
   * затем одно folders. Ссылки в заметках не переписываются.
   */
  async moveFolder(from: string, to: string): Promise<void> {
    const source = normalizeFolderPath(from);
    const target = normalizeFolderPath(to);
    if (!source || !target) throw new Error('Пустой путь папки');
    const folders = this.allFolders();
    if (!folders.includes(source)) throw new Error(`Нет папки: ${source}`);
    if (target === source || target.startsWith(`${source}/`)) {
      throw new Error(`Нельзя переместить папку внутрь себя: ${source} → ${target}`);
    }
    if (folders.includes(target)) throw new Error(`Папка уже есть: ${target}`);

    const prefix = `${source}/`;
    const now = Date.now();
    const moved: { oldPath: string; note: Note }[] = [];
    for (const note of [...this.notes.values()]) {
      if (!note.path.startsWith(prefix)) continue;
      moved.push({
        oldPath: note.path,
        note: { ...note, path: target + note.path.slice(source.length), updatedAt: now },
      });
    }
    moved.sort((a, b) => a.oldPath.localeCompare(b.oldPath, 'ru'));
    for (const item of moved) {
      this.notes.delete(item.oldPath);
      this.notes.set(item.note.path, item.note);
    }

    const nextExplicit = new Set<string>();
    for (const folder of this.explicitFolders) {
      if (folder === source) nextExplicit.add(target);
      else if (folder.startsWith(prefix)) nextExplicit.add(target + folder.slice(source.length));
      else nextExplicit.add(folder);
    }
    this.explicitFolders = nextExplicit;
    this.rememberFolders(target);

    await this.persist();
    for (const item of moved) {
      this.emit({ type: 'changed', path: item.note.path });
      this.emit({ type: 'deleted', path: item.oldPath });
    }
    this.emit({ type: 'folders' });
  }

  /**
   * Удаляет папку. Без recursive — ошибка, если внутри есть заметки или подпапки.
   * С recursive=true — удаляются все заметки под «path/» и все папки под ней (и сама папка).
   * Нет папки в allFolders() → Error «Нет папки: …». persist один раз; события deleted + folders.
   */
  async removeFolder(path: string, recursive = false): Promise<void> {
    const key = normalizeFolderPath(path);
    if (!key) throw new Error('Пустой путь папки');
    const folders = this.allFolders();
    if (!folders.includes(key)) throw new Error(`Нет папки: ${key}`);
    const prefix = `${key}/`;
    const insideNotes = [...this.notes.values()]
      .filter((note) => note.path.startsWith(prefix))
      .map((note) => note.path)
      .sort((a, b) => a.localeCompare(b, 'ru'));
    const hasSubfolders = folders.some((folder) => folder.startsWith(prefix));
    if (!recursive && (insideNotes.length > 0 || hasSubfolders)) throw new Error(`Папка не пуста: ${key}`);

    for (const notePath of insideNotes) this.notes.delete(notePath);
    for (const folder of [...this.explicitFolders]) {
      if (folder === key || folder.startsWith(prefix)) this.explicitFolders.delete(folder);
    }

    await this.persist();
    for (const notePath of insideNotes) this.emit({ type: 'deleted', path: notePath });
    this.emit({ type: 'folders' });
  }

  /**
   * Сохраняет бинарное вложение как Blob (не base64 в заметке) под путём attachments/<имя>.
   * Имя санитайзится; коллизия с существующим вложением → имя-2.ext, имя-3.ext…
   * Заметки и снапшот не меняются — вставку ссылки в body делает UI.
   */
  async addAttachment(fileName: string, blob: Blob): Promise<AttachmentRef> {
    const storage = this.attachmentStorage();
    const baseName = sanitizeAttachmentName(fileName, blob.type);
    const taken = new Set(await storage.listAttachments());
    let name = baseName;
    for (let counter = 2; taken.has(`attachments/${name}`); counter += 1) {
      name = attachmentNameWithCounter(baseName, counter);
    }
    const path = `attachments/${name}`;
    await storage.saveAttachment(path, blob);
    return { path, kind: attachmentKind(name, blob.type), mime: blob.type, size: blob.size };
  }

  /** Читает Blob вложения по нормализованному пути «attachments/...»; нет вложения — undefined. */
  async getAttachment(path: string): Promise<Blob | undefined> {
    const storage = this.attachmentStorage();
    return storage.loadAttachment(normalizePath(path));
  }

  /** Удаляет вложение по нормализованному пути (отсутствующее — no-op). Заметки не трогает. */
  async deleteAttachment(path: string): Promise<void> {
    const storage = this.attachmentStorage();
    await storage.deleteAttachment(normalizePath(path));
  }

  outgoingLinks(path: string): string[] {
    return extractWikilinks(this.get(path)?.body ?? '');
  }

  /**
   * Разрешает вики-ссылку по имени файла (без .md), пути или title, без учёта регистра.
   * «Имя|алиас» и «Имя#раздел» поддерживаются; для «./» и «../» можно передать fromPath.
   * Цель с «/» ищется как точный путь, без «/» — как имя файла; заголовок — запасной вариант.
   * Среди равных кандидатов побеждает свежайшая заметка, затем путь по алфавиту.
   */
  resolveLink(target: string, fromPath?: string): Note | undefined {
    const name = linkName(target);
    if (!name) return undefined;
    const wantedRaw = targetPath(name, fromPath);
    if (!wantedRaw) return undefined;
    const wantedPath = stripMd(wantedRaw);
    if (!wantedPath) return undefined;
    const wanted = fold(wantedPath);
    const byFolder = wantedPath.includes('/');
    const titleKeys = new Set([wanted, fold(name), fold(stripMd(name))]);
    let byPathOrName: Note | undefined;
    let byTitle: Note | undefined;
    for (const note of this.notes.values()) {
      const noteNoMd = stripMd(normalizePath(note.path));
      const candidate = byFolder ? noteNoMd : noteNoMd.slice(noteNoMd.lastIndexOf('/') + 1);
      if (fold(candidate) === wanted && (!byPathOrName || compareFresh(note, byPathOrName) < 0)) byPathOrName = note;
      if (titleKeys.has(fold(note.title.trim())) && (!byTitle || compareFresh(note, byTitle) < 0)) byTitle = note;
    }
    return byPathOrName ?? byTitle;
  }

  /** Псевдоним resolveLink (имя из SPEC.md). */
  resolveWikilink(target: string, fromPath?: string): Note | undefined {
    return this.resolveLink(target, fromPath);
  }

  /**
   * Заметки, чьи вики-ссылки разрешаются в указанную заметку.
   * Неразрешённые ссылки не считаются; заметка попадает в список один раз.
   */
  incomingLinks(path: string): Note[] {
    const key = normalizePath(path);
    const target = this.notes.get(key);
    if (!target) return [];
    return this.list().filter((note) =>
      extractWikilinks(note.body).some((link) => this.resolveLink(link, note.path)?.path === target.path),
    );
  }

  /** Добавляет папку и всех её родителей в явные. */
  private rememberFolders(path: string): void {
    for (const folder of folderLineage(normalizeFolderPath(path))) this.explicitFolders.add(folder);
  }

  /** Storage с полным набором методов вложений; иначе — понятная ошибка. */
  private attachmentStorage(): AttachmentStorage {
    const storage = this.storage;
    if (
      typeof storage.loadAttachment !== 'function' ||
      typeof storage.saveAttachment !== 'function' ||
      typeof storage.deleteAttachment !== 'function' ||
      typeof storage.listAttachments !== 'function'
    ) {
      throw new Error('Хранилище не поддерживает вложения');
    }
    return storage as AttachmentStorage;
  }

  private async persist(): Promise<void> {
    await this.storage.save({
      version: 1,
      notes: [...this.notes.values()],
      folders: [...this.explicitFolders].sort((a, b) => a.localeCompare(b, 'ru')),
    });
  }

  private emit(event: CoreEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
