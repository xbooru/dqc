import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LavaCore } from './core';
import type { CoreEvent, CoreStorage } from './model';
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

describe('LavaCore.allFolders', () => {
  it('returns [] for an empty vault and for root-level notes', async () => {
    const core = await makeCore();
    expect(core.allFolders()).toEqual([]);
    await core.create({ path: 'Корень.md', body: '' });
    expect(core.allFolders()).toEqual([]);
  });

  it('returns every nesting level once, normalized and sorted in Russian', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    for (const path of [
      'Корень.md',
      'Идеи/Утро.md',
      'Идеи/Проекты/Лава/План.md',
      'Дом/Кухня/Рецепт.md',
      'Дом/Уборка.md',
      'Дом/Кухня/Пирог.md',
      'Работа\\План.md',
    ]) {
      await core.create({ path, body: '' });
    }
    const expected = ['Дом', 'Дом/Кухня', 'Идеи', 'Идеи/Проекты', 'Идеи/Проекты/Лава', 'Работа'];
    expect(core.allFolders()).toEqual(expected);
    expect(core.allFolders()).toEqual([...expected].sort((a, b) => a.localeCompare(b, 'ru')));
    expect(core.folders()).toEqual(expected);

    const reopened = await makeCore(storage);
    expect(reopened.allFolders()).toEqual(expected);
  });

  it('updates the folder list after move and remove', async () => {
    const core = await makeCore();
    await core.create({ path: 'Старая Папка/Вложенная/Заметка.md', body: '' });
    expect(core.allFolders()).toEqual(['Старая Папка', 'Старая Папка/Вложенная']);
    tick();
    await core.move('Старая Папка/Вложенная/Заметка.md', 'Новая/Заметка.md');
    expect(core.allFolders()).toEqual(['Новая']);
    await core.remove('Новая/Заметка.md');
    expect(core.allFolders()).toEqual([]);
  });
});

describe('LavaCore.move', () => {
  it('renames and moves a note keeping content and createdAt, bumping updatedAt and persisting', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    const created = await core.create({
      path: 'Идеи/Утро.md',
      title: 'Утро',
      body: 'Текст [[Ссылка]]',
      tags: ['дом'],
      attachments: [{ path: 'attachments/a.png', kind: 'image' }],
    });
    tick();
    const moved = await core.move('Идеи/Утро.md', 'Архив/2026/Утро-старое.md');
    expect(moved.path).toBe('Архив/2026/Утро-старое.md');
    expect(moved.createdAt).toBe(created.createdAt);
    expect(moved.updatedAt).toBe(created.updatedAt + 1000);
    expect(moved.title).toBe('Утро');
    expect(moved.body).toBe('Текст [[Ссылка]]');
    expect(moved.tags).toEqual(['дом']);
    expect(moved.attachments).toEqual([{ path: 'attachments/a.png', kind: 'image' }]);
    expect(core.get('Идеи/Утро.md')).toBeUndefined();
    expect(core.get('Архив/2026/Утро-старое.md')).toEqual(moved);
    expect(core.list()).toEqual([moved]);

    const reopened = await makeCore(storage);
    expect(reopened.get('Архив/2026/Утро-старое.md')).toEqual(moved);
    expect(reopened.get('Идеи/Утро.md')).toBeUndefined();
    expect(reopened.list()).toEqual([moved]);
  });

  it('normalizes slashes like create, treats the same path as a no-op and emits changed + deleted', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    const original = await core.create({ path: 'Старое/Путь.md', body: 'x' });
    const saveSpy = vi.spyOn(storage, 'save');
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));

    const same = await core.move('\\Старое\\Путь.md', '/Старое/Путь.md/');
    expect(same).toEqual(original);
    expect(same.updatedAt).toBe(original.updatedAt);
    expect(core.get('Старое/Путь.md')).toEqual(original);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(events).toEqual([]);

    tick();
    const moved = await core.move('\\Старое\\Путь.md', '\\Новое\\Путь.md\\');
    expect(moved.path).toBe('Новое/Путь.md');
    expect(moved.updatedAt).toBe(original.updatedAt + 1000);
    expect(core.get('Старое/Путь.md')).toBeUndefined();
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(events).toEqual([
      { type: 'changed', path: 'Новое/Путь.md' },
      { type: 'deleted', path: 'Старое/Путь.md' },
    ]);
  });

  it('rejects a move onto another existing note without changing state or storage', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    const a = await core.create({ path: 'a.md', body: 'A' });
    const b = await core.create({ path: 'Папка/b.md', body: 'B' });
    const saveSpy = vi.spyOn(storage, 'save');
    const events: CoreEvent[] = [];
    core.onChange((event) => events.push(event));
    tick();

    await expect(core.move('a.md', '/Папка/b.md')).rejects.toThrow('уже есть');
    expect(core.get('a.md')).toEqual(a);
    expect(core.get('Папка/b.md')).toEqual(b);
    expect(core.list()).toHaveLength(2);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(events).toEqual([]);

    const reopened = await makeCore(storage);
    expect(reopened.get('a.md')?.body).toBe('A');
    expect(reopened.get('Папка/b.md')?.body).toBe('B');
  });

  it('rejects a missing source and an empty destination', async () => {
    const core = await makeCore();
    await core.create({ path: 'a.md', body: 'A' });
    await expect(core.move('нет.md', 'b.md')).rejects.toThrow('Нет заметки');
    await expect(core.move('a.md', '/')).rejects.toThrow('Пустой путь');
    expect(core.get('a.md')?.body).toBe('A');
    expect(core.list()).toHaveLength(1);
    expect(core.get('b.md')).toBeUndefined();
  });

  it('does not rewrite links: by-name links keep working after a folder move, not after a rename', async () => {
    const core = await makeCore();
    const source = await core.create({ path: 'Заметки/A.md', body: 'См. [[B]]' });
    const b = await core.create({ path: 'B.md', title: 'Заголовок B', body: 'Я B' });
    tick();
    await core.move('B.md', 'Папка/B.md');
    expect(core.get('Заметки/A.md')?.body).toBe(source.body);
    expect(core.incomingLinks('Папка/B.md').map((note) => note.path)).toEqual(['Заметки/A.md']);

    tick();
    await core.move('Папка/B.md', 'Папка/C.md');
    expect(core.get('Заметки/A.md')?.body).toBe(source.body);
    expect(core.get('Папка/C.md')?.body).toBe('Я B');
    expect(core.get('Папка/C.md')?.title).toBe('Заголовок B');
    expect(core.get('Папка/C.md')?.createdAt).toBe(b.createdAt);
    expect(core.resolveLink('B')).toBeUndefined();
    expect(core.resolveLink('C')?.path).toBe('Папка/C.md');
    expect(core.resolveLink('Заголовок B')?.path).toBe('Папка/C.md');
    expect(core.incomingLinks('Папка/C.md')).toEqual([]);
  });
});

