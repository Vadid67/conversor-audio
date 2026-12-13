/**
 * Lanzador y servidor local del Conversor de Audio (sin dependencias).
 *
 *   node scripts/servir.mjs                 abre la app (arranca el servidor si no está en marcha)
 *   node scripts/servir.mjs --servidor      solo el servidor, en primer plano
 *   --puerto 8020                           puerto (por defecto 8020)
 *   --sin-navegador                         no abre ninguna ventana
 *
 * Sirve la carpeta dist/ solo en este ordenador (127.0.0.1). La página avisa cada pocos
 * segundos en /latido; cuando se cierra la ventana, el servidor se apaga solo.
 */
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, get } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(ROOT, 'dist');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const PORT = Number(value('--puerto', '8020'));
const URL_APP = `http://127.0.0.1:${PORT}/`;
/** Si no hay señales de la página durante tanto tiempo, el servidor se apaga. */
const IDLE_MS = 3 * 60 * 1000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json',
};

function ping() {
  return new Promise((ok) => {
    const req = get(`${URL_APP}latido`, { timeout: 1500 }, (res) => {
      res.resume();
      ok(res.statusCode === 204);
    });
    req.on('error', () => ok(false));
    req.on('timeout', () => {
      req.destroy();
      ok(false);
    });
  });
}

function openWindow() {
  // Ventana propia de Edge (o Chrome) sin barras, como una aplicación.
  const tries = [
    ['msedge', [`--app=${URL_APP}`, '--window-size=1320,860']],
    ['chrome', [`--app=${URL_APP}`, '--window-size=1320,860']],
  ];
  const next = (i) => {
    if (i >= tries.length) {
      spawn('cmd', ['/c', 'start', '', URL_APP], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return;
    }
    const [exe, a] = tries[i];
    const child = spawn('cmd', ['/c', 'start', '', exe, ...a], { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('exit', (code) => code && next(i + 1));
    child.unref();
  };
  next(0);
}

function startServer() {
  if (!existsSync(join(DIST, 'index.html'))) {
    console.error('Falta la carpeta dist: hay que compilar la app (node node_modules/vite/bin/vite.js build).');
    process.exit(2);
  }
  let lastSeen = Date.now();
  const server = createServer((req, res) => {
    lastSeen = Date.now();
    const url = new URL(req.url ?? '/', URL_APP);
    if (url.pathname === '/latido') {
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(DIST, rel));
    if (file !== DIST && !file.startsWith(DIST + sep)) {
      res.writeHead(403).end('Prohibido');
      return;
    }
    if (!existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
      return;
    }
    const size = statSync(file).size;
    const ext = extname(file).toLowerCase();
    const big = rel.startsWith('/ffmpeg/') || rel.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      'Content-Length': size,
      'Cache-Control': big ? 'public, max-age=86400' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    createReadStream(file).pipe(res);
  });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`El puerto ${PORT} ya está en uso.`);
      process.exit(3);
    }
    throw e;
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Conversor de Audio en ${URL_APP}`);
    if (!flag('--sin-navegador') && flag('--servidor') && process.stdout.isTTY) console.log('Ctrl+C para parar.');
  });
  if (!flag('--sin-latido')) {
    setInterval(() => {
      if (Date.now() - lastSeen > IDLE_MS) {
        console.log('Sin actividad: se apaga el servidor.');
        process.exit(0);
      }
    }, 15_000).unref();
  }
}

async function main() {
  if (flag('--servidor') || flag('--sin-navegador')) {
    startServer();
    return;
  }
  // Modo lanzador: si el servidor no está, arrancarlo en segundo plano y abrir la ventana.
  if (!(await ping())) {
    spawn(process.execPath, [fileURLToPath(import.meta.url), '--servidor', '--puerto', String(PORT)], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    for (let i = 0; i < 40 && !(await ping()); i++) await new Promise((r) => setTimeout(r, 150));
    if (!(await ping())) {
      console.error('No se pudo arrancar el servidor.');
      process.exit(1);
    }
  }
  openWindow();
}

main();
