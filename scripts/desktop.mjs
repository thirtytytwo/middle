import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');
const PORT = Number(process.env.VIBE_PORT) || 18321;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

function findBrowser() {
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

function ping(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/__vibe_ping`, { timeout: 600 }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(res.statusCode === 200 && body.trim() === 'vibe-jianying'));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function ensureBuilt() {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    console.log('正在首次构建 Vibe剪映...');
    execSync('npm run build', { cwd: root, stdio: 'inherit' });
  }
}

function launchClient(url) {
  const browser = findBrowser();
  const profileDir = path.join(process.env.LOCALAPPDATA || path.join(root, '.app-data'), 'VibeJianYing', 'profile');
  fs.mkdirSync(profileDir, { recursive: true });
  if (browser) {
    const child = spawn(
      browser,
      [
        `--app=${url}`,
        `--user-data-dir=${profileDir}`,
        '--window-size=1480,920',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-features=Translate',
      ],
      { detached: false, stdio: 'ignore' },
    );
    return child;
  }
  // fallback to default system handler
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  return null;
}

async function main() {
  ensureBuilt();

  // If already running on preferred port, just open the client window and exit
  if (await ping(PORT)) {
    console.log(`Vibe剪映已在运行: http://127.0.0.1:${PORT}`);
    launchClient(`http://127.0.0.1:${PORT}`);
    return;
  }

  let activeClients = 0;
  let hadClient = false;
  let shutdownTimer = null;

  const scheduleShutdown = (delayMs = 3500) => {
    if (shutdownTimer) clearTimeout(shutdownTimer);
    shutdownTimer = setTimeout(() => {
      if (activeClients === 0) {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 500);
      }
    }, delayMs);
  };

  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];

    if (reqUrl === '/__vibe_ping') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('vibe-jianying');
      return;
    }

    if (reqUrl === '/__vibe_life') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': ok\n\n');
      activeClients++;
      hadClient = true;
      if (shutdownTimer) {
        clearTimeout(shutdownTimer);
        shutdownTimer = null;
      }
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => {
        clearInterval(keepAlive);
        activeClients = Math.max(0, activeClients - 1);
        if (activeClients === 0) scheduleShutdown(3500);
      });
      return;
    }

    const rel = reqUrl === '/' ? 'index.html' : reqUrl.replace(/^\/+/, '');
    const safePath = path.normalize(path.join(distDir, rel));
    if (!safePath.startsWith(distDir) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ext = path.extname(safePath).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';

    if (rel === 'index.html') {
      let html = fs.readFileSync(safePath, 'utf-8');
      const hook = `<script>(function(){try{var es=new EventSource('/__vibe_life');window.addEventListener('beforeunload',function(){es.close();});}catch(e){}})();</script>`;
      html = html.replace('</body>', `${hook}</body>`);
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }

    res.writeHead(200, { 'Content-Type': mime });
    fs.createReadStream(safePath).pipe(res);
  });

  await new Promise((resolve, reject) => {
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        server.listen(0, '127.0.0.1', resolve);
      } else {
        reject(err);
      }
    });
    server.listen(PORT, '127.0.0.1', resolve);
  });

  const actualPort = server.address().port;
  const url = `http://127.0.0.1:${actualPort}`;
  console.log(`Vibe剪映客户端已启动: ${url}`);

  if (process.env.VIBE_NO_OPEN === '1') return;

  const child = launchClient(url);
  if (child) {
    child.on('exit', () => {
      // Wait briefly in case Edge/Chrome handed off to an existing process
      if (hadClient && activeClients === 0) scheduleShutdown(1500);
      else if (!hadClient) scheduleShutdown(8000);
    });
  }
}

main().catch((err) => {
  console.error('启动失败:', err);
  process.exit(1);
});
