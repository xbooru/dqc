/**
 * Тонкий плагинный слой ядра (без DOM). Плагин — объект с манифестом и activate/deactivate;
 * хосту отдаётся ограниченный PluginCoreApi, персистентные настройки и простая шина событий.
 * Это не sandbox: плагины — доверенный локальный код оболочки.
 */
import type { Listener, Note, NoteInput } from './model';
import { defaultExtensionStorage, type ExtensionStorage } from './extensionStorage';

/** Версия ядра, с которой сравнивается PluginManifest.minCoreVersion. */
export const CORE_VERSION = '0.9.0';

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  minCoreVersion?: string;
}

export type PluginEventHandler = (payload: unknown) => void;

export interface PluginEvents {
  on(event: string, handler: PluginEventHandler): () => void;
  off(event: string, handler: PluginEventHandler): void;
  emit(event: string, payload?: unknown): void;
}

export interface PluginSettings {
  get<T = unknown>(key: string, fallback?: T): T | undefined;
  set(key: string, value: unknown): Promise<void>;
  all(): Record<string, unknown>;
}

/** Минимальный доступ к ядру, который получает плагин. Расширять по мере надобности. */
export interface PluginCoreApi {
  list(): Note[];
  get(path: string): Note | undefined;
  search(query: string): Note[];
  create(input: NoteInput): Promise<Note>;
  update(path: string, patch: Partial<Pick<Note, 'title' | 'body' | 'tags' | 'attachments'>>): Promise<Note>;
  onChange(listener: Listener): () => void;
}

export interface PluginContext {
  readonly id: string;
  readonly manifest: PluginManifest;
  readonly core: PluginCoreApi;
  readonly settings: PluginSettings;
  readonly events: PluginEvents;
  readonly log: (...args: unknown[]) => void;
}

export interface Plugin {
  manifest: PluginManifest;
  activate(ctx: PluginContext): void | Promise<void>;
  deactivate?(ctx: PluginContext): void | Promise<void>;
}

export interface PluginInfo {
  manifest: PluginManifest;
  /** Включён по сохранённому выбору (может быть не активен из-за ошибки/несовместимости). */
  enabled: boolean;
  /** activate() выполнен успешно и плагин не выключен. */
  active: boolean;
  compatible: boolean;
  /** Почему не активен (несовместимость или ошибка активации/деактивации). */
  reason?: string;
}

export interface PluginHostOptions {
  /** По умолчанию: IndexedDB (lava-own-extensions) в браузере, память — без него. */
  storage?: ExtensionStorage;
  /** Версия ядра для проверки minCoreVersion; по умолчанию CORE_VERSION. */
  coreVersion?: string;
  /** Куда пишет ctx.log; по умолчанию console.log с префиксом [plugin:<id>]. */
  log?: (pluginId: string, ...args: unknown[]) => void;
}

const STATE_KEY = 'plugins.state';

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** Строгий semver: major.minor.patch[-prerelease][+build]; build не влияет на сравнение. */
function parseSemver(value: string): ParsedSemver | undefined {
  const match = SEMVER_RE.exec(value);
  if (!match) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  const ap = a.prerelease;
  const bp = b.prerelease;
  if (ap.length === 0 && bp.length === 0) return 0;
  if (ap.length === 0) return 1;
  if (bp.length === 0) return -1;
  const length = Math.max(ap.length, bp.length);
  for (let i = 0; i < length; i += 1) {
    const left = ap[i];
    const right = bp[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    if (left === right) continue;
    const leftNumeric = /^\d+$/.test(left);
    const rightNumeric = /^\d+$/.test(right);
    if (leftNumeric && rightNumeric) return Number(left) < Number(right) ? -1 : 1;
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return left < right ? -1 : 1;
  }
  return 0;
}

function isCompatible(manifest: PluginManifest, coreVersion: string): boolean {
  if (manifest.minCoreVersion === undefined) return true;
  const have = parseSemver(coreVersion);
  const need = parseSemver(manifest.minCoreVersion);
  if (!have || !need) return false;
  return compareSemver(have, need) >= 0;
}

function incompatibilityReason(manifest: PluginManifest, coreVersion: string): string | undefined {
  if (isCompatible(manifest, coreVersion)) return undefined;
  return `Плагин ${manifest.id} несовместим с ядром ${coreVersion}: требуется ${manifest.minCoreVersion} или новее`;
}

function normalizePluginManifest(manifest: PluginManifest): PluginManifest {
  if (!manifest || typeof manifest !== 'object') throw new Error('Манифест плагина: ожидается объект');
  const id = typeof manifest.id === 'string' ? manifest.id.trim() : '';
  if (!id) throw new Error('Манифест плагина: пустой id');
  const name = typeof manifest.name === 'string' ? manifest.name.trim() : '';
  if (!name) throw new Error(`Плагин ${id}: пустое имя`);
  const version = typeof manifest.version === 'string' ? manifest.version.trim() : '';
  if (!parseSemver(version)) {
    throw new Error(`Плагин ${id}: версия «${String(manifest.version)}» должна быть semver-строкой (например 1.0.0)`);
  }
  let minCoreVersion: string | undefined;
  if (manifest.minCoreVersion !== undefined) {
    const min = typeof manifest.minCoreVersion === 'string' ? manifest.minCoreVersion.trim() : '';
    if (!parseSemver(min)) {
      throw new Error(`Плагин ${id}: minCoreVersion «${String(manifest.minCoreVersion)}» должен быть semver-строкой (например 1.0.0)`);
    }
    minCoreVersion = min;
  }
  const normalized: PluginManifest = { id, name, version };
  if (typeof manifest.description === 'string') normalized.description = manifest.description;
  if (minCoreVersion !== undefined) normalized.minCoreVersion = minCoreVersion;
  return normalized;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class EventBus {
  private readonly handlers = new Map<string, Set<PluginEventHandler>>();

  constructor(private readonly onError: (error: unknown) => void) {}

  on(event: string, handler: PluginEventHandler): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => this.off(event, handler);
  }

  off(event: string, handler: PluginEventHandler): void {
    const set = this.handlers.get(event);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) this.handlers.delete(event);
  }

  emit(event: string, payload?: unknown): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        handler(payload);
      } catch (error) {
        this.onError(error);
      }
    }
  }
}

