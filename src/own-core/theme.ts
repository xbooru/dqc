/**
 * Слой тем: только данные (id/имя/версия/цветовые токены), без DOM и CSS.
 * Оболочка сама решает, какие токены положить в CSS-переменные.
 */
import { defaultExtensionStorage, type ExtensionStorage } from './extensionStorage';

export interface ThemeColors {
  bg: string;
  text: string;
  muted: string;
  accent: string;
  onAccent: string;
  /** Дополнительные токены темы (surface, border, …) — тоже непустые строки. */
  [token: string]: string;
}

export interface ThemeManifest {
  id: string;
  name: string;
  version: string;
  colors: ThemeColors;
}

/** Обязательные цветовые токены темы. */
export const REQUIRED_THEME_TOKENS = ['bg', 'text', 'muted', 'accent', 'onAccent'] as const;

export interface ThemeHostOptions {
  /** По умолчанию: IndexedDB (lava-own-extensions) в браузере, память — без него. */
  storage?: ExtensionStorage;
}

const ACTIVE_KEY = 'theme.active';

function normalizeThemeManifest(theme: ThemeManifest): ThemeManifest {
  if (!theme || typeof theme !== 'object') throw new Error('Некорректный манифест темы');
  const id = typeof theme.id === 'string' ? theme.id.trim() : '';
  if (!id) throw new Error('Манифест темы: пустой id');
  const name = typeof theme.name === 'string' ? theme.name.trim() : '';
  if (!name) throw new Error(`Тема ${id}: пустое имя`);
  const version = typeof theme.version === 'string' ? theme.version.trim() : '';
  if (!version) throw new Error(`Тема ${id}: пустая версия`);
  if (!theme.colors || typeof theme.colors !== 'object' || Array.isArray(theme.colors)) {
    throw new Error(`Тема ${id}: нет цветовых токенов`);
  }
  const colors: Record<string, string> = {};
  for (const token of REQUIRED_THEME_TOKENS) {
    const value = (theme.colors as Record<string, unknown>)[token];
    if (typeof value !== 'string' || !value.trim()) throw new Error(`Тема ${id}: нет обязательного токена ${token}`);
    colors[token] = value.trim();
  }
  for (const [token, value] of Object.entries(theme.colors)) {
    if ((REQUIRED_THEME_TOKENS as readonly string[]).includes(token)) continue;
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(`Тема ${id}: токен ${token} должен быть непустой строкой`);
    }
    colors[token] = value.trim();
  }
  return { id, name, version, colors: colors as ThemeColors };
}

export class ThemeHost {
  private readonly storage: ExtensionStorage;
  private readonly themes = new Map<string, ThemeManifest>();
  private activeId: string | undefined;

  constructor(options: ThemeHostOptions = {}) {
    this.storage = options.storage ?? defaultExtensionStorage();
  }

  /**
   * Загружает сохранённый id активной темы. Порядок register()/init() не важен:
   * getActive() вернёт тему, как только она зарегистрирована.
   */
  async init(): Promise<void> {
    const saved = await this.storage.get(ACTIVE_KEY);
    this.activeId = typeof saved === 'string' && saved ? saved : undefined;
  }

  /** Регистрирует тему: id уникален, обязательные токены bg/text/muted/accent/onAccent непусты. */
  register(theme: ThemeManifest): void {
    const manifest = normalizeThemeManifest(theme);
    if (this.themes.has(manifest.id)) throw new Error(`Тема уже зарегистрирована: ${manifest.id}`);
    this.themes.set(manifest.id, manifest);
  }

  /** Зарегистрированные темы в порядке регистрации. */
  list(): ThemeManifest[] {
    return [...this.themes.values()];
  }

  /** Id активной темы из сохранённого состояния (может быть ещё не зарегистрирована). */
  getActiveId(): string | undefined {
    return this.activeId;
  }

  /** Активная тема или undefined, если не выбрана / ещё не зарегистрирована. */
  getActive(): ThemeManifest | undefined {
    return this.activeId === undefined ? undefined : this.themes.get(this.activeId);
  }

  /** Делает тему активной и сохраняет её id (переживает reload). Нет темы → Error. */
  async setActive(id: string): Promise<void> {
    if (!this.themes.has(id)) throw new Error(`Нет темы: ${id}`);
    this.activeId = id;
    await this.storage.set(ACTIVE_KEY, id);
  }
}
