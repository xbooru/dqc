#!/usr/bin/env node
/**
 * Lava Own v0.9 — e2e smoke: чтение/редактор/поиск/SW, папки, вложения, #edit/удаление, живые заметки (playwright-core + Chrome).
 *
 * Запуск из корня репозитория:
 *   node tests/own-pwa/smoke.mjs [--out <dir>]
 *
 * По умолчанию сам поднимает статический сервер для own-pwa-dist на 127.0.0.1:0
 * (случайный свободный порт), гоняет 27 изолированных сценариев (25 мобильных
 * 390×844 и 2 desktop 1440×900) и пишет report.md / report.json / screens/*.png
 * в tests/own-pwa. --out <dir> меняет каталог артефактов (внутри него — screens/).
 * Перед прогоном старые PNG в screens/ и fail-*.png очищаются; exit code 1, если
 * упал хотя бы один шаг. Сначала пересоберите: npm run own:build. Для вложений
 * читаются локальные фикстуры tests/own-pwa/fixtures/{clip.mp4,photo.png}.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const HELP = 'Lava Own v0.9 e2e smoke\n\n  node tests/own-pwa/smoke.mjs [--out <dir>]\n\n  --out <dir>  каталог отчётов и screens/ (по умолчанию tests/own-pwa)\n  -h, --help   эта справка\n\n  env: OWN_DIST, OWN_CHROME, OWN_PLAYWRIGHT (необязательно)\n';
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) { console.log(HELP); process.exit(0); }
let outArg = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out') {
    outArg = argv[++i];
    if (!outArg) { console.error('FAIL: --out требует каталог'); process.exit(2); }
  } else { console.error(`FAIL: неизвестный аргумент ${argv[i]}\n\n${HELP}`); process.exit(2); }
}

const DIST = resolve(process.env.OWN_DIST || join(ROOT, 'own-pwa-dist'));
const OUT = outArg ? resolve(process.cwd(), outArg) : HERE;
const SCREENS = join(OUT, 'screens');
const CHROME = process.env.OWN_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PW_SPEC = process.env.OWN_PLAYWRIGHT || 'C:/Users/Chuwi/Documents/Hibi/obsidian-pwa/test-tools/node_modules/playwright-core/index.mjs';
const PW_URL = /^(file|node):/i.test(PW_SPEC) ? PW_SPEC : pathToFileURL(resolve(PW_SPEC)).href;
const T = { action: 4000, nav: 5000, confirm: 3000, budget: 170000 };
const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
const MP4 = await readFile(join(HERE, 'fixtures', 'clip.mp4'));
const PNG = await readFile(join(HERE, 'fixtures', 'photo.png'));
const MP4_SHA = createHash('sha256').update(MP4).digest('hex');
const PNG_SHA = createHash('sha256').update(PNG).digest('hex');

const RUN = Date.now().toString(36).slice(-6);
const startedAt = new Date().toISOString();
const t0 = performance.now();
const deadline = Date.now() + T.budget;
let server = null;
let browser = null;
let base = '';
let current = { id: '00', title: 'harness' };
const checks = [];
const shots = [];
const scenarioRuns = [];
const requests = [];

const fmtErr = (e) => String(e && e.message ? e.message : e).replace(/\s+/g, ' ').trim().slice(0, 700);
const rel = (file) => relative(OUT, file).split(sep).join('/');
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'условие не выполнено'); };
function eq(actual, expected, label = 'значение') {
  if (actual !== expected) throw new Error(`${label}: ждали ${JSON.stringify(expected)}, получили ${JSON.stringify(actual)}`);
}
function push(pass, name, text = '') {
  const entry = { scenario: `${current.id} ${current.title}`, step: name, ok: pass };
  if (pass) entry.detail = text.replace(/\s+/g, ' ').trim(); else entry.error = text.replace(/\s+/g, ' ').trim();
  checks.push(entry);
  console.log(`  ${pass ? 'PASS' : 'FAIL'} ${name}${text ? ` — ${entry.detail ?? entry.error}` : ''}`);
  return pass;
}
async function step(name, fn) {
  try {
    const detail = await fn();
    return push(true, name, typeof detail === 'string' ? detail : '');
  } catch (e) { return push(false, name, fmtErr(e)); }
}

function startServer() {
  const root = resolve(DIST);
  return new Promise((resolveListen, rejectListen) => {
    const s = createServer(async (req, res) => {
      try {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
        const url = new URL(req.url, 'http://127.0.0.1');
        let pathname = decodeURIComponent(url.pathname);
        if (pathname.endsWith('/')) pathname += 'index.html';
        // Служебная пустая страница того же origin для посева старой IndexedDB v1.
        if (pathname === '/__blank') {
          const html = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>Lava QA blank</title>';
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          res.end(req.method === 'HEAD' ? undefined : html);
          return;
        }
        const file = resolve(root, '.' + pathname);
        if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
        let body;
        try { body = await readFile(file); }
        catch { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found'); return; }
        requests.push({ method: req.method, path: pathname, status: 200 });
        res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache' });
        res.end(req.method === 'HEAD' ? undefined : body);
      } catch (e) { res.writeHead(500).end(String(e)); }
    });
    s.once('error', rejectListen);
    s.listen(0, '127.0.0.1', () => resolveListen(s));
  });
}

async function shot(page, name) {
  const file = join(SCREENS, name + '.png');
  await page.screenshot({ path: file, animations: 'disabled', timeout: T.nav });
  shots.push(file);
  return rel(file);
}
async function go(page) {
  await page.goto(base, { waitUntil: 'load' });
  await page.locator('#app .reader').waitFor({ state: 'visible' });
}
const text = async (page, selector) => (await page.locator(selector).first().innerText()).trim();
async function waitSaved(page) {
  await page.waitForFunction(() => {
    const s = document.querySelector('#status');
    return !!s && s.classList.contains('ok') && /^Сохранено/.test(s.textContent ?? '');
  }, undefined, { timeout: T.action });
}
async function waitNewEditor(page) {
  // #new / #new-root-note / #folder-new-note создают заметку асинхронно:
  // дожидаемся именно нового пустого редактора, а не ещё видимого старого.
  await page.waitForFunction(() => {
    const t = document.querySelector('#title');
    const s = document.querySelector('#status');
    return !!t && t.value === 'Новая заметка' && !!s && !s.classList.contains('ok');
  }, undefined, { timeout: T.action });
  await page.locator('#title').waitFor({ state: 'visible' });
}
const editorAreas = (page) => page.locator('#editor-blocks textarea.edit-text');
async function editorText(page) {
  return (await editorAreas(page).evaluateAll((els) => els.map((e) => e.value).filter((v) => v !== ''))).join('\n').replace(/\n+$/, '');
}
async function fillEditor(page, text) {
  const areas = editorAreas(page);
  if (await areas.count() === 0) throw new Error('нет textarea.edit-text');
  await areas.first().fill(text);
}
async function focusInfo(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    const ok = !!a && !!a.matches && a.matches('#editor-blocks textarea.edit-text');
    return { id: ok ? 'body' : (a?.id || ''), ok, end: ok ? a.selectionEnd : -1, len: ok ? a.value.length : -1 };
  });
}
async function createViaUI(page, title, body) {
  await page.locator('#new').click();
  await page.locator('#new-chips').waitFor({ state: 'visible' });
  await page.locator('#new-note').click();
  await waitNewEditor(page);
  await page.locator('#title').fill(title);
  await fillEditor(page, body);
  await waitSaved(page);
}
async function saveToReading(page) {
  await page.locator('#save').click();
  await page.locator('#app .reader').waitFor({ state: 'visible' });
}
async function noteTitle(page, selector = '#drawer-list .note.on') {
  return (await page.locator(selector).first().locator('.note-title').innerText()).trim();
}
async function toReading(page) {
  await page.locator('#more').click();
  await page.locator('#more-menu').waitFor({ state: 'visible' });
  await page.locator('#mode').click();
  await page.locator('#app .reader').waitFor({ state: 'visible' });
}
async function openDrawer(page) {
  await page.locator('#menu').click();
  await page.locator('#drawer').waitFor({ state: 'visible' });
}
/** Свой модал #ask: confirm / prompt (#ask-input) / choice (.ask-list .ask-radio); value для prompt или data-value радио. */
async function dialogAction(page, action, { accept = true, value } = {}) {
  await action();
  const ask = page.locator('#ask');
  await ask.waitFor({ state: 'visible', timeout: T.confirm });
  const info = await page.evaluate(() => {
    const host = document.querySelector('#ask');
    const input = document.querySelector('#ask-input');
    const radios = [...document.querySelectorAll('#ask .ask-radio')];
    const ok = document.querySelector('#ask-ok');
    const cancel = document.querySelector('#ask-cancel');
    return {
      type: radios.length ? 'choice' : input ? 'prompt' : 'confirm',
      message: (document.querySelector('#ask-text')?.textContent || '').trim(),
      defaultValue: input?.value ?? radios.find((r) => r.classList.contains('on'))?.dataset.value ?? '',
      choices: radios.map((r) => ({ value: r.dataset.value ?? '', label: (r.textContent || '').trim(), checked: r.classList.contains('on') })),
      okText: (ok?.textContent || '').trim(),
      danger: !!ok?.classList.contains('danger'),
      primary: !!ok?.classList.contains('primary'),
      cancelText: (cancel?.textContent || '').trim(),
      role: host?.getAttribute('role') || '',
      ariaModal: host?.getAttribute('aria-modal') || '',
      card: !!host?.querySelector('.ask-card'),
    };
  });
  if (info.type === 'prompt' && accept && value !== undefined) await page.locator('#ask-input').fill(String(value));
  if (info.type === 'choice' && accept && value !== undefined) await page.locator(`#ask .ask-radio[data-value="${String(value).replace(/"/g, '\\"')}"]`).click();
  if (accept) await page.locator('#ask-ok').click();
  else await page.locator('#ask-cancel').click();
  await ask.waitFor({ state: 'detached', timeout: T.confirm });
  return info;
}
async function withConfirm(page, accept) {
  return dialogAction(page, () => page.locator('#delete').click(), { accept });
}
async function openNewChips(page) {
  await page.locator('#new').click();
  await page.locator('#new-chips').waitFor({ state: 'visible' });
}
/** IndexedDB lava-own-core: version, stores, vault snapshot (без Blob) и Blob-метаданные/хэш по путям. */
async function idbInspect(page, paths = []) {
  return page.evaluate(async (wanted) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('lava-own-core');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    try {
      const stores = [...db.objectStoreNames];
      const blobs = {};
      if (stores.includes('attachments')) {
        for (const path of wanted) {
          blobs[path] = await new Promise((res, rej) => {
            const r = db.transaction('attachments', 'readonly').objectStore('attachments').get(path);
            r.onsuccess = async () => {
              const b = r.result;
              if (!(b instanceof Blob)) { res({ ok: false, value: String(b) }); return; }
              const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))]
                .map((n) => n.toString(16).padStart(2, '0')).join('');
              res({ ok: true, type: b.type, size: b.size, sha256: hex });
            };
            r.onerror = () => rej(r.error);
          });
        }
      }
      let snapshot = null;
      if (stores.includes('vault')) {
        snapshot = await new Promise((res, rej) => {
          const r = db.transaction('vault', 'readonly').objectStore('vault').get('current');
          r.onsuccess = () => {
            const s = r.result;
            res(s ? { version: s.version, notes: (s.notes || []).map((n) => ({ path: n.path, title: n.title, body: n.body })) } : null);
          };
          r.onerror = () => rej(r.error);
        });
      }
      return { version: db.version, stores, snapshot, blobs };
    } finally { db.close(); }
  }, paths);
}
/** Посев старой БД v1 (только vault, без folders/attachments) на том же origin до загрузки приложения. */
async function seedLegacyV1(page) {
  await page.goto(base + '__blank', { waitUntil: 'load' });
  await page.evaluate(async () => {
    const legacy = {
      version: 1,
      notes: [{
        path: 'Legacy.md', title: 'Legacy v1', body: '# Legacy v1\n\nСтарая заметка v1.', tags: [], attachments: [],
        createdAt: 1700000000000, updatedAt: 1700000000000,
      }],
    };
    await new Promise((res, rej) => {
      const req = indexedDB.open('lava-own-core', 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('vault')) req.result.createObjectStore('vault'); };
      req.onerror = () => rej(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('vault', 'readwrite');
        tx.objectStore('vault').put(legacy, 'current');
        tx.oncomplete = () => { db.close(); res(); };
        tx.onerror = () => rej(tx.error);
      };
    });
  });
}

/* ───────────────────────── сценарии ───────────────────────── */

async function firstLoad({ page }) {
  const from = requests.length;
  if (!await step('старт сразу в чтении: #app .reader, без #body, заголовок и текст welcome', async () => {
    await go(page);
    eq(await page.locator('#editor-blocks').count(), 0, '#body в режиме чтения');
    const h1 = await text(page, '#app .reader h1');
    eq(h1, 'Добро пожаловать', 'заголовок чтения');
    assert((await text(page, '#app .reader')).includes('Это ваше хранилище Lava'), 'текст welcome не найден');
    return `h1="${h1}"`;
  })) return;

  await step('компоновка v0.6: сверху #menu/#more/#edit, снизу .dock, счётчик «1» не кнопка, фиолетовый #new', async () => {
    const v = await page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const count = q('.dock .tab-count');
      const newBtn = q('#new');
      return {
        top: [...document.querySelectorAll('#app > .note-top > button')].map((b) => b.id),
        tabTag: count?.tagName, tabInButton: !!count?.closest('button'), tabText: count?.textContent?.trim(),
        dockSearch: q('.dock #search-open')?.tagName, newBg: getComputedStyle(newBtn).backgroundColor,
        menuTop: q('#menu').getBoundingClientRect().top, dockTop: q('.dock').getBoundingClientRect().top,
        newTop: newBtn.getBoundingClientRect().top, height: innerHeight, save: !!q('#save'),
      };
    });
    eq(v.top.join(','), 'menu,more,edit', 'кнопки шапки в чтении');
    assert(!v.save, '#save не должно быть в чтении');
    eq(v.tabTag, 'SPAN', 'тег счётчика'); assert(!v.tabInButton, 'счётчик является кнопкой'); eq(v.tabText, '1', 'счётчик вкладок');
    eq(v.dockSearch, 'BUTTON', '#search-open в .dock');
    eq(v.newBg, 'rgb(152, 115, 247)', 'фон #new');
    assert(v.menuTop < 100, `#menu не сверху (top=${v.menuTop})`);
    assert(v.dockTop > v.height - 160 && v.newTop > v.height - 160, 'dock/FAB не снизу');
    return 'menu,more,edit / dock + SPAN 1 / #new rgb(152,115,247)';
  });

  await step('светлая тема: фон body rgb(255, 255, 255)', async () => {
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    eq(bg, 'rgb(255, 255, 255)', 'body background');
    return bg;
  });

  await step('SVG-иконки .ic на месте и видимы', async () => {
    const v = await page.evaluate(() => {
      const sels = ['#menu .ic', '#more .ic', '#search-open .ic', '#new .ic'];
      const counts = Object.fromEntries(sels.map((s) => [s, document.querySelectorAll(s).length]));
      const svgs = [...document.querySelectorAll('svg.ic')];
      return { counts, total: svgs.length, visible: svgs.every((s) => { const r = s.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) };
    });
    for (const [sel, n] of Object.entries(v.counts)) eq(n, 1, `svg.ic ${sel}`);
    assert(v.total >= 4 && v.visible, `всего .ic=${v.total}, visible=${v.visible}`);
    return `4 кнопки с .ic, всего svg.ic=${v.total}`;
  });

  await step('390px: нет горизонтального скролла', async () => {
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, bsw: document.body.scrollWidth, iw: innerWidth }));
    assert(m.sw <= m.iw && m.bsw <= m.iw, `scrollWidth=${m.sw}, body=${m.bsw}, viewport=${m.iw}`);
    return `scrollWidth=${m.sw} ≤ ${m.iw}`;
  });

  await step('manifest.webmanifest → HTTP 200', async () => {
    const hit = requests.slice(from).find((r) => r.path === '/manifest.webmanifest');
    assert(hit, 'сервер не получал GET /manifest.webmanifest');
    eq(hit.status, 200, 'HTTP-статус manifest');
    return '200 · GET /manifest.webmanifest';
  });

  await step('скриншот read.png', () => shot(page, 'read'));
}

async function createReload({ page }) {
  const word = 'zephyr' + RUN;
  const body = `# ${word}\n\nТело заметки ${word}: автосохранение и reload.`;
  if (!await step('#new → #new-note → редактор: #title/#body/#status/#save/#attach; шапка menu/attach/save/more', async () => {
    await go(page);
    await page.locator('#new').click();
    await page.locator('#new-chips').waitFor({ state: 'visible' });
    await page.locator('#new-note').click();
    await waitNewEditor(page);
    for (const sel of ['#title', '#editor-blocks', '#status', '#save', '#attach', '#menu', '#more']) assert(await page.locator(sel).isVisible(), `${sel} не виден`);
    assert(await page.locator('#attach-input').evaluate((el) => el.type === 'file' && el.hidden && el.accept === 'video/*,image/*'), '#attach-input не hidden file video/*,image/*');
    eq(await page.locator('#save').getAttribute('aria-label'), 'Готово', 'aria-label #save');
    eq(await page.locator('#save').getAttribute('title'), 'Готово', 'title #save');
    const top = await page.evaluate(() => [...document.querySelectorAll('#app > .note-top > button')].map((b) => b.id));
    eq(top.join(','), 'menu,attach,save,more', 'кнопки шапки редактора');
    eq(await page.locator('.reader').count(), 0, '.reader в редакторе');
    return 'title/body/status/save(Готово)/attach; шапка menu,attach,save,more';
  })) return;

  if (!await step(`ввод уникальных title/body (${word}) → статус «Сохранено» (IndexedDB)`, async () => {
    await page.locator('#title').fill(word);
    await fillEditor(page, body);
    await waitSaved(page);
    const status = await text(page, '#status');
    eq(await page.locator('#title').inputValue(), word, 'значение #title');
    eq(await editorText(page), body, 'значение #body');
    return `«${status}» · ${word}`;
  })) return;

  await step('скриншот editor.png', () => shot(page, 'editor'));

  await step('online reload → снова чтение; заголовок и текст из IndexedDB на месте', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await page.locator('#editor-blocks').count(), 0, '#body после reload');
    eq(await text(page, '#app .reader h1'), word, 'H1 после reload');
    assert((await text(page, '#app .reader')).includes('автосохранение и reload'), 'текст тела не найден в .reader');
    return 'reload → .reader: H1 и текст совпали';
  });
}

