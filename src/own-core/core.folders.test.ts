import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LavaCore } from './core';
import type { CoreEvent, CoreStorage, VaultSnapshot } from './model';
import { MemoryStorage } from './memoryStorage';

let now = 1_700_000_000_000;

beforeEach(() => {
  now = 1_700_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function tick(ms = 1000): void {
  now += ms;
}

async function makeCore(storage: CoreStorage = new MemoryStorage()): Promise<LavaCore> {
  const core = new LavaCore(storage);
  await core.init();
  return core;
}

async function storedFolders(storage: MemoryStorage): Promise<readonly string[] | undefined> {
  return (await storage.load())?.folders;
}

describe('LavaCore.createFolder', () => {
  it('creates an empty folder with all parents as explicit, persists and emits folders', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));
    const saveSpy = vi.spyOn(storage, 'save');

    await core.createFolder('Проекты/Лава/Ядро');
    expect(core.allFolders()).toEqual(['Проекты', 'Проекты/Лава', 'Проекты/Лава/Ядро']);
    expect(core.folders()).toEqual(['Проекты', 'Проекты/Лава', 'Проекты/Лава/Ядро']);
    expect(core.list()).toEqual([]);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{ type: 'folders' }]);

    const snapshot = await storage.load();
    expect(snapshot?.version).toBe(1);
    expect(snapshot?.notes).toEqual([]);
    expect(snapshot?.folders).toEqual(['Проекты', 'Проекты/Лава', 'Проекты/Лава/Ядро']);

    const reopened = await makeCore(storage);
    expect(reopened.allFolders()).toEqual(['Проекты', 'Проекты/Лава', 'Проекты/Лава/Ядро']);
  });

  it('normalizes slashes, repeated separators and surrounding spaces', async () => {
    const core = await makeCore();
    await core.createFolder('\\Работа// 2026\\ Отчёты /');
    expect(core.allFolders()).toEqual(['Работа', 'Работа/2026', 'Работа/2026/Отчёты']);
    await core.createFolder('Ещё\\Одна');
    expect(core.allFolders()).toEqual(['Ещё', 'Ещё/Одна', 'Работа', 'Работа/2026', 'Работа/2026/Отчёты']);
  });

  it('rejects empty paths without persisting or emitting', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));
    const saveSpy = vi.spyOn(storage, 'save');
    for (const path of ['', '   ', '/', '///', '\\\\', ' / \\ ']) {
      await expect(core.createFolder(path)).rejects.toThrow('Пустой путь папки');
    }
    expect(core.allFolders()).toEqual([]);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it('rejects duplicates, including implicit folders derived from notes, without side effects', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    await core.create({ path: 'ИзЗаметок/Вложенная/n.md', body: '' });
    const saveSpy = vi.spyOn(storage, 'save');
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));

    await expect(core.createFolder('ИзЗаметок')).rejects.toThrow('Папка уже есть: ИзЗаметок');
    await expect(core.createFolder('/ИзЗаметок/Вложенная/')).rejects.toThrow('Папка уже есть: ИзЗаметок/Вложенная');
    await expect(core.createFolder('ИзЗаметок//Вложенная')).rejects.toThrow('Папка уже есть: ИзЗаметок/Вложенная');
    expect(saveSpy).not.toHaveBeenCalled();
    expect(events).toEqual([]);

    await core.createFolder('ИзЗаметок/Новая');
    expect(core.allFolders()).toEqual(['ИзЗаметок', 'ИзЗаметок/Вложенная', 'ИзЗаметок/Новая']);
    await expect(core.createFolder('ИзЗаметок/Новая')).rejects.toThrow('Папка уже есть: ИзЗаметок/Новая');
    expect(events).toEqual([{ type: 'folders' }]);
    const reopened = await makeCore(storage);
    expect(reopened.allFolders()).toEqual(['ИзЗаметок', 'ИзЗаметок/Вложенная', 'ИзЗаметок/Новая']);
  });

  it('keeps explicit folders after notes are removed and merges them with implicit folders without duplicates', async () => {
    const core = await makeCore();
    await core.createFolder('Пустая');
    await core.create({ path: 'Заметки/Дом/Заметка.md', body: '' });
    await core.create({ path: 'Заметки/Дом/Вторая.md', body: '' });
    await core.createFolder('Заметки/Дом/Явная');
    expect(core.allFolders()).toEqual(['Заметки', 'Заметки/Дом', 'Заметки/Дом/Явная', 'Пустая']);
    await core.remove('Заметки/Дом/Заметка.md');
    await core.remove('Заметки/Дом/Вторая.md');
    expect(core.allFolders()).toEqual(['Заметки', 'Заметки/Дом', 'Заметки/Дом/Явная', 'Пустая']);
  });
});

