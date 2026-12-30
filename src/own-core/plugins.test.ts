import { describe, expect, it, vi } from 'vitest';
import { LavaCore } from './core';
import { CORE_VERSION, PluginHost } from './plugins';
import type { Plugin, PluginContext, PluginCoreApi, PluginManifest } from './plugins';
import type { CoreEvent } from './model';
import { MemoryStorage } from './memoryStorage';
import { MemoryExtensionStorage } from './extensionStorage';

async function makeCore(): Promise<LavaCore> {
  const core = new LavaCore(new MemoryStorage());
  await core.init();
  return core;
}

function makePlugin(
  id: string,
  overrides: Partial<PluginManifest> = {},
  hooks: { activate?: Plugin['activate']; deactivate?: Plugin['deactivate'] } = {},
): Plugin {
  return {
    manifest: { id, name: id, version: '1.0.0', ...overrides },
    activate: hooks.activate ?? (() => {}),
    ...(hooks.deactivate ? { deactivate: hooks.deactivate } : {}),
  };
}

describe('PluginHost', () => {
  it('registers a plugin, enables it explicitly, is idempotent and disables it', async () => {
    const core = await makeCore();
    const storage = new MemoryExtensionStorage();
    const logs: unknown[][] = [];
    const host = new PluginHost(core, { storage, log: (id, ...args) => logs.push([id, ...args]) });
    await host.init();
    const activate = vi.fn();
    const deactivate = vi.fn();
    await host.register(makePlugin('demo', { name: 'Демо', description: 'Тестовый плагин' }, { activate, deactivate }));

    expect(host.list()).toEqual([
      {
        manifest: { id: 'demo', name: 'Демо', version: '1.0.0', description: 'Тестовый плагин' },
        enabled: false,
        active: false,
        compatible: true,
      },
    ]);
    expect(host.isActive('demo')).toBe(false);
    expect(host.isActive('unknown')).toBe(false);
    expect(activate).not.toHaveBeenCalled();

    await host.enable('demo');
    expect(host.isActive('demo')).toBe(true);
    expect(activate).toHaveBeenCalledTimes(1);
    const ctx = activate.mock.calls[0]![0] as PluginContext;
    expect(ctx.id).toBe('demo');
    expect(ctx.manifest.name).toBe('Демо');
    expect(host.list()[0]).toMatchObject({ enabled: true, active: true, compatible: true });
    expect(host.list()[0]!.reason).toBeUndefined();

    await host.enable('demo');
    expect(activate).toHaveBeenCalledTimes(1);

    ctx.log('привет', 42);
    expect(logs).toEqual([['demo', 'привет', 42]]);

    await host.disable('demo');
    expect(host.isActive('demo')).toBe(false);
    expect(deactivate).toHaveBeenCalledTimes(1);
    expect(deactivate.mock.calls[0]![0]).toBe(ctx);
    expect(host.list()[0]).toMatchObject({ enabled: false, active: false, compatible: true });
    expect(((await storage.get('plugins.state')) as { enabled: string[] }).enabled).toEqual([]);

    await host.enable('demo');
    expect(activate).toHaveBeenCalledTimes(2);
    expect(host.isActive('demo')).toBe(true);
  });

  it('rejects duplicate ids and invalid manifests without partial registration', async () => {
    const core = await makeCore();
    const host = new PluginHost(core, { storage: new MemoryExtensionStorage(), log: () => {} });
    await host.init();
    await host.register(makePlugin('one', { name: 'Один' }));
    await expect(host.register(makePlugin('one'))).rejects.toThrow('Плагин уже зарегистрирован: one');
    await expect(host.register(makePlugin(''))).rejects.toThrow('пустой id');
    await expect(host.register(makePlugin('two', { name: '   ' }))).rejects.toThrow('пустое имя');
    await expect(host.register(makePlugin('three', { version: '1.0' }))).rejects.toThrow('semver');
    await expect(host.register(makePlugin('four', { version: 'v1.0.0' }))).rejects.toThrow('semver');
    await expect(host.register(makePlugin('five', { minCoreVersion: 'latest' }))).rejects.toThrow('minCoreVersion');
    const broken = { manifest: { id: 'six', name: 'Six', version: '1.0.0' }, activate: null } as unknown as Plugin;
    await expect(host.register(broken)).rejects.toThrow('activate');

    await host.register(makePlugin('  spaced  ', { name: '  С пробелами  ', version: ' 2.3.4 ' }));
    expect(host.list().map((info) => info.manifest)).toEqual([
      { id: 'one', name: 'Один', version: '1.0.0' },
      { id: 'spaced', name: 'С пробелами', version: '2.3.4' },
    ]);
    await expect(host.enable('nope')).rejects.toThrow('Нет плагина: nope');
    await expect(host.disable('nope')).rejects.toThrow('Нет плагина: nope');
  });

  it('does not activate an incompatible plugin and reports the reason', async () => {
    const core = await makeCore();
    const host = new PluginHost(core, { storage: new MemoryExtensionStorage(), log: () => {} });
    await host.init();
    const activate = vi.fn();
    await host.register(makePlugin('future', { name: 'Будущее', minCoreVersion: '99.0.0' }, { activate }));
    expect(host.isActive('future')).toBe(false);
    expect(activate).not.toHaveBeenCalled();
    const info = host.list()[0]!;
    expect(info).toMatchObject({ enabled: false, active: false, compatible: false });
    expect(info.reason).toContain('несовместим');
    expect(info.reason).toContain('99.0.0');
    expect(info.reason).toContain(CORE_VERSION);

    await expect(host.enable('future')).rejects.toThrow('несовместим');
    expect(host.isActive('future')).toBe(false);
    expect(activate).not.toHaveBeenCalled();
    expect(host.list()[0]).toMatchObject({ enabled: false, active: false, compatible: false });

    const compatible = vi.fn();
    await host.register(makePlugin('current', { minCoreVersion: CORE_VERSION }, { activate: compatible }));
    await host.enable('current');
    expect(host.isActive('current')).toBe(true);
    expect(compatible).toHaveBeenCalledTimes(1);
    expect(host.list().find((entry) => entry.manifest.id === 'current')).toMatchObject({
      compatible: true,
      active: true,
      enabled: true,
    });
  });

  it('compares minCoreVersion as semver (numeric and prerelease), not as a string', async () => {
    const core = await makeCore();
    const host = new PluginHost(core, {
      storage: new MemoryExtensionStorage(),
      coreVersion: '1.10.0-beta.1',
      log: () => {},
    });
    await host.init();
    await host.register(makePlugin('older', { minCoreVersion: '1.9.9' }));
    await host.register(makePlugin('older-pre', { minCoreVersion: '1.10.0-alpha.9' }));
    await host.register(makePlugin('same-pre', { minCoreVersion: '1.10.0-beta.1' }));
    await host.register(makePlugin('newer-pre', { minCoreVersion: '1.10.0-beta.2' }));
    await host.register(makePlugin('release', { minCoreVersion: '1.10.0' }));

    await host.enable('older');
    await host.enable('older-pre');
    await host.enable('same-pre');
    expect(host.isActive('older')).toBe(true);
    expect(host.isActive('older-pre')).toBe(true);
    expect(host.isActive('same-pre')).toBe(true);
    await expect(host.enable('newer-pre')).rejects.toThrow('несовместим');
    await expect(host.enable('release')).rejects.toThrow('несовместим');
    expect(host.list().map((entry) => entry.compatible)).toEqual([true, true, true, false, false]);
  });

  it('keeps a plugin inactive and records the reason when activate throws', async () => {
    const core = await makeCore();
    const storage = new MemoryExtensionStorage();
    const host = new PluginHost(core, { storage, log: () => {} });
    await host.init();
    const activate = vi.fn(() => {
      throw new Error('сломался');
    });
    await host.register(makePlugin('broken', {}, { activate }));
    await expect(host.enable('broken')).rejects.toThrow('сломался');
    expect(host.isActive('broken')).toBe(false);
    const info = host.list()[0]!;
    expect(info).toMatchObject({ enabled: false, active: false, compatible: true });
    expect(info.reason).toContain('Ошибка активации');
    expect(info.reason).toContain('сломался');
    const saved = (await storage.get('plugins.state')) as { enabled: string[] } | undefined;
    expect(saved?.enabled ?? []).toEqual([]);
  });

  it('remembers enabled plugins across reloads regardless of register/init order', async () => {
    const core = await makeCore();
    const storage = new MemoryExtensionStorage();
    const first = new PluginHost(core, { storage, log: () => {} });
    await first.init();
    const a1 = vi.fn();
    const b1 = vi.fn();
    await first.register(makePlugin('alpha', {}, { activate: a1 }));
    await first.register(makePlugin('beta', {}, { activate: b1 }));
    await first.enable('alpha');
    expect(a1).toHaveBeenCalledTimes(1);
    expect(b1).not.toHaveBeenCalled();

    // reload: init() до register()
    const second = new PluginHost(core, { storage, log: () => {} });
    const a2 = vi.fn();
    const b2 = vi.fn();
    await second.init();
    await second.register(makePlugin('alpha', {}, { activate: a2 }));
    await second.register(makePlugin('beta', {}, { activate: b2 }));
    expect(second.isActive('alpha')).toBe(true);
    expect(a2).toHaveBeenCalledTimes(1);
    expect(second.isActive('beta')).toBe(false);
    expect(b2).not.toHaveBeenCalled();

    // reload: register() до init()
    const third = new PluginHost(core, { storage, log: () => {} });
    const a3 = vi.fn();
    await third.register(makePlugin('alpha', {}, { activate: a3 }));
    expect(third.isActive('alpha')).toBe(false);
    await third.init();
    expect(third.isActive('alpha')).toBe(true);
    expect(a3).toHaveBeenCalledTimes(1);

    // выключение переживает reload
    await third.disable('alpha');
    const fourth = new PluginHost(core, { storage, log: () => {} });
    const a4 = vi.fn();
    await fourth.init();
    await fourth.register(makePlugin('alpha', {}, { activate: a4 }));
    expect(fourth.isActive('alpha')).toBe(false);
    expect(a4).not.toHaveBeenCalled();
    expect(fourth.list()[0]).toMatchObject({ enabled: false, active: false });
  });

  it('does not activate a previously enabled plugin that is incompatible with the current core', async () => {
    const core = await makeCore();
    const storage = new MemoryExtensionStorage();
    const oldCore = new PluginHost(core, { storage, coreVersion: '2.0.0', log: () => {} });
    await oldCore.init();
    await oldCore.register(makePlugin('needs2', { minCoreVersion: '2.0.0' }));
    await oldCore.enable('needs2');
    expect(oldCore.isActive('needs2')).toBe(true);

    const newCore = new PluginHost(core, { storage, coreVersion: '1.0.0', log: () => {} });
    const activate = vi.fn();
    await newCore.init();
    await newCore.register(makePlugin('needs2', { minCoreVersion: '2.0.0' }, { activate }));
    expect(activate).not.toHaveBeenCalled();
    expect(newCore.isActive('needs2')).toBe(false);
    const info = newCore.list()[0]!;
    expect(info).toMatchObject({ enabled: true, active: false, compatible: false });
    expect(info.reason).toContain('несовместим');
    await expect(newCore.enable('needs2')).rejects.toThrow('несовместим');
  });

  it('persists settings per plugin across reloads and keeps them after disable', async () => {
    const core = await makeCore();
    const storage = new MemoryExtensionStorage();
    const first = new PluginHost(core, { storage, log: () => {} });
    await first.init();
    let ctxA!: PluginContext;
    let ctxB!: PluginContext;
    await first.register(makePlugin('a', {}, { activate: (ctx) => { ctxA = ctx; } }));
    await first.register(makePlugin('b', {}, { activate: (ctx) => { ctxB = ctx; } }));
    await first.enable('a');
    await first.enable('b');
    expect(ctxA.settings.get('shared')).toBeUndefined();
    expect(ctxA.settings.get('missing', 'fallback')).toBe('fallback');
    await ctxA.settings.set('shared', 'значение A');
    await ctxA.settings.set('count', 2);
    await ctxA.settings.set('nested', { list: [1, 2, 3], flag: true });
    await ctxB.settings.set('shared', 'значение B');
    expect(ctxA.settings.get('shared')).toBe('значение A');
    expect(ctxB.settings.get('shared')).toBe('значение B');
    expect(ctxA.settings.all()).toEqual({ shared: 'значение A', count: 2, nested: { list: [1, 2, 3], flag: true } });
    expect(ctxB.settings.all()).toEqual({ shared: 'значение B' });

    // неклонируемое значение отклоняется и не портит сохранённое
    await expect(ctxA.settings.set('bad', () => 1)).rejects.toThrow();
    expect(ctxA.settings.all().bad).toBeUndefined();
    expect(ctxA.settings.get('shared')).toBe('значение A');

    // reload: init() загружает настройки до активации
    const second = new PluginHost(core, { storage, log: () => {} });
    await second.init();
    let ctxA2!: PluginContext;
    await second.register(makePlugin('a', {}, { activate: (ctx) => { ctxA2 = ctx; } }));
    expect(second.isActive('a')).toBe(true);
    expect(ctxA2.settings.get('shared')).toBe('значение A');
    expect(ctxA2.settings.get('count')).toBe(2);
    expect(ctxA2.settings.get('nested')).toEqual({ list: [1, 2, 3], flag: true });
    expect(ctxA2.settings.get('missing', 'fallback')).toBe('fallback');
    expect(ctxA2.settings.all()).toEqual({ shared: 'значение A', count: 2, nested: { list: [1, 2, 3], flag: true } });

    // выключили → настройки сохранились → включили в новом хосте
    await second.disable('a');
    const third = new PluginHost(core, { storage, log: () => {} });
    await third.init();
    let ctxA3!: PluginContext;
    await third.register(makePlugin('a', {}, { activate: (ctx) => { ctxA3 = ctx; } }));
    expect(third.isActive('a')).toBe(false);
    expect(ctxA3).toBeUndefined();
    await third.enable('a');
    expect(ctxA3.settings.get('shared')).toBe('значение A');
    expect(ctxA3.settings.get('nested')).toEqual({ list: [1, 2, 3], flag: true });
  });

  it('provides a shared event bus with on/off/emit and drops subscriptions on disable', async () => {
    const core = await makeCore();
    const host = new PluginHost(core, { storage: new MemoryExtensionStorage(), log: () => {} });
    await host.init();
    let ctxA!: PluginContext;
    let ctxB!: PluginContext;
    await host.register(makePlugin('a', {}, { activate: (ctx) => { ctxA = ctx; } }));
    await host.register(makePlugin('b', {}, { activate: (ctx) => { ctxB = ctx; } }));
    await host.enable('a');
    await host.enable('b');

    const received: unknown[] = [];
    const onPing = (payload: unknown): void => { received.push(payload); };
    ctxB.events.on('ping', onPing);
    ctxA.events.emit('ping', { n: 1 });
    ctxA.events.emit('ping', 42);
    expect(received).toEqual([{ n: 1 }, 42]);

    ctxB.events.off('ping', onPing);
    ctxA.events.emit('ping', 'после off');
    expect(received).toEqual([{ n: 1 }, 42]);

    const pongs: unknown[] = [];
    const off = ctxB.events.on('pong', (payload) => { pongs.push(payload); });
    ctxA.events.emit('pong', 'раз');
    off();
    ctxA.events.emit('pong', 'два');
    expect(pongs).toEqual(['раз']);

    ctxB.events.on('ping', onPing);
    await host.disable('b');
    ctxA.events.emit('ping', 'b выключен');
    expect(received).toEqual([{ n: 1 }, 42]);
  });

  it('keeps calling other handlers when an event handler throws and reports to log', async () => {
    const core = await makeCore();
    const logs: unknown[][] = [];
    const host = new PluginHost(core, {
      storage: new MemoryExtensionStorage(),
      log: (id, ...args) => logs.push([id, ...args]),
    });
    await host.init();
    let ctx!: PluginContext;
    await host.register(makePlugin('p', {}, { activate: (c) => { ctx = c; } }));
    await host.enable('p');
    const got: unknown[] = [];
    ctx.events.on('x', () => { throw new Error('бум'); });
    ctx.events.on('x', (payload) => { got.push(payload); });
    ctx.events.emit('x', 7);
    expect(got).toEqual([7]);
    expect(logs[0]?.[0]).toBe('events');
    expect(logs[0]?.[1]).toContain('Ошибка обработчика события');
  });

  it('gives the plugin a working minimal core API', async () => {
    const core = await makeCore();
    const host = new PluginHost(core, { storage: new MemoryExtensionStorage(), log: () => {} });
    await host.init();
    let ctx!: PluginContext;
    await host.register(makePlugin('worker', {}, { activate: (c) => { ctx = c; } }));
    await host.enable('worker');

    // LavaCore структурно совместим с PluginCoreApi
    const api: PluginCoreApi = core;
    expect(api.list()).toEqual([]);

    const created = await ctx.core.create({ path: 'Папка/Из плагина.md', body: '# Привет от плагина\n\nтекст' });
    expect(created.title).toBe('Привет от плагина');
    expect(ctx.core.list().map((note) => note.path)).toEqual(['Папка/Из плагина.md']);
    expect(ctx.core.get('Папка/Из плагина.md')?.body).toContain('текст');
    expect(ctx.core.get('нет.md')).toBeUndefined();
    expect(ctx.core.search('плагина').map((note) => note.path)).toContain('Папка/Из плагина.md');

    const events: CoreEvent[] = [];
    const off = ctx.core.onChange((event) => events.push(event));
    await ctx.core.update('Папка/Из плагина.md', { body: '# Привет от плагина\n\nобновлено' });
    off();
    await ctx.core.update('Папка/Из плагина.md', { body: 'после отписки' });
    expect(events.map((event) => event.type)).toEqual(['changed']);
    expect(ctx.core.get('Папка/Из плагина.md')?.body).toBe('после отписки');
  });
});
