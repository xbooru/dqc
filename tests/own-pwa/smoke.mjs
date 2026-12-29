#!/usr/bin/env node
/**
 * Lava Own PWA — e2e smoke на playwright-core + установленном Chrome.
 *
 * Запуск (из корня репозитория lava-own):
 *   node tests/own-pwa/smoke.mjs
 *
 * Опции:
 *   --dist <dir>     папка сборки (по умолчанию <repo>/own-pwa-dist)
 *   --out <dir>      куда писать report.md / report.json / screens/ (по умолчанию tests/own-pwa)
 *   --no-desktop     не гонять desktop-сценарий 1440x900
 *   --no-edges       не гонять edge-проверки (холодный офлайн, две заметки в минуту, удаление последней)
 *   --keep-screens   не чистить старые скриншоты в screens/
 *   --headed         Chrome с окном (для отладки)
 *
 * Скрипт сам поднимает статический сервер на свободном порту 127.0.0.1 и отдаёт --dist.
 * Никаких npm-зависимостей не ставится: playwright-core берётся по абсолютному пути.
 *
 * ---------------------------------------------------------------- АДАПТАЦИЯ ПОД UI
 * UI-агент меняет поведение: существующая заметка открывается в режиме чтения (.reader),
 * появляется кнопка/переключатель режима. Тесты к этому готовы:
 *  - «открыть заметку» = клик по .note, ждём #back и ЛИБО #body (редактор), ЛИБО .reader;
 *  - проверка текста: в редакторе — значение #body, в чтении — innerText .reader;
 *  - если для удаления/правки нужен редактор, ensureEditor() ищет кнопку среди
 *    ADAPT.editToggleSelectors (или process.env.OWN_EDIT_SELECTOR — CSS-селектор,
 *    можно список через запятую);
 *  - новые id/классы, если появятся, добавляй в ADAPT ниже, не трогая сценарии.
 * ------------------------------------------------------------------------------------
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const DEFAULTS = {
  dist: path.join(REPO_ROOT, 'own-pwa-dist'),
  outDir: __dirname,
  chrome: process.env.OWN_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  playwright:
    process.env.OWN_PLAYWRIGHT ||
    'file:///C:/Users/Chuwi/Documents/Hibi/obsidian-pwa/test-tools/node_modules/playwright-core/index.mjs',
};

/** Селекторы и тексты, которые может поменять UI-агент. */
const ADAPT = {
  // Статус сохранения в #status (сейчас «Сохранено локально»).
  savedStatusRe: /сохранен|saved/i,
  // Кандидаты кнопки/переключателя перехода в редактирование из режима чтения.
  editToggleSelectors: [
    '#mode', // кнопка режима в собранном UI v0.2: в чтении aria-label="Редактировать", в редакторе — "Чтение"
    '#edit',
    '#edit-btn',
    '#edit-toggle',
    '#mode-toggle',
    '#toggle-mode',
    '#mode-btn',
    '#reader-edit',
    '[data-action="edit"]',
    '[data-mode="edit"]',
    'button[aria-label*="едакт" i]',
    'button[aria-label*="Edit" i]',
    'button[title*="едакт" i]',
    'button[title*="Edit" i]',
    'button:has-text("Редактировать")',
    'button:has-text("Изменить")',
    'button:has-text("Правка")',
  ],
  readerSelectors: ['.reader', '#reader'],
};

const VIEWPORTS = {
  mobile: { width: 390, height: 844, isMobile: true },
  desktop: { width: 1440, height: 900, isMobile: false },
};

const MOBILE_SHOTS = {
  load: '01-load-mobile.png',
  editor: '02-editor-mobile.png',
  drawer: '03-drawer-mobile.png',
  search: '04-search-mobile.png',
};
const DESKTOP_SHOTS = {
  load: '06-load-desktop.png',
  editor: '07-editor-desktop.png',
  drawer: '08-drawer-desktop.png',
  search: '09-search-desktop.png',
};

const DB_NAME = 'lava-own-core';
const RUN_TAG = (process.env.OWN_RUN_TAG || Date.now().toString(36).slice(-5)).toLowerCase().replace(/[^a-z0-9]/g, '');

const screenshotsTaken = [];

// ----------------------------------------------------------------------------- утилиты
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

function errorText(e) {
  const raw = e && e.message ? String(e.message) : String(e);
  return raw.replace(/\s+/g, ' ').trim().slice(0, 600);
}

function shortUrl(u) {
  try {
    const x = new URL(u);
    return x.pathname + x.search;
  } catch {
    return String(u).slice(0, 120);
  }
}

function slug(s) {
  return String(s).replace(/[^a-zA-Z0-9а-яА-Я]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'suite';
}

function fmtMs(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return String(Math.round(v * 10) / 10);
}

function fmtKb(bytes) {
  return (bytes / 1024).toFixed(1) + ' КБ';
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** Полинг условия в Node (не зависит от внутренностей приложения). */
async function waitFor(fn, { timeout = 6000, interval = 80, label = 'условие' } = {}) {
  const start = Date.now();
  let lastErr = null;
  let lastVal;
  while (Date.now() - start < timeout) {
    try {
      lastVal = await fn();
      if (lastVal) return lastVal;
    } catch (e) {
      lastErr = e;
    }
    await sleep(interval);
  }
  let what = 'нет значения';
  if (lastVal !== undefined) what = JSON.stringify(lastVal).slice(0, 200);
  else if (lastErr) what = errorText(lastErr);
  throw new Error('не дождались: ' + label + ' (' + timeout + ' мс); последнее: ' + what);
}

// ----------------------------------------------------------------------------- аргументы
function printHelp() {
  console.log(
    [
      'Lava Own PWA e2e smoke',
      '',
      '  node tests/own-pwa/smoke.mjs [--dist <dir>] [--out <dir>] [--no-desktop] [--no-edges] [--keep-screens] [--headed]',
      '',
      '  --dist <dir>     папка сборки (по умолчанию own-pwa-dist в корне репозитория)',
      '  --out <dir>      куда положить report.md, report.json, screens/ (по умолчанию tests/own-pwa)',
      '  --no-desktop     пропустить сценарий 1440x900',
      '  --no-edges       пропустить edge-проверки (холодный офлайн, две заметки в минуту, удаление последней)',
      '  --keep-screens   не удалять старые png из screens/',
      '  --headed         показать окно Chrome',
      '',
      '  env: OWN_CHROME, OWN_PLAYWRIGHT, OWN_EDIT_SELECTOR, OWN_RUN_TAG',
    ].join('\n'),
  );
}

function parseArgs(argv) {
  const o = { dist: DEFAULTS.dist, outDir: DEFAULTS.outDir, headed: false, noDesktop: false, noEdges: false, keepScreens: false };
  const take = (i, name) => {
    const v = argv[i];
    if (!v || v.startsWith('--')) {
      console.error('Нет значения для ' + name);
      process.exit(2);
    }
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else if (a === '--headed') o.headed = true;
    else if (a === '--no-desktop') o.noDesktop = true;
    else if (a === '--no-edges') o.noEdges = true;
    else if (a === '--keep-screens') o.keepScreens = true;
    else if (a === '--dist') o.dist = path.resolve(take(++i, '--dist'));
    else if (a.startsWith('--dist=')) o.dist = path.resolve(a.slice('--dist='.length));
    else if (a === '--out') o.outDir = path.resolve(take(++i, '--out'));
    else if (a.startsWith('--out=')) o.outDir = path.resolve(a.slice('--out='.length));
    else {
      console.error('Неизвестный аргумент: ' + a + ' (см. --help)');
      process.exit(2);
    }
  }
  return o;
}

// ----------------------------------------------------------------------------- статический сервер
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function createStaticServer(rootDir) {
  const root = path.resolve(rootDir);
  const state = { phase: 'boot', log: [] };
  const server = http.createServer(async (req, res) => {
    const phaseAtRequest = state.phase;
    let pathname = '/';
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      /* leave '/' */
    }
    const finish = (status, headers, body) => {
      try {
        res.writeHead(status, headers);
        if (req.method === 'HEAD') res.end();
        else res.end(body);
      } catch {
        /* client went away */
      }
      state.log.push({ phase: phaseAtRequest, method: req.method, url: req.url, status, bytes: body ? body.length : 0 });
    };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        finish(405, { 'Content-Type': 'text/plain; charset=utf-8' }, Buffer.from('Method Not Allowed'));
        return;
      }
      if (pathname === '/__health') {
        finish(200, { 'Content-Type': 'text/plain; charset=utf-8' }, Buffer.from('ok'));
        return;
      }
      const rel = pathname.replace(/^\/+/, '');
      let target = path.resolve(root, rel);
      if (target !== root && !target.startsWith(root + path.sep)) {
        finish(403, { 'Content-Type': 'text/plain; charset=utf-8' }, Buffer.from('Forbidden'));
        return;
      }
      let st = await fsp.stat(target).catch(() => null);
      if (st && st.isDirectory()) {
        target = path.join(target, 'index.html');
        st = await fsp.stat(target).catch(() => null);
      }
      if (!st || !st.isFile()) {
        // SPA-фолбэк: навигация (Accept: text/html) получает index.html.
        const accept = String(req.headers.accept || '');
        if (accept.includes('text/html')) {
          target = path.join(root, 'index.html');
          st = await fsp.stat(target).catch(() => null);
        }
        if (!st || !st.isFile()) {
          finish(404, { 'Content-Type': 'text/plain; charset=utf-8' }, Buffer.from('Not Found'));
          return;
        }
      }
      const body = await fsp.readFile(target);
      const ext = path.extname(target).toLowerCase();
      finish(
        200,
        {
          'Content-Type': MIME[ext] || 'application/octet-stream',
          'Content-Length': String(body.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
        body,
      );
    } catch (e) {
      finish(500, { 'Content-Type': 'text/plain; charset=utf-8' }, Buffer.from('Server error: ' + errorText(e)));
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        server,
        state,
        root,
        url: 'http://127.0.0.1:' + port + '/',
        setPhase(p) {
          state.phase = p;
        },
        log: state.log,
        close: () =>
          new Promise((r) => {
            try {
              server.closeAllConnections?.();
            } catch {
              /* ignore */
            }
            server.close(() => r());
          }),
      });
    });
  });
}