async function moreEditDelete({ page }) {
  const A = 'alf-' + RUN;
  const B = 'bet-' + RUN;
  const bodyA = `# ${A}\n\nПервая заметка.`;
  const bodyB = `# ${B}\n\nИсходный текст B ${RUN}.`;
  const bodyB2 = `# ${B}\n\nОбновлённый через «Ещё» текст ${RUN}.`;
  if (!await step('подготовка: welcome + две новые заметки через UI; перейти в чтение B', async () => {
    await go(page);
    await createViaUI(page, A, bodyA);
    await createViaUI(page, B, bodyB);
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    eq(await page.locator('#mode').getAttribute('aria-label'), 'Чтение', '#mode в редакторе B');
    await page.locator('#mode').click();
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), B, 'активная заметка B в чтении');
    return `${A}, ${B}`;
  })) return;

  if (!await step('#more → #more-menu: 5 .menu-row в порядке v0.4; #mode «Редактировать»; #delete.danger', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    const rows = page.locator('#more-menu .menu-row');
    eq(await rows.count(), 5, '.menu-row');
    eq((await rows.evaluateAll((els) => els.map((e) => e.id))).join(','), 'mode,rename-note,move-note,more-search,delete', 'порядок .menu-row');
    eq(await page.locator('#more-menu .menu-sep').count(), 2, 'разделителей .menu-sep');
    eq(await page.locator('#mode').getAttribute('aria-label'), 'Редактировать', 'aria-label #mode в чтении');
    assert(await page.locator('#more-scrim').isVisible(), '#more-scrim не виден');
    eq(await page.locator('#delete').getAttribute('role'), 'menuitem', 'role #delete');
    assert(await page.locator('#delete').evaluate((el) => el.classList.contains('danger')), '#delete без класса danger');
    eq((await page.locator('#more-search').innerText()).trim(), 'Искать везде', 'подпись #more-search');
    return 'Редактировать | Переименовать · Переместить · Искать везде | Удалить файл (.danger)';
  })) return;

  await step('скриншот more.png', () => shot(page, 'more'));

  if (!await step('#more → #mode открывает редактор; там #mode = «Чтение»; Escape закрывает меню', async () => {
    await page.locator('#mode').click();
    await page.locator('#title').waitFor({ state: 'visible' });
    eq(await page.locator('#more-menu').count(), 0, '#more-menu после #mode');
    eq(await editorText(page), bodyB, 'body B в редакторе');
    await page.locator('#more').click();
    await page.locator('#mode').waitFor({ state: 'visible' });
    eq(await page.locator('#mode').getAttribute('aria-label'), 'Чтение', 'aria-label #mode в редакторе');
    await page.keyboard.press('Escape');
    await page.locator('#more-menu').waitFor({ state: 'hidden' });
    return 'редактор B открыт; label «Чтение»; Escape закрывает «Ещё»';
  })) return;

  if (!await step('правка текста → #more → #mode (сохраняет) → чтение с обновлённым текстом', async () => {
    await fillEditor(page, bodyB2);
    const pending = await text(page, '#status');
    await page.locator('#more').click();
    await page.locator('#mode').waitFor({ state: 'visible' });
    eq(await page.locator('#mode').getAttribute('aria-label'), 'Чтение', 'label перед сохранением');
    await page.locator('#mode').click();
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await page.locator('#editor-blocks').count(), 0, '#body после выхода в чтение');
    const txt = await text(page, '#app .reader');
    assert(txt.includes('Обновлённый через «Ещё» текст'), 'обновлённый текст не виден в .reader');
    assert(txt.includes(B), 'заголовок B пропал из .reader');
    return `сохранено при переключении (до клика: ${pending})`;
  })) return;

  if (!await step('#delete → confirm cancel: B и её текст остаются, переживают reload', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    const info = await withConfirm(page, false);
    eq(info.type, 'confirm', 'тип диалога');
    eq(info.message, 'Удалить заметку?', 'текст confirm');
    await page.keyboard.press('Escape');
    await page.locator('#more-menu').waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), B, 'активная заметка после cancel + reload');
    assert((await text(page, '#app .reader')).includes('Обновлённый через «Ещё» текст'), 'обновлённый текст потерян после cancel');
    return 'cancel: B осталась и пережила reload';
  })) return;

  if (!await step('#delete → confirm accept: B исчезает (в т.ч. после reload), открывается свежайшая A', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    const info = await withConfirm(page, true);
    eq(info.type, 'confirm', 'тип диалога');
    await page.waitForFunction((t) => document.querySelector('#app .reader h1')?.textContent?.trim() === t, A, { timeout: T.action });
    assert(!(await text(page, '#app .reader')).includes(B), 'B всё ещё видна в .reader');
    assert((await text(page, '#app .reader')).includes('Первая заметка'), 'A не открылась');
    await page.locator('#menu').click();
    await page.locator('#drawer').waitFor({ state: 'visible' });
    let titles = (await page.locator('#drawer-list .note[data-path] .note-title').allInnerTexts()).map((s) => s.trim());
    assert(!titles.includes(B) && titles.includes(A), `список до reload: ${titles.join(' | ')}`);
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), A, 'A после reload');
    await page.locator('#menu').click();
    titles = (await page.locator('#drawer-list .note[data-path] .note-title').allInnerTexts()).map((s) => s.trim());
    assert(titles.length === 2 && !titles.includes(B) && titles.includes(A), `список после reload: ${titles.join(' | ')}`);
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    return `B удалена (и после reload); открыта A; осталось ${titles.length}`;
  })) return;

  await step('удалить A, затем welcome → .empty-vault с #new, счётчик 0', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    await withConfirm(page, true);
    await page.waitForFunction(() => document.querySelector('#app .reader h1')?.textContent?.trim() === 'Добро пожаловать', undefined, { timeout: T.action });
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    await withConfirm(page, true);
    await page.locator('.empty-vault').waitFor({ state: 'visible' });
    eq(await text(page, '.empty-vault h1'), 'Здесь пока пусто', 'заголовок .empty-vault');
    assert(await page.locator('#new').isVisible(), '#new не виден в пустом хранилище');
    eq(await page.locator('.reader').count(), 0, '.reader в пустом хранилище');
    eq((await text(page, '.dock .tab-count')), '0', 'счётчик вкладок');
    return 'A → welcome → .empty-vault + #new (0 вкладок)';
  });
}

async function drawerFlow({ page }) {
  const extra = 'список-' + RUN;
  if (!await step('подготовка: вторая заметка и #menu → #drawer.drawer.on + #scrim, .drawer-title = Lava', async () => {
    await go(page);
    await createViaUI(page, extra, `# ${extra}\n\nТекст для списка.`);
    await page.locator('#menu').click();
    await page.locator('#drawer.drawer.on').waitFor({ state: 'visible' });
    assert(await page.locator('#scrim').isVisible(), '#scrim не виден');
    eq(await text(page, '.drawer-title'), 'Lava', '.drawer-title');
    return '.drawer.drawer.on + #scrim, заголовок Lava';
  })) return;

  if (await step('#drawer-list .note[data-path]: 2 заметки, ровно одна активная .on с aria-current', async () => {
    const notes = page.locator('#drawer-list .note[data-path]');
    eq(await notes.count(), 2, 'количество заметок');
    const titles = (await notes.locator('.note-title').allInnerTexts()).map((s) => s.trim());
    assert(titles.includes(extra) && titles.includes('Добро пожаловать'), `состав списка: ${titles.join(' | ')}`);
    eq(await notes.locator('.note-sub').count(), 2, '.note-sub у каждой заметки');
    assert((await notes.locator('.note-sub').allInnerTexts()).every((s) => s.trim().length > 0), 'пустой .note-sub');
    const active = page.locator('#drawer-list .note.on');
    eq(await active.count(), 1, 'активных .on');
    eq((await active.locator('.note-title').innerText()).trim(), extra, 'активная заметка');
    eq(await active.getAttribute('aria-current'), 'true', 'aria-current активной');
    return titles.join(' | ');
  })) await step('скриншот drawer.png', () => shot(page, 'drawer'));

  await step('#kind-toggle → .kind-menu из 4 .kind; Аудио → .drawer-empty; назад в Заметки → 2 заметки', async () => {
    await page.locator('#kind-toggle').click();
    await page.locator('.kind-menu').waitFor({ state: 'visible' });
    const kinds = page.locator('.kind-menu .kind[data-kind]');
    eq(await kinds.count(), 4, 'количество категорий');
    eq((await kinds.evaluateAll((els) => els.map((e) => e.dataset.kind))).join(','), 'notes,audio,images,videos', 'порядок категорий');
    await page.locator('.kind[data-kind="audio"]').click();
    await page.locator('.drawer-empty').waitFor({ state: 'visible' });
    eq(await page.locator('#drawer-list .note').count(), 0, 'заметки после фильтра Аудио');
    assert((await text(page, '#kind-toggle')).includes('Аудио'), '#kind-toggle не показывает Аудио');
    await page.locator('#kind-toggle').click();
    await page.locator('.kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="notes"]').click();
    await page.locator('#drawer-list .note').first().waitFor({ state: 'visible' });
    eq(await page.locator('#drawer-list .note').count(), 2, 'заметки после возврата к Заметкам');
    assert((await text(page, '#kind-toggle')).includes('Заметки'), '#kind-toggle не показывает Заметки');
    return 'notes/audio/images/videos → Аудио пусто → Заметки снова 2';
  });

  if (await step('выбор заметки в #drawer-list → чтение выбранной, drawer закрыт, .on переехал', async () => {
    await page.locator('#drawer-list .note', { hasText: 'Добро пожаловать' }).click();
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), 'Добро пожаловать', 'открытая заметка');
    await page.locator('#menu').click();
    await page.locator('#drawer').waitFor({ state: 'visible' });
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), 'Добро пожаловать', 'активная .on после выбора');
    return 'открыта выбранная; активная .on обновилась';
  })) {
    await step('drawer закрывается Escape (без #drawer и #scrim)', async () => {
      await page.keyboard.press('Escape');
      await page.locator('#drawer').waitFor({ state: 'hidden' });
      eq(await page.locator('#scrim').count(), 0, '#scrim остался');
      return 'Escape → закрыт';
    });
  }

  await step('drawer закрывается кликом по видимой части #scrim', async () => {
    await page.locator('#menu').click();
    await page.locator('#drawer').waitFor({ state: 'visible' });
    const box = await page.locator('#scrim').boundingBox();
    assert(box, 'нет boundingBox #scrim');
    await page.locator('#scrim').click({ position: { x: box.width - 12, y: Math.round(box.height / 2) } });
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    eq(await page.locator('#scrim').count(), 0, '#scrim остался');
    return 'клик по #scrim правее drawer → закрыт';
  });

  await step('#drawer-search → #search-screen (drawer закрыт); #search-close → чтение', async () => {
    await page.locator('#menu').click();
    await page.locator('#drawer').waitFor({ state: 'visible' });
    await page.locator('#drawer-search').click();
    await page.locator('#search-screen').waitFor({ state: 'visible' });
    eq(await page.locator('#drawer').count(), 0, '#drawer под поиском');
    assert(await page.locator('#search').isVisible(), '#search не виден');
    await page.locator('#search-close').click();
    await page.locator('#search-screen').waitFor({ state: 'hidden' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    return '#drawer-search → #search-screen → #search-close → .reader';
  });
}

async function searchFlow({ page }) {
  const word = 'zephyr' + RUN;
  const body = `# ${word}\n\nУникальный текст поиска ${word}.\n\n![[attachments/clip.mp4]]`;
  if (!await step('подготовка: заметка с уникальным словом; #search-open → #search-screen, поле пустое, 2 результата', async () => {
    await go(page);
    await createViaUI(page, word, body);
    await page.locator('#search-open').click();
    await page.locator('#search-screen').waitFor({ state: 'visible' });
    const input = page.locator('#search');
    assert(await input.isVisible(), '#search не виден');
    eq(await input.inputValue(), '', 'начальное значение #search');
    eq(await page.locator('.search-result[data-path]').count(), 2, 'без запроса должны быть все заметки');
    assert(await page.locator('#search-clear').isHidden(), '#search-clear должен быть скрыт при пустом поле');
    return 'поле пустое, 2 заметки, #search-clear скрыт';
  })) return;

  if (!await step('pressSequentially: посимвольный ввод сохраняет все символы; фильтр → ровно 1 результат', async () => {
    const input = page.locator('#search');
    await input.pressSequentially(word, { delay: 20, timeout: T.action });
    eq(await input.inputValue(), word, 'значение #search после pressSequentially');
    await page.waitForFunction(() => document.querySelectorAll('.search-result[data-path]').length === 1, undefined, { timeout: T.action });
    eq(await page.locator('.search-result[data-path]').count(), 1, 'количество результатов');
    eq(await text(page, '.search-result-title'), word, 'найденная заметка');
    const snippet = await page.locator('.search-result-snippet').evaluate((el) => ({ html: el.innerHTML, text: el.textContent || '' }));
    assert(snippet.html.includes(`<mark>${word}</mark>`), `сниппет без <mark>${word}</mark>: ${snippet.html}`);
    assert(snippet.text.includes('Уникальный текст поиска'), `сниппет без текста: ${snippet.text}`);
    assert(!snippet.html.includes('![[') && !snippet.text.includes('attachments/'), `embed-токен в сниппете: ${snippet.html}`);
    assert(await page.locator('#search-clear').isVisible(), '#search-clear не появился после ввода');
    return `${word.length} символов → 1 результат «${word}»; сниппет с <mark>${word}</mark>, без ![[...]]`;
  })) return;

  await step('скриншот search.png', () => shot(page, 'search'));

  if (await step('#search-clear очищает поле и фильтр: снова 2 результата, #search-clear скрыт', async () => {
    await page.locator('#search-clear').click();
    eq(await page.locator('#search').inputValue(), '', 'значение #search после clear');
    assert(await page.locator('#search-clear').isHidden(), '#search-clear не скрылся');
    await page.waitForFunction(() => document.querySelectorAll('.search-result[data-path]').length === 2, undefined, { timeout: T.action });
    eq(await page.locator('#search-empty').count(), 0, '#search-empty при пустом запросе');
    return 'clear: поле пустое → 2 заметки, кнопка скрыта';
  })) {
    if (await step('клик по .search-result → заметка открывается в чтении, #search-screen закрыт', async () => {
      await page.locator('#search').pressSequentially(word, { delay: 10, timeout: T.action });
      eq(await page.locator('#search').inputValue(), word, 'значение #search после повтора');
      await page.waitForFunction(() => document.querySelectorAll('.search-result[data-path]').length === 1, undefined, { timeout: T.action });
      await page.locator('.search-result[data-path]').click();
      await page.locator('#search-screen').waitFor({ state: 'hidden' });
      await page.locator('#app .reader').waitFor({ state: 'visible' });
      eq(await page.locator('#editor-blocks').count(), 0, '#body после перехода из поиска');
      eq(await text(page, '#app .reader h1'), word, 'заголовок открытой заметки');
      assert((await text(page, '#app .reader')).includes('Уникальный текст поиска'), 'тело найденной заметки не видно');
      return 'поиск → чтение найденной заметки';
    })) {
      await step('нет совпадений → #search-empty; #search-close закрывает и возвращает чтение', async () => {
        await page.locator('#search-open').click();
        await page.locator('#search-screen').waitFor({ state: 'visible' });
        await page.locator('#search').fill('нет-такого-' + RUN);
        await page.locator('#search-empty').waitFor({ state: 'visible' });
        eq(await page.locator('.search-result[data-path]').count(), 0, 'результатов для несуществующего слова');
        assert((await text(page, '#search-empty')).includes('Ничего не найдено'), 'текст #search-empty');
        await page.locator('#search-close').click();
        await page.locator('#search-screen').waitFor({ state: 'hidden' });
        eq(await text(page, '#app .reader h1'), word, 'заголовок после #search-close');
        return '#search-empty; #search-close → .reader на месте';
      });
    }
  }

  await step('#more → #more-search открывает #search-screen; Escape закрывает', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    await page.locator('#more-search').click();
    await page.locator('#search-screen').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('#search-screen').waitFor({ state: 'hidden' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    return '#more-search → поиск → Escape → чтение';
  });
}

async function markdownFlow({ page }) {
  const target = 'Цель-' + RUN;
  const title = 'Разметка-' + RUN;
  const targetBody = `# ${target}\n\nЦелевая заметка открыта по вики-ссылке.`;
  const sourceBody = [`# Заголовок ${RUN}`, '', `**Жирный текст ${RUN}**`, '', '- первый пункт', '- второй пункт', '', `Ссылка: [[${target}]]`].join('\n');
  if (!await step('подготовка: две заметки — цель и источник с H1/bold/списком/[[wikilink]]; переход в чтение', async () => {
    await go(page);
    await createViaUI(page, target, targetBody);
    await createViaUI(page, title, sourceBody);
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    await page.locator('#mode').click();
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    return 'цель и источник сохранены; включено чтение';
  })) return;

  if (!await step('Markdown в .reader: H1, <strong>, список <ul><li>', async () => {
    eq(await text(page, '.reader h1'), `Заголовок ${RUN}`, 'H1');
    eq(await text(page, '.reader strong'), `Жирный текст ${RUN}`, 'жирный текст');
    eq(await page.locator('.reader ul li').count(), 2, 'пунктов списка');
    const items = (await page.locator('.reader ul li').allInnerTexts()).map((s) => s.trim());
    assert(items[0] === 'первый пункт' && items[1] === 'второй пункт', `пункты: ${items.join(' | ')}`);
    return 'H1 + <strong> + 2×<li>';
  })) return;

  await step('.wikilink — активная <button> на существующую заметку; клик открывает цель', async () => {
    const link = page.locator('.reader .wikilink:not(.missing)');
    eq(await link.count(), 1, 'ссылок на существующую заметку');
    eq(await link.evaluate((el) => el.tagName), 'BUTTON', 'тег .wikilink');
    eq((await link.innerText()).trim(), target, 'текст .wikilink');
    await link.click();
    await page.waitForFunction((t) => document.querySelector('#app .reader h1')?.textContent?.trim() === t, target, { timeout: T.action });
    assert((await text(page, '#app .reader')).includes('Целевая заметка открыта по вики-ссылке'), 'текст целевой заметки не виден');
    eq(await page.locator('.reader .wikilink').count(), 0, 'цель всё ещё содержит ссылку');
    return `клик [[${target}]] → цель открыта в чтении`;
  });
}

async function offlineFlow({ page, context }) {
  const title = 'Офлайн-' + RUN;
  const body = `# ${title}\n\nТекст читается без сети ${RUN}.`;
  if (!await step('SW: дождаться controller; в Cache Storage есть оболочка, manifest, JS и CSS', async () => {
    await go(page);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, { timeout: T.nav });
    const info = await page.evaluate(async () => {
      const keys = (await caches.keys()).filter((k) => k.startsWith('lava-own-'));
      const entries = [];
      for (const k of keys) entries.push(...(await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname));
      return { controller: navigator.serviceWorker.controller?.scriptURL ?? null, keys, entries };
    });
    assert((info.controller || '').endsWith('/sw.js'), `controller=${info.controller}`);
    assert(info.keys.length >= 1, 'нет кэша lava-own-*');
    for (const need of ['/index.html', '/manifest.webmanifest']) assert(info.entries.includes(need), `в кэше нет ${need}`);
    assert(info.entries.some((e) => e.endsWith('.js')) && info.entries.some((e) => e.endsWith('.css')), 'в кэше нет JS/CSS');
    return `controller=sw.js · ${info.keys.join(', ')} · ${info.entries.length} URL`;
  })) return;

  if (!await step('создать заметку и сохранить; online reload под SW → она читается, controller на месте', async () => {
    await createViaUI(page, title, body);
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'заголовок после online reload');
    assert((await text(page, '#app .reader')).includes('читается без сети'), 'текст после online reload');
    assert(await page.evaluate(() => !!navigator.serviceWorker.controller), 'после reload нет controller');
    return 'online reload: SW контролирует, заметка из IndexedDB читается';
  })) return;

  try {
    await context.setOffline(true);
    await step('setOffline(true) + reload → оболочка из кэша, созданная заметка читается, onLine=false', async () => {
      await page.reload({ waitUntil: 'load' });
      await page.locator('#app .reader').waitFor({ state: 'visible' });
      eq(await text(page, '#app .reader h1'), title, 'заголовок offline reload');
      assert((await text(page, '#app .reader')).includes('читается без сети'), 'текст offline reload');
      const st = await page.evaluate(() => ({
        online: navigator.onLine, controlled: !!navigator.serviceWorker.controller, bg: getComputedStyle(document.body).backgroundColor,
      }));
      eq(st.online, false, 'navigator.onLine offline');
      assert(st.controlled, 'offline reload без controller');
      eq(st.bg, 'rgb(255, 255, 255)', 'фон offline');
      return 'onLine=false, controller есть, H1 и текст на месте';
    });
  } finally { await context.setOffline(false).catch(() => {}); }
}

async function desktopRead({ page }) {
  if (!await step('desktop 1440×900: старт в чтении, .reader и h1 «Добро пожаловать», без #body', async () => {
    await go(page);
    eq(await text(page, '#app .reader h1'), 'Добро пожаловать', 'заголовок');
    eq(await page.locator('#editor-blocks').count(), 0, '#body в чтении');
    return 'h1 «Добро пожаловать»';
  })) return;
  await step('desktop: белый фон, .ic, #app ≤ 760px, нет горизонтального скролла', async () => {
    const v = await page.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor, sw: document.documentElement.scrollWidth, iw: innerWidth,
      app: Math.round(document.querySelector('#app').getBoundingClientRect().width), icons: document.querySelectorAll('svg.ic').length,
    }));
    eq(v.bg, 'rgb(255, 255, 255)', 'фон body');
    assert(v.sw <= v.iw, `scrollWidth=${v.sw} > viewport=${v.iw}`);
    assert(v.app > 600 && v.app <= 760, `ширина #app=${v.app}`);
    assert(v.icons >= 4, `svg.ic=${v.icons}`);
    return `bg=white, #app=${v.app}px, scrollWidth=${v.sw}≤${v.iw}, svg.ic=${v.icons}`;
  });
  await step('скриншот desktop-read.png', () => shot(page, 'desktop-read'));
}

