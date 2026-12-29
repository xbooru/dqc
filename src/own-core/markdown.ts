import type { AttachmentRef } from './model';

export interface Frontmatter {
  data: Record<string, unknown>;
  body: string;
}

/** Минимальный разбор frontmatter: скаляры, [a, b] и YAML-списки. */
export function parseFrontmatter(raw: string): Frontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) return { data: {}, body: raw };
  const data: Record<string, unknown> = {};
  let listKey: string | null = null;
  for (const line of match[1].split(/\r?\n/)) {
    const item = /^\s*-\s+(.+?)\s*$/.exec(line);
    if (item && listKey) {
      (data[listKey] as string[]).push(item[1].replace(/^['"]|['"]$/g, ''));
      continue;
    }
    const pair = /^([\w-]+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const [, key, value] = pair;
    listKey = null;
    if (value === '') { data[key] = []; listKey = key; continue; }
    const list = /^\[(.*)\]$/.exec(value);
    data[key] = list ? list[1].split(',').map((v) => v.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean) : value.replace(/^['"]|['"]$/g, '');
  }
  return { data, body: match[2] };
}

export function extractTags(text: string, frontmatter: Record<string, unknown> = {}): string[] {
  const out = new Set<string>();
  for (const key of ['tags', 'tag']) {
    const value = frontmatter[key];
    if (Array.isArray(value)) for (const tag of value) out.add(String(tag).replace(/^#/, ''));
    else if (typeof value === 'string') for (const tag of value.split(/[,\s]+/)) if (tag) out.add(tag.replace(/^#/, ''));
  }
  for (const match of text.matchAll(/(^|[\s(])#([\p{L}\p{N}_/-]+)/gu)) out.add(match[2]);
  return [...out];
}

export function extractWikilinks(body: string): string[] {
  return [...body.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g)].map((m) => m[1].trim());
}

const AUDIO = /\.(mp3|wav|ogg|m4a|aac|flac)$/i;
const IMAGE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;
const VIDEO = /\.(mp4|webm|mov|mkv|m4v)$/i;
const ATTACHMENT = /attachments\/[^\s)\]|#]+/gi;
const DATA_MEDIA = /data:(audio|image|video)\//gi;

export function inferAttachments(body: string): AttachmentRef[] {
  const out = new Map<string, AttachmentRef>();
  for (const match of body.matchAll(ATTACHMENT)) {
    const path = match[0];
    out.set(path, { path, kind: AUDIO.test(path) ? 'audio' : IMAGE.test(path) ? 'image' : VIDEO.test(path) ? 'video' : 'file' });
  }
  for (const match of body.matchAll(DATA_MEDIA)) {
    const kind = match[1] as 'audio' | 'image' | 'video';
    out.set(`${kind}:embedded`, { path: `data:${kind}/…`, kind });
  }
  return [...out.values()];
}