// ----------------------------------------------------------------------------- сборка: снимок
function walkFiles(dir, base = dir, out = []) {
  const names = fs.readdirSync(dir).sort();
  for (const name of names) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walkFiles(full, base, out);
    else if (st.isFile()) out.push({ rel: path.relative(base, full).replaceAll('\\', '/'), full, bytes: st.size, mtime: st.mtime.toISOString() });
  }
  return out;
}

function snapshotBuild(distDir) {
  return walkFiles(distDir).map((f) => {
    const buf = fs.readFileSync(f.full);
    const ext = path.extname(f.rel).toLowerCase();
    return {
      ...f,
      sha256: sha256(buf),
      gzipBytes: ext === '.js' || ext === '.css' || ext === '.html' ? zlib.gzipSync(buf, { level: 9 }).length : null,
    };
  });
}

function snapshotSources() {
  const list = [
    'own-pwa/main.ts',
    'own-pwa/theme.css',
    'own-pwa/index.html',
    'own-pwa/public/sw.js',
    'own-pwa/vite.config.ts',
    'docs/own-pwa/SPEC.md',
    'package.json',
  ];
  try {
    for (const f of fs.readdirSync(path.join(REPO_ROOT, 'src', 'own-core'))) {
      if (f.endsWith('.ts')) list.push('src/own-core/' + f);
    }
  } catch {
    /* ignore */
  }
  const out = [];
  for (const rel of list) {
    try {
      const buf = fs.readFileSync(path.join(REPO_ROOT, rel));
      out.push({ rel, bytes: buf.length, sha256: sha256(buf) });
    } catch {
      /* файла нет — пропускаем */
    }
  }
  return out;
}

// ----------------------------------------------------------------------------- учёт проверок
const results = [];
let currentEnv = null;

function pass(name, detail) {
  results.push({ name, status: 'PASS', detail: detail || '' });
  console.log('PASS  ' + name + (detail ? ' — ' + detail : ''));
}
function fail(name, detail) {
  results.push({ name, status: 'FAIL', detail: detail || '' });
  console.log('FAIL  ' + name + ' — ' + detail);
}
function skip(name, detail) {
  results.push({ name, status: 'SKIP', detail: detail || '' });
  console.log('SKIP  ' + name + (detail ? ' — ' + detail : ''));
}

/**
 * Прогоняет шаги suite. Упавший шаг (если не soft) помечает остальные шаги как SKIP.
 * soft-шаг фиксируется как FAIL, но сценарий продолжается.
 */
async function runSuite(title, steps, env) {
  let abortedBy = null;
  let idx = 0;
  for (const s of steps) {
    idx++;
    const name = title + ' › ' + s.name;
    if (abortedBy) {
      skip(name, 'пропущено: упал шаг «' + abortedBy + '»');
      continue;
    }
    try {
      const value = await s.fn();
      pass(name, typeof value === 'string' ? value : '');
    } catch (e) {
      fail(name, errorText(e));
      if (!s.soft) abortedBy = s.name;
      if (env && env.page && !env.page.isClosed()) {
        try {
          const file = path.join(env.screensDir, 'fail-' + slug(title) + '-' + idx + '.png');
          await env.page.screenshot({ path: file, timeout: 4000 });
        } catch {
          /* скриншот падения — не критично */
        }
      }
    }
  }
}

// ----------------------------------------------------------------------------- сбор метрик страницы
async function installMetrics(context) {
  await context.addInitScript(() => {
    if (window.top !== window) return;
    const m = {
      start: performance.now(),
      domContentLoaded: null,
      firstAppChild: null,
      listAt: null,
      noteAt: null,
      editorAt: null,
      readerAt: null,
    };
    try {
      Object.defineProperty(window, '__ownMetrics', { value: m, configurable: true });
    } catch {
      /* ignore */
    }
    const q = (sel) => document.querySelector(sel);
    const check = () => {
      const t = performance.now();
      const app = q('#app');
      if (m.firstAppChild === null && app && app.children.length > 0) m.firstAppChild = t;
      if (m.listAt === null && q('.list')) m.listAt = t;
      if (m.noteAt === null && q('.note')) m.noteAt = t;
      if (m.editorAt === null && q('#body')) m.editorAt = t;
      if (m.readerAt === null && q('.reader')) m.readerAt = t;
    };
    document.addEventListener('DOMContentLoaded', () => {
      m.domContentLoaded = performance.now();
      check();
    });
    try {
      new MutationObserver(check).observe(document, { childList: true, subtree: true });
    } catch {
      /* ignore */
    }
  });
}

async function readInPageMetrics(page) {
  return await page.evaluate(() => {
    const m = window.__ownMetrics ? { ...window.__ownMetrics } : {};
    const nav = performance.getEntriesByType('navigation')[0];
    const paints = {};
    for (const p of performance.getEntriesByType('paint')) paints[p.name] = p.startTime;
    return {
      ...m,
      fcp: paints['first-contentful-paint'] ?? null,
      domContentLoadedEventEnd: nav ? nav.domContentLoadedEventEnd : null,
      loadEventEnd: nav ? nav.loadEventEnd : null,
      now: performance.now(),
      innerWidth: window.innerWidth,
    };
  });
}

// ----------------------------------------------------------------------------- сеть и ошибки
function attachNet(page) {
  const net = {
    phase: 'boot',
    responses: [],
    failed: [],
    consoleErrors: [],
    pageErrors: [],
    pending: [],
  };
  page.on('response', (response) => {
    const entry = {
      phase: net.phase,
      url: response.url(),
      status: response.status(),
      resourceType: response.request().resourceType(),
      fromSW: false,
      size: null,
      error: null,
    };
    try {
      entry.fromSW = response.fromServiceWorker();
    } catch {
      /* ignore */
    }
    const p = (async () => {
      try {
        const body = await response.body();
        entry.size = body ? body.length : 0;
      } catch (e) {
        entry.error = errorText(e).slice(0, 160);
      }
    })();
    net.pending.push(p);
    net.responses.push(entry);
  });
  page.on('requestfailed', (request) => {
    net.failed.push({
      phase: net.phase,
      url: request.url(),
      resourceType: request.resourceType(),
      failure: (request.failure() && request.failure().errorText) || 'unknown',
    });
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      net.consoleErrors.push({ phase: net.phase, text: msg.text(), location: msg.location() });
    }
  });
  page.on('pageerror', (err) => {
    net.pageErrors.push({ phase: net.phase, text: err.message, stack: String(err.stack || '').split('\n').slice(0, 4).join('\n') });
  });
  net.flush = async () => {
    await Promise.all(net.pending);
  };
  net.errorsIn = (phases) => ({
    console: net.consoleErrors.filter((e) => phases.includes(e.phase)),
    page: net.pageErrors.filter((e) => phases.includes(e.phase)),
    failed: net.failed.filter((e) => phases.includes(e.phase)),
  });
  return net;
}

function errorsSummary(e) {
  const parts = [];
  for (const c of e.console) parts.push('console: ' + String(c.text).slice(0, 200));
  for (const p of e.page) parts.push('pageerror: ' + String(p.text).slice(0, 200));
  for (const f of e.failed) parts.push('requestfailed: ' + shortUrl(f.url) + ' ' + f.failure);
  return parts;
}

/** Падение, если есть console errors или pageerror. requestfailed перечисляем текстом, не валим. */
function assertNoErrors(e, where) {
  const parts = errorsSummary(e);
  const hard = e.console.length + e.page.length;
  assert(hard === 0, where + ': ошибок ' + hard + ' — ' + parts.slice(0, 5).join(' | ') + (parts.length > 5 ? ' …' : ''));
}

async function measure(env, phaseName, wallMs) {
  const net = env.net;
  await net.flush();
  await sleep(120);
  await net.flush();
  const inpage = await readInPageMetrics(env.page).catch(() => null);
  const mine = net.responses.filter((r) => r.phase === phaseName);
  const sum = (type) => mine.filter((r) => r.resourceType === type).reduce((a, r) => a + (r.size || 0), 0);
  const errs = net.errorsIn([phaseName]);
  const rec = {
    label: env.label,
    view: env.view,
    phase: phaseName,
    at: new Date().toISOString(),
    wallMs: wallMs ?? null,
    inpage,
    jsBytes: sum('script'),
    cssBytes: sum('stylesheet'),
    htmlBytes: sum('document'),
    requests: mine.length,
    jsResponses: mine
      .filter((r) => r.resourceType === 'script')
      .map((r) => ({ file: shortUrl(r.url), bytes: r.size, status: r.status, fromSW: r.fromSW, bodyError: r.error })),
    cssResponses: mine
      .filter((r) => r.resourceType === 'stylesheet')
      .map((r) => ({ file: shortUrl(r.url), bytes: r.size, status: r.status, fromSW: r.fromSW, bodyError: r.error })),
    documentResponses: mine
      .filter((r) => r.resourceType === 'document')
      .map((r) => ({ file: shortUrl(r.url), bytes: r.size, status: r.status, fromSW: r.fromSW, bodyError: r.error })),
    errors: { console: errs.console.length, page: errs.page.length, failed: errs.failed.length },
    serverRequests: env.server.log
      .filter((l) => l.phase === env.label + ':' + phaseName)
      .map((l) => ({ path: shortUrl(l.url), status: l.status, bytes: l.bytes })),
  };
  env.measurements.push(rec);
  return rec;
}

async function takeShot(env, name) {
  if (!name) throw new Error('имя скриншота не задано');
  await fsp.mkdir(env.screensDir, { recursive: true });
  const file = path.join(env.screensDir, name);
  await env.page.screenshot({ path: file, fullPage: false });
  if (!screenshotsTaken.includes(name)) screenshotsTaken.push(name);
  const st = await fsp.stat(file);
  return name + ' (' + st.size + ' Б)';
}