async function desktopFlow({ page }) {
  const title = 'desk-' + RUN;
  const body = `# ${title}\n\nDesktop flow ${RUN}.`;
  if (!await step('desktop: #new → ввод → «Сохранено» → online reload читает заметку', async () => {
    await go(page);
    await createViaUI(page, title, body);
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'h1 после reload');
    return title;
  })) return;

  if (!await step('desktop: #more-scrim закрывает «Ещё»; #more → #mode открывает редактор', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    const box = await page.locator('#more-scrim').boundingBox();
    assert(box, 'нет boundingBox #more-scrim');
    await page.locator('#more-scrim').click({ position: { x: 40, y: Math.round(box.height / 2) } });
    await page.locator('#more-menu').waitFor({ state: 'hidden' });
    await page.locator('#more').click();
    await page.locator('#mode').waitFor({ state: 'visible' });
    await page.locator('#mode').click();
    await page.locator('#title').waitFor({ state: 'visible' });
    eq(await page.locator('#editor-blocks').count(), 1, '#body в редакторе');
    return '#more-scrim → закрыто; #mode → редактор';
  })) return;

  await step('desktop: #more → #more-search → ввод → 1 результат → чтение', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    await page.locator('#more-search').click();
    await page.locator('#search-screen').waitFor({ state: 'visible' });
    await page.locator('#search').pressSequentially(title, { delay: 15, timeout: T.action });
    eq(await page.locator('#search').inputValue(), title, 'значение #search');
    await page.waitForFunction(() => document.querySelectorAll('.search-result[data-path]').length === 1, undefined, { timeout: T.action });
    await page.locator('.search-result[data-path]').click();
    await page.locator('#search-screen').waitFor({ state: 'hidden' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'h1 после поиска');
    return '1 результат → чтение';
  });
}

/* ───────────────────────── v0.4: файловый менеджер ───────────────────────── */

async function treeFlow({ page }) {
  const alpha = 'Alpha-' + RUN;
  const beta = 'Beta-' + RUN;
  const gamma = 'Gamma-' + RUN;
  const pAlpha = 'Projects/Новая заметка.md';
  const pBeta = 'Projects/Новая заметка 2.md';
  const pGamma = 'Projects/Sub/Новая заметка.md';
  if (!await step('подготовка: #menu → #drawer-more → #drawer-menu, два пункта .drawer-menu', async () => {
    await go(page);
    await openDrawer(page);
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    const items = page.locator('#drawer-menu .drawer-menu');
    eq(await items.count(), 2, 'пунктов .drawer-menu');
    eq((await items.evaluateAll((els) => els.map((e) => e.id))).join(','), 'new-root-folder,new-root-note', 'порядок пунктов #drawer-menu');
    const labels = (await items.allInnerTexts()).map((s) => s.trim());
    assert(labels[0] === 'Новая папка в корне' && labels[1] === 'Новая заметка в корне', `подписи: ${labels.join(' | ')}`);
    return '••• → «Новая папка в корне» / «Новая заметка в корне»';
  })) return;

  if (!await step('скриншот drawer-menu.png', async () => {
    const file = await shot(page, 'drawer-menu');
    return file;
  })) return;

  if (!await step('создать пустые папки Projects и Zeta через prompt (default «Новая папка»); порядок по имени', async () => {
    let info = await dialogAction(page, () => page.locator('#new-root-folder').click(), { value: 'Projects' });
    eq(info.type, 'prompt', 'тип диалога Projects');
    eq(info.message, 'Имя новой папки', 'prompt Projects');
    eq(info.defaultValue, 'Новая папка', 'defaultValue Projects');
    await page.locator('.folder-row[data-folder="Projects"]').waitFor({ state: 'visible' });
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    info = await dialogAction(page, () => page.locator('#new-root-folder').click(), { value: 'Zeta' });
    eq(info.type, 'prompt', 'тип диалога Zeta');
    await page.locator('.folder-row[data-folder="Zeta"]').waitFor({ state: 'visible' });
    const rows = page.locator('#drawer-list .folder-row');
    eq(await rows.count(), 2, 'папок в корне');
    eq((await rows.evaluateAll((els) => els.map((e) => e.dataset.folder))).join(','), 'Projects,Zeta', 'порядок папок');
    for (const folder of ['Projects', 'Zeta']) {
      const main = page.locator(`.folder-row[data-folder="${folder}"] .folder-main`);
      eq((await main.locator('.folder-name').innerText()).trim(), folder, `имя ${folder}`);
      eq(await main.getAttribute('aria-expanded'), 'true', `${folder} раскрыта после создания`);
    }
    assert(await page.locator('.row-more[data-folder="Projects"]').isVisible(), '.row-more Projects не виден');
    return 'Projects → Zeta; обе пустые видны и раскрыты';
  })) return;

  if (!await step('.row-more[data-folder=Projects] → #folder-menu: 5 пунктов, #folder-delete.danger; скриншот folder-menu.png', async () => {
    await page.locator('.row-more[data-folder="Projects"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    const items = page.locator('#folder-menu .folder-action');
    eq(await items.count(), 5, 'пунктов .folder-action');
    eq((await items.evaluateAll((els) => els.map((e) => e.id))).join(','), 'folder-new-note,folder-new-folder,folder-rename,folder-move,folder-delete', 'порядок #folder-menu');
    assert(await page.locator('#folder-delete').evaluate((el) => el.classList.contains('danger')), '#folder-delete без danger');
    eq(((await page.locator('#folder-menu .pop-caption').textContent()) ?? '').trim(), 'Projects', 'caption #folder-menu');
    return await shot(page, 'folder-menu');
  })) return;

  if (!await step('#folder-new-note → редактор Projects/Новая заметка.md; сохранить Alpha → чтение, активная строка --d=1', async () => {
    await page.locator('#folder-new-note').click();
    await waitNewEditor(page);
    const fresh = await page.evaluate(() => {
      const t = document.querySelector('#title'); const b = document.querySelector('#editor-blocks textarea.edit-text');
      return { body: b.value, active: document.activeElement?.id, start: t.selectionStart, end: t.selectionEnd, len: t.value.length };
    });
    eq(fresh.body, '', '#body новой заметки в папке должен быть пустым');
    eq(fresh.active, 'title', 'фокус #title новой заметки в папке'); eq(fresh.start, 0, 'selectionStart'); eq(fresh.end, fresh.len, 'выделен весь title');
    await page.locator('#title').fill(alpha);
    await fillEditor(page, `# ${alpha}\n\nПервая заметка в Projects.`);
    await saveToReading(page);
    await openDrawer(page);
    const note = page.locator(`#drawer-list .note[data-path="${pAlpha}"]`);
    await note.waitFor({ state: 'visible' });
    eq((await note.locator('.note-title').innerText()).trim(), alpha, 'title в дереве');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), pAlpha, 'активная заметка');
    eq(await note.evaluate((el) => el.style.getPropertyValue('--d').trim()), '1', '--d вложенной заметки');
    eq(await page.locator('.folder-row[data-folder="Projects"] .folder-main').getAttribute('aria-expanded'), 'true', 'Projects раскрыта');
    return `${pAlpha} · .on · --d=1`;
  })) return;

  if (!await step('повторно #folder-new-note → Projects/Новая заметка 2.md; Alpha не перезаписана', async () => {
    await page.locator('.row-more[data-folder="Projects"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    await page.locator('#folder-new-note').click();
    await waitNewEditor(page);
    await page.locator('#title').fill(beta);
    await fillEditor(page, `# ${beta}\n\nВторая заметка в Projects.`);
    await saveToReading(page);
    await openDrawer(page);
    const first = page.locator(`#drawer-list .note[data-path="${pAlpha}"]`);
    const second = page.locator(`#drawer-list .note[data-path="${pBeta}"]`);
    await second.waitFor({ state: 'visible' });
    eq((await second.locator('.note-title').innerText()).trim(), beta, 'вторая заметка');
    eq((await first.locator('.note-title').innerText()).trim(), alpha, 'первая заметка');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), pBeta, 'активная вторая');
    return 'Projects/Новая заметка 2.md ← коллизия; обе сохранены';
  })) return;

  if (!await step('row-more Projects → #folder-new-folder: prompt «Имя новой папки в «Projects»» → Projects/Sub; сортировка', async () => {
    await page.locator('.row-more[data-folder="Projects"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    const info = await dialogAction(page, () => page.locator('#folder-new-folder').click(), { value: 'Sub' });
    eq(info.type, 'prompt', 'тип диалога');
    eq(info.message, 'Имя новой папки в «Projects»', 'prompt вложенной папки');
    eq(info.defaultValue, 'Новая папка', 'defaultValue вложенной папки');
    const sub = page.locator('.folder-row[data-folder="Projects/Sub"]');
    await sub.waitFor({ state: 'visible' });
    eq((await sub.locator('.folder-name').innerText()).trim(), 'Sub', 'имя вложенной папки');
    eq(await sub.locator('.folder-main').getAttribute('aria-expanded'), 'true', 'Sub раскрыта');
    eq(await sub.evaluate((el) => el.style.getPropertyValue('--d').trim()), '1', '--d вложенной папки');
    const order = await page.evaluate(() => [...document.querySelectorAll('#drawer-list .folder-row, #drawer-list .note')]
      .map((el) => el.classList.contains('folder-row') ? `F:${el.dataset.folder}` : `N:${el.dataset.path}`));
    eq(order.join(' | '), [
      'F:Projects', 'F:Projects/Sub', `N:${pAlpha}`, `N:${pBeta}`, 'F:Zeta', 'N:Добро пожаловать.md',
    ].join(' | '), 'порядок дерева');
    return 'Projects/Sub (--d=1) перед заметками Projects; корень: Projects → Zeta → welcome';
  })) return;

  if (!await step('row-more Projects/Sub → #folder-new-note → Gamma: активная на глубине 2; скриншот tree.png', async () => {
    await page.locator('.row-more[data-folder="Projects/Sub"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    await page.locator('#folder-new-note').click();
    await waitNewEditor(page);
    await page.locator('#title').fill(gamma);
    await fillEditor(page, `# ${gamma}\n\nВложенная заметка в Sub.`);
    await saveToReading(page);
    await openDrawer(page);
    const note = page.locator(`#drawer-list .note[data-path="${pGamma}"]`);
    await note.waitFor({ state: 'visible' });
    eq((await note.locator('.note-title').innerText()).trim(), gamma, 'title Gamma');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), pGamma, 'активная Gamma');
    eq(await note.evaluate((el) => el.style.getPropertyValue('--d').trim()), '2', '--d заметки Sub');
    eq(await page.locator('.folder-row[data-folder="Projects"] .folder-main').getAttribute('aria-expanded'), 'true', 'Projects открыта');
    eq(await page.locator('.folder-row[data-folder="Projects/Sub"] .folder-main').getAttribute('aria-expanded'), 'true', 'Sub открыта');
    const file = await shot(page, 'tree');
    return `${pGamma} · --d=2 · ${file}`;
  })) return;

  await step('свернуть/развернуть Projects; раскрытие хранится в памяти после закрытия drawer', async () => {
    const main = page.locator('.folder-row[data-folder="Projects"] .folder-main');
    await main.click();
    await page.waitForFunction(() => document.querySelector('.folder-row[data-folder="Projects"] .folder-main')?.getAttribute('aria-expanded') === 'false', undefined, { timeout: T.action });
    eq(await page.locator('.folder-row[data-folder="Projects/Sub"]').count(), 0, 'Sub осталась видна');
    eq(await page.locator('#drawer-list .note[data-path^="Projects/"]').count(), 0, 'заметки Projects остались видны');
    assert(await page.locator('.folder-row[data-folder="Projects"]').isVisible(), 'строка Projects пропала');
    assert(await page.locator('.folder-row[data-folder="Zeta"]').isVisible(), 'Zeta пропала');
    await main.click();
    await page.locator('.folder-row[data-folder="Projects/Sub"]').waitFor({ state: 'visible' });
    assert(await page.locator(`.note[data-path="${pGamma}"]`).isVisible(), 'вложенная заметка не вернулась');
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await openDrawer(page);
    eq(await page.locator('.folder-row[data-folder="Projects"] .folder-main').getAttribute('aria-expanded'), 'true', 'Projects после reopen');
    assert(await page.locator(`.note[data-path="${pGamma}"]`).isVisible(), 'Gamma после reopen не видна');
    return 'collapse → дети скрыты; expand + reopen → дерево раскрыто';
  });

  await step('категория Аудио фильтрует заметки, папки остаются; возврат Заметки → 4 заметки', async () => {
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="audio"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#drawer-list .note').length === 0, undefined, { timeout: T.action });
    eq(await page.locator('#drawer-list .folder-row').count(), 3, 'папки при Аудио');
    eq(await page.locator('#drawer-list .note').count(), 0, 'заметки при Аудио');
    eq(await page.locator('#drawer-list .drawer-empty').count(), 0, '.drawer-empty при наличии папок');
    assert((await text(page, '#kind-toggle')).includes('Аудио'), '#kind-toggle не показывает Аудио');
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="notes"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#drawer-list .note').length === 4, undefined, { timeout: T.action });
    eq(await page.locator('#drawer-list .folder-row').count(), 3, 'папки после возврата');
    return 'Аудио: 3 папки / 0 заметок; Заметки: 3 папки / 4 заметки';
  });

  await step('reload: Gamma читается; 3 папки/4 заметки на месте; Projects и Sub раскрыты, Zeta свёрнута', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), gamma, 'активная заметка после reload');
    assert((await text(page, '#app .reader')).includes('Вложенная заметка в Sub'), 'текст Gamma');
    await openDrawer(page);
    const folders = (await page.locator('#drawer-list .folder-row').evaluateAll((els) => els.map((e) => e.dataset.folder))).sort();
    eq(folders.join(','), 'Projects,Projects/Sub,Zeta', 'папки после reload');
    eq(await page.locator('.folder-row[data-folder="Projects"] .folder-main').getAttribute('aria-expanded'), 'true', 'Projects после reload');
    eq(await page.locator('.folder-row[data-folder="Projects/Sub"] .folder-main').getAttribute('aria-expanded'), 'true', 'Sub после reload');
    eq(await page.locator('.folder-row[data-folder="Zeta"] .folder-main').getAttribute('aria-expanded'), 'false', 'Zeta после reload');
    eq(await page.locator('#drawer-list .note').count(), 4, 'заметки после reload');
    eq((await page.locator(`#drawer-list .note[data-path="${pAlpha}"] .note-title`).innerText()).trim(), alpha, 'Alpha после reload');
    eq((await page.locator(`#drawer-list .note[data-path="${pBeta}"] .note-title`).innerText()).trim(), beta, 'Beta после reload');
    const active = page.locator('#drawer-list .note.on');
    eq(await active.getAttribute('data-path'), pGamma, 'activePath после reload');
    eq((await active.locator('.note-title').innerText()).trim(), gamma, 'активный title после reload');
    return 'Gamma читается; Projects/Sub open, Zeta closed; заметки и папки из IndexedDB';
  });
}

async function rootCreateFlow({ page }) {
  const one = 'RootOne-' + RUN;
  const two = 'RootTwo-' + RUN;
  if (!await step('#drawer-more → #new-root-note (без prompt) → редактор; сохранить RootOne → Новая заметка.md', async () => {
    await go(page);
    await openDrawer(page);
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    await page.locator('#new-root-note').click();
    await waitNewEditor(page);
    await page.locator('#title').fill(one);
    await fillEditor(page, `# ${one}\n\nКорневая заметка.`);
    await saveToReading(page);
    await openDrawer(page);
    const first = page.locator('#drawer-list .note[data-path="Новая заметка.md"]');
    await first.waitFor({ state: 'visible' });
    eq((await first.locator('.note-title').innerText()).trim(), one, 'title первой корневой');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), 'Новая заметка.md', 'активная первая корневая');
    return 'Новая заметка.md → RootOne; редактор открыт без prompt';
  })) return;

  await step('повторно #new-root-note → Новая заметка 2.md; первая цела; reload сохраняет обе', async () => {
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    await page.locator('#new-root-note').click();
    await waitNewEditor(page);
    await page.locator('#title').fill(two);
    await fillEditor(page, `# ${two}\n\nВторая корневая.`);
    await saveToReading(page);
    await openDrawer(page);
    const second = page.locator('#drawer-list .note[data-path="Новая заметка 2.md"]');
    await second.waitFor({ state: 'visible' });
    eq((await second.locator('.note-title').innerText()).trim(), two, 'title второй корневой');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), 'Новая заметка 2.md', 'активная вторая корневая');
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    await openDrawer(page);
    eq((await page.locator('#drawer-list .note[data-path="Новая заметка.md"] .note-title').innerText()).trim(), one, 'первая после reload');
    eq((await page.locator('#drawer-list .note[data-path="Новая заметка 2.md"] .note-title').innerText()).trim(), two, 'вторая после reload');
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), two, 'активная после reload');
    return 'Новая заметка 2.md → RootTwo; обе сохранены после reload';
  });
}

async function noteOps({ page }) {
  const oldName = 'Old-' + RUN;
  const renamed = 'Renamed-' + RUN;
  const body = 'Текст заметки для переименования и перемещения.';
  if (!await step('подготовка: Work/Новая заметка.md с текстом Old; чтение, drawer', async () => {
    await go(page);
    await openDrawer(page);
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    const made = await dialogAction(page, () => page.locator('#new-root-folder').click(), { value: 'Work' });
    eq(made.type, 'prompt', 'prompt Work');
    eq(made.okText, 'Создать папку', 'okText новой папки');
    await page.locator('.folder-row[data-folder="Work"]').waitFor({ state: 'visible' });
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    await dialogAction(page, () => page.locator('#new-root-folder').click(), { value: 'Archive' });
    await page.locator('.folder-row[data-folder="Archive"]').waitFor({ state: 'visible' });
    await page.locator('.row-more[data-folder="Work"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    await page.locator('#folder-new-note').click();
    await waitNewEditor(page);
    await page.locator('#title').fill(oldName);
    await fillEditor(page, body);
    await saveToReading(page);
    await openDrawer(page);
    const note = page.locator('#drawer-list .note[data-path="Work/Новая заметка.md"]');
    await note.waitFor({ state: 'visible' });
    eq((await note.locator('.note-title').innerText()).trim(), oldName, 'title Old');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), 'Work/Новая заметка.md', 'активная Work-заметка');
    return `Work/Новая заметка.md · ${oldName}`;
  })) return;
  await page.keyboard.press('Escape');
  await page.locator('#drawer').waitFor({ state: 'hidden' });

  if (!await step('#more → #rename-note: prompt «Новое имя заметки», default «Новая заметка»; путь и title обновлены, чтение остаётся', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    const info = await dialogAction(page, () => page.locator('#rename-note').click(), { value: renamed });
    eq(info.type, 'prompt', 'тип диалога');
    eq(info.message, 'Новое имя заметки', 'prompt переименования');
    eq(info.defaultValue, 'Новая заметка', 'defaultValue имени файла');
    eq(info.okText, 'Переименовать', 'okText переименования заметки');
    await page.waitForFunction((t) => document.querySelector('#app .reader h1')?.textContent?.trim() === t, renamed, { timeout: T.action });
    eq(await page.locator('#editor-blocks').count(), 0, '#body после rename');
    assert((await text(page, '#app .reader')).includes(body), 'текст заметки пропал после rename');
    await openDrawer(page);
    const nextPath = `Work/${renamed}.md`;
    const note = page.locator(`#drawer-list .note[data-path="${nextPath}"]`);
    await note.waitFor({ state: 'visible' });
    eq(await page.locator(`#drawer-list .note[data-path="Work/Новая заметка.md"]`).count(), 0, 'старый путь остался');
    eq((await note.locator('.note-title').innerText()).trim(), renamed, 'title в дереве');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), nextPath, 'activePath переименованной');
    return `default=«Новая заметка» → ${nextPath}; .reader h1=«${renamed}»`;
  })) return;
  await page.keyboard.press('Escape');
  await page.locator('#drawer').waitFor({ state: 'hidden' });

  if (!await step('#more → #move-note: .ask-list/.ask-radio, выбран Work; выбрать Archive → путь Archive/…; active читается', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    const info = await dialogAction(page, () => page.locator('#move-note').click(), { value: 'Archive' });
    eq(info.type, 'choice', 'тип диалога перемещения');
    eq(info.message, 'Куда переместить?', 'заголовок перемещения');
    eq(info.defaultValue, 'Work', 'выбранная по умолчанию папка');
    eq(info.okText, 'Переместить', 'okText перемещения');
    assert(info.choices.some((c) => c.value === '' && c.label === 'Корень') && info.choices.some((c) => c.value === 'Archive') && info.choices.some((c) => c.value === 'Work' && c.checked), `choices: ${JSON.stringify(info.choices)}`);
    await page.waitForFunction((t) => document.querySelector('#app .reader h1')?.textContent?.trim() === t, renamed, { timeout: T.action });
    eq(await page.locator('#editor-blocks').count(), 0, '#body после move');
    assert((await text(page, '#app .reader')).includes(body), 'текст заметки пропал после move');
    await openDrawer(page);
    const nextPath = `Archive/${renamed}.md`;
    const note = page.locator(`#drawer-list .note[data-path="${nextPath}"]`);
    await note.waitFor({ state: 'visible' });
    eq((await note.locator('.note-title').innerText()).trim(), renamed, 'title после move');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), nextPath, 'activePath после move');
    eq(await page.locator('.folder-row[data-folder="Archive"] .folder-main').getAttribute('aria-expanded'), 'true', 'Archive раскрыта');
    assert(await page.locator(`#drawer-list .note[data-path="Work/${renamed}.md"]`).count() === 0, 'старый Work-путь остался');
    assert(await page.locator('.folder-row[data-folder="Work"]').isVisible(), 'пустая Work должна остаться видимой');
    return `${nextPath} · выбор папки Archive из .ask-radio; пустая Work видна`;
  })) return;

  await step('reload после move: Renamed читается из Archive; Archive раскрыта, Work свёрнута', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), renamed, 'h1 после reload');
    assert((await text(page, '#app .reader')).includes(body), 'текст после reload');
    await openDrawer(page);
    const nextPath = `Archive/${renamed}.md`;
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), nextPath, 'activePath после reload');
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), renamed, 'title после reload');
    eq(await page.locator('.folder-row[data-folder="Archive"] .folder-main').getAttribute('aria-expanded'), 'true', 'Archive после reload');
    eq(await page.locator('.folder-row[data-folder="Work"] .folder-main').getAttribute('aria-expanded'), 'false', 'Work после reload');
    return 'Archive open, Work closed; Renamed активна и читается';
  });
}

