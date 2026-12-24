// Serves tests/pages and opens Chromium with the built extension loaded.
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

function serve() {
  const server = http.createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://x');
    const file = path.join(__dirname, 'pages', path.basename(pathname));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }[path.extname(file)];
    const headers = { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' };
    if (searchParams.has('csp')) headers['content-security-policy'] = "style-src 'self'";
    setTimeout(() => res.writeHead(200, headers).end(fs.readFileSync(file)), Number(searchParams.get('delay') ?? 0));
  });
  return new Promise((done) => server.listen(0, () => done(server)));
}

async function open(options = {}) {
  const server = await serve();
  const port = server.address().port;
  const extension = path.join(__dirname, '..', 'dist', 'chrome');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'br-'));
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1000, height: 700 },
      args: [
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
        '--no-proxy-server',
        '--host-resolver-rules=MAP *.test 127.0.0.1',
      ],
      ...options,
    });
  const h = { port, url: (page, host = 'site.test') => `http://${host}:${port}/${page}` };
  const attach = async () => {
    h.context = await launch();
    h.context.setDefaultTimeout(5000);
    h.worker = h.context.serviceWorkers()[0] ?? (await h.context.waitForEvent('serviceworker'));
    h.id = new URL(h.worker.url()).host;
  };
  await attach();
  h.restart = async () => {
    await h.context.close();
    await attach();
  };
  h.set = async (patch) => {
    await h.worker.evaluate((p) => chrome.storage.local.set(p), patch);
    await new Promise((r) => setTimeout(r, 150));
  };
  h.get = (key) => h.worker.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
  h.reset = async () => {
    await h.worker.evaluate(() => chrome.storage.local.clear());
    await new Promise((r) => setTimeout(r, 150));
  };
  h.popup = async () => {
    const page = await h.context.newPage();
    await page.goto(`chrome-extension://${h.id}/popup/popup.html`);
    return page;
  };
  h.close = async () => {
    await h.context.close();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  };
  return h;
}
module.exports = { open };