// ----------------------------------------------------------------------------- DOM-хелперы (адаптируются под режим чтения)
async function isEditorOpen(page) {
  const body = page.locator('#body');
  try {
    return (await body.count()) > 0 && (await body.first().isVisible());
  } catch {
    return false;
  }
}

async function isReaderOpen(page) {
  for (const sel of ADAPT.readerSelectors) {
    const loc = page.locator(sel);
    try {
      if ((await loc.count()) > 0 && (await loc.first().isVisible())) return true;
    } catch {
      /* next */
    }
  }
  return false;
}

async function currentMode(page) {
  if (await isEditorOpen(page)) return 'editor';
  if (await isReaderOpen(page)) return 'reader';
  return 'display';
}

function modeLabel(mode) {
  if (mode === 'editor') return 'редактор (#body)';
  if (mode === 'reader') return 'чтение (.reader)';
  return 'другая разметка (innerText #app)';
}

/** Если заметка открылась в чтении — ищем кнопку/переключатель «редактировать». */
async function ensureEditor(page) {
  if (await isEditorOpen(page)) return 'already-editor';
  const custom = process.env.OWN_EDIT_SELECTOR;
  const selector = custom || ADAPT.editToggleSelectors.join(', ');
  let clicked = null;
  try {
    const candidates = page.locator(selector);
    const n = Math.min(await candidates.count(), 12);
    for (let i = 0; i < n; i++) {
      const el = candidates.nth(i);
      if (!(await el.isVisible().catch(() => false))) continue;
      try {
        await el.click({ timeout: 1500 });
        clicked = i;
        await page.locator('#body').first().waitFor({ state: 'visible', timeout: 1800 });
        return 'clicked[' + i + '] ' + selector;
      } catch {
        /* пробуем следующий кандидат */
      }
    }
  } catch {
    /* ignore */
  }
  return (await isEditorOpen(page)) ? 'editor' : clicked === null ? null : 'clicked-no-editor';
}

async function readOpenedNote(page) {
  if (await isEditorOpen(page)) {
    let title = null;
    let text = null;
    try {
      title = await page.inputValue('#title');
    } catch {
      /* ignore */
    }
    try {
      text = await page.inputValue('#body');
    } catch {
      /* ignore */
    }
    return { mode: 'editor', title, text };
  }
  for (const sel of ADAPT.readerSelectors) {
    const loc = page.locator(sel);
    try {
      if ((await loc.count()) > 0 && (await loc.first().isVisible())) {
        return { mode: 'reader', title: null, text: await loc.first().innerText() };
      }
    } catch {
      /* next */
    }
  }
  return { mode: 'display', title: null, text: await page.locator('#app').innerText().catch(() => '') };
}

async function listTitles(page) {
  return await page.locator('.list .note').evaluateAll((els) => els.map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim()));
}

async function ensureList(page) {
  if (await page.locator('.list').first().isVisible().catch(() => false)) return;
  const back = page.locator('#back');
  if (await back.first().isVisible().catch(() => false)) {
    await back.first().click();
  }
  await page.locator('.list').first().waitFor({ state: 'visible', timeout: 6000 });
}

async function openNote(page, title) {
  await ensureList(page);
  const note = page.locator('.list .note').filter({ hasText: title }).first();
  await note.waitFor({ state: 'visible', timeout: 6000 });
  await note.click();
  await page.locator('#back').first().waitFor({ state: 'visible', timeout: 6000 });
  await Promise.race([
    page.locator('#body').first().waitFor({ state: 'visible', timeout: 3500 }).catch(() => {}),
    page.locator(ADAPT.readerSelectors.join(', ')).first().waitFor({ state: 'visible', timeout: 3500 }).catch(() => {}),
  ]);
}

async function readSnapshot(page) {
  return await page.evaluate(
    (dbName) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, 1);
        req.onerror = () => reject(req.error || new Error('idb open error'));
        req.onsuccess = () => {
          const db = req.result;
          try {
            if (!db.objectStoreNames.contains('vault')) {
              db.close();
              resolve({ version: 1, notes: [], missingStore: true });
              return;
            }
            const tx = db.transaction('vault', 'readonly');
            const g = tx.objectStore('vault').get('current');
            g.onsuccess = () => {
              db.close();
              resolve(g.result || { version: 1, notes: [] });
            };
            g.onerror = () => {
              db.close();
              reject(g.error);
            };
          } catch (e) {
            try {
              db.close();
            } catch {
              /* ignore */
            }
            reject(e);
          }
        };
      }),
    DB_NAME,
  );
}

async function reloadAndWaitForList(env, phaseName) {
  env.net.phase = phaseName;
  env.server.setPhase(env.label + ':' + phaseName);
  await env.net.flush();
  const t0 = performance.now();
  await env.page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
  await env.page.waitForSelector('.list .note', { state: 'visible', timeout: 10000 });
  const wallMs = Math.round((performance.now() - t0) * 10) / 10;
  return await measure(env, phaseName, wallMs);
}

async function cacheInventory(page) {
  return await page.evaluate(async () => {
    const required = Array.from(document.querySelectorAll('script[src], link[rel="stylesheet"][href]')).map(
      (el) => new URL(el.getAttribute('src') || el.getAttribute('href'), location.href).href,
    );
    const names = await caches.keys();
    const cached = [];
    for (const name of names) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) cached.push(req.url);
    }
    const set = new Set(cached);
    return {
      required,
      cacheNames: names,
      cached,
      missing: required.filter((u) => !set.has(u)),
      hasController: !!navigator.serviceWorker.controller,
    };
  });
}

async function waitServiceWorkerReady(page, timeout = 10000) {
  return await page.evaluate(async (ms) => {
    if (!('serviceWorker' in navigator)) return { supported: false };
    const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), ms));
    const ready = navigator.serviceWorker.ready.then((reg) => ({
      active: reg.active ? reg.active.state : null,
      scriptURL: reg.active ? reg.active.scriptURL : null,
      scope: reg.scope,
    }));
    const res = await Promise.race([ready, timeoutPromise]);
    return { supported: true, ...res, controller: !!navigator.serviceWorker.controller };
  }, timeout);
}

