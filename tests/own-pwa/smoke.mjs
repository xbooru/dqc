#!/usr/bin/env node
/**
 * Lava Own v0.3 — компактный e2e smoke (playwright-core + установленный Chrome).
 *
 * Запуск из корня репозитория:
 *   node tests/own-pwa/smoke.mjs [--out <dir>]
 *
 * По умолчанию сам поднимает статический сервер для own-pwa-dist на 127.0.0.1:0
 * (случайный свободный порт), гоняет 9 изолированных сценариев (7 мобильных
 * 390×844 и 2 desktop 1440×900) и пишет report.md / report.json / screens/*.png
 * в tests/own-pwa. --out <dir> меняет каталог артефактов (внутри него — screens/).
 * Перед прогоном старые PNG в screens/ и fail-*.png очищаются; exit code 1, если
 * упал хотя бы один шаг. Сначала пересоберите: npm run own:build.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const HELP = 'Lava Own v0.3 e2e smoke\n\n  node tests/own-pwa/smoke.mjs [--out <dir>]\n\n  --out <dir>  каталог отчётов и screens/ (по умолчанию tests/own-pwa)\n  -h, --help   эта справка\n\n  env: OWN_DIST, OWN_CHROME, OWN_PLAYWRIGHT (необязательно)\n';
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
async function createViaUI(page, title, body) {
  await page.locator('#new').click();
  // createNote() асинхронно сохраняет старый редактор и создаёт заметку:
  // дожидаемся именно нового пустого редактора, а не ещё видимого старого.
  await page.waitForFunction(() => {
    const t = document.querySelector('#title');
    const s = document.querySelector('#status');
    return !!t && t.value === 'Новая заметка' && !!s && !s.classList.contains('ok');
  }, undefined, { timeout: T.action });
  await page.locator('#title').waitFor({ state: 'visible' });
  await page.locator('#title').fill(title);
  await page.locator('#body').fill(body);
  await page.locator('#save').click();
  await waitSaved(page);
}
async function withConfirm(page, accept) {
  let resolveInfo, rejectInfo;
  const got = new Promise((res, rej) => { resolveInfo = res; rejectInfo = rej; });
  const handler = async (dialog) => {
    try {
      const info = { type: dialog.type(), message: dialog.message() };
      if (accept) await dialog.accept(); else await dialog.dismiss();
      resolveInfo(info);
    } catch (e) { rejectInfo(e); }
  };
  page.once('dialog', handler);
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`confirm не появился за ${T.confirm} мс`)), T.confirm); });
  try {
    await page.locator('#delete').click();
    return await Promise.race([got, timeout]);
  } finally { clearTimeout(timer); page.off('dialog', handler); }
}

/* ───────────────────────── сценарии ───────────────────────── */

