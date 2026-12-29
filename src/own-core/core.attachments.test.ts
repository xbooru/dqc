// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { LavaCore } from './core';
import type { AttachmentRef, CoreStorage } from './model';
import { MemoryStorage } from './memoryStorage';

async function makeCore(storage: CoreStorage = new MemoryStorage()): Promise<LavaCore> {
  const core = new LavaCore(storage);
  await core.init();
  return core;
}

async function blobBytes(blob: Blob): Promise<number[]> {
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

describe('LavaCore attachments', () => {
  it('stores the Blob as is, returns AttachmentRef and round-trips the data', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    const saveSpy = vi.spyOn(storage, 'save');
    const blob = new Blob([new Uint8Array([0, 1, 2, 3, 255])], { type: 'video/mp4' });

    const ref = await core.addAttachment('clip.mp4', blob);
    expect(ref).toEqual({ path: 'attachments/clip.mp4', kind: 'video', mime: 'video/mp4', size: 5 });
    expect(saveSpy).not.toHaveBeenCalled();
    expect(core.list()).toEqual([]);
    expect(await storage.load()).toBeUndefined();
    expect(await storage.listAttachments()).toEqual(['attachments/clip.mp4']);

    const stored = await core.getAttachment('attachments/clip.mp4');
    expect(stored).toBeInstanceOf(Blob);
    expect(stored?.type).toBe('video/mp4');
    expect(stored?.size).toBe(5);
    expect(await blobBytes(stored!)).toEqual([0, 1, 2, 3, 255]);

    const reopened = new LavaCore(storage);
    await reopened.init();
    const again = await reopened.getAttachment('attachments/clip.mp4');
    expect(again?.size).toBe(5);
    expect(await blobBytes(again!)).toEqual([0, 1, 2, 3, 255]);
    expect(reopened.list()).toEqual([]);
  });

  it('determines kind by extension with a mime fallback, and returns mime/size of the blob', async () => {
    const core = await makeCore();
    const cases: [string, string, string, string][] = [
      ['photo.JPG', 'image/jpeg', 'image', 'attachments/photo.JPG'],
      ['scan.bin', 'image/png', 'image', 'attachments/scan.bin'],
      ['voice', 'audio/mpeg', 'audio', 'attachments/voice'],
      ['clip.mkv', 'application/octet-stream', 'video', 'attachments/clip.mkv'],
      ['song.mp3', '', 'audio', 'attachments/song.mp3'],
      ['notes.txt', 'text/plain', 'file', 'attachments/notes.txt'],
      ['weird.mp4', 'audio/mpeg', 'video', 'attachments/weird.mp4'],
      ['data.bin', 'application/octet-stream', 'file', 'attachments/data.bin'],
    ];
    for (const [file, type, kind, path] of cases) {
      const ref = await core.addAttachment(file, new Blob(['x'], { type }));
      expect(ref).toEqual({ path, kind, mime: type, size: 1 });
    }
  });

  it('sanitizes names: basename only, forbidden chars to "-", control chars removed, trimmed', async () => {
    const core = await makeCore();
    const cases: [string, string][] = [
      ['C:\\Users\\me\\Видео\\one.mp4', 'attachments/one.mp4'],
      ['dir/sub/two.jpg', 'attachments/two.jpg'],
      ['a:b*c?d"e<f>g|h.mp4', 'attachments/a-b-c-d-e-f-g-h.mp4'],
      ['bad\u0000\u001fname\u007f.mp4', 'attachments/badname.mp4'],
      ['tab\there\nnew.mp4', 'attachments/tabherenew.mp4'],
      ['  three.mp4  ', 'attachments/three.mp4'],
      ['dots.mp4...', 'attachments/dots.mp4'],
    ];
    for (const [raw, expected] of cases) {
      const ref = await core.addAttachment(raw, new Blob(['x'], { type: 'video/mp4' }));
      expect(ref.path).toBe(expected);
    }
  });

  it('truncates long names to 120 chars and preserves the extension', async () => {
    const core = await makeCore();
    const long = await core.addAttachment('а'.repeat(200) + '.mp4', new Blob(['x'], { type: 'video/mp4' }));
    const longName = long.path.slice('attachments/'.length);
    expect(longName).toHaveLength(120);
    expect(longName).toBe('а'.repeat(116) + '.mp4');
    expect(long.kind).toBe('video');

    const plain = await core.addAttachment('б'.repeat(300), new Blob(['x'], { type: 'application/octet-stream' }));
    expect(plain.path).toBe(`attachments/${'б'.repeat(120)}`);
    expect(plain.kind).toBe('file');
  });

  it('uses attachment + mime extension when the sanitized name is empty', async () => {
    const core = await makeCore();
    const cases: [string, string, string, string][] = [
      ['', 'video/mp4', 'video', 'attachments/attachment.mp4'],
      ['   ', 'image/png', 'image', 'attachments/attachment.png'],
      ['dir/', 'image/jpeg', 'image', 'attachments/attachment.jpg'],
      ['\u0000\u0001', 'audio/ogg', 'audio', 'attachments/attachment.ogg'],
      ['  . . ', '', 'file', 'attachments/attachment'],
    ];
    for (const [raw, type, kind, expected] of cases) {
      const ref = await core.addAttachment(raw, new Blob(['x'], { type }));
      expect(ref).toEqual({ path: expected, kind, mime: type, size: 1 });
    }
    const next = await core.addAttachment('', new Blob(['x']));
    expect(next.path).toBe('attachments/attachment-2');
  });

  it('adds -2, -3 suffixes on collisions and keeps each blob separate', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    const contents = ['first', 'second', 'third'];
    const refs: AttachmentRef[] = [];
    for (const content of contents) {
      refs.push(await core.addAttachment('photo.jpg', new Blob([content], { type: 'image/jpeg' })));
    }
    expect(refs.map((ref) => ref.path)).toEqual([
      'attachments/photo.jpg',
      'attachments/photo-2.jpg',
      'attachments/photo-3.jpg',
    ]);
    expect(refs.map((ref) => ref.kind)).toEqual(['image', 'image', 'image']);
    for (let i = 0; i < refs.length; i += 1) {
      expect(await (await core.getAttachment(refs[i].path))?.text()).toBe(contents[i]);
    }
    expect((await storage.listAttachments()).sort()).toEqual([
      'attachments/photo-2.jpg',
      'attachments/photo-3.jpg',
      'attachments/photo.jpg',
    ]);
  });

  it('inserts the suffix before the extension, handles names without one and extends a taken -2', async () => {
    const core = await makeCore();
    const png = new Blob(['x'], { type: 'image/png' });
    expect((await core.addAttachment('archive.tar.gz', png)).path).toBe('attachments/archive.tar.gz');
    expect((await core.addAttachment('archive.tar.gz', png)).path).toBe('attachments/archive.tar-2.gz');
    expect((await core.addAttachment('file', png)).path).toBe('attachments/file');
    expect((await core.addAttachment('file', png)).path).toBe('attachments/file-2');
    expect((await core.addAttachment('report.jpg', png)).path).toBe('attachments/report.jpg');
    expect((await core.addAttachment('report-2.jpg', png)).path).toBe('attachments/report-2.jpg');
    expect((await core.addAttachment('report.jpg', png)).path).toBe('attachments/report-3.jpg');
  });

  it('keeps the 120-char limit when adding a collision suffix to a long name', async () => {
    const core = await makeCore();
    const blob = new Blob(['x'], { type: 'video/mp4' });
    const first = await core.addAttachment('я'.repeat(200) + '.mp4', blob);
    const second = await core.addAttachment('я'.repeat(200) + '.mp4', blob);
    const firstName = first.path.slice('attachments/'.length);
    const secondName = second.path.slice('attachments/'.length);
    expect(firstName).toHaveLength(120);
    expect(secondName).toHaveLength(120);
    expect(firstName).toBe('я'.repeat(116) + '.mp4');
    expect(secondName).toBe('я'.repeat(114) + '-2.mp4');
    expect(second.kind).toBe('video');
  });

  it('getAttachment normalizes the path and returns undefined for missing blobs', async () => {
    const core = await makeCore();
    await core.addAttachment('photo.png', new Blob(['png'], { type: 'image/png' }));
    for (const path of ['attachments/photo.png', '/attachments/photo.png', '\\attachments\\photo.png', 'attachments/photo.png/']) {
      expect((await core.getAttachment(path))?.size).toBe(3);
    }
    expect(await core.getAttachment('attachments/missing.png')).toBeUndefined();
    expect(await core.getAttachment('photo.png')).toBeUndefined();
    expect(await core.getAttachment('')).toBeUndefined();
  });

  it('deleteAttachment removes only the requested blob, is a no-op for missing paths and leaves notes untouched', async () => {
    const storage = new MemoryStorage();
    const core = await makeCore(storage);
    const note = await core.create({ path: 'n.md', body: '![[attachments/a.png]]' });
    const a = await core.addAttachment('a.png', new Blob(['A'], { type: 'image/png' }));
    const b = await core.addAttachment('b.png', new Blob(['B'], { type: 'image/png' }));
    const saveSpy = vi.spyOn(storage, 'save');

    await core.deleteAttachment('\\attachments\\a.png');
    expect(await core.getAttachment(a.path)).toBeUndefined();
    expect(await (await core.getAttachment(b.path))?.text()).toBe('B');
    expect(await storage.listAttachments()).toEqual(['attachments/b.png']);
    await expect(core.deleteAttachment('attachments/missing.png')).resolves.toBeUndefined();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(core.get('n.md')).toEqual(note);
    expect(core.list()).toEqual([note]);

    const again = await core.addAttachment('a.png', new Blob(['new'], { type: 'image/png' }));
    expect(again.path).toBe('attachments/a.png');
  });

  it('throws a clear error when storage has no attachment methods, while notes still work', async () => {
    const legacy: CoreStorage = { load: async () => undefined, save: async () => {} };
    const core = new LavaCore(legacy);
    await core.init();
    const blob = new Blob(['x'], { type: 'image/png' });
    await expect(core.addAttachment('a.png', blob)).rejects.toThrow('Хранилище не поддерживает вложения');
    await expect(core.getAttachment('attachments/a.png')).rejects.toThrow('Хранилище не поддерживает вложения');
    await expect(core.deleteAttachment('attachments/a.png')).rejects.toThrow('Хранилище не поддерживает вложения');
    await expect(core.create({ path: 'ok.md', body: 'работает' })).resolves.toMatchObject({ path: 'ok.md' });
  });
});