async function folderOps({ page }) {
  const title = 'FolderNote-' + RUN;
  const body = 'Текст заметки, которая едет вместе с папками.';
  if (!await step('подготовка: Work/Sub/Новая заметка.md с активной FolderNote (чтение, drawer)', async () => {
    await go(page);
    await openDrawer(page);
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    let info = await dialogAction(page, () => page.locator('#new-root-folder').click(), { value: 'Work' });
    eq(info.type, 'prompt', 'prompt Work');
    eq(info.okText, 'Создать папку', 'okText новой папки Work');
    await page.locator('.folder-row[data-folder="Work"]').waitFor({ state: 'visible' });
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    info = await dialogAction(page, () => page.locator('#new-root-folder').click(), { value: 'Archive' });
    eq(info.okText, 'Создать папку', 'okText новой папки Archive');
    await page.locator('.folder-row[data-folder="Archive"]').waitFor({ state: 'visible' });
    await page.locator('.row-more[data-folder="Work"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    info = await dialogAction(page, () => page.locator('#folder-new-folder').click(), { value: 'Sub' });
    eq(info.message, 'Имя новой папки в «Work»', 'prompt Sub');
    await page.locator('.folder-row[data-folder="Work/Sub"]').waitFor({ state: 'visible' });
    await page.locator('.row-more[data-folder="Work/Sub"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    await page.locator('#folder-new-note').click();
    await waitNewEditor(page);
    await page.locator('#title').fill(title);
    await fillEditor(page, body);
    await saveToReading(page);
    await openDrawer(page);
    const note = page.locator('#drawer-list .note[data-path="Work/Sub/Новая заметка.md"]');
    await note.waitFor({ state: 'visible' });
    eq((await note.locator('.note-title').innerText()).trim(), title, 'title FolderNote');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), 'Work/Sub/Новая заметка.md', 'активная FolderNote');
    return 'Work/Sub/Новая заметка.md · FolderNote';
  })) return;

  if (!await step('#folder-rename Work → «Studio»: prompt/default «Work»; activePath и expanded обновлены, чтение остаётся', async () => {
    await page.locator('.row-more[data-folder="Work"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    const info = await dialogAction(page, () => page.locator('#folder-rename').click(), { value: 'Studio' });
    eq(info.type, 'prompt', 'тип диалога');
    eq(info.message, 'Новое имя папки', 'prompt переименования папки');
    eq(info.defaultValue, 'Work', 'defaultValue имени папки');
    eq(info.okText, 'Переименовать', 'okText переименования папки');
    await page.locator('.folder-row[data-folder="Studio/Sub"]').waitFor({ state: 'visible' });
    eq(await page.locator('.folder-row[data-folder="Work"]').count(), 0, 'старая Work осталась');
    const nextPath = 'Studio/Sub/Новая заметка.md';
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), nextPath, 'activePath после rename folder');
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), title, 'title в дереве');
    eq(await page.locator('.folder-row[data-folder="Studio"] .folder-main').getAttribute('aria-expanded'), 'true', 'Studio раскрыта');
    eq(await page.locator('.folder-row[data-folder="Studio/Sub"] .folder-main').getAttribute('aria-expanded'), 'true', 'Studio/Sub раскрыта');
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    eq(await text(page, '#app .reader h1'), title, 'h1 после rename folder');
    eq(await page.locator('#editor-blocks').count(), 0, '#body после rename folder');
    assert((await text(page, '#app .reader')).includes(body), 'текст после rename folder');
    await openDrawer(page);
    return `${nextPath} · Work→Studio; activePath и expanded обновлены; чтение на месте`;
  })) return;

  if (!await step('#folder-move Studio → «Archive»: .ask-list/.ask-radio (Корень выбран), выбрать Archive → путь Archive/Studio/Sub/…; activePath и expanded переехали', async () => {
    await page.locator('.row-more[data-folder="Studio"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    const info = await dialogAction(page, () => page.locator('#folder-move').click(), { value: 'Archive' });
    eq(info.type, 'choice', 'тип диалога перемещения папки');
    eq(info.message, 'Куда переместить папку «Studio»?', 'заголовок перемещения папки');
    eq(info.defaultValue, '', 'выбранный по умолчанию Корень');
    eq(info.okText, 'Переместить', 'okText перемещения папки');
    assert(info.choices.some((c) => c.value === '' && c.label === 'Корень' && c.checked) && info.choices.some((c) => c.value === 'Archive') && !info.choices.some((c) => c.value === 'Studio' || c.value === 'Studio/Sub'), `choices папки: ${JSON.stringify(info.choices)}`);
    await page.locator('.folder-row[data-folder="Archive/Studio/Sub"]').waitFor({ state: 'visible' });
    const nextPath = 'Archive/Studio/Sub/Новая заметка.md';
    await page.locator(`#drawer-list .note[data-path="${nextPath}"]`).waitFor({ state: 'visible' });
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), nextPath, 'activePath после move folder');
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), title, 'title после move folder');
    eq(await page.locator('.folder-row[data-folder="Archive"] .folder-main').getAttribute('aria-expanded'), 'true', 'Archive раскрыта');
    eq(await page.locator('.folder-row[data-folder="Archive/Studio"] .folder-main').getAttribute('aria-expanded'), 'true', 'Archive/Studio раскрыта');
    eq(await page.locator('.folder-row[data-folder="Archive/Studio/Sub"] .folder-main').getAttribute('aria-expanded'), 'true', 'Archive/Studio/Sub раскрыта');
    eq(await page.locator('.folder-row[data-folder="Studio"]').count(), 0, 'старая Studio осталась');
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    eq(await text(page, '#app .reader h1'), title, 'h1 после move folder');
    assert((await text(page, '#app .reader')).includes(body), 'текст после move folder');
    return `${nextPath} · Archive/Studio/Sub раскрыты; чтение на месте`;
  })) return;

  await step('reload: папки и заметка читаются из Archive/Studio/Sub; все предки раскрыты', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'h1 после reload');
    assert((await text(page, '#app .reader')).includes(body), 'текст после reload');
    await openDrawer(page);
    const nextPath = 'Archive/Studio/Sub/Новая заметка.md';
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), nextPath, 'activePath после reload');
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), title, 'title после reload');
    for (const folder of ['Archive', 'Archive/Studio', 'Archive/Studio/Sub']) {
      eq(await page.locator(`.folder-row[data-folder="${folder}"] .folder-main`).getAttribute('aria-expanded'), 'true', `${folder} после reload`);
    }
    return 'reload: FolderNote активна; Archive/Studio/Sub раскрыты';
  });
}

async function deleteFolders({ page }) {
  const keep = 'Keep-' + RUN;
  const boxNote = 'BoxNote-' + RUN;
  if (!await step('удалить пустую папку: prompt Empty; confirm «Удалить пустую папку «Empty»?» → строка исчезла', async () => {
    await go(page);
    await openDrawer(page);
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    const made = await dialogAction(page, () => page.locator('#new-root-folder').click(), { value: 'Empty' });
    eq(made.type, 'prompt', 'prompt Empty');
    await page.locator('.folder-row[data-folder="Empty"]').waitFor({ state: 'visible' });
    await page.locator('.row-more[data-folder="Empty"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    const info = await dialogAction(page, () => page.locator('#folder-delete').click(), { accept: true });
    eq(info.type, 'confirm', 'тип подтверждения');
    eq(info.message, 'Удалить пустую папку «Empty»?', 'текст confirm пустой папки');
    await page.locator('.folder-row[data-folder="Empty"]').waitFor({ state: 'detached' });
    eq(await page.locator('#drawer-list .folder-row').count(), 0, 'папки после удаления Empty');
    return 'Empty удалена; confirm без «вместе со всем содержимым»';
  })) return;

  if (!await step('подготовка: корневая Keep + активная Box/Inner/Новая заметка.md (BoxNote)', async () => {
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await createViaUI(page, keep, 'Корневая заметка остаётся после удаления папки.');
    await toReading(page);
    await openDrawer(page);
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    let info = await dialogAction(page, () => page.locator('#new-root-folder').click(), { value: 'Box' });
    eq(info.type, 'prompt', 'prompt Box');
    await page.locator('.folder-row[data-folder="Box"]').waitFor({ state: 'visible' });
    await page.locator('.row-more[data-folder="Box"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    info = await dialogAction(page, () => page.locator('#folder-new-folder').click(), { value: 'Inner' });
    eq(info.message, 'Имя новой папки в «Box»', 'prompt Inner');
    await page.locator('.folder-row[data-folder="Box/Inner"]').waitFor({ state: 'visible' });
    await page.locator('.row-more[data-folder="Box/Inner"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    await page.locator('#folder-new-note').click();
    await waitNewEditor(page);
    await page.locator('#title').fill(boxNote);
    await fillEditor(page, 'Текст удаляемой заметки.');
    await saveToReading(page);
    await openDrawer(page);
    const note = page.locator('#drawer-list .note[data-path="Box/Inner/Новая заметка.md"]');
    await note.waitFor({ state: 'visible' });
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), 'Box/Inner/Новая заметка.md', 'активная BoxNote');
    return `Keep (корень) + Box/Inner/Новая заметка.md · ${boxNote}`;
  })) return;

  if (!await step('#folder-delete Box: confirm с counts (заметок: 1, подпапок: 1) → Box исчезла, открыта свежайшая Keep', async () => {
    await page.locator('.row-more[data-folder="Box"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    const info = await dialogAction(page, () => page.locator('#folder-delete').click(), { accept: true });
    eq(info.type, 'confirm', 'тип подтверждения');
    eq(info.message, 'Удалить папку «Box» вместе со всем содержимым (заметок: 1, подпапок: 1)?', 'текст confirm непустой папки');
    await page.waitForFunction((t) => document.querySelector('#app .reader h1')?.textContent?.trim() === t, keep, { timeout: T.action });
    eq(await page.locator('.folder-row[data-folder="Box"]').count(), 0, 'Box осталась в дереве');
    eq(await page.locator('.folder-row[data-folder="Box/Inner"]').count(), 0, 'Box/Inner осталась в дереве');
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), keep, 'активная оставшаяся заметка');
    eq(await page.locator('#drawer-list .note').count(), 2, 'осталось заметок (Keep + welcome)');
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    eq(await text(page, '#app .reader h1'), keep, 'h1 открытой Keep');
    assert((await text(page, '#app .reader')).includes('Корневая заметка остаётся'), 'текст Keep не виден');
    return 'Box + Inner + BoxNote удалены; вместо них открыта свежайшая Keep';
  })) return;

  await step('reload после удаления папки: Box/BoxNote не вернулись, Keep читается, осталось 2 заметки', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), keep, 'h1 после reload');
    await openDrawer(page);
    eq(await page.locator('.folder-row[data-folder="Box"]').count(), 0, 'Box после reload');
    eq(await page.locator('.folder-row[data-folder="Box/Inner"]').count(), 0, 'Box/Inner после reload');
    eq(await page.locator('#drawer-list .note').count(), 2, 'заметок после reload');
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), keep, 'активная Keep после reload');
    return 'reload: Box и BoxNote не вернулись; Keep активна, 2 заметки';
  });
}

async function deleteFolderToEmpty({ page }) {
  const title = 'LastNote-' + RUN;
  if (!await step('подготовка: папка Last с активной заметкой LastNote', async () => {
    await go(page);
    await openDrawer(page);
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    const made = await dialogAction(page, () => page.locator('#new-root-folder').click(), { value: 'Last' });
    eq(made.type, 'prompt', 'prompt Last');
    await page.locator('.folder-row[data-folder="Last"]').waitFor({ state: 'visible' });
    await page.locator('.row-more[data-folder="Last"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    await page.locator('#folder-new-note').click();
    await waitNewEditor(page);
    await page.locator('#title').fill(title);
    await fillEditor(page, 'Последняя заметка в единственной папке.');
    await saveToReading(page);
    await openDrawer(page);
    await page.locator('#drawer-list .note[data-path="Last/Новая заметка.md"]').waitFor({ state: 'visible' });
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), 'Last/Новая заметка.md', 'активная LastNote');
    return 'Last/Новая заметка.md · LastNote';
  })) return;

  if (!await step('удалить welcome-заметку → активной остаётся свежайшая LastNote', async () => {
    await page.locator('#drawer-list .note', { hasText: 'Добро пожаловать' }).click();
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), 'Добро пожаловать', 'открыта welcome');
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    await withConfirm(page, true);
    await page.waitForFunction((t) => document.querySelector('#app .reader h1')?.textContent?.trim() === t, title, { timeout: T.action });
    eq(await page.locator('#editor-blocks').count(), 0, '#body после удаления welcome');
    return `welcome удалена; открыта ${title}`;
  })) return;

  if (!await step('#folder-delete Last: confirm (заметок: 1, подпапок: 0) → active удалена → .empty-vault с #new', async () => {
    await openDrawer(page);
    await page.locator('.row-more[data-folder="Last"]').click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    const info = await dialogAction(page, () => page.locator('#folder-delete').click(), { accept: true });
    eq(info.type, 'confirm', 'тип подтверждения');
    eq(info.message, 'Удалить папку «Last» вместе со всем содержимым (заметок: 1, подпапок: 0)?', 'confirm последней папки');
    await page.locator('.empty-vault').waitFor({ state: 'visible' });
    eq(await page.locator('.reader').count(), 0, '.reader после удаления последней папки');
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    eq(await text(page, '.empty-vault h1'), 'Здесь пока пусто', 'заголовок .empty-vault');
    assert(await page.locator('#new').isVisible(), '#new не виден в пустом хранилище');
    eq(await text(page, '.dock .tab-count'), '0', 'счётчик вкладок');
    return 'Last + LastNote удалены → .empty-vault + #new; 0 вкладок';
  })) return;

  await step('reload из пустого хранилища снова создаёт welcome и открывает чтение', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), 'Добро пожаловать', 'welcome после reload');
    return 'после reload пустого vault создан welcome';
  });
}

/* ───────────────────────── v0.5: плашки FAB и вложения ───────────────────────── */