interface StoredPluginState {
  enabled: string[];
  settings: Record<string, Record<string, unknown>>;
}

function parseStoredState(value: unknown): StoredPluginState {
  const state: StoredPluginState = { enabled: [], settings: {} };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return state;
  const raw = value as { enabled?: unknown; settings?: unknown };
  if (Array.isArray(raw.enabled)) {
    for (const id of raw.enabled) if (typeof id === 'string') state.enabled.push(id);
  }
  if (raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)) {
    for (const [id, values] of Object.entries(raw.settings as Record<string, unknown>)) {
      if (values && typeof values === 'object' && !Array.isArray(values)) {
        state.settings[id] = { ...(values as Record<string, unknown>) };
      }
    }
  }
  return state;
}

interface PluginRecord {
  plugin: Plugin;
  manifest: PluginManifest;
  context: PluginContext;
  active: boolean;
  reason: string | undefined;
  disposers: (() => void)[];
}

export class PluginHost {
  private readonly storage: ExtensionStorage;
  private readonly coreVersion: string;
  private readonly logLine: (pluginId: string, ...args: unknown[]) => void;
  private readonly records = new Map<string, PluginRecord>();
  private readonly enabledIds = new Set<string>();
  private readonly pluginSettings = new Map<string, Map<string, unknown>>();
  private readonly bus: EventBus;

  constructor(private readonly core: PluginCoreApi, options: PluginHostOptions = {}) {
    this.storage = options.storage ?? defaultExtensionStorage();
    this.coreVersion = options.coreVersion ?? CORE_VERSION;
    this.logLine = options.log ?? ((id, ...args) => { console.log(`[plugin:${id}]`, ...args); });
    this.bus = new EventBus((error) => { this.logLine('events', 'Ошибка обработчика события:', error); });
  }

  /**
   * Загружает сохранённое состояние (выбранные плагины и настройки) и активирует включённые плагины.
   * Порядок регистрации и init() не важен: register() после init() сам активирует ранее включённый плагин.
   * Ошибки активации/несовместимость не валят загрузку — причина попадает в list()[i].reason.
   */
  async init(): Promise<void> {
    const saved = parseStoredState(await this.storage.get(STATE_KEY));
    this.enabledIds.clear();
    for (const id of saved.enabled) this.enabledIds.add(id);
    this.pluginSettings.clear();
    for (const [id, values] of Object.entries(saved.settings)) {
      this.pluginSettings.set(id, new Map(Object.entries(values)));
    }
    for (const record of this.records.values()) {
      if (record.active || !this.enabledIds.has(record.manifest.id)) continue;
      try {
        await this.activateRecord(record);
      } catch {
        // Не активирован; причина уже в record.reason и попадает в list().
      }
    }
  }

