const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./harness');

let h, page;
before(async () => {
  h = await open();
  page = await h.context.newPage();
});
after(async () => { await h?.close(); });

const bg = (sel = 'body') => page.$eval(sel, (el) => getComputedStyle(el).backgroundColor);
const status = () => h.worker.evaluate(async () => {
  for (const tab of await chrome.tabs.query({ active: true })) {
    const s = await chrome.tabs.sendMessage(tab.id, { type: 'status' }, { frameId: 0 }).catch(() => null);
    if (s) return s;
  }
});
const settle = async (want) => {
  for (let i = 0; i < 60; i++) {
    const s = await status();
    if (s?.state === want) return s;
    await page.waitForTimeout(50);
  }
  assert.fail(`wanted ${want}, got ${JSON.stringify(await status())}`);
};

test('a site that follows the system goes dark, scripts included', async () => {
  await page.goto(h.url('system.html'));
  await settle('native');
  assert.equal(await bg(), 'rgb(16, 20, 24)');
  assert.equal(await page.evaluate(() => window.seen), true, 'matchMedia patched before the page ran');
  assert.equal(await page.locator('[data-br]').count(), 0);
  await h.set({ mode: 'off' });
  assert.equal(await bg(), 'rgb(255, 255, 255)');
  assert.deepEqual(await page.evaluate(() => window.changes), [false]);
  assert.match(await page.evaluate(() => matchMedia.toString()), /native code/);
  await h.set({ mode: 'on' });
  await settle('native');
  assert.equal(await bg(), 'rgb(16, 20, 24)');
});

test('a site with a saved switch goes dark, and is restored when switched off', async () => {
  await page.goto(h.url('switch.html'));
  await settle('native');
  assert.equal(await bg(), 'rgb(21, 32, 43)');
  assert.equal(await page.evaluate(() => localStorage.theme), 'dark');
  await h.set({ mode: 'off' });
  assert.equal(await page.evaluate(() => localStorage.theme + document.documentElement.dataset.theme), 'lightlight');
  await h.set({ mode: 'on' });
  await settle('native');
  // Turned off while no tab was open: the saved value still goes back.
  await page.goto('about:blank');
  await h.set({ whitelist: ['switch.test'] });
  await page.goto(h.url('switch.html'));
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => localStorage.theme), 'light');
  assert.equal((await status()).reload, true, 'the page had already read "dark"');
  await page.reload();
  await page.waitForTimeout(500);
  assert.equal(await bg(), 'rgb(255, 255, 255)');
  await h.set({ whitelist: [] });
  await settle('native');
});

test("switching back to light with the site's control is respected", async () => {
  await page.goto(h.url('switch.html'));
  await settle('native');
  await page.click('#t');
  await settle('light-chosen');
  assert.equal(await bg(), 'rgb(255, 255, 255)');
  await page.reload();
  await settle('light-chosen');
  assert.equal(await bg(), 'rgb(255, 255, 255)');
  await h.set({ lightChosen: [] });
  await settle('native');
  assert.equal(await bg(), 'rgb(21, 32, 43)');
});

for (const name of ['broken', 'unreadable']) {
  test(`${name} dark mode is undone and the page converted`, async () => {
    await page.goto(h.url(`${name}.html`));
    await settle('converted');
    assert.equal(await bg('html'), 'rgb(24, 24, 24)');
    assert.equal(await page.$eval('#h', (el) => getComputedStyle(el).color), 'rgb(228, 228, 228)');
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('style')), null);
    assert.match(await page.evaluate(() => [...document.styleSheets].filter((s) => !s.ownerNode.hasAttribute('data-br-style')).map((s) => [...s.cssRules].map((r) => r.cssText).join()).join()), /prefers-color-scheme: dark/);
    assert.match(await page.evaluate(() => matchMedia.toString()), /native code/);
  });
}

test('dark rules in a stylesheet from another domain work', async () => {
  await page.goto(h.url('foreign.html'));
  await settle('native');
  assert.equal(await bg(), 'rgb(16, 20, 24)');
  await h.set({ mode: 'off' });
  assert.equal(await bg(), 'rgb(255, 255, 255)');
  await h.set({ mode: 'on' });
});

test('framework .dark rules without a switch are not enough', async () => {
  await page.goto(h.url('framework.html'));
  await settle('converted');
  assert.equal(await page.evaluate(() => document.documentElement.className), '');
});

test('a site whose script reads matchMedia goes dark', async () => {
  await page.goto(h.url('jsdark.html'));
  await settle('native');
  assert.equal(await bg(), 'rgb(16, 20, 24)');
  await h.set({ mode: 'off' });
  await page.waitForTimeout(500);
  assert.equal((await status()).reload, true);
  await h.set({ mode: 'on' });
});

test('already dark: nothing is touched when the system is dark', async () => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(h.url('system.html'));
  await settle('already-dark');
  assert.equal(await page.locator('[data-br],[data-br-style]').count(), 0);
  await page.emulateMedia({ colorScheme: 'light' });
});

test('a few unreadable coloured labels do not sink a good dark mode', async () => {
  await page.goto(h.url('chips.html'));
  await settle('native');
  assert.equal(await bg(), 'rgb(16, 20, 24)');
  assert.equal(await page.evaluate(() => document.documentElement.className), 'skin-theme-clientpref-night');
});
