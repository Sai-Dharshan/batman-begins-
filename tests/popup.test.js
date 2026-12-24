const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./harness');

let h;
before(async () => { h = await open(); });
after(async () => { await h?.close(); });

describe('popup', () => {
  test('mode is saved and survives a browser restart', async () => {
    let p = await h.popup();
    await p.getByLabel('Off', { exact: true }).check();
    await p.waitForFunction(async () => (await chrome.storage.local.get('mode')).mode === 'off');
    await h.restart();
    p = await h.popup();
    await p.waitForFunction(() => document.querySelector('[value=off]').checked);
    await p.close();
    await h.reset();
  });
});