describe('LavaCore.moveFolder', () => {
  it('moves nested notes and explicit subfolders, preserving nesting and persisting once', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    await core.createFolder('A/Sub/Deep');
    await core.createFolder('B');
    await core.createFolder('A-other');
    await core.create({ path: 'A/one.md', title: 'Один', body: '1' });
    await core.create({ path: 'A/Sub/two.md', title: 'Два', body: '2', tags: ['t'] });
    await core.create({ path: 'A/Sub/Deep/three.md', title: 'Три', body: '3' });
    await core.create({ path: 'A-other/four.md', body: '4' });
    await core.create({ path: 'root.md', body: 'root' });
    const before = new Map(core.list().map((note) => [note.path, note]));
    tick();
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));
    const saveSpy = vi.spyOn(storage, 'save');

    await core.moveFolder('\\A/', '/B/C/');

    expect(saveSpy).toHaveBeenCalledTimes(1);
    const expectedFolders = ['A-other', 'B', 'B/C', 'B/C/Sub', 'B/C/Sub/Deep'];
    expect(core.allFolders()).toEqual(expectedFolders);

    const movedPairs = [
      ['A/one.md', 'B/C/one.md'],
      ['A/Sub/two.md', 'B/C/Sub/two.md'],
      ['A/Sub/Deep/three.md', 'B/C/Sub/Deep/three.md'],
    ] as const;
    for (const [oldPath, newPath] of movedPairs) {
      expect(core.get(oldPath)).toBeUndefined();
      const oldNote = before.get(oldPath)!;
      expect(core.get(newPath)).toEqual({ ...oldNote, path: newPath, updatedAt: oldNote.updatedAt + 1000 });
      expect(core.get(newPath)?.createdAt).toBe(oldNote.createdAt);
    }
    const expectedPaths = ['B/C/one.md', 'B/C/Sub/two.md', 'B/C/Sub/Deep/three.md', 'A-other/four.md', 'root.md'];
    expect(core.list().map((note) => note.path).sort()).toEqual([...expectedPaths].sort());
    expect(core.get('A-other/four.md')).toEqual(before.get('A-other/four.md'));
    expect(core.get('root.md')).toEqual(before.get('root.md'));

    const expectedEvents: CoreEvent[] = [];
    const movedOld = movedPairs.map(([oldPath]) => oldPath);
    for (const oldPath of [...movedOld].sort((a, b) => a.localeCompare(b, 'ru'))) {
      expectedEvents.push({ type: 'changed', path: `B/C${oldPath.slice(1)}` });
      expectedEvents.push({ type: 'deleted', path: oldPath });
    }
    expectedEvents.push({ type: 'folders' });
    expect(events).toEqual(expectedEvents);

    expect(await storedFolders(storage)).toEqual(expectedFolders);
    const reopened = await makeCore(storage);
    expect(reopened.allFolders()).toEqual(expectedFolders);
    for (const [oldPath, newPath] of movedPairs) {
      expect(reopened.get(oldPath)).toBeUndefined();
      expect(reopened.get(newPath)).toEqual(core.get(newPath));
    }
    expect(reopened.get('A-other/four.md')?.body).toBe('4');
    expect(reopened.get('root.md')?.body).toBe('root');
  });

  it('allows moving into an existing folder and moves an empty explicit folder', async () => {
    const core = await makeCore();
    await core.createFolder('B');
    await core.createFolder('A/Empty');
    await core.create({ path: 'A/n.md', body: 'x' });
    await core.moveFolder('A', 'B/A2');
    expect(core.allFolders()).toEqual(['B', 'B/A2', 'B/A2/Empty']);
    expect(core.get('B/A2/n.md')?.body).toBe('x');
    expect(core.get('A/n.md')).toBeUndefined();
  });

  it('moves a folder that exists only implicitly from notes and emits events', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    await core.create({ path: 'Скрытая/n.md', body: 'x' });
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));
    tick();
    await core.moveFolder('Скрытая', 'Новая');
    expect(core.allFolders()).toEqual(['Новая']);
    expect(core.get('Новая/n.md')?.updatedAt).toBe(now);
    expect(core.get('Скрытая/n.md')).toBeUndefined();
    expect(events).toEqual([
      { type: 'changed', path: 'Новая/n.md' },
      { type: 'deleted', path: 'Скрытая/n.md' },
      { type: 'folders' },
    ]);
    const reopened = await makeCore(storage);
    expect(reopened.get('Новая/n.md')?.body).toBe('x');
    expect(reopened.allFolders()).toEqual(['Новая']);
  });

  it('rejects missing source, empty paths, existing targets and moves inside itself without side effects', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    await core.createFolder('Папка/Вложенная');
    await core.createFolder('Другая/Вложенная');
    await core.create({ path: 'Папка/Заметка.md', body: 'x' });
    await core.create({ path: 'Цель/из-заметки.md', body: 'y' });
    const notesBefore = core.list();
    const foldersBefore = core.allFolders();
    const snapshotBefore = await storage.load();
    const saveSpy = vi.spyOn(storage, 'save');
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));

    await expect(core.moveFolder('Нет', 'Куда-то')).rejects.toThrow('Нет папки: Нет');
    await expect(core.moveFolder('', 'Куда-то')).rejects.toThrow('Пустой путь папки');
    await expect(core.moveFolder('Папка', '')).rejects.toThrow('Пустой путь папки');
    await expect(core.moveFolder('Папка', '   ')).rejects.toThrow('Пустой путь папки');
    await expect(core.moveFolder('Папка', 'Цель')).rejects.toThrow('Папка уже есть: Цель');
    await expect(core.moveFolder('Папка', 'Другая')).rejects.toThrow('Папка уже есть: Другая');
    await expect(core.moveFolder('Папка', 'Другая/Вложенная')).rejects.toThrow('Папка уже есть: Другая/Вложенная');
    await expect(core.moveFolder('Папка', 'Папка')).rejects.toThrow('внутрь себя');
    await expect(core.moveFolder('Папка', 'Папка/Вложенная/Новая')).rejects.toThrow('внутрь себя');
    await expect(core.moveFolder('Папка', '\\Папка\\Ещё\\')).rejects.toThrow('внутрь себя');
    await expect(core.moveFolder('Папка/Вложенная', 'Другая/Вложенная')).rejects.toThrow('Папка уже есть: Другая/Вложенная');
    await expect(core.moveFolder('Папка/Вложенная', 'Папка')).rejects.toThrow('Папка уже есть: Папка');

    expect(core.list()).toEqual(notesBefore);
    expect(core.allFolders()).toEqual(foldersBefore);
    expect(await storage.load()).toEqual(snapshotBefore);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });
});