async function chipsFlow({ page }) {
  if (!await step('#new → #new-chips[role=menu]: 4 .new-chip — Заметка/Фото/Видео/Файл, .ic у каждой, стек над FAB', async () => {
    await go(page);
    eq(await page.locator('#new-chips').count(), 0, 'плашки до нажатия #new');
    await openNewChips(page);
    assert(await page.locator('#new-input').evaluate((el) => el.type === 'file' && el.hidden), '#new-input не скрытый file-input');
    const chips = page.locator('#new-chips .new-chip');
    eq(await page.locator('#new-chips').getAttribute('role'), 'menu', 'role #new-chips');
    eq(await chips.count(), 4, 'количество .new-chip');
    eq((await chips.evaluateAll((els) => els.map((e) => e.id))).join(','), 'new-note,new-photo,new-video,new-file', 'порядок/ID плашек');
    eq((await chips.allInnerTexts()).map((s) => s.trim()).join(','), 'Заметка,Фото,Видео,Файл', 'подписи плашек');
    eq((await chips.evaluateAll((els) => els.map((e) => e.getAttribute('role')))).join(','), 'menuitem,menuitem,menuitem,menuitem', 'role плашек');
    const icons = await chips.evaluateAll((els) => els.map((e) => {
      const svg = e.querySelector('svg.ic'); const r = svg?.getBoundingClientRect(); return { has: !!svg, w: r?.width || 0, h: r?.height || 0 };
    }));
    assert(icons.every((i) => i.has && i.w > 0 && i.h > 0), `SVG .ic в плашках: ${JSON.stringify(icons)}`);
    const c = await page.locator('#new-chips').boundingBox();
    const f = await page.locator('#new').boundingBox();
    assert(c && f && c.y + c.height <= f.y && Math.abs((c.x + c.width) - (f.x + f.width)) <= 2, `стек не над FAB: chips=${JSON.stringify(c)}, fab=${JSON.stringify(f)}`);
    assert(await page.locator('#new-scrim').isVisible(), '#new-scrim не виден');
    assert(await page.evaluate(() => document.body.classList.contains('new-menu-open')), 'body.new-menu-open не выставлен');
    const fabD = await page.locator('#new svg.ic path').first().getAttribute('d');
    assert((fabD || '').includes('m6 6') || (fabD || '').toLowerCase().includes('m6 6'), `FAB при открытых плашках не ×: ${fabD}`);
    return 'role=menu; new-note,new-photo,new-video,new-file; 4 SVG .ic; стек над FAB';
  })) return;

  if (!await step('скриншот chips.png', () => shot(page, 'chips'))) return;

  if (!await step('v0.7: .new-chip bg #9873f7 / text+icon #fff / hover #8a63ee; FAB ×↔+', async () => {
    const st = await page.locator('#new-note').evaluate((el) => {
      const cs = getComputedStyle(el); const svg = el.querySelector('svg.ic');
      return { bg: cs.backgroundColor, color: cs.color, icon: svg ? getComputedStyle(svg).color : '' };
    });
    eq(st.bg, 'rgb(152, 115, 247)', 'фон .new-chip (#9873f7)');
    eq(st.color, 'rgb(255, 255, 255)', 'текст .new-chip (#fff)');
    eq(st.icon, 'rgb(255, 255, 255)', 'иконка .new-chip (#fff)');
    await page.locator('#new-note').hover();
    const hoverBg = await page.locator('#new-note').evaluate((el) => getComputedStyle(el).backgroundColor);
    eq(hoverBg, 'rgb(138, 99, 238)', 'hover .new-chip (#8a63ee)');
    const openD = await page.locator('#new svg.ic path').first().getAttribute('d');
    assert((openD || '').includes('m6 6'), `FAB открыт не с ×: ${openD}`);
    return `bg=${st.bg}, color=${st.color}, icon=${st.icon}, hover=${hoverBg}; #new = ×`;
  })) return;

  if (!await step('плашки закрываются #new-scrim, повторным #new и Escape; body.new-menu-open снимается', async () => {
    await page.locator('#new-scrim').click();
    await page.locator('#new-chips').waitFor({ state: 'detached' });
    assert(!(await page.evaluate(() => document.body.classList.contains('new-menu-open'))), 'класс body остался после scrim');
    const closedD = await page.locator('#new svg.ic path').first().getAttribute('d');
    assert((closedD || '').includes('M12 5v14') || (closedD || '').includes('m12 5v14'), `FAB после закрытия не +: ${closedD}`);
    await openNewChips(page);
    await page.locator('#new').click();
    await page.locator('#new-chips').waitFor({ state: 'detached' });
    await openNewChips(page);
    await page.keyboard.press('Escape');
    await page.locator('#new-chips').waitFor({ state: 'detached' });
    assert(!(await page.evaluate(() => document.body.classList.contains('new-menu-open'))), 'класс body остался после Escape');
    eq(await page.locator('#new-scrim').count(), 0, '#new-scrim после закрытия');
    eq(await text(page, '#app .reader h1'), 'Добро пожаловать', 'чтение после закрытия плашек');
    const db = await idbInspect(page);
    eq((db.snapshot?.notes || []).length, 1, 'открытие/закрытие плашек не должно создавать заметку');
    return 'scrim / повторный #new / Escape → закрыто; заметок по-прежнему 1 (welcome)';
  })) return;

  if (!await step('#new → #new-note создаёт заметку и открывает редактор; после сохранения и reload она читается', async () => {
    const title = 'ChipsNote-' + RUN;
    await openNewChips(page);
    await page.locator('#new-note').click();
    await waitNewEditor(page);
    eq(await page.locator('#new-chips').count(), 0, 'плашки после #new-note');
    eq(await page.locator('.reader').count(), 0, '.reader после #new-note');
    assert(await page.locator('#title').isVisible() && await page.locator('#editor-blocks').isVisible(), 'редактор не открылся');
    await page.locator('#title').fill(title);
    await fillEditor(page, 'Заметка, созданная с плашки «Заметка».');
    await saveToReading(page);
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'новая заметка после reload');
    return `#new-note → редактор → ${title}; reload → чтение`;
  })) return;

  await step('#new → #new-photo: accept=image/*; фото из чтения → редактор, preview img blob: и фокус #body в конец', async () => {
    await openNewChips(page);
    await page.locator('#new-photo').click();
    eq(await page.locator('#new-input').getAttribute('accept'), 'image/*', 'accept #new-input для Фото');
    await page.setInputFiles('#new-input', { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    const embed = page.locator('#editor-blocks .embed[data-embed="attachments/photo.png"]');
    await embed.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.complete && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    await page.locator('#title').waitFor({ state: 'visible' });
    eq(await page.locator('.reader').count(), 0, '.reader после вложения из чтения');
    const img = await embed.locator('img.embed-media').evaluate((el) => ({ src: el.src, nw: el.naturalWidth }));
    assert(img.src.startsWith('blob:') && img.nw === 96, `img после #new-photo: ${JSON.stringify(img)}`);
    const bodyVal = await editorText(page);
    assert(!bodyVal.includes('![[') && bodyVal.includes('Заметка, созданная с плашки'), '#body должен содержать только обычный текст');
    const focus = await focusInfo(page);
    eq(focus.id, 'body', 'фокус после вложения из чтения'); eq(focus.end, focus.len, 'курсор в конце #body');
    return 'accept=image/* → редактор; preview img blob: 96×72; #body без токенов, фокус в конце';
  });
}

async function attachmentsVideo({ page }) {
  if (!await step('v1→v2: IndexedDB v1 (Legacy.md) → приложение открывает v2, старая заметка читается, store attachments создан', async () => {
    await seedLegacyV1(page);
    await go(page);
    eq(await text(page, '#app .reader h1'), 'Legacy v1', 'legacy H1');
    assert((await text(page, '#app .reader')).includes('Старая заметка v1'), 'legacy-текст не виден');
    const db = await idbInspect(page);
    eq(db.version, 2, 'версия IndexedDB');
    assert(db.stores.includes('vault') && db.stores.includes('attachments'), `stores=${db.stores.join(',')}`);
    eq(db.snapshot?.version, 1, 'версия снапшота vault');
    assert((db.snapshot?.notes || []).some((n) => n.path === 'Legacy.md' && n.title === 'Legacy v1'), 'Legacy.md отсутствует в vault');
    return 'v1 vault прочитан; DB version=2, stores=vault,attachments';
  })) return;

  if (!await step('#new → #new-video (accept=video/*) из чтения → редактор: preview video blob: с metadata, #body без токенов и фокус в конце, title/Blob сохранены', async () => {
    await openNewChips(page);
    await page.locator('#new-video').click();
    eq(await page.locator('#new-chips').count(), 0, 'плашки после #new-video');
    eq(await page.locator('#new-input').getAttribute('accept'), 'video/*', 'accept #new-input');
    await page.setInputFiles('#new-input', { name: 'clip.mp4', mimeType: 'video/mp4', buffer: MP4 });
    const embed = page.locator('#editor-blocks .embed[data-embed="attachments/clip.mp4"]');
    await embed.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/clip.mp4"]');
      const v = el?.querySelector('video.embed-media');
      return el?.dataset.hydrated === '1' && !!v && v.src.startsWith('blob:');
    }, undefined, { timeout: T.nav });
    const video = embed.locator('video.embed-media');
    await page.waitForFunction(() => {
      const v = document.querySelector('#editor-blocks .embed[data-embed="attachments/clip.mp4"] video.embed-media');
      return !!v && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0;
    }, undefined, { timeout: T.nav });
    const v = await video.evaluate((el) => ({ src: el.src, controls: el.controls, playsInline: el.playsInline, readyState: el.readyState, duration: el.duration }));
    assert(v.src.startsWith('blob:') && v.controls && v.playsInline, `video attrs: ${JSON.stringify(v)}`);
    assert(v.readyState >= 1 && v.duration > 0, `metadata: ${JSON.stringify(v)}`);
    await page.locator('#title').waitFor({ state: 'visible' });
    eq(await page.locator('.reader').count(), 0, '.reader после вложения из чтения');
    const plain = await editorText(page);
    assert(plain.includes('Старая заметка v1') && !plain.includes('![[') && !plain.includes('attachments/clip.mp4'), `#body не plain: ${JSON.stringify(plain)}`);
    const focus = await focusInfo(page);
    eq(focus.id, 'body', 'фокус #body после вложения из чтения'); eq(focus.end, focus.len, 'курсор в конце #body');
    const db = await idbInspect(page, ['attachments/clip.mp4']);
    eq(db.version, 2, 'версия IndexedDB');
    const blob = db.blobs['attachments/clip.mp4'];
    assert(blob?.ok && blob.type === 'video/mp4' && blob.size === MP4.length && blob.sha256 === MP4_SHA, `Blob в attachments: ${JSON.stringify(blob)}`);
    const note = (db.snapshot?.notes || []).find((n) => n.path === 'Legacy.md');
    assert(!!note && note.title === 'Legacy v1' && note.body.includes('![[attachments/clip.mp4]]') && note.body.includes('Старая заметка v1'), `сохранённый note.body/title: ${JSON.stringify(note)}`);
    eq((db.snapshot?.notes || []).length, 1, 'вложение не должно создавать новую заметку');
    return `редактор; video readyState=${v.readyState}, duration=${v.duration.toFixed(2)}с, blob:; #body plain ${focus.len} симв., фокус в конце; note.body с токеном, title «Legacy v1», Blob ${MP4.length} Б`;
  })) return;

  if (!await step('✓ #save (aria/title «Готово») → чтение Legacy v1 с video blob: и metadata; скриншот read-video.png', async () => {
    eq(await page.locator('#save').getAttribute('aria-label'), 'Готово', 'aria-label #save');
    eq(await page.locator('#save').getAttribute('title'), 'Готово', 'title #save');
    await saveToReading(page);
    eq(await text(page, '#app .reader h1'), 'Legacy v1', 'H1 чтения после ✓');
    await page.waitForFunction(() => {
      const el = document.querySelector('.reader .embed[data-embed="attachments/clip.mp4"]');
      const v = el?.querySelector('video.embed-media');
      return el?.dataset.hydrated === '1' && !!v && v.src.startsWith('blob:') && v.controls && v.playsInline && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0;
    }, undefined, { timeout: T.nav });
    assert(await page.locator('#edit').isVisible(), '#edit после ✓');
    assert(await page.locator('.reader .embed-remove[data-embed="attachments/clip.mp4"]').isVisible(), '× в чтении после ✓');
    const embed = page.locator('.reader .embed[data-embed="attachments/clip.mp4"]');
    await embed.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const v = document.querySelector('.reader .embed[data-embed="attachments/clip.mp4"] video.embed-media');
      return !!v && v.readyState >= 2 && v.videoWidth > 0 && !v.seeking;
    }, undefined, { timeout: 3000 }).catch(() => {});
    await embed.locator('video.embed-media').evaluate(async (el) => { el.muted = true; try { await el.play(); } catch { /* кадр не обязателен */ } });
    await page.waitForFunction(() => {
      const v = document.querySelector('.reader .embed[data-embed="attachments/clip.mp4"] video.embed-media');
      return !!v && v.currentTime >= 0.25;
    }, undefined, { timeout: 3000 }).catch(() => {});
    await embed.locator('video.embed-media').evaluate((el) => el.pause());
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return shot(page, 'read-video');
  })) return;

  if (!await step('категория «Видео» показывает Legacy.md; возврат «Заметки»', async () => {
    await openDrawer(page);
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="videos"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#drawer-list .note[data-path]').length === 1, undefined, { timeout: T.action });
    const note = page.locator('#drawer-list .note[data-path="Legacy.md"]');
    await note.waitFor({ state: 'visible' });
    eq((await note.locator('.note-title').innerText()).trim(), 'Legacy v1', 'заметка в категории Видео');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), 'Legacy.md', 'активная в Video');
    assert((await text(page, '#kind-toggle')).includes('Видео'), '#kind-toggle не показывает Видео');
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="notes"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#drawer-list .note[data-path]').length === 1, undefined, { timeout: T.action });
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    return 'Видео: Legacy.md видна; Заметки возвращены';
  })) return;

  if (!await step('reload: Legacy v1 читается; video снова hydrated из IndexedDB, blob:, readyState≥1, duration>0', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), 'Legacy v1', 'H1 после reload');
    const embed = page.locator('.reader .embed[data-embed="attachments/clip.mp4"]');
    await embed.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('.reader .embed[data-embed="attachments/clip.mp4"]');
      const v = el?.querySelector('video.embed-media');
      return el?.dataset.hydrated === '1' && !!v && v.src.startsWith('blob:') && v.controls && v.playsInline && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0;
    }, undefined, { timeout: T.nav });
    const v = await embed.locator('video.embed-media').evaluate((el) => ({ src: el.src, readyState: el.readyState, duration: el.duration }));
    assert(v.src.startsWith('blob:') && v.readyState >= 1 && v.duration > 0, `video после reload: ${JSON.stringify(v)}`);
    return `после reload: blob: video, readyState=${v.readyState}, duration=${v.duration.toFixed(2)}с`;
  })) return;

  await step('повтор clip.mp4 → attachments/clip-2.mp4: в редакторе два preview video с разными blob: и metadata, #body plain, оба Blob в IDB; ✓→чтение с двумя video', async () => {
    await openNewChips(page);
    await page.locator('#new-video').click();
    eq(await page.locator('#new-input').getAttribute('accept'), 'video/*', 'accept repeat');
    await page.setInputFiles('#new-input', { name: 'clip.mp4', mimeType: 'video/mp4', buffer: MP4 });
    const second = page.locator('#editor-blocks .embed[data-embed="attachments/clip-2.mp4"]');
    await second.waitFor({ state: 'visible' });
    await page.locator('#title').waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const all = [...document.querySelectorAll('#editor-blocks .embed[data-embed]')];
      return all.length === 2 && all.every((el) => el.dataset.hydrated === '1' && !!el.querySelector('video.embed-media'));
    }, undefined, { timeout: T.nav });
    eq(await page.locator('#editor-blocks .embed video.embed-media').count(), 2, 'видео-элементов в редакторе');
    const srcs = await page.locator('#editor-blocks .embed video.embed-media').evaluateAll((els) => els.map((e) => e.src));
    assert(srcs.every((s) => s.startsWith('blob:')) && new Set(srcs).size === 2, `blob: src видео: ${srcs.join(' | ')}`);
    await page.waitForFunction(() => [...document.querySelectorAll('#editor-blocks .embed video.embed-media')].every((v) => v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0), undefined, { timeout: T.nav });
    const plain = await editorText(page);
    assert(!plain.includes('![[') && !plain.includes('attachments/'), '#body в редакторе с токенами');
    const focus = await focusInfo(page);
    eq(focus.id, 'body', 'фокус #body после повтора'); eq(focus.end, focus.len, 'курсор в конце после повтора');
    const db = await idbInspect(page, ['attachments/clip.mp4', 'attachments/clip-2.mp4']);
    for (const path of ['attachments/clip.mp4', 'attachments/clip-2.mp4']) {
      const b = db.blobs[path];
      assert(b?.ok && b.type === 'video/mp4' && b.size === MP4.length && b.sha256 === MP4_SHA, `${path}: ${JSON.stringify(b)}`);
    }
    const note = (db.snapshot?.notes || []).find((n) => n.path === 'Legacy.md');
    assert(!!note && note.title === 'Legacy v1' && note.body.includes('![[attachments/clip.mp4]]') && note.body.includes('![[attachments/clip-2.mp4]]'), `note.body после повтора: ${JSON.stringify(note)}`);
    eq((db.snapshot?.notes || []).length, 1, 'заметок после повтора');
    await saveToReading(page);
    await page.waitForFunction(() => {
      const all = [...document.querySelectorAll('.reader .embed[data-embed]')];
      return all.length === 2 && all.every((el) => el.dataset.hydrated === '1' && !!el.querySelector('video.embed-media'));
    }, undefined, { timeout: T.nav });
    eq(await page.locator('.reader .embed video.embed-media').count(), 2, 'видео в чтении после ✓');
    return 'editor: 2 video preview (clip.mp4, clip-2.mp4), blob: src, metadata, body plain, фокус в конце; IDB оба Blob; ✓→чтение: 2 video';
  });
}

async function editorAttachments({ page }) {
  const title = 'Media-' + RUN;
  const body = 'Текст заметки с вложениями.';
  const textFile = Buffer.from('Lava attachment file\n', 'utf8');
  const textSha = createHash('sha256').update(textFile).digest('hex');
  if (!await step('подготовка: #new → #new-note → заметка Media сохранена в редакторе', async () => {
    await go(page);
    await createViaUI(page, title, body);
    eq(await page.locator('#title').inputValue(), title, 'title редактора');
    eq(await page.locator('.reader').count(), 0, '.reader в редакторе');
    return `${title} · редактор, сохранено`;
  })) return;

  if (!await step('#attach → filechooser → #attach-input (accept video/*,image/*) photo.png: редактор остаётся, preview img blob:, #body plain без токенов, фокус #body в конец, note.body с токеном', async () => {
    eq(await page.locator('#attach-input').getAttribute('accept'), 'video/*,image/*', 'accept #attach-input');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: T.action }), page.locator('#attach').click()]);
    await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    const embed = page.locator('#editor-blocks .embed[data-embed="attachments/photo.png"]');
    await embed.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.complete && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    const img = await embed.locator('img.embed-media').evaluate((el) => ({ src: el.src, nw: el.naturalWidth, alt: el.alt }));
    assert(img.src.startsWith('blob:') && img.nw === 96 && img.alt === 'photo.png', `photo img: ${JSON.stringify(img)}`);
    await waitSaved(page);
    assert(await page.locator('#title').isVisible() && await page.locator('.reader').count() === 0, 'редактор сменился на чтение');
    const plain = await editorText(page);
    eq(plain, body, '#body в редакторе должен быть без embed-токенов');
    const focus = await focusInfo(page);
    eq(focus.id, 'body', 'фокус #body после #attach'); eq(focus.end, focus.len, 'курсор в конце #body');
    const db = await idbInspect(page, ['attachments/photo.png']);
    const saved = (db.snapshot?.notes || []).find((n) => n.path !== 'Добро пожаловать.md');
    assert(!!saved && saved.title === title && saved.body.includes('![[attachments/photo.png]]') && saved.body.includes(body), `note.body после #attach: ${JSON.stringify(saved)}`);
    return `img 96×72 blob: в #editor-blocks; #body plain «${plain}», фокус в конце; note.body с токеном; Blob в IDB`;
  })) return;

  if (!await step('#new → #new-file (accept=application/octet-stream) report.txt → .embed-file c href blob: и download; превью в редакторе, #body plain и фокус в конце', async () => {
    await openNewChips(page);
    await page.locator('#new-file').click();
    eq(await page.locator('#new-input').getAttribute('accept'), 'application/octet-stream', 'accept #new-input для Файла');
    await page.setInputFiles('#new-input', { name: 'report.txt', mimeType: 'text/plain', buffer: textFile });
    const embed = page.locator('#editor-blocks .embed[data-embed="attachments/report.txt"]');
    await embed.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/report.txt"]');
      return el?.dataset.hydrated === '1' && !!el.querySelector('a.embed-file');
    }, undefined, { timeout: T.action });
    const link = await embed.locator('a.embed-file').evaluate((el) => ({ href: el.href, download: el.getAttribute('download'), text: el.textContent }));
    assert(link.href.startsWith('blob:') && link.download === 'report.txt' && link.text === 'report.txt', `embed-file: ${JSON.stringify(link)}`);
    await waitSaved(page);
    eq(await page.locator('#editor-blocks .embed').count(), 2, 'превью в редакторе');
    assert(await page.locator('#title').isVisible() && await page.locator('.reader').count() === 0, 'редактор сменился');
    const plain = await editorText(page);
    eq(plain, body, '#body после файла должен остаться plain');
    const focus = await focusInfo(page);
    eq(focus.id, 'body', 'фокус #body после файла'); eq(focus.end, focus.len, 'курсор в конце после файла');
    return 'accept=application/octet-stream; a.embed-file blob: download=report.txt; 2 embed; #body plain, фокус в конце';
  })) return;

  if (!await step('повтор photo.png через #attach → attachments/photo-2.png; обе img и три embed, заметки не размножились', async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: T.action }), page.locator('#attach').click()]);
    await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    const embed = page.locator('#editor-blocks .embed[data-embed="attachments/photo-2.png"]');
    await embed.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/photo-2.png"]');
      const img = el?.querySelector('img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.complete && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('#editor-blocks img.embed-media')];
      return imgs.length === 2 && imgs.every((img) => img.complete && img.naturalWidth > 0 && img.src.startsWith('blob:'));
    }, undefined, { timeout: T.action });
    const imgs = await page.locator('#editor-blocks img.embed-media').evaluateAll((els) => els.map((e) => ({ src: e.src, nw: e.naturalWidth })));
    assert(imgs.length === 2 && imgs.every((i) => i.nw > 0 && i.src.startsWith('blob:')) && new Set(imgs.map((i) => i.src)).size === 2, `img: ${JSON.stringify(imgs)}`);
    eq(await page.locator('#editor-blocks .embed').count(), 3, 'embed в редакторе');
    const bodyValue = await editorText(page);
    assert(bodyValue === body && !bodyValue.includes('![[') && !bodyValue.includes('attachments/'), `#body должен быть plain без дублей: ${JSON.stringify(bodyValue)}`);
    await waitSaved(page);
    const db = await idbInspect(page, ['attachments/photo.png', 'attachments/photo-2.png', 'attachments/report.txt']);
    eq(db.version, 2, 'версия IndexedDB');
    for (const path of ['attachments/photo.png', 'attachments/photo-2.png']) {
      const b = db.blobs[path];
      assert(b?.ok && b.type === 'image/png' && b.size === PNG.length && b.sha256 === PNG_SHA, `${path}: ${JSON.stringify(b)}`);
    }
    const f = db.blobs['attachments/report.txt'];
    assert(f?.ok && f.type === 'text/plain' && f.size === textFile.length && f.sha256 === textSha, `report.txt: ${JSON.stringify(f)}`);
    eq((db.snapshot?.notes || []).length, 2, 'заметки (welcome + Media)');
    const saved = (db.snapshot?.notes || []).find((n) => n.title === title);
    assert(!!saved, 'заметка Media в снапшоте');
    for (const p of ['attachments/photo.png', 'attachments/report.txt', 'attachments/photo-2.png']) {
      eq(saved.body.split(`![[${p}]]`).length - 1, 1, `ровно одно вхождение ${p} в note.body`);
    }
    assert(saved.body.split('![[attachments/photo.png]]').length === 2, 'дубль photo.png в note.body');
    return 'photo.png + photo-2.png + report.txt; 3 preview; #body plain без дублей; note.body с 3 токенами; все Blob в IDB v2, заметок 2';
  })) return;

  await step('скриншот editor-attachments.png', async () => {
    await page.locator('#editor-blocks').scrollIntoViewIfNeeded();
    return shot(page, 'editor-attachments');
  });

  await step('reload: Media читается; в .reader две img blob: и a.embed-file blob:, заметок 2 и активна Media', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'H1 после reload');
    await page.waitForFunction(() => {
      const els = [...document.querySelectorAll('.reader .embed[data-embed]')];
      return els.length === 3 && els.every((el) => el.dataset.hydrated === '1') && [...document.querySelectorAll('.reader img.embed-media')].every((img) => img.complete && img.naturalWidth > 0);
    }, undefined, { timeout: T.nav });
    const imgs = await page.locator('.reader img.embed-media').evaluateAll((els) => els.map((e) => ({ src: e.src, nw: e.naturalWidth })));
    assert(imgs.length === 2 && imgs.every((i) => i.src.startsWith('blob:') && i.nw > 0), `reader img: ${JSON.stringify(imgs)}`);
    const link = await page.locator('.reader .embed[data-embed="attachments/report.txt"] a.embed-file').evaluate((el) => ({ href: el.href, download: el.getAttribute('download'), text: el.textContent }));
    assert(link.href.startsWith('blob:') && link.download === 'report.txt' && link.text === 'report.txt', `reader embed-file: ${JSON.stringify(link)}`);
    await openDrawer(page);
    eq(await page.locator('#drawer-list .note').count(), 2, 'заметок после reload');
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), title, 'активная заметка после reload');
    return 'reload → .reader: 2 img blob: + a.embed-file blob:; заметок 2, активна Media';
  });
}

