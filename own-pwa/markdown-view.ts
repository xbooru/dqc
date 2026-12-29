/**
 * Безопасный рендер Markdown в HTML-строку для режима чтения Lava Own.
 *
 * Порядок важен: исходник заметки целиком экранируется, и только потом на
 * уже экранированном тексте расставляется разметка. Сырой HTML из заметки
 * никогда не попадает в DOM как разметка. Модуль без DOM и зависимостей.
 */
import { parseFrontmatter } from '../src/own-core/markdown';

/** Резолвер вики-ссылки: путь существующей заметки или null/undefined. */
export type WikilinkResolver = (target: string) => string | null | undefined;

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
}

/** Обратное преобразование для поиска заметки по имени: ядро хранит сырые названия. */
function unescapeHtml(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[entity]!));
}

const BULLET = /^\s{0,3}[-*+]\s+/;
const ORDERED = /^\s{0,3}\d+[.)]\s+/;
const FENCE = /^\s{0,3}```/;
const FENCE_END = /^\s{0,3}```\s*$/;
const HEADING = /^(#{1,6})\s+(.*\S)\s*$/;
const EXTERNAL_URL = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/i;
const WIKILINK = /^\[\[([^\]|#\n]+?)(?:#([^\]|\n]+?))?(?:\|([^\]\n]+?))?\]\]/;
/** Вложение ![[путь]] / ![[путь|алиас]]: заменяется безопасным placeholder для гидратации. */
const EMBED_LINE = /^\s*!\[\[([^\]|\n]+?)(?:\|[^\]\n]+?)?\]\]\s*$/;
const EMBED = /^!\[\[([^\]|\n]+?)(?:\|[^\]\n]+?)?\]\]/;

function isBlockStart(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || BULLET.test(line) || ORDERED.test(line) || EMBED_LINE.test(line);
}

function wikilinkHtml(name: string, section: string, alias: string, resolve?: WikilinkResolver): string {
  const label = alias || (section ? `${name} › ${section}` : name);
  const path = resolve ? resolve(unescapeHtml(name)) : null;
  if (path) {
    return `<button type="button" class="wikilink" data-path="${escapeHtml(path)}"${section ? ` data-section="${section}"` : ''}>${label}</button>`;
  }
  return `<span class="wikilink missing" aria-disabled="true" title="Заметка не найдена">${label}</span>`;
}

/** Инлайн-разметка по экранированному тексту: код, ссылки, вики-ссылки, **жирный**, *курсив*. */
function renderInline(text: string, resolve?: WikilinkResolver): string {
  const n = text.length;
  let out = '';
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === '!' && text.startsWith('![[', i)) {
      const m = EMBED.exec(text.slice(i));
      if (m) {
        out += `<div class="embed" data-embed="${m[1].trim()}"></div>`;
        i += m[0].length;
        continue;
      }
    }
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        out += `<code>${text.slice(i + 1, end)}</code>`;
        i = end + 1;
        continue;
      }
      out += ch;
      i++;
      continue;
    }
    if (ch === '[') {
      const rest = text.slice(i);
      if (rest.startsWith('[[')) {
        const m = WIKILINK.exec(rest);
        if (m) {
          out += wikilinkHtml(m[1].trim(), (m[2] ?? '').trim(), (m[3] ?? '').trim(), resolve);
          i += m[0].length;
          continue;
        }
      } else {
        const m = EXTERNAL_URL.exec(rest);
        if (m) {
          out += `<a href="${m[2]}" target="_blank" rel="noopener noreferrer">${renderInline(m[1], resolve)}</a>`;
          i += m[0].length;
          continue;
        }
      }
      out += ch;
      i++;
      continue;
    }
    if (ch === '*') {
      if (text[i + 1] === '*') {
        const end = text.indexOf('**', i + 2);
        if (end > i + 2) {
          out += `<strong>${renderInline(text.slice(i + 2, end), resolve)}</strong>`;
          i = end + 2;
          continue;
        }
        out += '**';
        i += 2;
        continue;
      }
      let end = -1;
      if (i + 1 < n && !/\s/.test(text[i + 1])) {
        for (let j = i + 1; j < n; j++) {
          if (text[j] !== '*') continue;
          if (text[j - 1] === '*' || text[j + 1] === '*') continue;
          if (/\s/.test(text[j - 1])) continue;
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        out += `<em>${renderInline(text.slice(i + 1, end), resolve)}</em>`;
        i = end + 1;
        continue;
      }
      out += ch;
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Блочная разметка по экранированному тексту. */
function renderBlocks(safe: string, resolve?: WikilinkResolver): string {
  const lines = safe.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const embed = EMBED_LINE.exec(line);
    if (embed) {
      out.push(`<div class="embed" data-embed="${embed[1].trim()}"></div>`);
      i++;
      continue;
    }
    if (FENCE.test(line)) {
      i++;
      const code: string[] = [];
      while (i < lines.length && !FENCE_END.test(lines[i])) code.push(lines[i++]);
      if (i < lines.length) i++;
      out.push(`<pre><code>${code.join('\n')}</code></pre>`);
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      out.push(`<h${h[1].length}>${renderInline(h[2], resolve)}</h${h[1].length}>`);
      i++;
      continue;
    }
    if (BULLET.test(line)) {
      const items: string[] = [];
      while (i < lines.length && BULLET.test(lines[i])) items.push(`<li>${renderInline(lines[i++].replace(BULLET, ''), resolve)}</li>`);
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    if (ORDERED.test(line)) {
      const items: string[] = [];
      while (i < lines.length && ORDERED.test(lines[i])) items.push(`<li>${renderInline(lines[i++].replace(ORDERED, ''), resolve)}</li>`);
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }
    const para: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) para.push(lines[i++]);
    out.push(`<p>${para.map((part) => renderInline(part, resolve)).join('<br>')}</p>`);
  }
  return out.join('\n');
}

/**
 * Markdown заметки → безопасный HTML.
 * Frontmatter отбрасывается; в ответе только сгенерированные теги и
 * экранированный пользовательский текст.
 */
export function renderMarkdown(source: string, resolve?: WikilinkResolver): string {
  const { body } = parseFrontmatter(source);
  const safe = escapeHtml(body.replace(/\r\n?/g, '\n'));
  return renderBlocks(safe, resolve);
}
