// Lava Own: npm run own:build
// 1) Vite собирает own-pwa → own-pwa-dist (конфиг own-pwa/vite.config.ts, base './', emptyOutDir).
// 2) Генерируется own-pwa-dist/sw.js: имя кэша = sha256(шаблон SW + все файлы сборки),
//    precache = './', index.html, все хешированные JS/CSS, manifest, иконки (всё, кроме sw.js).
// 3) В конце проверяется бюджет веса (own-budget.mjs); превышение → exit code 1.
// Зависимостей нет: только node:* и установленный Vite из node_modules.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBudget } from './own-budget.mjs';
import {
  SW_CACHE_PREFIX,
  SW_SOURCE_TEMPLATE,
  SW_TEMPLATE_VERSION,
  renderServiceWorker,
} from './own-sw-template.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'own-pwa-dist');
const config = 'own-pwa/vite.config.ts';

// Без них сборка неполная: SW обязан их прекэшировать.
const REQUIRED_FILES = ['index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

async function walk(dir, base = dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full, base)));
    else files.push(relative(base, full).split(sep).join('/'));
  }
  return files;
}

function resolveViteBin() {
  const candidates = [];
  try {
    const require = createRequire(import.meta.url);
    const pkgPath = require.resolve('vite/package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin && pkg.bin.vite;
    if (bin) candidates.push(join(dirname(pkgPath), bin));
  } catch {
    // попробуем путь по умолчанию ниже
  }
  candidates.push(join(root, 'node_modules', 'vite', 'bin', 'vite.js'));
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error('Vite не найден в node_modules. Выполните npm install.');
  return found;
}

async function main() {
  console.log('▸ Vite build: own-pwa → own-pwa-dist');
  const vite = spawnSync(process.execPath, [resolveViteBin(), 'build', '--config', config], {
    cwd: root,
    stdio: 'inherit',
  });
  if (vite.error) throw vite.error;
  if (vite.status !== 0) {
    console.error(`✗ own:build: Vite завершился с кодом ${vite.status ?? 'signal'} — sw.js не обновлялся.`);
    process.exitCode = vite.status || 1;
    return;
  }

  if (!existsSync(dist)) {
    console.error('✗ own:build: после Vite нет каталога own-pwa-dist.');
    process.exitCode = 1;
    return;
  }

  // Всё, что лежит в dist, кроме самого sw.js, попадает в precache.
  // sw.js (и dev-заглушка из public/) в хеш и precache не входит: файл генерируется ниже.
  const files = (await walk(dist)).filter((file) => file !== 'sw.js').sort();

  const problems = [];
  for (const name of REQUIRED_FILES) {
    if (!files.includes(name)) problems.push(`нет обязательного файла ${name}`);
  }
  if (!files.some((file) => /^assets\/.+\.js$/.test(file))) problems.push('нет JS-бандла в assets/');
  if (!files.some((file) => /^assets\/.+\.css$/.test(file))) problems.push('нет CSS-бандла в assets/');
  if (problems.length > 0) {
    console.error('✗ own:build: сборка неполная — ' + problems.join('; ') + '. sw.js не записан.');
    process.exitCode = 1;
    return;
  }

  // Имя кэша зависит от содержимого: шаблон SW + версия + каждый precache-файл (путь и байты).
  // Изменился любой ассет или шаблон → новое имя → новая установка SW → старый кэш удаляется.
  const hash = createHash('sha256');
  hash.update(`lava-own-sw-template:${SW_TEMPLATE_VERSION}\n`);
  hash.update(SW_SOURCE_TEMPLATE);
  for (const file of files) {
    hash.update(`\0${file}\0`);
    hash.update(await readFile(join(dist, file)));
  }
  const version = hash.digest('hex').slice(0, 12);
  const cacheName = `${SW_CACHE_PREFIX}${version}`;
  const precache = ['./', ...files.map((file) => `./${file}`)];
  const worker = renderServiceWorker({ cacheName, precache });

  await writeFile(join(dist, 'sw.js'), worker, 'utf8');

  console.log('');
  console.log(`✓ own-pwa-dist/sw.js: кэш ${cacheName}, precache ${precache.length} URL:`);
  for (const url of precache) console.log(`    ${url}`);
  console.log('');

  const ok = await checkBudget({ dist });
  if (!ok) {
    console.error('✗ own:build: бюджет веса превышен — сборка не принята (см. таблицу выше).');
    process.exitCode = 1;
    return;
  }
  console.log('✓ own:build: готово — own-pwa-dist (оболочка + sw.js)');
}

main().catch((error) => {
  console.error('✗ own:build: ' + (error && error.stack ? error.stack : error));
  process.exitCode = 1;
});