/* ───────────────────────── v0.6: #edit, ввод текста, удаление embed ───────────────────────── */

async function editTypingRemoveRead({ page }) {
  const title = 'Edit-' + RUN;
  const paragraph = 'Короткий текст для проверки ввода.';
  const body = `# ${title}\n\n${paragraph}`;
  const typed = 'Typed-' + RUN + '.';
  const embed = '.reader .embed[data-embed="attachments/photo.png"]';
  const remove = '.reader .embed-remove[data-embed="attachments/photo.png"]';
  if (!await step('подготовка: заметка Edit в чтении; #new-photo photo.png → редактор: preview img blob:, .embed-remove[data-embed] с SVG ×, #body plain и фокус в конце', async () => {
    await go(page);
    await createViaUI(page, title, body);
    await toReading(page);
    await openNewChips(page);
    await page.locator('#new-photo').click();
    eq(await page.locator('#new-input').getAttribute('accept'), 'image/*', 'accept Фото');
    await page.setInputFiles('#new-input', { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('#title').waitFor({ state: 'visible' });
    eq(await page.locator('.reader').count(), 0, '.reader после вложения из чтения');
    const embedEditor = '#editor-blocks .embed[data-embed="attachments/photo.png"]';
    await page.locator(embedEditor).waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.complete && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    const btn = page.locator('#editor-blocks .embed-remove[data-embed="attachments/photo.png"]');
    await btn.waitFor({ state: 'visible' });
    const info = await btn.evaluate((el) => ({
      tag: el.tagName, aria: el.getAttribute('aria-label'), title: el.getAttribute('title'), svg: !!el.querySelector('svg.ic'), parent: el.parentElement?.classList.contains('embed'),
    }));
    assert(info.tag === 'BUTTON' && info.aria === 'Удалить вложение photo.png' && info.title === 'Удалить вложение' && info.svg && info.parent, `embed-remove: ${JSON.stringify(info)}`);
    eq(await page.locator(`${embedEditor} .embed-body img.embed-media`).count(), 1, '.embed-body с img');
    const plainValue = await editorText(page);
    eq(plainValue, body, '#body после вложения из чтения должен быть plain');
    const focus = await focusInfo(page);
    eq(focus.id, 'body', 'фокус #body'); eq(focus.end, focus.len, 'курсор в конце #body');
    return 'editor preview img blob: 96×72; .embed-remove BUTTON aria/title/svg ×; #body plain, фокус в конце';
  })) return;

  if (!await step('✓ #save → чтение Edit; .reader .embed-body img blob: + .embed-remove aria/title/SVG ×; скриншот read-edit-remove.png', async () => {
    await saveToReading(page);
    eq(await text(page, '#app .reader h1'), title, 'H1 чтения после ✓');
    await page.locator(embed).waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('.reader .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.complete && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    const btn = page.locator(remove);
    await btn.waitFor({ state: 'visible' });
    const info = await btn.evaluate((el) => ({ tag: el.tagName, aria: el.getAttribute('aria-label'), title: el.getAttribute('title'), svg: !!el.querySelector('svg.ic') }));
    assert(info.tag === 'BUTTON' && info.aria === 'Удалить вложение photo.png' && info.title === 'Удалить вложение' && info.svg, `reader embedding button: ${JSON.stringify(info)}`);
    await page.locator(embed).scrollIntoViewIfNeeded();
    return shot(page, 'read-edit-remove');
  })) return;

  if (!await step('#edit в чтении: 44×44, aria «Редактировать», SVG-карандаш, справа от #more; тап → сразу редактор', async () => {
    const v = await page.evaluate(() => {
      const e = document.querySelector('#edit'); const m = document.querySelector('#more'); const r = e.getBoundingClientRect(); const mr = m.getBoundingClientRect();
      return { w: r.width, h: r.height, aria: e.getAttribute('aria-label'), svg: !!e.querySelector('svg.ic'), x: r.x, mx: mr.x, top: [...document.querySelectorAll('#app > .note-top > button')].map((b) => b.id) };
    });
    eq(v.w, 44, 'ширина #edit'); eq(v.h, 44, 'высота #edit'); eq(v.aria, 'Редактировать', 'aria #edit');
    assert(v.svg, 'SVG в #edit'); assert(v.x > v.mx, '#edit не справа от #more'); eq(v.top.join(','), 'menu,more,edit', 'шапка чтения');
    await page.locator('#edit').click();
    await page.locator('#title').waitFor({ state: 'visible' });
    eq(await page.locator('#edit').count(), 0, '#edit в редакторе');
    eq((await page.evaluate(() => [...document.querySelectorAll('#app > .note-top > button')].map((b) => b.id))).join(','), 'menu,attach,save,more', 'шапка редактора');
    eq(await page.locator('.reader').count(), 0, '.reader после #edit');
    const preview = page.locator('#editor-blocks .embed[data-embed="attachments/photo.png"]');
    await preview.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    assert(await page.locator('#editor-blocks .embed-remove[data-embed="attachments/photo.png"]').isVisible(), '× в #editor-blocks не виден');
    return '#edit 44×44 → редактор; #edit нет; превью img + .embed-remove';
  })) return;

  if (!await step('скриншот editor-preview-remove.png', async () => {
    await page.locator('#editor-blocks').scrollIntoViewIfNeeded();
    return shot(page, 'editor-preview-remove');
  })) return;

  if (!await step('набор текста в #body (pressSequentially после Ctrl+End) → #save → reload: текст и вложение на месте; #edit и × снова в чтении', async () => {
    const bodyEl = editorAreas(page).last();
    await bodyEl.focus();
    await bodyEl.press('Control+End');
    const before = await bodyEl.inputValue();
    await bodyEl.pressSequentially(typed, { delay: 10, timeout: T.action });
    eq(await bodyEl.inputValue(), before + typed, 'значение #body после посимвольного ввода');
    await saveToReading(page);
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'заголовок после reload');
    const readText = await text(page, '#app .reader');
    assert(readText.includes(typed) && readText.includes(paragraph), 'набранный/исходный текст не виден после reload');
    await page.waitForFunction(() => {
      const el = document.querySelector('.reader .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    assert(await page.locator('#edit').isVisible(), '#edit после reload');
    assert(await page.locator(remove).isVisible(), '× после reload');
    return `набрано «${typed}» (${typed.length} симв.); reload → текст + img + #edit + ×`;
  })) return;

  if (!await step('.embed-remove в чтении: cancel → embed и Blob живы; accept → embed/× и Blob удалены, чтение и #edit остаются; «Изображения» обновляются', async () => {
    await openDrawer(page);
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="images"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#drawer-list .note').length === 1, undefined, { timeout: T.action });
    eq((await page.locator('#drawer-list .note .note-title').innerText()).trim(), title, 'Edit в категории Изображения до удаления');
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="notes"]').click();
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });

    let info = await dialogAction(page, () => page.locator(remove).click(), { accept: false });
    eq(info.type, 'confirm', 'тип cancel'); eq(info.message, 'Удалить вложение «photo.png»?', 'confirm cancel');
    eq(await page.locator(embed).count(), 1, 'embed после cancel');
    await page.waitForFunction(() => !!document.querySelector('.reader .embed[data-embed="attachments/photo.png"] img.embed-media')?.naturalWidth, undefined, { timeout: T.action });
    let db = await idbInspect(page, ['attachments/photo.png']);
    assert(db.blobs['attachments/photo.png']?.ok, 'Blob удалён после cancel');
    assert((await text(page, '#app .reader')).includes(typed), 'текст после cancel');

    info = await dialogAction(page, () => page.locator(remove).click(), { accept: true });
    eq(info.type, 'confirm', 'тип accept'); eq(info.message, 'Удалить вложение «photo.png»?', 'confirm accept');
    await page.locator(embed).waitFor({ state: 'detached' });
    eq(await page.locator(remove).count(), 0, '× осталась после accept');
    assert(await page.locator('.reader').isVisible(), '.reader пропал'); assert(await page.locator('#edit').isVisible(), '#edit пропал');
    const readText = await text(page, '#app .reader');
    assert(readText.includes(typed) && readText.includes(paragraph), 'текст заметки изменился после удаления embed');
    assert(!readText.includes('attachments/photo.png'), 'путь embed виден в .reader');
    db = await idbInspect(page, ['attachments/photo.png']);
    assert(!db.blobs['attachments/photo.png'].ok, `Blob остался: ${JSON.stringify(db.blobs)}`);

    await openDrawer(page);
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="images"]').click();
    await page.locator('#drawer-list .drawer-empty').waitFor({ state: 'visible' });
    eq(await page.locator('#drawer-list .note').count(), 0, 'заметка осталась в Изображениях');
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="notes"]').click();
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    return 'cancel: embed+Blob живы; accept: embed/× и Blob удалены, .reader/#edit на месте; Изображения → пусто';
  })) return;

  await step('reload после удаления вложения: текст Edit на месте, embed/× отсутствуют, #edit виден', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'H1 после reload');
    const readText = await text(page, '#app .reader');
    assert(readText.includes(typed) && readText.includes(paragraph), 'текст после reload потерян');
    eq(await page.locator('.reader .embed').count(), 0, 'embed после reload');
    eq(await page.locator('.reader .embed-remove').count(), 0, '× после reload');
    assert(await page.locator('#edit').isVisible(), '#edit после reload');
    return 'reload: текст сохранён, embed/× нет, #edit на месте';
  });
}

async function editorRemoveEmbed({ page }) {
  const title = 'EditorRemove-' + RUN;
  const before = 'Текст до вложения.';
  const after = 'Текст после вложения.';
  const sourceBody = `${before}\n\n![[attachments/photo.png]]\n\n![[attachments/photo.png|фото]]\n\n${after}`;
  const btn = '#editor-blocks .embed-remove[data-embed="attachments/photo.png"]';
  if (!await step('подготовка: текст до/после + #attach photo.png → #editor-blocks: textarea + inline .embed с ×, note.body с токеном', async () => {
    await go(page);
    await createViaUI(page, title, `${before}\n\n${after}`);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: T.action }), page.locator('#attach').click()]);
    await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    eq(await page.locator('#editor-blocks .embed[data-embed]').count(), 1, 'embed-блок в редакторе');
    assert(await page.locator(btn).isVisible(), '× в редакторе не виден');
    assert(await page.locator(`${btn} svg.ic`).count() === 1, 'SVG × в редакторе');
    assert(await page.locator('#editor-blocks textarea.edit-text').count() >= 1, 'textarea.edit-text не найден');
    eq(await editorText(page), `${before}\n\n${after}`, 'текст textarea-блоков');
    assert(!(await editorText(page)).includes('![['), 'токен виден в textarea');
    const saved = ((await idbInspect(page)).snapshot?.notes || []).find((n) => n.title === title);
    assert(!!saved && saved.body.split('![[attachments/photo.png]]').length - 1 === 1 && saved.body.includes(before) && saved.body.includes(after), `note.body после attach: ${JSON.stringify(saved)}`);
    return '#editor-blocks: textarea «до/после» + .embed[attachments/photo.png] с ×; note.body с 1 токеном';
  })) return;

  if (!await step('× в #editor-blocks → confirm cancel: #body, превью и Blob не меняются', async () => {
    const info = await dialogAction(page, () => page.locator(btn).click(), { accept: false });
    eq(info.type, 'confirm', 'тип cancel'); eq(info.message, 'Удалить вложение «photo.png»?', 'confirm cancel');
    eq(await editorText(page), `${before}\n\n${after}`, 'body после cancel');
    eq(await page.locator('#editor-blocks .embed[data-embed]').count(), 1, 'превью после cancel');
    const db = await idbInspect(page, ['attachments/photo.png']);
    assert(db.blobs['attachments/photo.png']?.ok, 'Blob удалён после cancel');
    const saved = (db.snapshot?.notes || []).find((n) => n.title === title);
    assert(!!saved && saved.body.split('![[attachments/photo.png]]').length - 1 === 1, 'note.body изменился после cancel');
    return 'cancel: textarea plain, note.body с токеном, .embed и Blob на месте';
  })) return;

  if (!await step('× в #editor-blocks → confirm accept: .embed-блок удалён,textarea-блоки склеены, Blob удалён, редактор остаётся', async () => {
    const info = await dialogAction(page, () => page.locator(btn).click(), { accept: true });
    eq(info.type, 'confirm', 'тип accept'); eq(info.message, 'Удалить вложение «photo.png»?', 'confirm accept');
    await page.waitForFunction(() => document.querySelectorAll('#editor-blocks .embed[data-embed]').length === 0, undefined, { timeout: T.action });
    const value = await editorText(page);
    assert(value.includes(before) && value.includes(after), `текст вокруг вложений: ${JSON.stringify(value)}`);
    assert(!value.includes('photo.png') && !value.includes('! [[') && !value.includes('![['), `embed не удалён: ${JSON.stringify(value)}`);
    eq(value, `${before}\n\n${after}`, 'textarea после accept');
    await waitSaved(page);
    await page.waitForFunction(() => {
      const box = document.querySelector('#editor-blocks');
      return !!box && (box.hidden || !box.querySelector('.embed'));
    }, undefined, { timeout: T.action });
    eq(await page.locator('#editor-blocks .embed[data-embed]').count(), 0, 'превью после accept');
    eq(await page.locator('#editor-blocks .embed-remove').count(), 0, '× после accept');
    assert(await page.locator('#title').isVisible() && await page.locator('#editor-blocks').isVisible() && await page.locator('.reader').count() === 0, 'редактор сменился');
    const db = await idbInspect(page, ['attachments/photo.png']);
    assert(!db.blobs['attachments/photo.png'].ok, `Blob остался: ${JSON.stringify(db.blobs)}`);
    const saved = (db.snapshot?.notes || []).find((n) => n.title === title);
    assert(!!saved && !saved.body.includes('attachments/photo.png') && saved.body.includes(before) && saved.body.includes(after), `note.body после accept: ${JSON.stringify(saved)}`);
    return 'accept: .embed-блок удалён из #editor-blocks, textarea склеены в «до/после», Blob нет, редактор остаётся';
  })) return;

  await step('reload после удаления в редакторе: текст до/после на месте, embed и .embed-remove отсутствуют, #edit виден', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'H1 после reload');
    const readText = await text(page, '#app .reader');
    assert(readText.includes(before) && readText.includes(after), 'текст до/после пропал');
    assert(!readText.includes('photo.png'), 'embed остался в .reader');
    eq(await page.locator('.reader .embed').count(), 0, 'embed после reload');
    eq(await page.locator('.reader .embed-remove').count(), 0, '× после reload');
    assert(await page.locator('#edit').isVisible(), '#edit после reload');
    return 'reload: текст сохранён, embed/× нет, #edit на месте';
  });
}

