const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./harness');

let h, page;
before(async () => {
  h = await open();
  page = await h.context.newPage();
});
after(async () => { await h?.close(); });
const says = (p, text) => p.waitForFunction((t) => document.getElementById('status').textContent.includes(t), text);
const saved = async (key, want) => {
  for (let i = 0; i < 40; i++) {
    if (JSON.stringify(await h.get(key)) === JSON.stringify(want)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.deepEqual(await h.get(key), want);
};

test('status lines, theme and whitelist from the popup', async () => {
  await page.goto(h.url('white.html', 'www.white.test'));
  let p = await h.popup(page);
  await says(p, 'Converted the light parts');
  await p.getByLabel('Navy').check();
  await saved('theme', 'navy');
  assert.equal(await page.$eval('html', (e) => getComputedStyle(e).backgroundColor), 'rgb(15, 23, 42)');
  assert.equal(await p.$eval('body', (e) => getComputedStyle(e).backgroundColor), 'rgb(15, 23, 42)');
  await p.getByLabel('Whitelist this site?').check();
  await says(p, 'Whitelisted, so left alone');
  await saved('whitelist', ['white.test']);
  assert.equal(await page.locator('[data-br],[data-br-style]').count(), 0);
  await page.goto(h.url('white.html', 'sub.white.test'));
  await p.close();
  p = await h.popup(page);
  await says(p, 'Whitelisted');
  assert.match(await p.textContent('#host'), /covered by white\.test/);
  await p.getByLabel('Whitelist this site?').uncheck();
  await says(p, 'Converted');
  await p.getByLabel('Off', { exact: true }).check();
  await says(p, 'Off');
  await p.close();

  await h.set({ mode: 'on' });
  await page.goto(h.url('grey.html'));
  p = await h.popup(page);
  await says(p, 'already dark');
  await p.close();
  await page.goto('chrome://version');
  p = await h.popup(page);
  await says(p, "Can't run on this page");
  assert.ok(await p.locator('#site').isHidden());
  await p.close();
  await h.reset();
});

test('switching a site to light can be undone from the popup', async () => {
  await page.goto(h.url('switch.html'));
  let p = await h.popup(page);
  await says(p, "own dark mode");
  await page.bringToFront();
  await page.click('#t');
  await says(p, 'You switched this site to light');
  await p.getByRole('button', { name: 'Turn dark mode back on' }).click();
  await says(p, "own dark mode");
  await p.close();
});

test('settings pages', async () => {
  const p = await h.context.newPage();
  await p.goto(`chrome-extension://${h.id}/settings/settings.html`);
  await p.getByLabel('Add a site').fill('https://www.Example.com/a');
  await p.getByRole('button', { name: 'Add', exact: true }).click();
  await p.getByRole('heading', { name: '1 whitelisted site', exact: true }).waitFor();
  await p.getByLabel('Add a site').fill('not a site');
  await p.keyboard.press('Enter');
  await p.getByText('Enter a site address').waitFor();
  await saved('whitelist', ['example.com']);
  await p.getByRole('button', { name: 'Remove example.com' }).click();
  await p.getByRole('heading', { name: '0 whitelisted sites' }).waitFor();

  await p.getByRole('link', { name: 'Auto hours' }).click();
  await p.getByLabel('From').fill('20:30');
  await saved('autoStart', '20:30');

  await p.getByRole('link', { name: 'Colours' }).click();
  await p.getByLabel('Background').fill('#eeeeee');
  await p.getByText("isn't dark enough").waitFor();
  assert.equal(await h.get('custom'), undefined);
  await p.getByLabel('Background').fill('#201030');
  await p.getByLabel('Text', { exact: true }).fill('#f5f0ff');
  await saved('custom', { background: '#201030', text: '#f5f0ff' });
  await saved('theme', 'custom');
  await p.locator('#lines').fill('#445566');
  await saved('lines', '#445566');
  await p.getByRole('button', { name: 'Reset to theme default' }).click();
  await saved('lines', null);
  const unlabelled = await p.$$eval('input,button', (els) => els.filter((e) => !(e.labels?.length || e.textContent.trim() || e.getAttribute('aria-label'))).length);
  assert.equal(unlabelled, 0);
  await p.close();
  await h.reset();
});

test('Auto runs only inside its hours, and updates open tabs at the boundary', async () => {
  const time = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const now = Date.now();
  await page.goto(h.url('white.html'));
  const bg = () => page.$eval('html', (e) => getComputedStyle(e).backgroundColor);
  await h.set({ mode: 'auto', autoStart: time(new Date(now - 3600e3)), autoEnd: time(new Date(now + 3600e3)) });
  await page.waitForTimeout(200);
  assert.equal(await bg(), 'rgb(24, 24, 24)');
  const alarm = await h.worker.evaluate(() => chrome.alarms.get('auto'));
  assert.ok(alarm.scheduledTime > now && alarm.scheduledTime <= now + 3600e3 + 60e3);
  await h.set({ autoStart: time(new Date(now + 3600e3)), autoEnd: time(new Date(now + 7200e3)) });
  await page.waitForTimeout(200);
  assert.equal(await bg(), 'rgba(0, 0, 0, 0)');
  assert.equal(await h.worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length), 0);
  await h.reset();
});

test('settings survive a browser restart', async () => {
  await h.set({ mode: 'off', whitelist: ['a.com', 'b.com'] });
  await h.restart();
  const p = await h.popup();
  await p.waitForFunction(() => document.querySelector('[value=off]').checked);
  assert.deepEqual(await h.get('whitelist'), ['a.com', 'b.com']);
});