// ----------------------------------------------------------------------------- основной сценарий (mobile / desktop)
async function runCoreFlow(browser, server, outDir, opts) {
  const { label, view, shots } = opts;
  const vp = VIEWPORTS[view];
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    isMobile: vp.isMobile,
    hasTouch: vp.isMobile,
    locale: 'ru-RU',
    colorScheme: 'dark',
    deviceScaleFactor: vp.isMobile ? 2 : 1,
  });
  const page = await context.newPage();
  await installMetrics(context);
  const net = attachNet(page);
  currentEnv = { label, view, page, context, net, server, screensDir: path.join(outDir, 'screens'), measurements: [] };
  const env = currentEnv;
  const phase = (p) => {
    net.phase = p;
    server.setPhase(label + ':' + p);
  };

  const S = {
    title: 'QA заметка ' + RUN_TAG,
    marker: 'zephyr' + RUN_TAG,
    body: '',
    statusDuring: null,
    statusSaved: null,
    notePath: null,
    reloadRec: null,
    offlineRec: null,
    offlineMode: null,
    editSwitchForDelete: null,
  };
  S.body = [
    '# ' + S.title,
    '',
    'Уникальное слово: ' + S.marker + '.',
    'Вторая строка для проверки сохранения.',
    '',
    '- пункт списка один',
    '- пункт списка два',
  ].join('\n');

  try {
    // =========================================================== 1. Первая загрузка
    phase('load');
    let firstRec = null;
    await runSuite(
      label + ' · 1. Первая загрузка',
      [
        {
          name: 'страница открылась, список заметок отрисован',
          fn: async () => {
            const t0 = performance.now();
            await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
            await page.waitForSelector('.list .note', { state: 'visible', timeout: 10000 });
            const wallMs = Math.round((performance.now() - t0) * 10) / 10;
            firstRec = await measure(env, 'load', wallMs);
            return (
              'goto→список ' + wallMs + ' мс (Node); in-page noteAt ' + fmtMs(firstRec.inpage && firstRec.inpage.noteAt) + ' мс; JS ' + firstRec.jsBytes + ' Б, CSS ' + firstRec.cssBytes + ' Б'
            );
          },
        },
        {
          name: 'шапка, приветствие, кнопки #menu/#new видны и влезают в экран',
          fn: async () => {
            const info = await page.evaluate(() => {
              const box = (sel) => {
                const el = document.querySelector(sel);
                if (!el) return null;
                const r = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom, visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' };
              };
              const h1 = document.querySelector('.hero h1, h1');
              return { menu: box('#menu'), add: box('#new'), h1: h1 ? h1.textContent.replace(/\s+/g, ' ').trim() : null, vw: innerWidth, vh: innerHeight, app: box('#app') };
            });
            assert(info.menu && info.menu.visible, '#menu не виден');
            assert(info.add && info.add.visible, '#new не виден');
            assert(info.menu.w >= 40 && info.menu.h >= 40, '#menu меньше 40px: ' + info.menu.w + '×' + info.menu.h);
            assert(info.add.w >= 40 && info.add.h >= 40, '#new меньше 40px: ' + info.add.w + '×' + info.add.h);
            assert(info.menu.x >= 0 && info.add.right <= info.vw + 1, 'кнопки выходят за вьюпорт');
            assert(info.h1 && info.h1.length > 0, 'приветственный заголовок пуст');
            return 'h1=«' + info.h1 + '»; #menu ' + Math.round(info.menu.w) + '×' + Math.round(info.menu.h) + '; #new ' + Math.round(info.add.w) + '×' + Math.round(info.add.h);
          },
        },
        {
          name: 'нет горизонтального переполнения' + (view === 'desktop' ? '; #app ≤ 760px и центрирован' : ''),
          fn: async () => {
            const m = await page.evaluate(() => {
              const app = document.querySelector('#app').getBoundingClientRect();
              return { vw: innerWidth, docSW: document.documentElement.scrollWidth, bodySW: document.body.scrollWidth, appW: app.width, appCenter: app.left + app.width / 2 };
            });
            assert(m.docSW <= m.vw + 1, 'documentElement.scrollWidth=' + m.docSW + ' > innerWidth=' + m.vw);
            assert(m.bodySW <= m.vw + 1, 'body.scrollWidth=' + m.bodySW + ' > innerWidth=' + m.vw);
            if (view === 'desktop') {
              assert(m.appW <= 761, '#app шире 760px: ' + m.appW);
              assert(Math.abs(m.appCenter - m.vw / 2) <= 2, '#app не центрирован: center=' + m.appCenter + ', vw/2=' + m.vw / 2);
            }
            return 'vw=' + m.vw + ', scrollWidth=' + m.docSW + ', #app ' + Math.round(m.appW) + 'px' + (view === 'desktop' ? ', center=' + Math.round(m.appCenter) : '');
          },
        },
        {
          name: 'приветственная заметка «Добро пожаловать» есть в списке',
          fn: async () => {
            const titles = await listTitles(page);
            assert(titles.length >= 1, 'в .list нет ни одной .note');
            assert(titles.some((t) => t.includes('Добро пожаловать')), 'нет приветственной заметки; в списке: ' + titles.map((t) => t.slice(0, 40)).join(' / '));
            return 'заметок в списке: ' + titles.length + '; первая: «' + titles[0].slice(0, 70) + '»';
          },
        },
        {
          name: 'manifest доступен, JSON валиден, есть name/icons/display/start_url',
          fn: async () => {
            const man = await page.evaluate(async () => {
              const link = document.querySelector('link[rel="manifest"]');
              if (!link) return { error: 'нет <link rel="manifest">' };
              try {
                const res = await fetch(link.href);
                const ct = res.headers.get('content-type') || '';
                const text = await res.text();
                let json = null;
                try {
                  json = JSON.parse(text);
                } catch (e) {
                  return { href: link.href, status: res.status, contentType: ct, error: 'не JSON: ' + String(e) };
                }
                return { href: link.href, status: res.status, contentType: ct, json };
              } catch (e) {
                return { error: String(e) };
              }
            });
            assert(!man.error, man.error || 'manifest не прочитан');
            assert(man.status === 200, 'manifest HTTP ' + man.status);
            const j = man.json || {};
            assert(typeof j.name === 'string' && /lava/i.test(j.name), 'manifest.name="' + j.name + '"');
            assert(Array.isArray(j.icons) && j.icons.length >= 2, 'в manifest меньше двух иконок');
            assert(typeof j.display === 'string' && j.display.length > 0, 'manifest.display не задан');
            assert(typeof j.start_url === 'string' && j.start_url.length > 0, 'manifest.start_url не задан');
            return 'HTTP ' + man.status + ', ' + man.contentType + ', name=«' + j.name + '», icons=' + j.icons.length + ', display=' + j.display;
          },
        },
        { name: 'скриншот первого экрана', soft: true, fn: async () => await takeShot(env, shots.load) },
        {
          name: 'нет ошибок консоли и pageerror (первая загрузка)',
          fn: async () => {
            const e = net.errorsIn(['load']);
            assertNoErrors(e, 'первая загрузка');
            return 'console=0, pageerror=0, requestfailed=' + e.failed.length + (e.failed.length ? ' (' + e.failed.map((f) => shortUrl(f.url)).join(', ') + ')' : '');
          },
        },
      ],
      env,
    );

    // =========================================================== 2. Создание и персист
    phase('create');
    let modeAfterReload = null;
    await runSuite(
      label + ' · 2. Создание, автосохранение, reload',
      [
        {
          name: '#new открывает редактор новой заметки (#title, #body, #status, #back, #save, #delete)',
          fn: async () => {
            await page.click('#new');
            await page.waitForSelector('#body', { state: 'visible', timeout: 6000 });
            for (const sel of ['#title', '#status', '#back', '#save', '#delete']) {
              assert(await page.locator(sel).first().isVisible(), sel + ' не виден');
            }
            const t = await page.inputValue('#title');
            return 'открыт редактор новой заметки; #title по умолчанию «' + t + '»';
          },
        },
        {
          name: 'ввод названия и текста в #title/#body',
          fn: async () => {
            await page.fill('#title', S.title);
            await page.fill('#body', S.body);
            S.statusDuring = ((await page.textContent('#status')) || '').trim();
            assert((await page.inputValue('#title')) === S.title, '#title не принял ввод');
            assert((await page.inputValue('#body')) === S.body, '#body не принял ввод');
            return 'название ' + S.title.length + ' симв., текст ' + S.body.length + ' симв.; #status сразу после ввода: «' + S.statusDuring + '»';
          },
        },
        {
          name: 'автосохранение: #status «сохранено» и запись в IndexedDB совпадает с введённым',
          fn: async () => {
            const savedNote = await waitFor(
              async () => {
                const snap = await readSnapshot(page);
                const n = (snap.notes || []).find((x) => x.title === S.title);
                return n && n.body === S.body ? n : null;
              },
              { timeout: 7000, label: 'заметка с текстом в IndexedDB' },
            );
            S.notePath = savedNote.path;
            await waitFor(async () => ADAPT.savedStatusRe.test(((await page.textContent('#status')) || '').trim()), { timeout: 3000, label: 'статус «сохранено»' });
            S.statusSaved = ((await page.textContent('#status')) || '').trim();
            return 'статус: «' + S.statusDuring + '» → «' + S.statusSaved + '»; IndexedDB(' + DB_NAME + '/vault/current): path=«' + savedNote.path + '», body ' + savedNote.body.length + ' симв.';
          },
        },
        { name: 'скриншот редактора', soft: true, fn: async () => await takeShot(env, shots.editor) },
        {
          name: '#back возвращает к списку, созданная заметка в списке',
          fn: async () => {
            await page.click('#back');
            await page.waitForSelector('.list .note', { state: 'visible', timeout: 6000 });
            const titles = await listTitles(page);
            assert(titles.some((t) => t.includes(S.title)), 'созданной заметки нет в списке после #back');
            assert(titles.some((t) => t.includes('Добро пожаловать')), 'пропала приветственная заметка');
            return 'заметок в списке: ' + titles.length + ' (приветственная + «' + S.title + '»)';
          },
        },
        {
          name: 'reload: заметка на месте; замер reload→список',
          fn: async () => {
            const rec = await reloadAndWaitForList(env, 'reload-after-save');
            S.reloadRec = rec;
            const titles = await listTitles(page);
            assert(titles.some((t) => t.includes(S.title)), 'после reload созданной заметки нет в списке');
            const doc = rec.documentResponses[0];
            const js = rec.jsResponses.map((r) => (r.fromSW ? 'SW' : 'net') + ':' + r.bytes).join(',') || '—';
            const css = rec.cssResponses.map((r) => (r.fromSW ? 'SW' : 'net') + ':' + r.bytes).join(',') || '—';
            return 'reload→список ' + fmtMs(rec.wallMs) + ' мс (Node), in-page noteAt ' + fmtMs(rec.inpage && rec.inpage.noteAt) + ' мс; JS ' + rec.jsBytes + ' Б [' + js + '], CSS ' + rec.cssBytes + ' Б [' + css + ']; document fromSW=' + (doc ? doc.fromSW : '?');
          },
        },
        {
          name: 'после reload заметка открывается, название и текст читаются (редактор или .reader)',
          fn: async () => {
            net.phase = 'open';
            await openNote(page, S.title);
            const info = await readOpenedNote(page);
            if (info.mode === 'editor') {
              assert(info.title === S.title, '#title после reload = «' + info.title + '»');
              assert((info.text || '').replace(/\r\n/g, '\n') === S.body, 'текст #body после reload отличается от сохранённого');
            } else {
              const text = (info.text || '').replace(/\s+/g, ' ');
              assert(text.includes(S.title), 'в режиме «' + info.mode + '» нет названия заметки');
              assert(text.includes(S.marker), 'в режиме «' + info.mode + '» нет слова «' + S.marker + '»');
              assert(text.includes('Вторая строка для проверки сохранения'), 'в режиме «' + info.mode + '» нет второй строки');
            }
            modeAfterReload = info.mode;
            return 'режим открытия: ' + modeLabel(info.mode) + '; название и текст на месте';
          },
        },
        {
          name: 'возврат к списку; нет console errors/pageerror (create/reload/open)',
          fn: async () => {
            await ensureList(page);
            assert((await listTitles(page)).some((t) => t.includes(S.title)), 'после возврата к списку нет созданной заметки');
            const e = net.errorsIn(['create', 'reload-after-save', 'open']);
            assertNoErrors(e, 'create/reload/open');
            net.phase = 'idle';
            return 'console=0, pageerror=0; режим после reload: ' + modeLabel(modeAfterReload);
          },
        },
      ],
      env,
    );

    // =========================================================== 3. Поиск, категории, drawer
    phase('search');
    await runSuite(
      label + ' · 3. Поиск, категории, drawer',
      [
        {
          name: '#menu открывает drawer: .drawer.on и #search видны',
          fn: async () => {
            await page.click('#menu');
            await page.waitForSelector('.drawer.on', { state: 'attached', timeout: 3000 });
            const info = await page.evaluate(() => {
              const d = document.querySelector('.drawer');
              const r = d.getBoundingClientRect();
              const s = document.querySelector('#search');
              const sr = s.getBoundingClientRect();
              const cs = getComputedStyle(s);
              return { drawerX: r.x, drawerW: r.width, drawerH: r.height, vw: innerWidth, vh: innerHeight, searchVisible: sr.width > 0 && sr.height > 0 && cs.visibility !== 'hidden' };
            });
            assert(info.drawerX >= -1 && info.drawerW <= info.vw + 1, 'drawer вне экрана: x=' + info.drawerX + ', w=' + info.drawerW + ', vw=' + info.vw);
            assert(info.drawerH >= info.vh - 1, 'drawer не на всю высоту');
            assert(info.searchVisible, '#search не виден');
            return 'drawer ' + Math.round(info.drawerW) + '×' + Math.round(info.drawerH) + ' (vw=' + info.vw + ', vh=' + info.vh + ')';
          },
        },
        {
          name: 'скриншот drawer (открытое меню)',
          soft: true,
          fn: async () => {
            await sleep(350);
            return await takeShot(env, shots.drawer);
          },
        },
        {
          name: 'поиск по уникальному слову находит нужную заметку (набор с клавиатуры)',
          fn: async () => {
            const input = page.locator('#search');
            await input.click();
            await input.pressSequentially(S.marker, { delay: 35 });
            await waitFor(
              async () => {
                const titles = await listTitles(page);
                return titles.length === 1 && titles[0].includes(S.title);
              },
              { timeout: 5000, label: 'фильтр по слову' },
            );
            const val = await page.inputValue('#search');
            assert(val === S.marker, '#search.value=«' + val + '» вместо «' + S.marker + '» (потерялись символы?)');
            const titles = await listTitles(page);
            assert(!titles.some((t) => t.includes('Добро пожаловать')), 'приветственная заметка не отфильтрована');
            const drawerOn = await page.locator('.drawer').evaluate((d) => d.classList.contains('on'));
            assert(drawerOn, 'drawer закрылся во время поиска');
            return 'найдено: ' + titles.length + '; «' + titles[0].slice(0, 60) + '»; #search.value=«' + val + '»';
          },
        },
        {
          name: 'скриншот результатов поиска',
          soft: true,
          fn: async () => {
            await sleep(300);
            return await takeShot(env, shots.search);
          },
        },
        {
          name: 'негативный поиск: несуществующее слово → «Ничего не найдено»',
          fn: async () => {
            await page.locator('#search').fill('nope' + RUN_TAG);
            await waitFor(
              async () => {
                const n = await page.locator('.list .note').count();
                const emptyH2 = ((await page.locator('.empty h2').textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
                return n === 0 && emptyH2.includes('Ничего не найдено');
              },
              { timeout: 4000, label: 'пустой результат поиска' },
            );
            return '0 заметок, .empty h2 = «Ничего не найдено»';
          },
        },
        {
          name: 'категории: Аудио → пусто, Заметки → снова все; query сбрасывается',
          fn: async () => {
            await page.locator('.drawer .kind[data-kind="audio"]').click();
            await waitFor(
              async () => {
                const n = await page.locator('.list .note').count();
                const empty = ((await page.locator('.empty').textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
                const on = await page.locator('.drawer .kind[data-kind="audio"]').evaluate((el) => el.classList.contains('on'));
                return n === 0 && empty.includes('В этой категории пока нет файлов') && on;
              },
              { timeout: 4000, label: 'фильтр «Аудио»' },
            );
            const searchVal = await page.inputValue('#search');
            assert(searchVal === '', 'после выбора категории query не сброшен: «' + searchVal + '»');
            await page.locator('.drawer .kind[data-kind="notes"]').click();
            await waitFor(async () => (await page.locator('.list .note').count()) === 2, { timeout: 4000, label: 'фильтр «Заметки»' });
            const titles = await listTitles(page);
            assert(titles.some((t) => t.includes(S.title)) && titles.some((t) => t.includes('Добро пожаловать')), 'в «Заметках» не обе заметки');
            return 'Аудио: 0 заметок + empty; Заметки: 2 заметки; #search пуст';
          },
        },
        {
          name: 'закрытие drawer кнопкой × — меню скрыто, список на месте',
          fn: async () => {
            await page.click('#close-drawer');
            await page.waitForFunction(() => !document.querySelector('.drawer')?.classList.contains('on'), null, { timeout: 3000 });
            await waitFor(
              async () => {
                const w = await page.locator('.drawer').evaluate((el) => {
                  const r = el.getBoundingClientRect();
                  return r.x + r.width;
                });
                return w <= 1;
              },
              { timeout: 3000, label: 'drawer уехал за левый край' },
            );
            assert((await page.locator('.list .note').count()) === 2, 'после закрытия drawer список не из 2 заметок');
            return 'drawer закрыт (#close-drawer), .list .note = 2';
          },
        },
        {
          name: '«Найти» (#search-open) открывает drawer и ставит фокус в #search',
          fn: async () => {
            await page.click('#search-open');
            await page.waitForSelector('.drawer.on', { state: 'attached', timeout: 3000 });
            await waitFor(() => page.evaluate(() => document.activeElement && document.activeElement.id === 'search'), { timeout: 2000, label: 'фокус в #search' });
            return 'drawer.on; document.activeElement.id === "search"';
          },
        },
        {
          name: 'клик по scrim (вне drawer) закрывает меню',
          fn: async () => {
            const vp = page.viewportSize();
            const x = vp.width - 14;
            const y = Math.round(vp.height / 2);
            await page.mouse.click(x, y);
            await page.waitForFunction(() => !document.querySelector('.drawer')?.classList.contains('on'), null, { timeout: 3000 });
            return 'клик (' + x + ', ' + y + '); drawer без .on';
          },
        },
        {
          name: 'нет ошибок консоли/pageerror (search)',
          fn: async () => {
            const e = net.errorsIn(['search']);
            assertNoErrors(e, 'search');
            net.phase = 'idle';
            return 'console=0, pageerror=0';
          },
        },
      ],
      env,
    );

    // =========================================================== 4. Service worker и офлайн
    phase('sw');
    await runSuite(
      label + ' · 4. Service worker и офлайн',
      [
        {
          name: 'SW зарегистрирован, активен и контролирует страницу',
          fn: async () => {
            const ready = await waitServiceWorkerReady(page, 10000);
            assert(ready.supported, 'ServiceWorker API недоступен');
            assert(!ready.timeout, 'navigator.serviceWorker.ready не разрешился за 10 с');
            assert(ready.active === 'activated', 'SW.active.state=' + ready.active);
            await waitFor(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 6000, label: 'navigator.serviceWorker.controller' });
            return 'active=' + ready.active + ', script=' + shortUrl(ready.scriptURL) + ', scope=' + shortUrl(ready.scope) + ', controller=true';
          },
        },
        {
          name: 'online reload (прогрев): страница под SW, хешированные JS/CSS попали в Cache API',
          fn: async () => {
            const warmRec = await reloadAndWaitForList(env, 'warm-reload');
            S.warmRec = warmRec;
            assert(await page.evaluate(() => !!navigator.serviceWorker.controller), 'после reload нет controller');
            const inv = await waitFor(
              async () => {
                const i = await cacheInventory(page);
                return i.missing.length === 0 ? i : null;
              },
              { timeout: 5000, label: 'JS/CSS в Cache API после прогрева' },
            );
            S.cacheNames = inv.cacheNames;
            return 'reload→список ' + fmtMs(warmRec.wallMs) + ' мс; кэши: ' + inv.cacheNames.join(', ') + '; требуемых JS/CSS в кэше: ' + inv.required.length;
          },
        },
        {
          name: 'setOffline(true) + reload: приложение поднимается из кэша (запросов к серверу нет)',
          soft: true,
          fn: async () => {
            phase('offline');
            await net.flush();
            await context.setOffline(true);
            let rec;
            try {
              rec = await reloadAndWaitForList(env, 'offline');
            } catch (e) {
              S.offlineRec = null;
              throw new Error('офлайн-reload не поднял приложение: ' + errorText(e));
            }
            S.offlineRec = rec;
            const titles = await listTitles(page);
            assert(titles.length >= 2, 'офлайн показано заметок: ' + titles.length + ', ожидалось ≥2');
            assert(titles.some((t) => t.includes(S.title)), 'офлайн нет созданной заметки в списке');
            const srv = server.log.filter((l) => l.phase === label + ':offline');
            assert(srv.length === 0, 'во время offline-reload были запросы к серверу: ' + srv.map((x) => x.url).join(', '));
            const resp = net.responses.filter((r) => r.phase === 'offline');
            const doc = resp.find((r) => r.resourceType === 'document');
            const js = resp.filter((r) => r.resourceType === 'script');
            const css = resp.filter((r) => r.resourceType === 'stylesheet');
            return (
              'reload→список ' + fmtMs(rec.wallMs) + ' мс (Node), in-page noteAt ' + fmtMs(rec.inpage && rec.inpage.noteAt) + ' мс; fromSW: document=' + (doc ? doc.fromSW : 'нет ответа') + ', script=[' + js.map((r) => r.fromSW).join(',') + '], stylesheet=[' + css.map((r) => r.fromSW).join(',') + ']; запросов к серверу: 0'
            );
          },
        },
        {
          name: 'офлайн: наша заметка открывается, текст читается (редактор или .reader)',
          soft: true,
          fn: async () => {
            assert(S.offlineRec, 'офлайн-загрузка не удалась — читать нечего');
            await openNote(page, S.title);
            const info = await readOpenedNote(page);
            if (info.mode === 'editor') {
              assert(info.title === S.title, '#title офлайн не совпадает');
              assert((info.text || '').replace(/\r\n/g, '\n') === S.body, 'текст #body офлайн не совпадает');
            } else {
              const text = (info.text || '').replace(/\s+/g, ' ');
              assert(text.includes(S.marker), 'офлайн в режиме «' + info.mode + '» нет слова «' + S.marker + '»');
              assert(text.includes(S.title), 'офлайн нет названия заметки');
            }
            S.offlineMode = info.mode;
            await ensureList(page);
            return 'режим: ' + modeLabel(info.mode) + '; текст с «' + S.marker + '» на месте; вернулись к списку';
          },
        },
        {
          name: 'setOffline(false): сеть вернулась',
          fn: async () => {
            await context.setOffline(false);
            const ok = await waitFor(
              async () => {
                try {
                  return await page.evaluate(async () => {
                    try {
                      const r = await fetch('./manifest.webmanifest?online_probe=' + Date.now(), { cache: 'no-store' });
                      return r.ok;
                    } catch {
                      return false;
                    }
                  });
                } catch {
                  return false;
                }
              },
              { timeout: 6000, label: 'сеть после offline' },
            );
            assert(ok, 'после setOffline(false) сеть недоступна');
            net.phase = 'idle';
            server.setPhase('idle');
            return 'online; probe fetch → ok';
          },
        },
        {
          name: 'ошибок консоли/pageerror нет (SW/прогрев/offline)',
          soft: true,
          fn: async () => {
            const e = net.errorsIn(['sw', 'warm-reload', 'offline']);
            assertNoErrors(e, 'sw/warm-reload/offline');
            return 'console=0, pageerror=0';
          },
        },
      ],
      env,
    );

    // =========================================================== 5. Удаление
    phase('delete');
    await runSuite(
      label + ' · 5. Удаление',
      [
        {
          name: 'заметка открывается; #delete доступен (в режиме чтения — через кнопку редактирования)',
          fn: async () => {
            await openNote(page, S.title);
            let delVisible = await page.locator('#delete').isVisible().catch(() => false);
            if (!delVisible) {
              const how = await ensureEditor(page);
              S.editSwitchForDelete = how;
              delVisible = await page.locator('#delete').isVisible().catch(() => false);
            }
            assert(delVisible, '#delete не виден ни в карточке заметки, ни после перехода в редактор (ensureEditor=' + S.editSwitchForDelete + ')');
            return '#delete виден; режим: ' + modeLabel(await currentMode(page)) + (S.editSwitchForDelete ? '; ensureEditor=' + S.editSwitchForDelete : '');
          },
        },
        {
          name: 'отмена в confirm не удаляет заметку (остаёмся в заметке, IndexedDB без изменений)',
          fn: async () => {
            let dialog = null;
            page.once('dialog', async (d) => {
              dialog = { type: d.type(), message: d.message() };
              await d.dismiss();
            });
            await page.click('#delete');
            await waitFor(() => Promise.resolve(dialog !== null), { timeout: 3000, label: 'диалог confirm' });
            assert(dialog.type === 'confirm', 'диалог не confirm: ' + dialog.type);
            await sleep(200);
            assert(await page.locator('#back').isVisible(), 'после отмены confirm ушли из заметки');
            const snap = await readSnapshot(page);
            assert((snap.notes || []).some((n) => n.title === S.title), 'после отмены confirm заметка исчезла из IndexedDB');
            return 'confirm: «' + dialog.message + '»; отмена → заметка на месте (в IndexedDB ' + (snap.notes || []).length + ' заметки)';
          },
        },
        {
          name: 'принятие confirm удаляет заметку: пропала из списка и из IndexedDB',
          fn: async () => {
            page.once('dialog', (d) => d.accept());
            await page.click('#delete');
            await page.waitForSelector('.list', { state: 'visible', timeout: 5000 });
            await waitFor(
              async () => {
                const titles = await listTitles(page);
                return titles.length === 1 && !titles.some((t) => t.includes(S.title)) && titles.some((t) => t.includes('Добро пожаловать'));
              },
              { timeout: 4000, label: 'список без удалённой заметки' },
            );
            const snap = await waitFor(
              async () => {
                const s = await readSnapshot(page);
                return !(s.notes || []).some((n) => n.title === S.title) ? s : null;
              },
              { timeout: 3000, label: 'IndexedDB без удалённой заметки' },
            );
            assert((snap.notes || []).length === 1, 'в IndexedDB осталось ' + (snap.notes || []).length + ' заметок, ожидалась 1 (приветственная)');
            return 'в списке 1 заметка (приветственная); в IndexedDB 1 заметка; «' + S.title + '» удалена';
          },
        },
        {
          name: 'reload после удаления: удалённая заметка не возвращается',
          fn: async () => {
            const rec = await reloadAndWaitForList(env, 'reload-after-delete');
            const titles = await listTitles(page);
            assert(!titles.some((t) => t.includes(S.title)), 'удалённая заметка вернулась после reload');
            assert(titles.some((t) => t.includes('Добро пожаловать')), 'приветственная заметка пропала');
            return 'reload→список ' + fmtMs(rec.wallMs) + ' мс; в списке: ' + titles.length + ' (приветственная), удалённой нет';
          },
        },
        {
          name: 'ошибок консоли/pageerror нет (delete/reload)',
          fn: async () => {
            const e = net.errorsIn(['delete', 'reload-after-delete']);
            assertNoErrors(e, 'delete/reload-after-delete');
            net.phase = 'idle';
            return 'console=0, pageerror=0';
          },
        },
        {
          name: 'итог: за весь основной сценарий — 0 console errors и 0 pageerror',
          fn: async () => {
            const e = { console: net.consoleErrors, page: net.pageErrors, failed: net.failed };
            assertNoErrors(e, 'весь сценарий');
            return 'console=' + net.consoleErrors.length + ', pageerror=' + net.pageErrors.length + ', requestfailed=' + net.failed.length + (net.failed.length ? ' (' + net.failed.slice(0, 3).map((f) => shortUrl(f.url) + ' ' + f.failure).join('; ') + ')' : '');
          },
        },
      ],
      env,
    );
  } finally {
    try {
      await context.setOffline(false);
    } catch {
      /* ignore */
    }
    await context.close().catch(() => {});
    currentEnv = null;
  }

  return { env, S, net };
}

// ----------------------------------------------------------------------------- edge: холодный SW без прогрева
async function runEdgeColdOffline(browser, server, outDir) {
  const label = 'edge-sw-cold';
  const vp = VIEWPORTS.mobile;
  const context = await browser.newContext({ viewport: vp, isMobile: true, hasTouch: true, locale: 'ru-RU', colorScheme: 'dark', deviceScaleFactor: 2 });
  const page = await context.newPage();
  await installMetrics(context);
  const net = attachNet(page);
  const env = { label, view: 'mobile', page, context, net, server, screensDir: path.join(outDir, 'screens'), measurements: [] };
  const phase = (p) => {
    net.phase = p;
    server.setPhase(label + ':' + p);
  };
  try {
    phase('load');
    await runSuite(
      'edge · SW: установка без онлайн-прогрева (требование SPEC)',
      [
        {
          name: 'первая загрузка; SW активен и контролирует страницу БЕЗ reload',
          fn: async () => {
            await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
            await page.waitForSelector('.list .note', { state: 'visible', timeout: 10000 });
            const ready = await waitServiceWorkerReady(page, 10000);
            assert(ready.supported && !ready.timeout, 'SW не готов: ' + JSON.stringify(ready));
            assert(ready.active === 'activated', 'SW.active.state=' + ready.active);
            await waitFor(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 6000, label: 'controller' });
            return 'SW active, script=' + shortUrl(ready.scriptURL) + ', controller=true; reload после установки НЕ делали';
          },
        },
        {
          name: 'SPEC: сразу после установки SW хешированные JS/CSS уже лежат в precache',
          soft: true,
          fn: async () => {
            const inv = await cacheInventory(page);
            assert(inv.cacheNames.length > 0, 'Cache Storage пуст');
            assert(inv.missing.length === 0, 'в кэше [' + inv.cacheNames.join(', ') + '] нет: ' + inv.missing.map(shortUrl).join(', ') + '; всего URL в кэше: ' + inv.cached.length);
            return 'кэши: ' + inv.cacheNames.join(', ') + '; требуемых JS/CSS в кэше: ' + inv.required.length;
          },
        },
        {
          name: 'SPEC: setOffline(true)+reload сразу после установки SW поднимает приложение (без онлайн-прогрева)',
          soft: true,
          fn: async () => {
            phase('offline-cold');
            const errFrom = net.consoleErrors.length;
            await context.setOffline(true);
            let failure = null;
            try {
              const t0 = performance.now();
              await page.reload({ waitUntil: 'domcontentloaded', timeout: 12000 });
              await page.waitForSelector('.list .note', { state: 'visible', timeout: 5000 });
              const wallMs = Math.round((performance.now() - t0) * 10) / 10;
              return 'офлайн-страница поднялась за ' + wallMs + ' мс';
            } catch (e) {
              failure = errorText(e);
            }
            await page.screenshot({ path: path.join(env.screensDir, 'fail-edge-sw-cold-offline.png'), timeout: 4000 }).catch(() => {});
            const errs = net.consoleErrors.slice(errFrom).map((x) => String(x.text).slice(0, 140));
            const pageErrs = net.pageErrors.map((x) => String(x.text).slice(0, 140));
            const state = await page
              .evaluate(() => ({ appHtmlLen: (document.querySelector('#app')?.innerHTML || '').length, notes: document.querySelectorAll('.note').length, title: document.title }))
              .catch(() => null);
            throw new Error(
              'офлайн-reload после установки SW не поднял приложение: ' + failure + '; console errors: ' + (errs.slice(0, 3).join(' | ') || 'нет') + '; pageerrors: ' + (pageErrs.slice(0, 2).join(' | ') || 'нет') + '; #app innerHTML length=' + (state ? state.appHtmlLen : '?') + ', .note=' + (state ? state.notes : '?'),
            );
          },
        },
        {
          name: 'контроль: после возврата online и одного прогрева офлайн-reload работает',
          soft: true,
          fn: async () => {
            await context.setOffline(false);
            phase('warm');
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
            await page.waitForSelector('.list .note', { state: 'visible', timeout: 8000 });
            const inv = await waitFor(
              async () => {
                const i = await cacheInventory(page);
                return i.missing.length === 0 ? i : null;
              },
              { timeout: 5000, label: 'JS/CSS в кэше после прогрева' },
            );
            phase('offline-warm');
            await context.setOffline(true);
            try {
              const t0 = performance.now();
              await page.reload({ waitUntil: 'domcontentloaded', timeout: 12000 });
              await page.waitForSelector('.list .note', { state: 'visible', timeout: 5000 });
              const wallMs = Math.round((performance.now() - t0) * 10) / 10;
              assert(await page.evaluate(() => !!navigator.serviceWorker.controller), 'нет controller');
              return 'после 1 онлайн-reload: JS/CSS в кэше (' + inv.required.length + '); офлайн-reload → список за ' + wallMs + ' мс';
            } finally {
              await context.setOffline(false);
            }
          },
        },
      ],
      env,
    );
  } finally {
    try {
      await context.setOffline(false);
    } catch {
      /* ignore */
    }
    await context.close().catch(() => {});
  }
  return { env, net };
}

// ----------------------------------------------------------------------------- edge: две заметки в одну минуту
async function runEdgeTwoNotes(browser, server, outDir) {
  const label = 'edge-two-notes';
  const vp = VIEWPORTS.mobile;
  const context = await browser.newContext({ viewport: vp, isMobile: true, hasTouch: true, locale: 'ru-RU', colorScheme: 'dark', deviceScaleFactor: 2 });
  const page = await context.newPage();
  await installMetrics(context);
  const net = attachNet(page);
  const env = { label, view: 'mobile', page, context, net, server, screensDir: path.join(outDir, 'screens'), measurements: [] };
  const phase = (p) => {
    net.phase = p;
    server.setPhase(label + ':' + p);
  };
  const titleA = 'QA A ' + RUN_TAG + 'a';
  const titleB = 'QA B ' + RUN_TAG + 'b';
  try {
    phase('load');
    await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForSelector('.list .note', { state: 'visible', timeout: 10000 });
    await runSuite(
      'edge · Две заметки в одну минуту (путь новой заметки = «Заметка ДД.ММ, ЧЧ:ММ.md»)',
      [
        {
          name: 'подготовка: первая заметка A создана и сохранена, вернулись к списку (всё в одну минуту)',
          fn: async () => {
            const left = 60 - new Date().getSeconds();
            if (left < 12) await sleep((left + 1) * 1000);
            phase('create-a');
            await page.click('#new');
            await page.waitForSelector('#body', { state: 'visible', timeout: 5000 });
            await page.fill('#title', titleA);
            await page.fill('#body', 'Первая заметка');
            await waitFor(
              async () => {
                const s = await readSnapshot(page);
                return (s.notes || []).some((n) => n.title === titleA && n.body === 'Первая заметка');
              },
              { timeout: 6000, label: 'A в IndexedDB' },
            );
            await page.click('#back');
            await page.waitForSelector('.list .note', { state: 'visible', timeout: 5000 });
            return 'заметка A сохранена; до конца минуты ' + (60 - new Date().getSeconds()) + ' с';
          },
        },
        {
          name: 'повторный #new в ту же минуту: открывается редактор новой заметки B (или пользователю показана ошибка)',
          soft: true,
          fn: async () => {
            phase('create-b');
            const minutePath = 'Заметка ' + new Date().toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '.md';
            await page.click('#new');
            const opened = await page
              .waitForSelector('#body', { state: 'visible', timeout: 2500 })
              .then(() => true)
              .catch(() => false);
            if (opened) {
              const v = await page.inputValue('#title');
              await page.fill('#title', titleB);
              await page.fill('#body', 'Вторая заметка');
              await waitFor(
                async () => {
                  const s = await readSnapshot(page);
                  return (s.notes || []).some((n) => n.title === titleB);
                },
                { timeout: 6000, label: 'B в IndexedDB' },
              );
              return 'вторая заметка открылась в редакторе и сохранилась (title по умолчанию «' + v + '»)';
            }
            const feedback = await page.evaluate(() => {
              const text = (document.body.innerText || '').replace(/\s+/g, ' ');
              const alert = document.querySelector('[role="alert"], .error, .toast, .notice');
              return { alert: alert ? alert.textContent.trim().slice(0, 140) : null, hasErrorWord: /уже есть|ошибк|не удалось/i.test(text) };
            });
            const snap = await readSnapshot(page);
            throw new Error(
              'после #new редактор не открылся (остались на списке), сообщения об ошибке нет (role=alert: ' + (feedback.alert || 'нет') + ', текст с «ошибк»: ' + feedback.hasErrorWord + '); заметок в IndexedDB: ' + (snap.notes || []).length + '; путь новой заметки «' + minutePath + '» уже занят заметкой A',
            );
          },
        },
      ],
      env,
    );
  } finally {
    await context.close().catch(() => {});
  }
  return { env, net };
}

// ----------------------------------------------------------------------------- edge: удаление последней заметки
async function runEdgeLastNote(browser, server, outDir) {
  const label = 'edge-last-note';
  const vp = VIEWPORTS.mobile;
  const context = await browser.newContext({ viewport: vp, isMobile: true, hasTouch: true, locale: 'ru-RU', colorScheme: 'dark', deviceScaleFactor: 2 });
  const page = await context.newPage();
  await installMetrics(context);
  const net = attachNet(page);
  const env = { label, view: 'mobile', page, context, net, server, screensDir: path.join(outDir, 'screens'), measurements: [] };
  const phase = (p) => {
    net.phase = p;
    server.setPhase(label + ':' + p);
  };
  try {
    phase('load');
    await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForSelector('.list .note', { state: 'visible', timeout: 10000 });
    await runSuite(
      'edge · Удаление последней (приветственной) заметки',
      [
        {
          name: 'подготовка: единственная заметка удалена; список и IndexedDB пусты',
          fn: async () => {
            const titles0 = await listTitles(page);
            assert(titles0.length === 1 && titles0[0].includes('Добро пожаловать'), 'ожидалась одна приветственная заметка, а в списке: ' + titles0.length);
            await openNote(page, 'Добро пожаловать');
            let del = await page.locator('#delete').isVisible().catch(() => false);
            if (!del) {
              await ensureEditor(page);
              del = await page.locator('#delete').isVisible().catch(() => false);
            }
            assert(del, '#delete не виден');
            page.once('dialog', (d) => d.accept());
            await page.click('#delete');
            await waitFor(async () => (await page.locator('.list .note').count()) === 0, { timeout: 5000, label: 'пустой список после удаления' });
            const snap = await readSnapshot(page);
            assert((snap.notes || []).length === 0, 'в IndexedDB осталось ' + (snap.notes || []).length + ' заметок');
            const emptyText = ((await page.locator('.empty').textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
            return 'список пуст (.empty: «' + emptyText.slice(0, 90) + '»), IndexedDB: 0 заметок';
          },
        },
        {
          name: 'после reload список остаётся пустым (удалённая последняя заметка не возвращается)',
          soft: true,
          fn: async () => {
            phase('reload');
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
            await page.waitForSelector('#app > *', { state: 'visible', timeout: 8000 });
            await sleep(700);
            const titles = await listTitles(page);
            assert(titles.length === 0, 'после reload снова ' + titles.length + ' заметк(и): «' + titles.map((t) => t.slice(0, 60)).join(' / ') + '» — приветственная пересоздана, хотя пользователь её удалил');
            return 'список пуст';
          },
        },
      ],
      env,
    );
  } finally {
    await context.close().catch(() => {});
  }
  return { env, net };
}

// ----------------------------------------------------------------------------- отчёт
function mdCell(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .slice(0, 700);
}

function renderReport(ctx) {
  const { opts, startedAt, finishedAt, baseUrl, chromeVersion, pwVersion, nodeVersion, buildBefore, buildAfter, buildChanged, sources, results: res, measurements, errorReports, screenshots, knownIssues } = ctx;
  const passN = res.filter((r) => r.status === 'PASS').length;
  const failN = res.filter((r) => r.status === 'FAIL').length;
  const skipN = res.filter((r) => r.status === 'SKIP').length;
  const L = [];
  const push = (...a) => L.push(...a);

  push('# Lava Own PWA — отчёт e2e smoke', '');
  push('- Прогон: ' + startedAt.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' }) + ' → ' + finishedAt.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' }) + ' (MSK)');
  push('- Команда: `node tests/own-pwa/smoke.mjs`');
  push('- Сервер: ' + baseUrl + ' (статика из ' + opts.dist + ', Cache-Control: no-store)');
  push('- Chrome ' + chromeVersion + ', playwright-core ' + pwVersion + ', Node ' + nodeVersion + ', headless=' + (!opts.headed));
  push('- Вьюпорты: 390×844 (isMobile, DPR 2) и 1440×900 (DPR 1)' + (opts.noDesktop ? ' — desktop пропущен флагом' : '') + (opts.noEdges ? '; edge-проверки пропущены флагом' : ''));
  push('- RUN_TAG: `' + RUN_TAG + '`', '');

  push('## Итог', '');
  push('| PASS | FAIL | SKIP | Всего | Exit code |', '|---|---|---|---|---|');
  push('| ' + passN + ' | ' + failN + ' | ' + skipN + ' | ' + res.length + ' | ' + (failN > 0 ? 1 : 0) + ' |', '');

  push('## Сборка `own-pwa-dist` (снимок на старте)', '');
  push('| Файл | Байт | Gzip | SHA-256 (12) |', '|---|---|---|---|');
  for (const f of buildBefore) {
    const gz = f.gzipBytes === null || f.gzipBytes === undefined ? '—' : f.gzipBytes + ' (' + fmtKb(f.gzipBytes) + ')';
    push('| ' + f.rel + ' | ' + f.bytes + ' | ' + gz + ' | ' + f.sha256.slice(0, 12) + ' |');
  }
  push('');
  if (buildChanged) {
    push('> ⚠ **Папка сборки изменилась во время прогона.** Снимок на старте отличается от снимка после прогона; результаты относятся к сборке на старте.', '');
    push('| Файл | Было байт | Стало байт | SHA-256 (12) после |', '|---|---|---|---|');
    for (const f of buildAfter) push('| ' + f.rel + ' | ' + ((buildBefore.find((b) => b.rel === f.rel) || {}).bytes ?? '—') + ' | ' + f.bytes + ' | ' + f.sha256.slice(0, 12) + ' |');
    push('');
  } else {
    push('Сборка во время прогона не менялась (хеши до/после совпали).', '');
  }
  push('<details><summary>Снимок исходников для сверки (не анализируется тестом)</summary>', '');
  for (const s of sources) push('- `' + s.rel + '` — ' + s.bytes + ' Б, sha256 ' + s.sha256.slice(0, 12));
  push('', '</details>', '');

  push('## Проверки', '');
  push('| # | Статус | Проверка | Детали |', '|---|---|---|---|');
  res.forEach((r, i) => push('| ' + (i + 1) + ' | ' + r.status + ' | ' + mdCell(r.name) + ' | ' + mdCell(r.detail) + ' |'));
  push('');

  push('## Метрики', '');
  push('wall — Node: от начала reload/goto до видимой `.list .note`; in-page — performance.now() от навигации. JS/CSS/HTML — decoded body length ответов страницы (Playwright response.body()); для SW-ответов может быть недоступен — тогда 0/«—».', '');
  push('| Сценарий | Вьюпорт | wall, мс | DCL, мс | список, мс | заметка, мс | FCP, мс | JS, Б | CSS, Б | HTML, Б | console/page/failed |', '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const m of measurements) {
    const ip = m.inpage || {};
    push(
      '| ' + m.label + ':' + m.phase + ' | ' + m.view + ' | ' + fmtMs(m.wallMs) + ' | ' + fmtMs(ip.domContentLoadedEventEnd) + ' | ' + fmtMs(ip.listAt) + ' | ' + fmtMs(ip.noteAt) + ' | ' + fmtMs(ip.fcp) + ' | ' + m.jsBytes + ' | ' + m.cssBytes + ' | ' + m.htmlBytes + ' | ' + m.errors.console + '/' + m.errors.page + '/' + m.errors.failed + ' |',
    );
  }
  push('');

  push('### Ответы JS/CSS/Document по фазам', '');
  for (const m of measurements) {
    if (!m.jsResponses.length && !m.cssResponses.length && !m.documentResponses.length) continue;
    push('- **' + m.label + ':' + m.phase + '** — JS: ' + (m.jsResponses.map((r) => '`' + r.file.split('/').pop() + '` ' + (r.bytes === null ? '?' : r.bytes) + ' Б' + (r.fromSW ? ' (SW)' : ' (сеть)') + ' HTTP ' + r.status + (r.bodyError ? ' bodyErr: ' + r.bodyError : '')).join('; ') || '—') + '; CSS: ' + (m.cssResponses.map((r) => '`' + r.file.split('/').pop() + '` ' + (r.bytes === null ? '?' : r.bytes) + ' Б' + (r.fromSW ? ' (SW)' : ' (сеть)') + ' HTTP ' + r.status + (r.bodyError ? ' bodyErr: ' + r.bodyError : '')).join('; ') || '—') + '; HTML: ' + (m.documentResponses.map((r) => (r.bytes === null ? '?' : r.bytes) + ' Б' + (r.fromSW ? ' (SW)' : ' (сеть)')).join('; ') || '—'));
  }
  push('');

  push('## Ошибки консоли и страницы', '');
  let anyErr = false;
  for (const er of errorReports) {
    const total = er.console.length + er.page.length + er.failed.length;
    if (!total) continue;
    anyErr = true;
    push('- **' + er.label + '**: console=' + er.console.length + ', pageerror=' + er.page.length + ', requestfailed=' + er.failed.length);
    for (const c of er.console.slice(0, 12)) push('  - console [' + c.phase + ']: ' + mdCell(c.text));
    for (const p of er.page.slice(0, 12)) push('  - pageerror [' + p.phase + ']: ' + mdCell(p.text));
    for (const f of er.failed.slice(0, 12)) push('  - requestfailed [' + f.phase + '] ' + shortUrl(f.url) + ' — ' + f.failure);
  }
  if (!anyErr) push('Ошибок нет ни в одном контексте.', '');
  else push('');

  push('## Скриншоты', '');
  if (screenshots.length) {
    for (const s of screenshots) push('- `screens/' + s + '`');
    push('');
    for (const s of ['01-load-mobile.png', '02-editor-mobile.png', '03-drawer-mobile.png', '04-search-mobile.png', '06-load-desktop.png']) {
      if (screenshots.includes(s)) push('![ ' + s + ' ](screens/' + s + ')', '');
    }
  } else push('Скриншотов нет.', '');

  if (knownIssues && knownIssues.trim()) {
    push('---', '', knownIssues.trim(), '');
  }

  push('---', '');
  push('_Отчёт сгенерирован `tests/own-pwa/smoke.mjs`; машинные данные — в `report.json`._');
  return L.join('\n') + '\n';
}

// ----------------------------------------------------------------------------- main
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(opts.dist, 'index.html'))) {
    console.error('Нет index.html в ' + opts.dist);
    process.exit(2);
  }
  const screensDir = path.join(opts.outDir, 'screens');
  await fsp.mkdir(screensDir, { recursive: true });
  if (!opts.keepScreens) {
    for (const f of await fsp.readdir(screensDir)) {
      if (/^(\d\d-|fail-|edge-).*\.png$/i.test(f)) await fsp.rm(path.join(screensDir, f), { force: true });
    }
  }

  const startedAt = new Date();
  const buildBefore = snapshotBuild(opts.dist);
  const sources = snapshotSources();

  const pw = await import(DEFAULTS.playwright);
  const chromium = pw.chromium;
  if (!chromium) throw new Error('playwright-core: нет экспорта chromium');
  const browser = await chromium.launch({ executablePath: DEFAULTS.chrome, headless: !opts.headed });
  const chromeVersion = await browser.version();
  let pwVersion = '?';
  try {
    pwVersion = JSON.parse(fs.readFileSync(new URL('./package.json', DEFAULTS.playwright), 'utf8')).version;
  } catch {
    /* ignore */
  }

  const server = await createStaticServer(opts.dist);
  console.log('Lava Own smoke • ' + server.url + ' • dist=' + opts.dist + ' • RUN_TAG=' + RUN_TAG);

  const measurements = [];
  const errorReports = [];
  const flows = [];
  try {
    const mobile = await runCoreFlow(browser, server, opts.outDir, { label: 'mobile', view: 'mobile', shots: MOBILE_SHOTS });
    flows.push(mobile);
    if (!opts.noDesktop) {
      const desktop = await runCoreFlow(browser, server, opts.outDir, { label: 'desktop', view: 'desktop', shots: DESKTOP_SHOTS });
      flows.push(desktop);
    }
    if (!opts.noEdges) {
      flows.push(await runEdgeColdOffline(browser, server, opts.outDir));
      flows.push(await runEdgeTwoNotes(browser, server, opts.outDir));
      flows.push(await runEdgeLastNote(browser, server, opts.outDir));
    }
  } finally {
    await browser.close().catch(() => {});
    await server.close();
  }

  for (const f of flows) {
    measurements.push(...(f.env.measurements || []));
    errorReports.push({ label: f.env.label, console: f.net.consoleErrors, page: f.net.pageErrors, failed: f.net.failed });
  }

  const buildAfter = snapshotBuild(opts.dist);
  const sig = (arr) => arr.map((f) => f.rel + ':' + f.bytes + ':' + f.sha256).join('|');
  const buildChanged = sig(buildBefore) !== sig(buildAfter);
  const finishedAt = new Date();

  let knownIssues = '';
  try {
    knownIssues = fs.readFileSync(path.join(opts.outDir, 'known-issues.md'), 'utf8');
  } catch {
    /* файла может не быть */
  }

  const passN = results.filter((r) => r.status === 'PASS').length;
  const failN = results.filter((r) => r.status === 'FAIL').length;
  const skipN = results.filter((r) => r.status === 'SKIP').length;

  const reportMd = renderReport({
    opts,
    startedAt,
    finishedAt,
    baseUrl: server.url,
    chromeVersion,
    pwVersion,
    nodeVersion: process.version,
    buildBefore,
    buildAfter,
    buildChanged,
    sources,
    results,
    measurements,
    errorReports,
    screenshots: screenshotsTaken,
    knownIssues,
  });
  await fsp.writeFile(path.join(opts.outDir, 'report.md'), reportMd, 'utf8');
  await fsp.writeFile(
    path.join(opts.outDir, 'report.json'),
    JSON.stringify(
      {
        meta: {
          startedAt: startedAt.toISOString(),
          finishedAt: finishedAt.toISOString(),
          command: 'node tests/own-pwa/smoke.mjs',
          url: server.url,
          dist: opts.dist,
          chrome: chromeVersion,
          playwrightCore: pwVersion,
          node: process.version,
          headless: !opts.headed,
          runTag: RUN_TAG,
          buildChanged,
        },
        summary: { pass: passN, fail: failN, skip: skipN, total: results.length, exitCode: failN > 0 ? 1 : 0 },
        buildBefore,
        buildAfter,
        sources,
        checks: results,
        measurements,
        errors: errorReports,
        screenshots: screenshotsTaken,
      },
      null,
      2,
    ),
    'utf8',
  );

  console.log('');
  console.log('─── Метрики (кратко) ───');
  for (const m of measurements) {
    const ip = m.inpage || {};
    console.log(
      [m.label + ':' + m.phase, 'wall=' + fmtMs(m.wallMs) + 'ms', 'inpage noteAt=' + fmtMs(ip.noteAt) + 'ms', 'dcl=' + fmtMs(ip.domContentLoadedEventEnd) + 'ms', 'JS=' + m.jsBytes + 'B', 'CSS=' + m.cssBytes + 'B', 'err=' + (m.errors.console + m.errors.page)].join('  '),
    );
  }
  console.log('');
  console.log('ИТОГ: PASS ' + passN + ' · FAIL ' + failN + ' · SKIP ' + skipN + ' · всего ' + results.length + ' · exit=' + (failN > 0 ? 1 : 0));
  console.log('Отчёт: ' + path.join(opts.outDir, 'report.md'));
  console.log('Скриншоты: ' + screensDir);

  process.exitCode = failN > 0 ? 1 : 0;
}

main().catch((e) => {
  console.error('FATAL: ' + (e && e.stack ? e.stack : e));
  process.exitCode = 1;
});