async function sharedAttachment({ page }) {
  const a = 'SharedA-' + RUN;
  const b = 'SharedB-' + RUN;
  const path = 'attachments/shared.png';
  const bodyA = `# ${a}\n\nОбщая фотография.`;
  const bodyB = `# ${b}\n\nВторая заметка со ссылкой.\n\n![[attachments/shared.png]]\n\nКонец.`;
  if (!await step('подготовка: A с shared.png (blob + embed), B со ссылкой ![[attachments/shared.png]] и своим превью', async () => {
    await go(page);
    await createViaUI(page, a, bodyA);
    await toReading(page);
    await openNewChips(page);
    await page.locator('#new-photo').click();
    await page.setInputFiles('#new-input', { name: 'shared.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('#title').waitFor({ state: 'visible' });
    await page.waitForFunction((p) => {
      const el = document.querySelector(`#editor-blocks .embed[data-embed="${p}"]`);
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, path, { timeout: T.nav });
    await saveToReading(page);
    await page.waitForFunction((p) => {
      const el = document.querySelector(`.reader .embed[data-embed="${p}"]`);
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, path, { timeout: T.nav });
    await createViaUI(page, b, bodyB);
    await toReading(page);
    await page.waitForFunction((p) => {
      const el = document.querySelector(`.reader .embed[data-embed="${p}"]`);
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, path, { timeout: T.nav });
    const db = await idbInspect(page, [path]);
    assert(db.blobs[path]?.ok && db.blobs[path].type === 'image/png' && db.blobs[path].sha256 === PNG_SHA, `shared Blob в IDB: ${JSON.stringify(db.blobs)}`);
    return `${a} (создала Blob) + ${b} (ссылается на ${path}); обе читают img`;
  })) return;

  if (!await step('удалить из A: A без embed, но Blob остаётся (B ещё ссылается); «Изображения» показывают только B', async () => {
    await openDrawer(page);
    await page.locator('#drawer-list .note', { hasText: a }).click();
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await page.waitForFunction((t) => document.querySelector('.reader h1')?.textContent?.trim() === t, a, { timeout: T.action });
    await page.waitForFunction((p) => {
      const el = document.querySelector(`.reader .embed[data-embed="${p}"]`);
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, path, { timeout: T.nav });
    const info = await dialogAction(page, () => page.locator(`.reader .embed-remove[data-embed="${path}"]`).click(), { accept: true });
    eq(info.message, 'Удалить вложение «shared.png»?', 'confirm A');
    await page.locator(`.reader .embed[data-embed="${path}"]`).waitFor({ state: 'detached' });
    assert((await text(page, '#app .reader')).includes('Общая фотография.'), 'текст A пропал');
    let db = await idbInspect(page, [path]);
    assert(db.blobs[path]?.ok, `Blob удалён, хотя B ещё ссылается: ${JSON.stringify(db.blobs)}`);
    await openDrawer(page);
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="images"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#drawer-list .note').length === 1, undefined, { timeout: T.action });
    eq((await page.locator('#drawer-list .note .note-title').innerText()).trim(), b, 'в Изображениях должна остаться только B');
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="notes"]').click();
    await page.locator('#drawer-list .note', { hasText: b }).click();
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await page.waitForFunction((t) => document.querySelector('.reader h1')?.textContent?.trim() === t, b, { timeout: T.action });
    return `A очищена; Blob жив (${db.blobs[path].size} Б); «Изображения» показывают только ${b}`;
  })) return;

  await step('удалить из B (последняя ссылка): Blob исчезает из attachments; «Изображения» пусты; reload сохраняет очистку', async () => {
    await page.waitForFunction((p) => {
      const el = document.querySelector(`.reader .embed[data-embed="${p}"]`);
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, path, { timeout: T.nav });
    const info = await dialogAction(page, () => page.locator(`.reader .embed-remove[data-embed="${path}"]`).click(), { accept: true });
    eq(info.message, 'Удалить вложение «shared.png»?', 'confirm B');
    await page.locator(`.reader .embed[data-embed="${path}"]`).waitFor({ state: 'detached' });
    assert((await text(page, '#app .reader')).includes('Вторая заметка со ссылкой'), 'текст B пропал');
    let db = await idbInspect(page, [path]);
    assert(!db.blobs[path].ok, `Blob остался после последней ссылки: ${JSON.stringify(db.blobs)}`);
    await openDrawer(page);
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="images"]').click();
    await page.locator('#drawer-list .drawer-empty').waitFor({ state: 'visible' });
    eq(await page.locator('#drawer-list .note').count(), 0, 'заметки в Изображениях после удаления');
    await page.locator('#kind-toggle').click();
    await page.locator('#kind-menu').waitFor({ state: 'visible' });
    await page.locator('.kind[data-kind="notes"]').click();
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), b, 'активная B после reload');
    assert((await text(page, '#app .reader')).includes('Вторая заметка со ссылкой'), 'текст B после reload');
    eq(await page.locator('.reader .embed').count(), 0, 'embed после reload');
    return 'B очищена → Blob удалён; «Изображения» пусты; reload: текст B без embed';
  });
}

/* ───────────────────────── v0.6.1: регрессия S3 (title при attach/remove из чтения) ───────────────────────── */

async function titleReadingRegression({ page }) {
  const title = 'Мой заголовок';
  const body = 'Текст без H1.';
  const path = 'attachments/photo.png';
  const embed = `.reader .embed[data-embed="${path}"]`;
  const remove = `.reader .embed-remove[data-embed="${path}"]`;
  if (!await step('S3-регрессия: «Мой заголовок» + body без H1 → #new-photo из чтения: редактор сохраняет title, #body plain и фокус в конце; ✓→чтение: h1/drawer «Мой заголовок», img/blob на месте', async () => {
    await go(page);
    await createViaUI(page, title, body);
    await toReading(page);
    eq(await text(page, '#app .reader h1'), title, 'h1 до вложения');
    await openNewChips(page);
    await page.locator('#new-photo').click();
    await page.setInputFiles('#new-input', { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('#title').waitFor({ state: 'visible' });
    eq(await page.locator('#title').inputValue(), title, '#title после вложения из чтения');
    eq(await editorText(page), body, '#body plain после вложения из чтения');
    const focus = await focusInfo(page);
    eq(focus.id, 'body', 'фокус #body'); eq(focus.end, focus.len, 'курсор в конце #body');
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    let db = await idbInspect(page, [path]);
    assert(db.blobs[path]?.ok && db.blobs[path].type === 'image/png' && db.blobs[path].size === PNG.length, `Blob после вложения: ${JSON.stringify(db.blobs)}`);
    const saved = (db.snapshot?.notes || []).find((n) => n.path !== 'Добро пожаловать.md');
    assert(!!saved && saved.title === title && saved.body.includes('![[attachments/photo.png]]') && saved.body.includes(body), `title/body в IndexedDB после вложения: ${JSON.stringify(saved)}`);
    await saveToReading(page);
    await page.locator(embed).waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('.reader .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    eq(await text(page, '#app .reader h1'), title, 'h1 после вложения и ✓');
    assert((await text(page, '#app .reader')).includes(body), 'body пропал после вложения');
    await openDrawer(page);
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), title, 'title в drawer после вложения');
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    return 'attach из чтения → редактор (#title «Мой заголовок», #body plain, фокус в конце); ✓→чтение: h1/drawer «Мой заголовок», img blob:, title в IDB и Blob 249 Б';
  })) return;

  if (!await step('S3-регрессия: .embed-remove в чтении → .reader h1 и drawer сохраняют «Мой заголовок»; body сохранён, embed/Blob удалены', async () => {
    const info = await dialogAction(page, () => page.locator(remove).click(), { accept: true });
    eq(info.type, 'confirm', 'тип confirm');
    eq(info.message, 'Удалить вложение «photo.png»?', 'confirm удаления');
    await page.locator(embed).waitFor({ state: 'detached' });
    eq(await text(page, '#app .reader h1'), title, 'h1 после удаления из чтения');
    const readText = await text(page, '#app .reader');
    assert(readText.includes(body), 'body пропал после удаления embed');
    assert(!readText.includes('attachments/photo.png'), 'путь embed остался в .reader');
    const db = await idbInspect(page, [path]);
    assert(!db.blobs[path].ok, `Blob не удалён: ${JSON.stringify(db.blobs)}`);
    assert((db.snapshot?.notes || []).some((n) => n.title === title), 'title в IndexedDB после удаления потерян');
    await openDrawer(page);
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), title, 'title в drawer после удаления');
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    return 'remove из чтения: .reader h1 и drawer = «Мой заголовок»; body сохранён, embed/Blob удалены';
  })) return;

  await step('S3-регрессия: reload — title «Мой заголовок» и body без H1 сохранены, embed/× отсутствуют', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), title, 'h1 после reload');
    assert((await text(page, '#app .reader')).includes(body), 'body после reload');
    eq(await page.locator('.reader .embed').count(), 0, 'embed после reload');
    eq(await page.locator('.reader .embed-remove').count(), 0, '× после reload');
    await openDrawer(page);
    eq((await page.locator('#drawer-list .note.on .note-title').innerText()).trim(), title, 'title в drawer после reload');
    return 'reload: «Мой заголовок» и body без H1 на месте; embed/× нет';
  });
}

/* ───────────────────────── v0.7: живые заметки ───────────────────────── */

async function liveNewNote({ page }) {
  const title = 'Live-' + RUN;
  const body = 'Текст живой заметки.';
  if (!await step('новая заметка пустая: title «Новая заметка», #body === "", #title в фокусе и выделен целиком; body в IndexedDB пуст', async () => {
    await go(page);
    await openNewChips(page);
    await page.locator('#new-note').click();
    await waitNewEditor(page);
    eq(await page.locator('#title').inputValue(), 'Новая заметка', 'title новой заметки');
    eq(await editorText(page), '', '#body новой заметки должен быть пустым');
    const sel = await page.evaluate(() => {
      const t = document.querySelector('#title'); return { active: document.activeElement?.id, start: t.selectionStart, end: t.selectionEnd, len: t.value.length };
    });
    eq(sel.active, 'title', 'фокус новой заметки'); eq(sel.start, 0, 'selectionStart'); eq(sel.end, sel.len, 'выделен весь title');
    const db = await idbInspect(page);
    const fresh = (db.snapshot?.notes || []).find((n) => n.path !== 'Добро пожаловать.md');
    assert(!!fresh && fresh.title === 'Новая заметка' && fresh.body === '', `новая заметка в IndexedDB: ${JSON.stringify(fresh)}`);
    return `title «Новая заметка» выделен целиком (0…${sel.len}); #body пуст; activeElement=title; note.body === ""`;
  })) return;

  if (!await step('первый набранный текст заменяет выделение в #title; .note-title/.note-sub пустой заметки = «Пустая заметка · дата»', async () => {
    await page.locator('#title').pressSequentially(title, { delay: 10, timeout: T.action });
    eq(await page.locator('#title').inputValue(), title, 'первый ввод должен заменить выделенный title');
    await waitSaved(page);
    await openDrawer(page);
    eq(await noteTitle(page), title, '.note-title пустой заметки');
    const sub = (await page.locator('#drawer-list .note.on .note-sub').innerText()).trim();
    assert(/^Пустая заметка · \d{2}\.\d{2}, \d{2}:\d{2}$/.test(sub), `.note-sub пустой заметки: ${sub}`);
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    return `ввод «${title}» заменил выделение; .note-sub «${sub}»`;
  })) return;

  await step('#body plain + автосохранение; .note-sub — сниппет; #save «Готово» → чтение; #edit существующей заметки не автофокусит #title', async () => {
    await fillEditor(page, body);
    await waitSaved(page);
    eq(await editorText(page), body, '#body plain');
    await openDrawer(page);
    eq(await noteTitle(page), title, '.note-title после ввода');
    const sub = (await page.locator('#drawer-list .note.on .note-sub').innerText()).trim();
    assert(sub.includes(body) && !sub.startsWith('Пустая заметка'), `.note-sub со сниппетом: ${sub}`);
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    eq(await page.locator('#save').getAttribute('aria-label'), 'Готово', 'aria-label #save');
    await saveToReading(page);
    eq(await text(page, '#app .reader h1'), title, 'H1 после ✓');
    assert((await text(page, '#app .reader')).includes(body), 'текст после ✓');
    await page.locator('#edit').click();
    await page.locator('#title').waitFor({ state: 'visible' });
    const active = await page.evaluate(() => document.activeElement?.id || '');
    assert(active !== 'title', '#edit существующей заметки не должен автофокусить #title');
    return `.note-sub «${sub}»; ✓ «Готово» → чтение; #edit → редактор без автофокуса #title (active=${active || 'body'})`;
  });
}

async function scrollRemoveRead({ page }) {
  const title = 'Scroll-' + RUN;
  const path = 'attachments/photo.png';
  const long = Array.from({ length: 36 }, (_, i) => `Строка для длинной заметки ${i + 1}.`).join('\n\n');
  const body = `# ${title}\n\n${long}`;
  if (!await step('подготовка: длинная заметка Scroll; #attach photo.png в редакторе → preview; ✓→чтение с img blob: и высокой страницей', async () => {
    await go(page);
    await createViaUI(page, title, '');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: T.action }), page.locator('#attach').click()]);
    await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    await fillEditor(page, body);
    await waitSaved(page);
    eq(await editorText(page), body, '#body в редакторе без токена');
    await saveToReading(page);
    await page.waitForFunction(() => {
      const el = document.querySelector('.reader .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    const dims = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, vh: innerHeight }));
    assert(dims.h > dims.vh * 1.8, `страница слишком короткая для scroll-теста: ${JSON.stringify(dims)}`);
    return `длинная заметка ${dims.h}px > ${Math.round(dims.vh * 1.8)}px; img blob: в чтении`;
  })) return;

  await step('.embed-remove в чтении: accept → scrollY не прыгает на 0 (сохраняется или клампится к max), Blob удалён, чтение остаётся', async () => {
    const btn = page.locator('.reader .embed-remove[data-embed="attachments/photo.png"]');
    await btn.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => ({ y: window.scrollY, max: document.documentElement.scrollHeight - innerHeight }));
    assert(before.y > 100, `не доскроллили до embed: ${JSON.stringify(before)}`);
    const info = await dialogAction(page, () => btn.click(), { accept: true });
    eq(info.message, 'Удалить вложение «photo.png»?', 'confirm удаления');
    await page.locator('.reader .embed[data-embed="attachments/photo.png"]').waitFor({ state: 'detached' });
    await page.waitForFunction((prev) => {
      const max = document.documentElement.scrollHeight - innerHeight;
      return Math.abs(window.scrollY - Math.min(prev, max)) <= 2;
    }, before.y, { timeout: T.action });
    const after = await page.evaluate(() => ({ y: window.scrollY, max: document.documentElement.scrollHeight - innerHeight, reader: !!document.querySelector('.reader') }));
    assert(after.reader, '.reader пропал после удаления');
    assert(after.y > 0, `scrollY прыгнул наверх: ${JSON.stringify(after)}`);
    assert(Math.abs(after.y - Math.min(before.y, after.max)) <= 2, `scrollY=${after.y}, ждали min(before=${before.y}, max=${after.max})`);
    const db = await idbInspect(page, [path]);
    assert(!db.blobs[path].ok, 'Blob не удалён после accept');
    return `scrollY: ${before.y} → ${after.y} (max ${after.max}); не 0, сохранён/клампится; Blob удалён; .reader остался`;
  });
}

/* ───────────────────────── v0.7.1: #ask, авто-высота, верхний снап скролла, reveal в drawer ───────────────────────── */

async function askModalFlow({ page }) {
  const folder = 'AskFolder-' + RUN;
  const moveTitle = 'AskMove-' + RUN;
  if (!await step('confirm: #ask — .ask-card, role=dialog, aria-modal, #ask-text «Удалить заметку?», #ask-cancel «Отмена», #ask-ok «Удалить».danger; отмена кнопкой оставляет заметку', async () => {
    await go(page);
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    await page.locator('#delete').click();
    await page.locator('#ask').waitFor({ state: 'visible' });
    const m = await page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      return { role: q('#ask')?.getAttribute('role'), aria: q('#ask')?.getAttribute('aria-modal'), card: !!q('.ask-card'), text: q('#ask-text')?.textContent, input: !!q('#ask-input'), cancel: q('#ask-cancel')?.textContent?.trim(), ok: q('#ask-ok')?.textContent?.trim(), danger: q('#ask-ok')?.classList.contains('danger') };
    });
    eq(m.role, 'dialog', 'role #ask'); eq(m.aria, 'true', 'aria-modal'); assert(m.card, '.ask-card не найден');
    eq(m.text, 'Удалить заметку?', '#ask-text'); eq(m.input, false, '#ask-input в confirm'); eq(m.cancel, 'Отмена', '#ask-cancel'); eq(m.ok, 'Удалить', '#ask-ok'); assert(m.danger, '#ask-ok не .danger');
    await page.locator('#ask-cancel').click();
    await page.locator('#ask').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.locator('#more-menu').waitFor({ state: 'hidden' });
    assert(await page.locator('.reader').isVisible(), '.reader пропал после отмены');
    eq(await text(page, '.reader h1'), 'Добро пожаловать', 'заметка после отмены');
    return 'свой confirm: .ask-card, role=dialog, aria-modal, text/cancel/ok/danger; #ask-cancel → заметка цела';
  })) return;

  if (!await step('confirm отменяется Escape, кликом по фону #ask и Enter на #ask-cancel; каждый раз возвращает false и не удаляет', async () => {
    for (const kind of ['Escape', 'background', 'EnterOnCancel']) {
      await page.locator('#more').click();
      await page.locator('#more-menu').waitFor({ state: 'visible' });
      await page.locator('#delete').click();
      await page.locator('#ask').waitFor({ state: 'visible' });
      if (kind === 'Escape') await page.keyboard.press('Escape');
      else if (kind === 'background') await page.locator('#ask').click({ position: { x: 6, y: 6 } });
      else { await page.locator('#ask-cancel').focus(); await page.keyboard.press('Enter'); }
      await page.locator('#ask').waitFor({ state: 'detached' });
      await page.keyboard.press('Escape');
      await page.locator('#more-menu').waitFor({ state: 'hidden' });
      eq(await text(page, '.reader h1'), 'Добро пожаловать', `заметка после отмены (${kind})`);
    }
    return 'Escape / фон #ask / Enter на #ask-cancel → false, заметка на месте';
  })) return;

  if (!await step('prompt новой папки: #ask-input с «Новая папка» в фокусе и выделен; ОК «Создать папку».primary; Escape отменяет, ввод+Enter создаёт', async () => {
    await openDrawer(page);
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    await page.locator('#new-root-folder').click();
    await page.locator('#ask').waitFor({ state: 'visible' });
    const p = await page.evaluate(() => {
      const i = document.querySelector('#ask-input'); const ok = document.querySelector('#ask-ok');
      return { val: i?.value, active: document.activeElement?.id, start: i?.selectionStart, end: i?.selectionEnd, text: document.querySelector('#ask-text')?.textContent, ok: ok?.textContent?.trim(), primary: ok?.classList.contains('primary'), danger: ok?.classList.contains('danger') };
    });
    eq(p.text, 'Имя новой папки', '#ask-text prompt'); eq(p.val, 'Новая папка', 'defaultValue'); eq(p.active, 'ask-input', 'фокус prompt'); eq(p.start, 0, 'selectionStart'); eq(p.end, 'Новая папка'.length, 'выделен defaultValue');
    eq(p.ok, 'Создать папку', 'кнопка OK'); assert(p.primary && !p.danger, '«Создать папку» не .primary');
    await page.keyboard.press('Escape');
    await page.locator('#ask').waitFor({ state: 'detached' });
    eq(await page.locator(`.folder-row[data-folder="${folder}"]`).count(), 0, 'папка создана после Escape');
    await page.locator('#drawer-more').click();
    await page.locator('#drawer-menu').waitFor({ state: 'visible' });
    await page.locator('#new-root-folder').click();
    await page.locator('#ask').waitFor({ state: 'visible' });
    await page.locator('#ask-input').fill(folder);
    await page.keyboard.press('Enter');
    await page.locator('#ask').waitFor({ state: 'detached' });
    await page.locator(`.folder-row[data-folder="${folder}"]`).waitFor({ state: 'visible' });
    return `prompt: default «${p.val}» выделен целиком, кнопка «${p.ok}» primary; Escape → null; «${folder}» + Enter → папка создана`;
  })) return;

  await step('move-note: .ask-list + .ask-radio вместо #ask-input; выбрана текущая папка, «Корень» data-value="" → перенос в корень', async () => {
    await page.locator(`.row-more[data-folder="${folder}"]`).click();
    await page.locator('#folder-menu').waitFor({ state: 'visible' });
    await page.locator('#folder-new-note').click();
    await waitNewEditor(page);
    await page.locator('#title').fill(moveTitle);
    await fillEditor(page, 'Текст для переноса в корень.');
    await waitSaved(page);
    await saveToReading(page);
    await openDrawer(page);
    eq(await noteTitle(page), moveTitle, 'новая заметка в папке активна');
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    await page.locator('#move-note').click();
    await page.locator('#ask').waitFor({ state: 'visible' });
    const p = await page.evaluate(() => ({
      text: document.querySelector('#ask-text')?.textContent,
      input: !!document.querySelector('#ask-input'),
      list: !!document.querySelector('.ask-list'),
      ok: document.querySelector('#ask-ok')?.textContent?.trim(),
      radios: [...document.querySelectorAll('#ask .ask-radio')].map((r) => ({ value: r.dataset.value, label: (r.textContent || '').trim(), checked: r.classList.contains('on'), aria: r.getAttribute('aria-checked') })),
    }));
    eq(p.text, 'Куда переместить?', '#ask-text move'); eq(p.input, false, '#ask-input не должно быть'); assert(p.list, '.ask-list не найден'); eq(p.ok, 'Переместить', '#ask-ok');
    const cur = p.radios.find((r) => r.value === folder); const root = p.radios.find((r) => r.value === '');
    assert(!!cur && cur.checked && cur.aria === 'true', `текущая папка не выбрана: ${JSON.stringify(p.radios)}`);
    assert(!!root && root.label === 'Корень' && !root.checked, `radio Корня: ${JSON.stringify(root)}`);
    await page.locator('#ask .ask-radio[data-value=""]').click();
    eq(await page.locator('#ask .ask-radio[data-value=""]').getAttribute('aria-checked'), 'true', 'radio Корень выбран');
    await page.keyboard.press('Enter');
    await page.locator('#ask').waitFor({ state: 'detached' });
    await page.waitForFunction((t) => document.querySelector('.reader h1')?.textContent?.trim() === t, moveTitle, { timeout: T.action });
    await openDrawer(page);
    const rootNote = page.locator('#drawer-list .note[data-path="Новая заметка.md"]');
    await rootNote.waitFor({ state: 'visible' });
    eq((await rootNote.locator('.note-title').innerText()).trim(), moveTitle, 'title в корне');
    eq(await page.locator('#drawer-list .note.on').getAttribute('data-path'), 'Новая заметка.md', 'активная после переноса в корень');
    eq(await page.locator(`#drawer-list .note[data-path="${folder}/Новая заметка.md"]`).count(), 0, 'старый путь остался');
    assert(await page.locator(`.folder-row[data-folder="${folder}"]`).isVisible(), 'папка пропала после переноса');
    return `.ask-list: ${p.radios.map((r) => `${r.value || '∅'}=${r.label}${r.checked ? '*' : ''}`).join(', ')}; выбор Корня + Enter → Новая заметка.md в корне, title «${moveTitle}»; папка осталась`;
  });
}