describe('LavaCore.resolveLink', () => {
  it('finds a note by file name without .md, by path and by title, ignoring case', async () => {
    const core = await makeCore();
    const morning = await core.create({ path: 'Идеи/Утро.md', title: 'Доброе утро', body: '' });
    const day = await core.create({ path: 'daily/2026-01-01.md', title: 'Первый день', body: '' });
    expect(core.resolveLink('Утро')).toEqual(morning);
    expect(core.resolveLink('утро')).toEqual(morning);
    expect(core.resolveLink('УТРО.md')).toEqual(morning);
    expect(core.resolveLink('Идеи/Утро')).toEqual(morning);
    expect(core.resolveLink('/Идеи/Утро.md')).toEqual(morning);
    expect(core.resolveLink('идеи\\утро')).toEqual(morning);
    expect(core.resolveLink('Первый день')).toEqual(day);
    expect(core.resolveLink('ПЕРВЫЙ ДЕНЬ')).toEqual(day);
    expect(core.resolveLink('daily/2026-01-01')).toEqual(day);
    expect(core.resolveLink('Daily/2026-01-01.MD')).toEqual(day);
    expect(core.resolveWikilink('утро')).toEqual(morning);
  });

  it('strips alias, heading anchor and surrounding brackets; returns undefined for empty or unknown targets', async () => {
    const core = await makeCore();
    const note = await core.create({ path: 'Идеи/Утро.md', title: 'Доброе утро', body: '' });
    for (const target of [
      'Утро|алиас',
      'Утро#Раздел',
      'Утро#Раздел|алиас',
      ' утро | Утро ',
      '[[Утро]]',
      '[[Утро#Раздел|алиас]]',
    ]) {
      expect(core.resolveLink(target)).toEqual(note);
    }
    for (const target of ['', '   ', '/', '#Раздел', '|алиас', 'Нет такой', 'Другая/Утро', 'Утро/']) {
      expect(core.resolveLink(target)).toBeUndefined();
    }
  });

  it('prefers a path or file-name match over a title match', async () => {
    const core = await makeCore();
    const byName = await core.create({ path: 'Папка/Утро.md', title: 'Просто заголовок', body: '' });
    tick();
    await core.create({ path: 'Другое/Вечер.md', title: 'Утро', body: '' });
    tick();
    await core.create({ path: 'Третье/День.md', title: 'Папка/Утро', body: '' });
    expect(core.resolveLink('Утро')).toEqual(byName);
    expect(core.resolveLink('Папка/Утро')).toEqual(byName);
    expect(core.resolveLink('Просто заголовок')).toEqual(byName);
    expect(core.resolveLink('идеи/папка/утро')).toBeUndefined();
  });

  it('falls back to title and picks the freshest title match', async () => {
    const core = await makeCore();
    await core.create({ path: 'a.md', title: 'Одинаковый', body: '' });
    tick();
    const newer = await core.create({ path: 'b.md', title: 'Одинаковый', body: '' });
    expect(core.resolveLink('одинаковый')).toEqual(newer);
    tick();
    const updated = await core.update('a.md', { title: 'Одинаковый', body: 'обновил' });
    expect(core.resolveLink('Одинаковый')).toEqual(updated);
    expect(core.resolveLink('Одинаковый')?.body).toBe('обновил');
  });

  it('picks the freshest note when file names collide and breaks equal-time ties by path', async () => {
    const core = await makeCore();
    await core.create({ path: 'Папка А/Дубль.md', body: 'старый' });
    tick();
    await core.create({ path: 'Папка Б/Дубль.md', body: 'новый' });
    expect(core.resolveLink('Дубль')?.body).toBe('новый');
    tick();
    await core.update('Папка А/Дубль.md', { body: 'свежий' });
    expect(core.resolveLink('дубль')?.path).toBe('Папка А/Дубль.md');

    tick();
    const tie = await makeCore();
    await tie.create({ path: 'Папка Б/Тай.md', body: 'B' });
    const firstByPath = await tie.create({ path: 'Папка А/Тай.md', body: 'A' });
    expect(tie.resolveLink('Тай')).toEqual(firstByPath);
  });

  it('resolves ./ and ../ targets relative to the linking note when its path is given', async () => {
    const core = await makeCore();
    const nested = await core.create({ path: 'Идеи/Утро.md', body: '' });
    const sameFolder = await core.create({ path: 'Идеи/День.md', body: '' });
    const root = await core.create({ path: 'Прочее.md', body: '' });
    expect(core.resolveLink('./Утро', 'Идеи/День.md')).toEqual(nested);
    expect(core.resolveLink('../Прочее', 'Идеи/День.md')).toEqual(root);
    expect(core.resolveLink('./День', 'Идеи/Утро.md')).toEqual(sameFolder);
    expect(core.resolveLink('../Прочее')).toBeUndefined();
    expect(core.resolveLink('./', 'Идеи/День.md')).toBeUndefined();
    expect(core.resolveLink('..', 'Идеи/День.md')).toBeUndefined();
  });
});