describe('LavaCore.removeFolder', () => {
  it('removes an empty explicit folder, keeping its explicit parent, and persists/emits', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    await core.createFolder('Родитель/Пустая');
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));
    const saveSpy = vi.spyOn(storage, 'save');

    await core.removeFolder('Родитель/Пустая');
    expect(core.allFolders()).toEqual(['Родитель']);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{ type: 'folders' }]);
    expect(await storedFolders(storage)).toEqual(['Родитель']);

    const reopened = await makeCore(storage);
    expect(reopened.allFolders()).toEqual(['Родитель']);
    expect(reopened.list()).toEqual([]);

    const eventsAfterReopen: CoreEvent[] = [];
    reopened.onChange((event) => eventsAfterReopen.push(event));
    await reopened.removeFolder('Родитель', true);
    expect(reopened.allFolders()).toEqual([]);
    expect(eventsAfterReopen).toEqual([{ type: 'folders' }]);
    expect(await storedFolders(storage)).toEqual([]);
  });

  it('removes a root empty explicit folder and rejects missing or empty paths', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    await core.createFolder('Пустая');
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));
    const saveSpy = vi.spyOn(storage, 'save');

    await expect(core.removeFolder('Нет')).rejects.toThrow('Нет папки: Нет');
    await expect(core.removeFolder('')).rejects.toThrow('Пустой путь папки');
    await expect(core.removeFolder('/')).rejects.toThrow('Пустой путь папки');
    await expect(core.removeFolder('   ')).rejects.toThrow('Пустой путь папки');
    expect(saveSpy).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(core.allFolders()).toEqual(['Пустая']);

    await core.removeFolder('Пустая');
    expect(core.allFolders()).toEqual([]);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{ type: 'folders' }]);
    expect(await storedFolders(storage)).toEqual([]);
  });

  it('refuses to remove a folder that still has notes or subfolders unless recursive=true', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    await core.create({ path: 'СЗаметкой/n.md', body: '' });
    await core.createFolder('СПапкой/Пустая');
    await core.create({ path: 'СГлубокой/Sub/n.md', body: '' });
    const before = core.allFolders();
    const saveSpy = vi.spyOn(storage, 'save');
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));

    for (const folder of ['СЗаметкой', 'СПапкой', 'СГлубокой']) {
      await expect(core.removeFolder(folder)).rejects.toThrow(`Папка не пуста: ${folder}`);
      await expect(core.removeFolder(folder, false)).rejects.toThrow(`Папка не пуста: ${folder}`);
    }
    expect(core.allFolders()).toEqual(before);
    expect(core.list()).toHaveLength(2);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it('removes the folder recursively: notes under prefix, explicit folders under it, then the folder itself', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    await core.createFolder('Удалить/Пустая/Глубже');
    await core.createFolder('Удалить2/Тоже');
    await core.create({ path: 'Удалить/a.md', title: 'A', body: '1' });
    await core.create({ path: 'Удалить/Вложенная/b.md', title: 'B', body: '2' });
    await core.create({ path: 'Удалить/Вложенная/Глубже/c.md', title: 'C', body: '3' });
    await core.create({ path: 'Удалить.md', body: 'не трогать' });
    await core.create({ path: 'Удалить2/d.md', body: '4' });
    await core.create({ path: 'Удалить2/Тоже/e.md', body: '5' });
    await core.create({ path: 'Другое/f.md', body: '6' });
    await core.create({ path: 'root.md', body: '7' });
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));
    const saveSpy = vi.spyOn(storage, 'save');

    await core.removeFolder('Удалить', true);

    expect(saveSpy).toHaveBeenCalledTimes(1);
    const remaining = ['Другое/f.md', 'root.md', 'Удалить.md', 'Удалить2/d.md', 'Удалить2/Тоже/e.md'];
    expect(core.list().map((note) => note.path).sort()).toEqual([...remaining].sort());
    expect(core.get('Удалить/a.md')).toBeUndefined();
    expect(core.get('Удалить/Вложенная/b.md')).toBeUndefined();
    expect(core.get('Удалить/Вложенная/Глубже/c.md')).toBeUndefined();
    expect(core.get('Удалить2/Тоже/e.md')?.body).toBe('5');
    expect(core.get('Удалить.md')?.body).toBe('не трогать');

    const foldersAfter = ['Другое', 'Удалить2', 'Удалить2/Тоже'];
    expect(core.allFolders()).toEqual(foldersAfter);
    expect(await storedFolders(storage)).toEqual(['Удалить2', 'Удалить2/Тоже']);

    const expectedEvents: CoreEvent[] = ['Удалить/a.md', 'Удалить/Вложенная/b.md', 'Удалить/Вложенная/Глубже/c.md']
      .sort((a, b) => a.localeCompare(b, 'ru'))
      .map((path) => ({ type: 'deleted', path }));
    expectedEvents.push({ type: 'folders' });
    expect(events).toEqual(expectedEvents);

    const reopened = await makeCore(storage);
    expect(reopened.allFolders()).toEqual(foldersAfter);
    expect(reopened.list().map((note) => note.path).sort()).toEqual([...remaining].sort());
    expect(reopened.get('Удалить/a.md')).toBeUndefined();
    expect(reopened.get('Удалить.md')?.body).toBe('не трогать');
  });

  it('removes a folder that exists only implicitly from notes with recursive=true', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    await core.create({ path: 'Имп/n.md', body: '1' });
    await core.create({ path: 'Имп/Sub/m.md', body: '2' });
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));

    await core.removeFolder('Имп', true);
    expect(core.list()).toEqual([]);
    expect(core.allFolders()).toEqual([]);

    const expectedEvents: CoreEvent[] = ['Имп/n.md', 'Имп/Sub/m.md']
      .sort((a, b) => a.localeCompare(b, 'ru'))
      .map((path) => ({ type: 'deleted', path }));
    expectedEvents.push({ type: 'folders' });
    expect(events).toEqual(expectedEvents);

    const reopened = await makeCore(storage);
    expect(reopened.list()).toEqual([]);
    expect(reopened.allFolders()).toEqual([]);
  });
});