async function firstLoad({ page }) {
  const from = requests.length;
  if (!await step('старт сразу в чтении: #app .reader, без #body, заголовок и текст welcome', async () => {
    await go(page);
    eq(await page.locator('#body').count(), 0, '#body в режиме чтения');
    const h1 = await text(page, '#app .reader h1');
    eq(h1, 'Добро пожаловать', 'заголовок чтения');
    assert((await text(page, '#app .reader')).includes('Это ваше хранилище Lava'), 'текст welcome не найден');
    return `h1="${h1}"`;
  })) return;

  await step('компоновка v0.3: сверху #menu/#more, снизу .dock, счётчик «1» не кнопка, фиолетовый #new', async () => {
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
    eq(v.top.join(','), 'menu,more', 'кнопки шапки в чтении');
    assert(!v.save, '#save не должно быть в чтении');
    eq(v.tabTag, 'SPAN', 'тег счётчика'); assert(!v.tabInButton, 'счётчик является кнопкой'); eq(v.tabText, '1', 'счётчик вкладок');
    eq(v.dockSearch, 'BUTTON', '#search-open в .dock');
    eq(v.newBg, 'rgb(152, 115, 247)', 'фон #new');
    assert(v.menuTop < 100, `#menu не сверху (top=${v.menuTop})`);
    assert(v.dockTop > v.height - 160 && v.newTop > v.height - 160, 'dock/FAB не снизу');
    return 'menu,more / dock + SPAN 1 / #new rgb(152,115,247)';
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
  if (!await step('#new → редактор: #title, #body, #status, #save; в шапке #menu/#save/#more', async () => {
    await go(page);
    await page.locator('#new').click();
    await page.locator('#title').waitFor({ state: 'visible' });
    for (const sel of ['#title', '#body', '#status', '#save', '#menu', '#more']) assert(await page.locator(sel).isVisible(), `${sel} не виден`);
    const top = await page.evaluate(() => [...document.querySelectorAll('#app > .note-top > button')].map((b) => b.id));
    eq(top.join(','), 'menu,save,more', 'кнопки шапки редактора');
    eq(await page.locator('.reader').count(), 0, '.reader в редакторе');
    return 'title/body/status/save, шапка menu,save,more';
  })) return;

  if (!await step(`ввод уникальных title/body (${word}) → статус «Сохранено» (IndexedDB)`, async () => {
    await page.locator('#title').fill(word);
    await page.locator('#body').fill(body);
    await waitSaved(page);
    const status = await text(page, '#status');
    eq(await page.locator('#title').inputValue(), word, 'значение #title');
    eq(await page.locator('#body').inputValue(), body, 'значение #body');
    return `«${status}» · ${word}`;
  })) return;

  await step('скриншот editor.png', () => shot(page, 'editor'));

  await step('online reload → снова чтение; заголовок и текст из IndexedDB на месте', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await page.locator('#body').count(), 0, '#body после reload');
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

  if (!await step('#more → #more-menu: 3 .menu-row; #mode «Редактировать»; #delete.danger', async () => {
    await page.locator('#more').click();
    await page.locator('#more-menu').waitFor({ state: 'visible' });
    eq(await page.locator('#more-menu .menu-row').count(), 3, '.menu-row');
    eq(await page.locator('#mode').getAttribute('aria-label'), 'Редактировать', 'aria-label #mode в чтении');
    assert(await page.locator('#more-scrim').isVisible(), '#more-scrim не виден');
    eq(await page.locator('#delete').getAttribute('role'), 'menuitem', 'role #delete');
    assert(await page.locator('#delete').evaluate((el) => el.classList.contains('danger')), '#delete без класса danger');
    return 'Редактировать · Найти · Удалить файл (.danger)';
  })) return;

  await step('скриншот more.png', () => shot(page, 'more'));

  if (!await step('#more → #mode открывает редактор; там #mode = «Чтение»; Escape закрывает меню', async () => {
    await page.locator('#mode').click();
    await page.locator('#title').waitFor({ state: 'visible' });
    eq(await page.locator('#more-menu').count(), 0, '#more-menu после #mode');
    eq(await page.locator('#body').inputValue(), bodyB, 'body B в редакторе');
    await page.locator('#more').click();
    await page.locator('#mode').waitFor({ state: 'visible' });
    eq(await page.locator('#mode').getAttribute('aria-label'), 'Чтение', 'aria-label #mode в редакторе');
    await page.keyboard.press('Escape');
    await page.locator('#more-menu').waitFor({ state: 'hidden' });
    return 'редактор B открыт; label «Чтение»; Escape закрывает «Ещё»';
  })) return;

  if (!await step('правка текста → #more → #mode (сохраняет) → чтение с обновлённым текстом', async () => {
    await page.locator('#body').fill(bodyB2);
    const pending = await text(page, '#status');
    await page.locator('#more').click();
    await page.locator('#mode').waitFor({ state: 'visible' });
    eq(await page.locator('#mode').getAttribute('aria-label'), 'Чтение', 'label перед сохранением');
    await page.locator('#mode').click();
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await page.locator('#body').count(), 0, '#body после выхода в чтение');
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
    let titles = (await page.locator('#drawer-list .note[data-path]').allInnerTexts()).map((s) => s.trim());
    assert(!titles.includes(B) && titles.includes(A), `список до reload: ${titles.join(' | ')}`);
    await page.keyboard.press('Escape');
    await page.locator('#drawer').waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'load' });
    await page.locator('#app .reader').waitFor({ state: 'visible' });
    eq(await text(page, '#app .reader h1'), A, 'A после reload');
    await page.locator('#menu').click();
    titles = (await page.locator('#drawer-list .note[data-path]').allInnerTexts()).map((s) => s.trim());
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
    const titles = (await notes.allInnerTexts()).map((s) => s.trim());
    assert(titles.includes(extra) && titles.includes('Добро пожаловать'), `состав списка: ${titles.join(' | ')}`);
    const active = page.locator('#drawer-list .note.on');
    eq(await active.count(), 1, 'активных .on');
    eq((await active.innerText()).trim(), extra, 'активная заметка');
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
    eq((await page.locator('#drawer-list .note.on').innerText()).trim(), 'Добро пожаловать', 'активная .on после выбора');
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
  const body = `# ${word}\n\nУникальный текст поиска ${word}.`;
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
    assert(await page.locator('#search-clear').isVisible(), '#search-clear не появился после ввода');
    return `${word.length} символов → 1 результат «${word}»`;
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
      eq(await page.locator('#body').count(), 0, '#body после перехода из поиска');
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
    eq(await page.locator('#body').count(), 0, '#body в чтении');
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
    eq(await page.locator('#body').count(), 1, '#body в редакторе');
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
    page.on('console', (m) => { if (m.type() === 'error') errors.console.push(m.text()); });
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
    '# Lava Own v0.3 — e2e smoke', '',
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
      suite: 'Lava Own v0.3 e2e smoke', startedAt, durationMs, dist: DIST, base, browser: CHROME,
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
