import type { CoreStorage, VaultSnapshot } from './model';

const DB_NAME = 'lava-own-core';
const STORE = 'vault';
const KEY = 'current';

/** Персистентность ядра. Ни DOM, ни UI: только типы и IndexedDB API. */
export class IndexedDbStorage implements CoreStorage {
  constructor(private readonly name = DB_NAME, private readonly factory: IDBFactory | undefined = globalThis.indexedDB) {}

  private open(): Promise<IDBDatabase> {
    if (!this.factory) return Promise.reject(new Error('IndexedDB недоступен'));
    return new Promise((resolve, reject) => {
      const request = this.factory!.open(this.name, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Не удалось открыть IndexedDB'));
    });
  }

  async load(): Promise<VaultSnapshot | undefined> {
    const db = await this.open();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
        request.onsuccess = () => resolve(request.result as VaultSnapshot | undefined);
        request.onerror = () => reject(request.error ?? new Error('Ошибка чтения'));
      });
    } finally { db.close(); }
  }

  async save(snapshot: VaultSnapshot): Promise<void> {
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(snapshot, KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Ошибка записи'));
      });
    } finally { db.close(); }
  }
}
