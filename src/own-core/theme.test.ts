import { describe, expect, it } from 'vitest';
import { REQUIRED_THEME_TOKENS, ThemeHost } from './theme';
import type { ThemeColors, ThemeManifest } from './theme';
import { MemoryExtensionStorage } from './extensionStorage';

const BASE_COLORS: ThemeColors = {
  bg: '#ffffff',
  text: '#1a1a1a',
  muted: '#888888',
  accent: '#7c5cff',
  onAccent: '#ffffff',
};

function makeTheme(id: string, overrides: Partial<ThemeManifest> = {}): ThemeManifest {
  return { id, name: `Тема ${id}`, version: '1.0.0', colors: { ...BASE_COLORS }, ...overrides };
}

describe('ThemeHost', () => {
  it('registers themes, rejects duplicate ids and validates required tokens', async () => {
    const host = new ThemeHost({ storage: new MemoryExtensionStorage() });
    await host.init();
    const light = makeTheme('light');
    host.register(light);
    expect(host.list()).toEqual([light]);
    expect(() => host.register(makeTheme('light', { name: 'Дубль' }))).toThrow('Тема уже зарегистрирована: light');
    expect(host.list()).toHaveLength(1);
    expect(() => host.register(makeTheme('  '))).toThrow('пустой id');
    expect(() => host.register(makeTheme('no-name', { name: '   ' }))).toThrow('пустое имя');
    expect(() => host.register(makeTheme('bad-version', { version: ' ' }))).toThrow('пустая версия');
    expect(() => host.register({ ...makeTheme('no-colors'), colors: undefined as unknown as ThemeColors })).toThrow(
      'цветовых токенов',
    );
    for (const token of REQUIRED_THEME_TOKENS) {
      const missing = { ...BASE_COLORS } as Record<string, string>;
      delete missing[token];
      expect(() => host.register(makeTheme(`missing-${token}`, { colors: missing as ThemeColors }))).toThrow(token);
      const empty = { ...BASE_COLORS, [token]: '  ' };
      expect(() => host.register(makeTheme(`empty-${token}`, { colors: empty }))).toThrow(token);
    }
    expect(() =>
      host.register(makeTheme('bad-extra', { colors: { ...BASE_COLORS, surface: 42 as unknown as string } })),
    ).toThrow('surface');
    expect(() => host.register(makeTheme('empty-extra', { colors: { ...BASE_COLORS, surface: ' ' } }))).toThrow(
      'surface',
    );
    expect(host.list().map((theme) => theme.id)).toEqual(['light']);
  });

  it('switches the active theme and remembers it across reloads', async () => {
    const storage = new MemoryExtensionStorage();
    const host = new ThemeHost({ storage });
    await host.init();
    expect(host.getActive()).toBeUndefined();
    expect(host.getActiveId()).toBeUndefined();

    const light = makeTheme('light', { name: 'Светлая' });
    const dark = makeTheme('dark', {
      name: 'Тёмная',
      colors: { ...BASE_COLORS, bg: '#111111', text: '#eeeeee', surface: '#1c1c1c' },
    });
    host.register(light);
    host.register(dark);
    expect(host.getActive()).toBeUndefined();

    await host.setActive('dark');
    expect(host.getActiveId()).toBe('dark');
    expect(host.getActive()).toEqual(dark);
    expect(host.getActive()?.colors.surface).toBe('#1c1c1c');
    await expect(host.setActive('missing')).rejects.toThrow('Нет темы: missing');
    expect(host.getActive()?.id).toBe('dark');

    // reload: init() до register()
    const second = new ThemeHost({ storage });
    await second.init();
    expect(second.getActiveId()).toBe('dark');
    expect(second.getActive()).toBeUndefined();
    second.register(light);
    second.register(dark);
    expect(second.getActive()).toEqual(dark);

    // переключение тоже сохраняется; на этот раз register() до init()
    await second.setActive('light');
    const third = new ThemeHost({ storage });
    third.register(light);
    third.register(dark);
    await third.init();
    expect(third.getActiveId()).toBe('light');
    expect(third.getActive()).toEqual(light);
  });
});