describe('LavaCore folders persistence and compatibility', () => {
  it('reads an old snapshot without folders: implicit folders come only from notes', async () => {
    const storage = new MemoryStorage();
    const legacy: VaultSnapshot = {
      version: 1,
      notes: [
        {
          path: 'Старое/Вложенное/n.md',
          title: 'Старая',
          body: 'текст',
          tags: [],
          attachments: [],
          createdAt: 1,
          updatedAt: 2,
        },
        {
          path: 'root.md',
          title: 'Корень',
          body: '',
          tags: [],
          attachments: [],
          createdAt: 1,
          updatedAt: 3,
        },
      ],
    };
    expect('folders' in legacy).toBe(false);
    await storage.save(legacy);

    const core = await makeCore(storage);
    expect(core.allFolders()).toEqual(['Старое', 'Старое/Вложенное']);
    expect(core.get('Старое/Вложенное/n.md')?.body).toBe('текст');
    expect(core.get('root.md')?.title).toBe('Корень');
    expect(core.list()).toHaveLength(2);

    await core.createFolder('Новая');
    expect(core.allFolders()).toEqual(['Новая', 'Старое', 'Старое/Вложенное']);
    const reopened = await makeCore(storage);
    expect(reopened.allFolders()).toEqual(['Новая', 'Старое', 'Старое/Вложенное']);
    expect(reopened.get('Старое/Вложенное/n.md')?.title).toBe('Старая');
  });

  it('canonicalizes loaded folders: a stored child folder also restores its parents as explicit', async () => {
    const storage = new MemoryStorage();
    await storage.save({ version: 1, notes: [], folders: ['Один/Два'] });
    const core = await makeCore(storage);
    expect(core.allFolders()).toEqual(['Один', 'Один/Два']);
    await core.createFolder('Один/Два/Три');
    expect(await storedFolders(storage)).toEqual(['Один', 'Один/Два', 'Один/Два/Три']);
    const reopened = await makeCore(storage);
    expect(reopened.allFolders()).toEqual(['Один', 'Один/Два', 'Один/Два/Три']);
  });
});