  /**
   * Регистрирует плагин (валидирует манифест: id уникален, name, semver version, semver minCoreVersion).
   * Новый плагин по умолчанию выключен; включение — enable(id) или сохранённое состояние после init().
   */
  async register(plugin: Plugin): Promise<void> {
    if (!plugin || typeof plugin !== 'object') throw new Error('Некорректный плагин');
    const manifest = normalizePluginManifest(plugin.manifest);
    if (typeof plugin.activate !== 'function') throw new Error(`Плагин ${manifest.id}: нет метода activate`);
    if (plugin.deactivate !== undefined && typeof plugin.deactivate !== 'function') {
      throw new Error(`Плагин ${manifest.id}: deactivate должен быть функцией`);
    }
    if (this.records.has(manifest.id)) throw new Error(`Плагин уже зарегистрирован: ${manifest.id}`);
    const disposers: (() => void)[] = [];
    const record: PluginRecord = {
      plugin,
      manifest,
      context: this.makeContext(manifest, disposers),
      active: false,
      reason: incompatibilityReason(manifest, this.coreVersion),
      disposers,
    };
    this.records.set(manifest.id, record);
    if (this.enabledIds.has(manifest.id)) {
      try {
        await this.activateRecord(record);
      } catch {
        // Ранее включённый плагин не активирован (несовместимость/ошибка) — причина в list().
      }
    }
  }

  /** Зарегистрированные плагины в порядке регистрации. */
  list(): PluginInfo[] {
    return [...this.records.values()].map((record) => {
      const info: PluginInfo = {
        manifest: record.manifest,
        enabled: this.enabledIds.has(record.manifest.id),
        active: record.active,
        compatible: isCompatible(record.manifest, this.coreVersion),
      };
      if (record.reason !== undefined) info.reason = record.reason;
      return info;
    });
  }

  isActive(id: string): boolean {
    return this.records.get(id)?.active === true;
  }

  /** Включает плагин: активирует (если ещё не активен) и сохраняет выбор. Ошибки — с причиной в тексте. */
  async enable(id: string): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Нет плагина: ${id}`);
    if (!record.active) await this.activateRecord(record);
    if (!this.enabledIds.has(id)) {
      this.enabledIds.add(id);
      await this.persistState();
    }
  }

  /** Выключает плагин, вызывает deactivate (если был активен), снимает его подписки и сохраняет выбор. */
  async disable(id: string): Promise<void> {
    const record = this.records.get(id);
    if (!record) throw new Error(`Нет плагина: ${id}`);
    let failed = false;
    let failure: unknown;
    if (record.active) {
      try {
        await record.plugin.deactivate?.(record.context);
      } catch (error) {
        failed = true;
        failure = error;
      }
    }
    this.clearSubscriptions(record);
    record.active = false;
    record.reason = failed
      ? `Ошибка деактивации: ${errorMessage(failure)}`
      : incompatibilityReason(record.manifest, this.coreVersion);
    if (this.enabledIds.delete(id)) await this.persistState();
    if (failed) throw failure;
  }

  private async activateRecord(record: PluginRecord): Promise<void> {
    const incompatible = incompatibilityReason(record.manifest, this.coreVersion);
    if (incompatible) {
      record.reason = incompatible;
      throw new Error(incompatible);
    }
    try {
      await record.plugin.activate(record.context);
      record.active = true;
      record.reason = undefined;
    } catch (error) {
      record.active = false;
      record.reason = `Ошибка активации: ${errorMessage(error)}`;
      throw error;
    }
  }

  private makeContext(manifest: PluginManifest, disposers: (() => void)[]): PluginContext {
    const id = manifest.id;
    return {
      id,
      manifest,
      core: this.core,
      settings: this.makeSettings(id),
      events: this.makeEvents(disposers),
      log: (...args: unknown[]) => { this.logLine(id, ...args); },
    };
  }

  private makeSettings(id: string): PluginSettings {
    return {
      get: <T = unknown>(key: string, fallback?: T): T | undefined => {
        const values = this.pluginSettings.get(id);
        if (values?.has(key)) return values.get(key) as T;
        return fallback;
      },
      set: async (key: string, value: unknown): Promise<void> => {
        // Клонируем до изменения состояния: неклонируемое значение не должно оставлять мусор в памяти.
        const copy = structuredClone(value);
        let values = this.pluginSettings.get(id);
        if (!values) {
          values = new Map();
          this.pluginSettings.set(id, values);
        }
        values.set(key, copy);
        await this.persistState();
      },
      all: (): Record<string, unknown> => Object.fromEntries(this.pluginSettings.get(id) ?? []),
    };
  }

  private makeEvents(disposers: (() => void)[]): PluginEvents {
    return {
      on: (event, handler) => {
        const off = this.bus.on(event, handler);
        const dispose = () => { off(); };
        disposers.push(dispose);
        return dispose;
      },
      off: (event, handler) => { this.bus.off(event, handler); },
      emit: (event, payload) => { this.bus.emit(event, payload); },
    };
  }

  private clearSubscriptions(record: PluginRecord): void {
    for (const dispose of record.disposers.splice(0)) dispose();
  }

  private async persistState(): Promise<void> {
    const settings: Record<string, Record<string, unknown>> = {};
    for (const [id, values] of this.pluginSettings) {
      if (values.size > 0) settings[id] = Object.fromEntries(values);
    }
    const state: StoredPluginState = { enabled: [...this.enabledIds], settings };
    await this.storage.set(STATE_KEY, state);
  }
}
