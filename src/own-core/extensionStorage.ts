/**
 * Маленькое key-value хранилище для состояния расширений (плагины, темы).
 * Не связано со снапшотом vault: отдельная БД IndexedDB, чтобы не менять формат VaultSnapshot
 * и не поднимать версию основной БД. Ни DOM, ни UI — только типы и IndexedDB API.
 */
export interface ExtensionStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

/** Хранилище в памяти — для тестов и окружений без IndexedDB. */
export class MemoryExtensionStorage implements ExtensionStorage {
  private readonly values = new Map<string, unknown>();

  async get(key: string): Promise<unknown> {
    return this.values.has(key) ? structuredClone(this.values.get(key)) : undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    this.values.set(key, structuredClone(value));
  }
}

const DB_NAME = 'lava-own-extensions';
const DB_VERSION = 1;
const STORE = 'state';

/** Персистентное состояние расширений: отдельная БД lava-own-extensions, store `state` (ключ → значение). */
export class IndexedDbExtensionStorage implements ExtensionStorage {
  constructor(private readonly name = DB_NAME, private readonly factory: IDBFactory | undefined = globalThis.indexedDB) {}

  private open(): Promise<IDBDatabase> {
    if (!this.factory) return Promise.reject(new Error('IndexedDB недоступен'));
    return new Promise((resolve, reject) => {
      const request = this.factory!.open(this.name, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Не удалось открыть IndexedDB'));
    });
  }

  async get(key: string): Promise<unknown> {
    const db = await this.open();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
        request.onsuccess = () => resolve(request.result as unknown);
        request.onerror = () => reject(request.error ?? new Error('Ошибка чтения состояния расширений'));
      });
    } finally { db.close(); }
  }

  async set(key: string, value: unknown): Promise<void> {
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Ошибка записи состояния расширений'));
        tx.onabort = () => reject(tx.error ?? new Error('Ошибка записи состояния расширений'));
      });
    } finally { db.close(); }
  }
}

/** В браузере — IndexedDB (переживает reload), в Node/без IndexedDB — память. */
export function defaultExtensionStorage(): ExtensionStorage {
  return globalThis.indexedDB ? new IndexedDbExtensionStorage() : new MemoryExtensionStorage();
}
