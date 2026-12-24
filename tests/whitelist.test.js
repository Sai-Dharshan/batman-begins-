const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./harness');

let h, page;
before(async () => {
  h = await open();
  page = await h.context.newPage();
});
after(async () => { await h?.close(); });
const go = async (name, ms = 300) => {
  await page.mouse.move(990, 690);
  await page.goto(h.url(name));
  await page.waitForTimeout(ms);
};
test('whitelisted pages are identical to the extension being off', async () => {
  const names = ['white', 'grey', 'half', 'system', 'switch', 'broken', 'table', 'link'];
  const take = async (name) => {
    await go(`${name}.html`, 350);
    return { html: await page.content(), shot: await page.screenshot(), mm: await page.evaluate(() => matchMedia.toString()) };
  };
  await h.set({ mode: 'off' });
  const off = [];
  for (const n of names) off.push(await take(n));
  await h.set({ mode: 'on', whitelist: names.map((n) => `${n}.test`) });
  for (const [i, n] of names.entries()) {
    const now = await take(n);
    assert.equal(now.html, off[i].html, n);
    assert.ok(now.shot.equals(off[i].shot), n);
    assert.match(now.mm, /native code/, n);
  }
  await h.reset();
});
