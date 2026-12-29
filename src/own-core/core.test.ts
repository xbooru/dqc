import { describe, expect, it } from 'vitest';
import { LavaCore, inferAttachments } from './core';
import { extractTags, extractWikilinks, parseFrontmatter } from './markdown';
import { MemoryStorage } from './memoryStorage';

describe('LavaCore own engine', () => {
  it('creates, saves and reloads notes', async () => {
    const storage = new MemoryStorage();
    const core = new LavaCore(storage);
    await core.init();
    await core.create({ path: 'Идеи/Утро.md', body: '# Утро\n\nМой текст' });
    const reopened = new LavaCore(storage);
    await reopened.init();
    expect(reopened.get('Идеи/Утро.md')?.title).toBe('Утро');
    expect(reopened.list()).toHaveLength(1);
  });

  it('finds media attachments by type without DOM', () => {
    const refs = inferAttachments('![[attachments/photo.jpg]] ![[attachments/clip.mp4]] ![[attachments/voice.mp3]]');
    expect(refs.map((a) => a.kind).sort()).toEqual(['audio', 'image', 'video']);
  });

  it('filters notes by media kind and searches', async () => {
    const core = new LavaCore(new MemoryStorage());
    await core.init();
    await core.create({ path: 'a.md', body: 'видео ![[attachments/clip.mp4]]' });
    await core.create({ path: 'b.md', body: 'просто текст' });
    expect(core.filter('videos').map((n) => n.path)).toEqual(['a.md']);
    expect(core.search('просто').map((n) => n.path)).toEqual(['b.md']);
  });

  it('updates and removes with persisted state', async () => {
    const storage = new MemoryStorage();
    const core = new LavaCore(storage);
    await core.init();
    await core.create({ path: 'x.md', body: 'старое' });
    await core.update('x.md', { body: 'новое' });
    expect(core.get('x.md')?.body).toBe('новое');
    await core.remove('x.md');
    expect(core.list()).toHaveLength(0);
    const reopened = new LavaCore(storage);
    await reopened.init();
    expect(reopened.list()).toHaveLength(0);
  });

  it('parses frontmatter, tags and wikilinks itself', async () => {
    const raw = '---\ntitle: Вечер\ntags: [дом, идеи]\n---\n# Не важно\n#lava [[Утро|утро]]';
    expect(parseFrontmatter(raw).data).toEqual({ title: 'Вечер', tags: ['дом', 'идеи'] });
    expect(extractTags(raw, parseFrontmatter(raw).data)).toEqual(['дом', 'идеи', 'lava']);
    expect(extractWikilinks(raw)).toEqual(['Утро']);
    const core = new LavaCore(new MemoryStorage());
    await core.init();
    await core.create({ path: 'v.md', body: raw });
    expect(core.get('v.md')?.title).toBe('Вечер');
    expect(core.outgoingLinks('v.md')).toEqual(['Утро']);
  });
});