async function autoGrowTopScroll({ page }) {
  const title = 'AutoGrow-' + RUN;
  const oneLine = 'Однострочный текст.';
  const paragraphs = Array.from({ length: 14 }, (_, i) => `Строка авто-высоты ${i + 1}.`).join('\n\n');
  if (!await step('новая заметка: #body rows=1, overflow hidden, авто-высота пусто ~84px → одна строка ~28px → длинный текст растёт; внутреннего скролла нет', async () => {
    await go(page);
    await openNewChips(page);
    await page.locator('#new-note').click();
    await waitNewEditor(page);
    const measure = () => page.evaluate(() => { const b = document.querySelector('#editor-blocks textarea.edit-text'); const cs = getComputedStyle(b); return { h: b.getBoundingClientRect().height, sh: b.scrollHeight, ch: b.clientHeight, overflow: cs.overflowY, rows: b.getAttribute('rows') }; });
    const empty = await measure();
    eq(empty.rows, '1', 'rows'); eq(empty.overflow, 'hidden', 'overflow-y');
    assert(empty.h >= 76 && empty.h <= 100, `высота пустого #body: ${empty.h}px`); assert(empty.sh <= empty.ch + 1, `внутренний скролл пустого: ${empty.sh}/${empty.ch}`);
    await page.locator('#title').fill(title);
    await fillEditor(page, oneLine);
    const one = await measure();
    assert(one.h >= 24 && one.h <= 36, `высота однострочного #body: ${one.h}px`); assert(one.sh <= one.ch + 1, `внутренний скролл строки: ${one.sh}/${one.ch}`);
    await fillEditor(page, paragraphs);
    const long = await measure();
    assert(long.h > 300, `длинный #body не вырос: ${long.h}px`); assert(long.sh <= long.ch + 1, `внутренний скролл длинного: ${long.sh}/${long.ch}`);
    await waitSaved(page);
    return `rows=1, overflow=${long.overflow}; height ${empty.h.toFixed(0)} → ${one.h.toFixed(0)} → ${long.h.toFixed(0)}px; scrollHeight≤clientHeight`;
  })) return;

  if (!await step('#attach photo.png в редакторе: карточка превью сразу под текстом (gap <40px), #body без внутреннего скролла, фокус/курсор в конце; ✓→чтение', async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: T.action }), page.locator('#attach').click()]);
    await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForFunction(() => {
      const el = document.querySelector('#editor-blocks .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.complete && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    await page.waitForFunction(() => {
      const e = document.querySelector('#editor-blocks > .embed[data-embed="attachments/photo.png"]'); const b = e?.previousElementSibling;
      return !!b && b.matches('textarea.edit-text') && e.getBoundingClientRect().top - b.getBoundingClientRect().bottom < 40;
    }, undefined, { timeout: T.nav });
    const g = await page.evaluate(() => {
      const e = document.querySelector('#editor-blocks > .embed[data-embed="attachments/photo.png"]'); const b = e?.previousElementSibling;
      const br = b.getBoundingClientRect(); const er = e.getBoundingClientRect(); const a = document.activeElement; const ok = !!a && !!a.matches && a.matches('#editor-blocks textarea.edit-text');
      return { gap: er.top - br.bottom, sh: b.scrollHeight, ch: b.clientHeight, h: br.height, id: ok ? 'body' : (a?.id || ''), end: ok ? a.selectionEnd : -1, len: ok ? a.value.length : -1 };
    });
    assert(g.gap >= 0 && g.gap < 40, `gap textarea→embed: ${g.gap}px`); assert(g.sh <= g.ch + 1, `внутренний скролл после attach: ${g.sh}/${g.ch}`);
    eq(g.id, 'body', 'фокус #body после attach'); eq(g.end, g.len, 'курсор в конце #body');
    await saveToReading(page);
    await page.waitForFunction(() => {
      const el = document.querySelector('.reader .embed[data-embed="attachments/photo.png"]');
      const img = el?.querySelector('.embed-body img.embed-media');
      return el?.dataset.hydrated === '1' && !!img && img.src.startsWith('blob:') && img.naturalWidth > 0;
    }, undefined, { timeout: T.nav });
    return `gap=${g.gap.toFixed(0)}px (<40), #body ${g.h.toFixed(0)}px без внутреннего скролла; фокус/курсор в конце; ✓→чтение`;
  })) return;

  await step('.embed-remove последнего вложения в чтении: при 0<scrollY<120 после удаления scrollY=0, шапка #edit видна; Blob удалён', async () => {
    const btn = page.locator('.reader .embed-remove[data-embed="attachments/photo.png"]');
    await page.evaluate(() => window.scrollTo(0, 60));
    await page.waitForFunction(() => window.scrollY === 60, undefined, { timeout: T.action });
    const vis = await btn.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight }; });
    assert(vis.top >= 0 && vis.bottom <= vis.vh, `× не видна при scrollY=60: ${JSON.stringify(vis)}`);
    const info = await dialogAction(page, () => btn.click(), { accept: true });
    eq(info.message, 'Удалить вложение «photo.png»?', 'confirm'); eq(info.okText, 'Удалить', 'okText'); assert(info.danger, 'confirm удаления не danger');
    await page.waitForFunction(() => {
      const embed = document.querySelector('.reader .embed[data-embed="attachments/photo.png"]');
      const max = document.documentElement.scrollHeight - innerHeight;
      return !embed && max > 0 && window.scrollY === 0;
    }, undefined, { timeout: T.nav });
    const st = await page.evaluate(() => {
      const top = document.querySelector('.note-top').getBoundingClientRect();
      return { y: window.scrollY, max: document.documentElement.scrollHeight - innerHeight, top: top.top, bottom: top.bottom, vh: innerHeight, edit: !!document.querySelector('#edit'), reader: !!document.querySelector('.reader') };
    });
    eq(st.y, 0, 'scrollY после удаления последнего вложения');
    assert(st.max > 0 && st.max < 120, `max после удаления должен быть 0<max<120: ${st.max}`);
    assert(st.top >= 0 && st.bottom <= st.vh, `шапка не видна: ${JSON.stringify(st)}`);
    assert(st.edit && st.reader, '#edit/.reader пропали после удаления');
    const db = await idbInspect(page, ['attachments/photo.png']);
    assert(!db.blobs['attachments/photo.png'].ok, 'Blob не удалён');
    return `scrollY 60 → 0 при max=${st.max.toFixed(0)}px; .note-top [${st.top.toFixed(0)}…${st.bottom.toFixed(0)}] в viewport ${st.vh}; #edit виден; Blob удалён`;
  });
}

async function drawerRevealFlow({ page }) {
  const activeTitle = 'Note 12 Active';
  if (!await step('подготовка: 25 заметок в IndexedDB; активна 13-я по title «Note 12 Active», страница прокручена на 220px', async () => {
    await page.goto(base + '__blank', { waitUntil: 'load' });
    await page.evaluate(async () => {
      const now = Date.now();
      const notes = [];
      for (let i = 1; i <= 24; i++) {
        const n = String(i).padStart(2, '0');
        notes.push({ path: `n${n}.md`, title: `Note ${n}`, body: `# Note ${n}\n\nКороткая заметка ${n}.`, tags: [], attachments: [], createdAt: now - i * 1000, updatedAt: now - i * 1000 });
      }
      const long = Array.from({ length: 30 }, (_, i) => `Строка активной заметки ${i + 1}.`).join('\n\n');
      notes.push({ path: 'active.md', title: 'Note 12 Active', body: `# Note 12 Active\n\n${long}`, tags: [], attachments: [], createdAt: now, updatedAt: now });
      await new Promise((res, rej) => {
        const req = indexedDB.open('lava-own-core', 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('vault')) req.result.createObjectStore('vault'); };
        req.onerror = () => rej(req.error);
        req.onsuccess = () => {
          const db = req.result; const tx = db.transaction('vault', 'readwrite');
          tx.objectStore('vault').put({ version: 1, notes }, 'current');
          tx.oncomplete = () => { db.close(); res(); };
          tx.onerror = () => rej(tx.error);
        };
      });
    });
    await go(page);
    eq(await text(page, '#app .reader h1'), activeTitle, 'активная заметка');
    const dims = await page.evaluate(() => ({ max: document.documentElement.scrollHeight - innerHeight }));
    assert(dims.max > 220, `страница не прокручивается: ${JSON.stringify(dims)}`);
    await page.evaluate(() => window.scrollTo(0, 220));
    await page.waitForFunction(() => window.scrollY === 220, undefined, { timeout: T.action });
    return `25 заметок; активна «${activeTitle}»; window.scrollY=220, max=${Math.round(dims.max)}px`;
  })) return;

  await step('открытие drawer: .drawer-list прокручивается к активной .note.on (в центре видимой зоны), padding-bottom 28px, window.scrollY остаётся 220', async () => {
    await page.locator('#menu').evaluate((el) => el.click());
    await page.locator('#drawer').waitFor({ state: 'visible' });
    await page.waitForFunction((t) => document.querySelector('#drawer-list .note.on .note-title')?.textContent?.trim() === t, activeTitle, { timeout: T.action });
    await page.waitForFunction(() => {
      const l = document.querySelector('#drawer-list'); const a = l?.querySelector('.note.on'); if (!l || !a) return false;
      const lr = l.getBoundingClientRect(); const ar = a.getBoundingClientRect(); return ar.top >= lr.top - 1 && ar.bottom <= lr.bottom + 1;
    }, undefined, { timeout: T.action });
    const info = await page.evaluate(() => {
      const l = document.querySelector('#drawer-list'); const a = l.querySelector('.note.on'); const lr = l.getBoundingClientRect(); const ar = a.getBoundingClientRect();
      return { scrollTop: l.scrollTop, pad: getComputedStyle(l).paddingBottom, windowY: window.scrollY, listCenter: (lr.top + lr.bottom) / 2, activeCenter: (ar.top + ar.bottom) / 2, activeTitle: a.querySelector('.note-title')?.textContent?.trim(), visible: ar.top >= lr.top - 1 && ar.bottom <= lr.bottom + 1 };
    });
    eq(info.activeTitle, activeTitle, 'активная в drawer'); eq(info.pad, '28px', 'padding-bottom .drawer-list');
    assert(info.scrollTop > 0, `.drawer-list не прокручен: ${info.scrollTop}`); assert(info.visible, 'активная заметка не попала в видимую зону .drawer-list');
    assert(Math.abs(info.windowY - 220) <= 1, `window.scrollY изменился: ${info.windowY}`); assert(Math.abs(info.activeCenter - info.listCenter) <= 45, `активная не в центре: offset=${Math.round(info.activeCenter - info.listCenter)}px`);
    return `scrollTop=${Math.round(info.scrollTop)}, active center offset=${Math.round(info.activeCenter - info.listCenter)}px, padding-bottom=${info.pad}; window.scrollY=${info.windowY} (220 сохранён)`;
  });
}

const SCENARIOS = [
  { id: '01', title: 'Первая загрузка', viewport: MOBILE, fn: firstLoad },
  { id: '02', title: 'Создание, автосохранение, reload', viewport: MOBILE, fn: createReload },
  { id: '03', title: 'Ещё: режим, правка, удаление', viewport: MOBILE, fn: moreEditDelete },
  { id: '04', title: 'Drawer: список, категории, закрытие', viewport: MOBILE, fn: drawerFlow },
  { id: '05', title: 'Поиск: посимвольный ввод, clear, входы', viewport: MOBILE, fn: searchFlow },
  { id: '06', title: 'Markdown и wikilink', viewport: MOBILE, fn: markdownFlow },
  { id: '07', title: 'Service worker и офлайн', viewport: MOBILE, fn: offlineFlow },
  { id: '08', title: 'Desktop: чтение', viewport: DESKTOP, fn: desktopRead },
  { id: '09', title: 'Desktop: создание, «Ещё», поиск', viewport: DESKTOP, fn: desktopFlow },
  { id: '10', title: 'Дерево: папки, вложенность, создание, reload', viewport: MOBILE, fn: treeFlow },
  { id: '11', title: 'Корень: меню drawer, новые заметки и коллизии', viewport: MOBILE, fn: rootCreateFlow },
  { id: '12', title: 'Заметка: переименовать и переместить', viewport: MOBILE, fn: noteOps },
  { id: '13', title: 'Папка: переименовать и переместить', viewport: MOBILE, fn: folderOps },
  { id: '14', title: 'Удаление папок: пустая и непустая', viewport: MOBILE, fn: deleteFolders },
  { id: '15', title: 'Удаление папки с последней заметкой → пусто', viewport: MOBILE, fn: deleteFolderToEmpty },
  { id: '16', title: 'FAB «+»: плашки Заметка/Фото/Видео/Файл', viewport: MOBILE, fn: chipsFlow },
  { id: '17', title: 'Вложения: v1→v2, видео из чтения, reload, повтор, Видео', viewport: MOBILE, fn: attachmentsVideo },
  { id: '18', title: 'Вложения в редакторе: #attach фото, Файл, повтор, reload', viewport: MOBILE, fn: editorAttachments },
  { id: '19', title: '#edit, ввод текста, удаление embed в чтении', viewport: MOBILE, fn: editTypingRemoveRead },
  { id: '20', title: 'Удаление embed в редакторе: алиас, #body, превью, Blob', viewport: MOBILE, fn: editorRemoveEmbed },
  { id: '21', title: 'Общий Blob двух заметок: удаление до последней ссылки', viewport: MOBILE, fn: sharedAttachment },
  { id: '22', title: 'S3-регрессия: title «Мой заголовок» при attach/remove в чтении', viewport: MOBILE, fn: titleReadingRegression },
  { id: '23', title: 'Живая новая заметка: пустая, фокус/выделение, sub, ✓→чтение', viewport: MOBILE, fn: liveNewNote },
  { id: '24', title: 'Удаление embed в чтении сохраняет scrollY (не наверх)', viewport: MOBILE, fn: scrollRemoveRead },
  { id: '25', title: 'Свой #ask: confirm/prompt, отмены, Enter, пустое значение', viewport: MOBILE, fn: askModalFlow },
  { id: '26', title: 'Авто-высота #body, превью под текстом, верхний снап скролла после удаления', viewport: MOBILE, fn: autoGrowTopScroll },
  { id: '27', title: 'Drawer reveal активной заметки + padding-bottom 28px', viewport: MOBILE, fn: drawerRevealFlow },
];

async function runScenario(s) {
  const label = `${s.id} ${s.title}`;
  current = s;
  const started = performance.now();
  console.log(`\n${label} · ${s.viewport.width}×${s.viewport.height}`);
  let context = null;
  let page = null;
  const errors = { console: [], page: [] };
  try {
    const mobile = s.viewport.width < 600;
    context = await browser.newContext({ viewport: s.viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, locale: 'ru-RU' });
    page = await context.newPage();
    page.setDefaultTimeout(T.action);
    page.setDefaultNavigationTimeout(T.nav);
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const url = m.location().url;
      errors.console.push(url ? `${m.text()} [${url}]` : m.text());
    });
    page.on('pageerror', (e) => errors.page.push(e.message));
    await s.fn({ page, context });
  } catch (e) {
    push(false, 'исключение сценария', fmtErr(e));
  } finally {
    if (page) {
      await step('console errors=0 / pageerrors=0', async () => {
        const problems = [];
        if (errors.console.length) problems.push('console.error: ' + errors.console.join(' | '));
        if (errors.page.length) problems.push('pageerror: ' + errors.page.join(' | '));
        assert(problems.length === 0, problems.join(' ; '));
        return 'console=0, pageerror=0';
      });
    }
    const own = checks.filter((c) => c.scenario === label);
    const run = {
      id: s.id, title: s.title, viewport: `${s.viewport.width}×${s.viewport.height}`, ok: own.length > 0 && own.every((c) => c.ok),
      elapsedMs: Math.round(performance.now() - started), checks: own.length, passedChecks: own.filter((c) => c.ok).length,
    };
    if (!run.ok && page) {
      const file = join(SCREENS, `fail-${s.id}.png`);
      try {
        await page.screenshot({ path: file, timeout: T.nav });
        run.failureScreenshot = rel(file);
        console.log(`  FAIL снимок падения: ${run.failureScreenshot}`);
      } catch { /* сценарий уже упал — снимок не обязателен */ }
    }
    if (context) await context.close().catch(() => {});
    scenarioRuns.push(run);
  }
}

async function prepareOutput() {
  await mkdir(SCREENS, { recursive: true });
  for (const name of await readdir(SCREENS)) if (/\.png$/i.test(name)) await rm(join(SCREENS, name), { force: true });
  for (const name of await readdir(OUT)) if (/^fail-.*\.png$/i.test(name)) await rm(join(OUT, name), { force: true });
}

async function runAll() {
  await prepareOutput();
  assert(existsSync(join(DIST, 'index.html')), `нет сборки ${DIST} — сначала npm run own:build`);
  server = await startServer();
  base = `http://127.0.0.1:${server.address().port}/`;
  const { chromium } = await import(PW_URL);
  browser = await chromium.launch({ executablePath: CHROME, headless: true, timeout: T.nav });
  for (const s of SCENARIOS) {
    if (Date.now() >= deadline) {
      current = s;
      push(false, 'общий лимит времени', `бюджет ${T.budget / 1000} с исчерпан`);
      scenarioRuns.push({ id: s.id, title: s.title, viewport: `${s.viewport.width}×${s.viewport.height}`, ok: false, elapsedMs: 0, checks: 1, passedChecks: 0 });
      break;
    }
    await runScenario(s);
  }
}

function renderMarkdown(r) {
  const lines = [
    '# Lava Own v0.9 — e2e smoke', '',
    `- Запуск: ${r.startedAt}`, `- Длительность: ${(r.durationMs / 1000).toFixed(2)} с`,
    `- Сборка: ${r.dist}`, `- Итог: PASS ${r.counts.passed} / FAIL ${r.counts.failed}; сценариев PASS ${r.counts.scenariosPassed}/${r.counts.scenarios}`,
    `- Скриншоты: ${r.screenshots.join(', ') || '—'}`, '',
  ];
  for (const s of r.scenarios) {
    lines.push(`## ${s.id} · ${s.title} — ${s.ok ? 'PASS' : 'FAIL'} (${(s.elapsedMs / 1000).toFixed(2)} с)`, '');
    for (const c of r.checks.filter((c) => c.scenario === `${s.id} ${s.title}`)) {
      lines.push(`- ${c.ok ? 'PASS' : 'FAIL'} ${c.step}${c.ok ? (c.detail ? ` — ${c.detail}` : '') : ` — ${c.error}`}`);
    }
    if (s.failureScreenshot) lines.push(`- FAIL снимок падения: ${s.failureScreenshot}`);
    lines.push('');
  }
  return lines.join('\n');
}

let fatal = null;
let finished = false;
const watchdog = setTimeout(async () => {
  if (finished) return;
  console.error(`\nFAIL общий лимит ${T.budget / 1000} с превышен — аварийное завершение`);
  try { await Promise.race([browser ? browser.close().catch(() => {}) : Promise.resolve(), new Promise((r) => setTimeout(r, 1500))]); } catch { /* ignore */ }
  process.exit(1);
}, T.budget);

try { await runAll(); }
catch (e) { fatal = e; push(false, 'фатальная ошибка запуска', fmtErr(e)); console.error(`\nFATAL ${fmtErr(e)}`); }
finally {
  if (browser) await browser.close().catch(() => {});
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
  try {
    const durationMs = Math.round(performance.now() - t0);
    const passed = checks.filter((c) => c.ok).length;
    const failed = checks.length - passed;
    const report = {
      suite: 'Lava Own v0.9 e2e smoke', startedAt, durationMs, dist: DIST, base, browser: CHROME,
      counts: { scenarios: scenarioRuns.length, scenariosPassed: scenarioRuns.filter((s) => s.ok).length, checks: checks.length, passed, failed },
      screenshots: shots.map(rel), scenarios: scenarioRuns, checks,
    };
    await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    await writeFile(join(OUT, 'report.md'), renderMarkdown(report));
  } catch (e) { push(false, 'запись отчёта', fmtErr(e)); console.error(`\nFATAL отчёт: ${fmtErr(e)}`); }
  finished = true;
  clearTimeout(watchdog);
  const failed = checks.filter((c) => !c.ok).length;
  const passed = checks.length - failed;
  const scenariosPassed = scenarioRuns.filter((s) => s.ok).length;
  console.log('\n──────────────');
  for (const s of scenarioRuns) console.log(`${s.ok ? 'PASS' : 'FAIL'} ${s.id} ${s.title} — ${s.passedChecks}/${s.checks} проверок, ${(s.elapsedMs / 1000).toFixed(2)} с`);
  console.log(`ИТОГО: PASS ${passed} / FAIL ${failed} · сценариев PASS ${scenariosPassed}/${scenarioRuns.length} · ${((performance.now() - t0) / 1000).toFixed(2)} с`);
  console.log(`Отчёт: ${join(OUT, 'report.md')}`);
  if (shots.length) console.log(`Скриншоты: ${shots.map((f) => rel(f)).join(', ')}`);
}
process.exitCode = fatal || checks.some((c) => !c.ok) ? 1 : 0;
