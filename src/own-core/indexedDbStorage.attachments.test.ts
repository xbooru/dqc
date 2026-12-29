// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { IndexedDbStorage } from './indexedDbStorage';
import type { Note, VaultSnapshot } from './model';

function makeNote(path: string, body: string, stamp: number): Note {
  return { path, title: path, body, tags: [], attachments: [], createdAt: stamp, updatedAt: stamp };
}

/** Создаёт БД старого формата: version 1, только store `vault` с данным снапшотом. */
function seedV1(factory: IDBFactory, name: string, snapshot: VaultSnapshot): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('vault');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('vault', 'readwrite');
      tx.objectStore('vault').put(snapshot, 'current');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error('seed failed')); };
    };
    request.onerror = () => reject(request.error ?? new Error('open failed'));
  });
}

describe('IndexedDbStorage v2 attachments', () => {
  it('upgrades a v1 database to v2 without losing the vault and round-trips blobs', async () => {
    const factory = new IDBFactory();
    const name = 'lava-own-core-upgrade-test';
    const original: VaultSnapshot = {
      version: 1,
      notes: [makeNote('Старое/n.md', 'текст', 10)],
      folders: ['Старое'],
    };
    await seedV1(factory, name, original);

    const storage = new IndexedDbStorage(name, factory);
    expect(await storage.load()).toEqual(original);

    const version = await new Promise<number>((resolve, reject) => {
      const request = factory.open(name);
      request.onsuccess = () => { const db = request.result; resolve(db.version); db.close(); };
      request.onerror = () => reject(request.error ?? new Error('open failed'));
    });
    expect(version).toBe(2);

    const blob = new Blob([new Uint8Array([0, 1, 2, 255])], { type: 'video/mp4' });
    await storage.saveAttachment('attachments/clip.mp4', blob);
    await storage.saveAttachment('attachments/photo.png', new Blob(['png'], { type: 'image/png' }));
    expect((await storage.listAttachments()).sort()).toEqual(['attachments/clip.mp4', 'attachments/photo.png']);

    const stored = await storage.loadAttachment('attachments/clip.mp4');
    expect(stored).toBeInstanceOf(Blob);
    expect(stored?.type).toBe('video/mp4');
    expect(stored?.size).toBe(4);
    expect(Array.from(new Uint8Array(await stored!.arrayBuffer()))).toEqual([0, 1, 2, 255]);
    expect(await (await storage.loadAttachment('attachments/photo.png'))?.text()).toBe('png');
    expect(await storage.loadAttachment('attachments/none.mp4')).toBeUndefined();

    const updated: VaultSnapshot = { ...original, notes: [...original.notes, makeNote('Новое/n2.md', 'ещё', 20)] };
    await storage.save(updated);
    expect(await storage.load()).toEqual(updated);

    await storage.deleteAttachment('attachments/clip.mp4');
    await storage.deleteAttachment('attachments/never.mp4');
    expect(await storage.listAttachments()).toEqual(['attachments/photo.png']);
    expect(await storage.loadAttachment('attachments/clip.mp4')).toBeUndefined();

    const reopened = new IndexedDbStorage(name, factory);
    expect(await reopened.load()).toEqual(updated);
    expect(await (await reopened.loadAttachment('attachments/photo.png'))?.text()).toBe('png');
  });

  it('creates vault and attachments stores on a fresh v2 database', async () => {
    const factory = new IDBFactory();
    const storage = new IndexedDbStorage('lava-own-core-fresh-test', factory);
    const snapshot: VaultSnapshot = { version: 1, notes: [makeNote('a.md', 'A', 1)] };
    await storage.save(snapshot);
    expect(await storage.load()).toEqual(snapshot);
    expect(await storage.listAttachments()).toEqual([]);
    await storage.saveAttachment('attachments/a.png', new Blob(['a'], { type: 'image/png' }));
    expect(await (await storage.loadAttachment('attachments/a.png'))?.text()).toBe('a');
  });
});