describe('LavaCore.incomingLinks', () => {
  it('returns only notes whose links resolve to the target, once per note', async () => {
    const core = await makeCore();
    await core.create({ path: 'Идеи/Утро.md', title: 'Доброе утро', body: 'Я ссылаюсь на [[Утро]] — себя.' });
    tick();
    await core.create({ path: 'a.md', body: 'См. [[Утро]] и ещё [[утро.md|утро]].' });
    tick();
    await core.create({ path: 'b.md', body: 'См. [[Идеи/Утро#Раздел]].' });
    tick();
    await core.create({ path: 'c.md', body: 'См. [[доброе утро]].' });
    tick();
    await core.create({ path: 'Идеи/Рядом.md', body: 'См. [[./Утро]].' });
    tick();
    await core.create({ path: 'd.md', body: 'См. [[Утро-2]], [[Нет такой]], и просто Утро без скобок.' });
    await core.create({ path: 'Идеи/e.md', body: 'См. [[../Идеи/Утро]].' });

    const incoming = core.incomingLinks('Идеи/Утро.md');
    const expected = ['a.md', 'b.md', 'c.md', 'Идеи/Рядом.md', 'Идеи/e.md', 'Идеи/Утро.md'];
    expect(incoming).toHaveLength(expected.length);
    expect(incoming.map((note) => note.path).sort((a, b) => a.localeCompare(b, 'ru'))).toEqual(
      [...expected].sort((a, b) => a.localeCompare(b, 'ru')),
    );
    expect(incoming.map((note) => note.path)).toEqual(
      core.list().filter((note) => expected.includes(note.path)).map((note) => note.path),
    );
    expect(core.incomingLinks('/Идеи/Утро.md/')).toHaveLength(expected.length);
  });

  it('returns [] for a missing target and ignores unresolved links', async () => {
    const core = await makeCore();
    await core.create({ path: 'a.md', body: 'См. [[Нет]] и [[Нет#Раздел|алиас]].' });
    expect(core.incomingLinks('Нет.md')).toEqual([]);
    expect(core.incomingLinks('a.md')).toEqual([]);
    expect(core.incomingLinks('/')).toEqual([]);
  });

  it('resolves relative links from the linking note while bare names are vault-wide', async () => {
    const core = await makeCore();
    const folderB = await core.create({ path: 'Папка/B.md', body: '' });
    tick();
    const rootB = await core.create({ path: 'B.md', body: '' });
    await core.create({ path: 'Папка/A.md', body: 'См. [[./B]] и [[B]].' });
    expect(core.resolveLink('./B', 'Папка/A.md')).toEqual(folderB);
    expect(core.resolveLink('B', 'Папка/A.md')).toEqual(rootB);
    expect(core.incomingLinks('Папка/B.md').map((note) => note.path)).toEqual(['Папка/A.md']);
    expect(core.incomingLinks('B.md').map((note) => note.path)).toEqual(['Папка/A.md']);
  });
});
