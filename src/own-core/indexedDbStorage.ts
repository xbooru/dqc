import type { CoreStorage, VaultSnapshot } from './model';

const DB_NAME = 'lava-own-core';
const VERSION = 2;
const STORE = 'vault';
const KEY = 'current';
const ATTACHMENTS = 'attachments';

/** Персистентность ядра. Ни DOM, ни UI: только типы и IndexedDB API. */
export class IndexedDbStorage implements CoreStorage {
  constructor(private readonly name = DB_NAME, private readonly factory: IDBFactory | undefined = globalThis.indexedDB) {}

  private open(): Promise<IDBDatabase> {
    if (!this.factory) return Promise.reject(new Error('IndexedDB недоступен'));
    return new Promise((resolve, reject) => {
      const request = this.factory!.open(this.name, VERSION);
      // v1 → v2: существующий vault не трогаем, только добавляем store вложений.
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        if (!db.objectStoreNames.contains(ATTACHMENTS)) db.createObjectStore(ATTACHMENTS);
      };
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

  async loadAttachment(path: string): Promise<Blob | undefined> {
    const db = await this.open();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(ATTACHMENTS, 'readonly').objectStore(ATTACHMENTS).get(path);
        request.onsuccess = () => resolve(request.result as Blob | undefined);
        request.onerror = () => reject(request.error ?? new Error('Ошибка чтения вложения'));
      });
    } finally { db.close(); }
  }

  async saveAttachment(path: string, blob: Blob): Promise<void> {
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(ATTACHMENTS, 'readwrite');
        tx.objectStore(ATTACHMENTS).put(blob, path);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Ошибка записи вложения'));
        tx.onabort = () => reject(tx.error ?? new Error('Ошибка записи вложения'));
      });
    } finally { db.close(); }
  }

  async deleteAttachment(path: string): Promise<void> {
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(ATTACHMENTS, 'readwrite');
        tx.objectStore(ATTACHMENTS).delete(path);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Ошибка удаления вложения'));
        tx.onabort = () => reject(tx.error ?? new Error('Ошибка удаления вложения'));
      });
    } finally { db.close(); }
  }

  async listAttachments(): Promise<string[]> {
    const db = await this.open();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(ATTACHMENTS, 'readonly').objectStore(ATTACHMENTS).getAllKeys();
        request.onsuccess = () => resolve(request.result.filter((key): key is string => typeof key === 'string'));
        request.onerror = () => reject(request.error ?? new Error('Ошибка чтения списка вложений'));
      });
    } finally { db.close(); }
  }
}
