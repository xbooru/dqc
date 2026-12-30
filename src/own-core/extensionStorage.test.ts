// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  IndexedDbExtensionStorage,
  MemoryExtensionStorage,
  defaultExtensionStorage,
} from './extensionStorage';
import { PluginHost } from './plugins';
import type { PluginContext } from './plugins';
import { ThemeHost } from './theme';
import type { ThemeManifest } from './theme';
import { LavaCore } from './core';
import { MemoryStorage } from './memoryStorage';

describe('ExtensionStorage', () => {
  it('falls back to in-memory storage without IndexedDB and isolates stored values', async () => {
    expect(globalThis.indexedDB).toBeUndefined();
    const storage = defaultExtensionStorage();
    expect(storage).toBeInstanceOf(MemoryExtensionStorage);
    const value = { a: 1, nested: { b: [1, 2] } };
    await storage.set('obj', value);
    value.nested.b.push(3);
    expect(await storage.get('obj')).toEqual({ a: 1, nested: { b: [1, 2] } });
    expect(await storage.get('missing')).toBeUndefined();
  });

  it('IndexedDbExtensionStorage stores values under keys and is visible from another instance', async () => {
    const factory = new IDBFactory();
    const name = 'lava-own-extensions-roundtrip-test';
    const first = new IndexedDbExtensionStorage(name, factory);
    expect(await first.get('missing')).toBeUndefined();
    await first.set('a', { nested: [1, 'два', true] });
    await first.set('b', 'строка');
    expect(await first.get('a')).toEqual({ nested: [1, 'два', true] });
    await first.set('a', { replaced: true });
    const second = new IndexedDbExtensionStorage(name, factory);
    expect(await second.get('a')).toEqual({ replaced: true });
    expect(await second.get('b')).toBe('строка');
    expect(await second.get('missing')).toBeUndefined();
  });

  it('keeps plugin state, settings and the active theme across host instances (reload)', async () => {
    const factory = new IDBFactory();
    const name = 'lava-own-extensions-host-test';
    const core = new LavaCore(new MemoryStorage());
    await core.init();
    const storage = new IndexedDbExtensionStorage(name, factory);

    const pluginHost = new PluginHost(core, { storage, log: () => {} });
    await pluginHost.init();
    let ctx!: PluginContext;
    await pluginHost.register({
      manifest: { id: 'notes-helper', name: 'Помощник', version: '1.0.0' },
      activate: (context) => { ctx = context; },
    });
    await pluginHost.enable('notes-helper');
    await ctx.settings.set('greeting', 'привет');
    await ctx.settings.set('limit', 5);

    const theme: ThemeManifest = {
      id: 'dark',
      name: 'Тёмная',
      version: '1.0.0',
      colors: { bg: '#111', text: '#eee', muted: '#999', accent: '#7c5cff', onAccent: '#fff' },
    };
    const themeHost = new ThemeHost({ storage });
    await themeHost.init();
    themeHost.register(theme);
    await themeHost.setActive('dark');

    // «перезагрузка»: новые экземпляры хранилища и хостов на тех же данных IndexedDB
    const storage2 = new IndexedDbExtensionStorage(name, factory);
    const pluginHost2 = new PluginHost(core, { storage: storage2, log: () => {} });
    let ctx2!: PluginContext;
    await pluginHost2.init();
    await pluginHost2.register({
      manifest: { id: 'notes-helper', name: 'Помощник', version: '1.0.0' },
      activate: (context) => { ctx2 = context; },
    });
    expect(pluginHost2.isActive('notes-helper')).toBe(true);
    expect(ctx2.settings.get('greeting')).toBe('привет');
    expect(ctx2.settings.get('limit')).toBe(5);

    const themeHost2 = new ThemeHost({ storage: storage2 });
    await themeHost2.init();
    themeHost2.register(theme);
    expect(themeHost2.getActive()?.id).toBe('dark');
    expect(themeHost2.getActive()).toEqual(theme);
  });
});
