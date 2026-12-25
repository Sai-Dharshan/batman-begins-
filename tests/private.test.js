const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./harness');

let h;
before(async () => { h = await open(); });
after(async () => { await h?.close(); });

test('nothing about a site is saved from a private window', async () => {
  const page = await h.context.newPage();
  await page.goto('chrome://extensions');
  await page.evaluate(async (extensionId) => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId, incognitoAccess: true });
  }, h.id);
  // That reloads the extension and replaces its worker, so its popup page stands in.
  let p;
  for (let i = 0; i < 20 && !p; i++) {
    await page.waitForTimeout(250);
    p = await h.popup().catch(() => null);
  }
  const visit = (name, incognito) =>
    p.evaluate(async ([url, incognito]) => {
      const { tabs } = await chrome.windows.create({ url, incognito });
      let state;
      for (let i = 0; i < 40 && !/converted|native/.test(state); i++) {
        await new Promise((r) => setTimeout(r, 100));
        state = (await chrome.tabs.sendMessage(tabs[0].id, { type: 'status' }).catch(() => null))?.state;
      }
      await new Promise((r) => setTimeout(r, 500));
      return { state, incognito: tabs[0].incognito, saved: Object.keys(await chrome.storage.local.get(null)) };
    }, [h.url(name), incognito]);
  assert.deepEqual(await visit('white.html', true), { state: 'converted', incognito: true, saved: [] });
  assert.deepEqual(await visit('switch.html', true), { state: 'native', incognito: true, saved: [] });
  // The same pages in a normal window are remembered.
  assert.deepEqual((await visit('white.html', false)).saved, ['seen:white.test']);
  assert.ok((await visit('switch.html', false)).saved.some((k) => k.startsWith('undo:')));
});
