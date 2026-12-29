// Lava Own: бюджет веса первого экрана (SPEC docs/own-pwa/SPEC.md).
// Считает raw и gzip (node:zlib, level 9) для ВСЕХ .js и .css в own-pwa-dist, включая sw.js.
// Лимиты жёсткие: JS ≤ 25 КБ gzip, CSS ≤ 8 КБ gzip (1 КБ = 1024 Б). Превышение → exit code 1.
// Legacy-сборка (dist/) не учитывается.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

export const LIMITS = {
  JS: { gzip: 25 * 1024 },
  CSS: { gzip: 8 * 1024 },
};

// Тот же уровень, что у gzip-size/size-limit по умолчанию.
export const GZIP_LEVEL = 9;

export const DIST_DIR = fileURLToPath(new URL('../own-pwa-dist', import.meta.url));

const kb = (bytes) => (bytes / 1024).toFixed(2);

async function listMeasuredFiles(dist) {
  const found = [];
  async function walk(dir, isRoot) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (isRoot && error.code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, false);
      else if (/\.(js|css)$/i.test(entry.name)) found.push(full);
    }
  }
  await walk(dist, true);
  return found.sort();
}

/**
 * Измеряет все JS и CSS в каталоге сборки.
 * @param {string} dist
 * @returns {Promise<{ rows: {file: string, type: 'JS'|'CSS', raw: number, gzip: number}[], totals: Record<'JS'|'CSS', {raw: number, gzip: number, files: number}> }>}
 */
export async function measure(dist = DIST_DIR) {
  const rows = [];
  const totals = {
    JS: { raw: 0, gzip: 0, files: 0 },
    CSS: { raw: 0, gzip: 0, files: 0 },
  };
  for (const full of await listMeasuredFiles(dist)) {
    const bytes = await readFile(full);
    const type = full.toLowerCase().endsWith('.css') ? 'CSS' : 'JS';
    const row = {
      file: relative(dist, full).split(sep).join('/'),
      type,
      raw: bytes.length,
      gzip: gzipSync(bytes, { level: GZIP_LEVEL }).length,
    };
    rows.push(row);
    totals[type].raw += row.raw;
    totals[type].gzip += row.gzip;
    totals[type].files += 1;
  }
  return { rows, totals };
}

/**
 * Печатает таблицу и проверяет лимиты. Возвращает true, если бюджет соблюдён.
 * @param {{ dist?: string, log?: (line: string) => void }} [options]
 */
export async function checkBudget({ dist = DIST_DIR, log = console.log } = {}) {
  const { rows, totals } = await measure(dist);
  if (rows.length === 0) {
    console.error('✗ own:budget: в own-pwa-dist нет ни одного .js/.css. Сначала выполните: npm run own:build');
    return false;
  }

  const fileWidth = Math.max('Файл'.length, ...rows.map((row) => row.file.length));
  const typeWidth = 4;
  const numWidth = 10;

  log(`Бюджет Lava Own — gzip level ${GZIP_LEVEL}, все .js/.css из own-pwa-dist (включая sw.js), 1 КБ = 1024 Б`);
  log('');
  log(
    `${'Файл'.padEnd(fileWidth)}  ${'Тип'.padEnd(typeWidth)}  ${'Raw, Б'.padStart(numWidth)}  ${'Gzip, Б'.padStart(numWidth)}  ${'Gzip, КБ'.padStart(9)}`,
  );
  log(`${'-'.repeat(fileWidth)}  ${'-'.repeat(typeWidth)}  ${'-'.repeat(numWidth)}  ${'-'.repeat(numWidth)}  ${'-'.repeat(9)}`);
  for (const row of rows) {
    log(
      `${row.file.padEnd(fileWidth)}  ${row.type.padEnd(typeWidth)}  ${String(row.raw).padStart(numWidth)}  ${String(row.gzip).padStart(numWidth)}  ${kb(row.gzip).padStart(9)}`,
    );
  }
  log('');

  let ok = true;
  for (const type of ['JS', 'CSS']) {
    const total = totals[type];
    const limit = LIMITS[type];
    const over = total.gzip > limit.gzip;
    if (over) ok = false;
    log(
      `Итого ${type.padEnd(3)} (${total.files} файл.): raw ${total.raw} Б, gzip ${total.gzip} Б = ${kb(total.gzip)} КБ ` +
        `при лимите ${kb(limit.gzip)} КБ — ${over ? 'ПРЕВЫШЕН' : 'OK'}`,
    );
  }
  log('');
  log(ok ? '✓ Бюджет соблюдён: JS ≤ 25 КБ gzip, CSS ≤ 8 КБ gzip' : '✗ Бюджет превышен: поднимать лимиты нельзя, уменьшайте вес');
  return ok;
}

const isCli = Boolean(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isCli) {
  checkBudget()
    .then((ok) => {
      if (!ok) process.exitCode = 1;
    })
    .catch((error) => {
      console.error('✗ own:budget: ' + (error && error.stack ? error.stack : error));
      process.exitCode = 1;
    });
}
