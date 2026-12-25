const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./harness');
const { colour: C } = (require('../src/colour.js'), BR);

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

// Frames in which any box, its text or the page itself was painted in its light colours.
const lightFrames = async (url) => {
  await page.goto(url);
  await page.waitForFunction(() => frames_.at(-1)?.t > 1700);
  const frames = await page.evaluate(() => frames_);
  const light = (c) => C.parse(c).a > 0.5 && C.lightness(C.parse(c)) > 55;
  const bad = frames.filter((f) => f.boxes.some(light) || f.text.some((c) => !light(c)) || C.parse(f.page).a === 0 || light(f.page) || /url/.test(f.body));
  assert.ok(frames.length > 50 && frames.at(-1).boxes.length === 4);
  return bad.length;
};

test('a page that arrives slowly is dark while it arrives', async () => {
  // Usually 0 to 2 on a new site, but it depends on how busy the computer is.
  assert.ok((await lightFrames(h.url('stream.html?stream=200'))) <= 15, 'first visit');
  for (const n of [2, 3, 4]) assert.equal(await lightFrames(h.url(`stream.html?stream=200&${n}`)), 0, `visit ${n}`);
  // The theme is built into the early script, so changing it has to swap the script.
  await h.set({ theme: 'navy' });
  assert.equal(await lightFrames(h.url('stream.html?stream=200&navy')), 0);
  assert.equal(await page.evaluate(() => frames_[0].page), 'rgb(15, 23, 42)');
  // Whitelisted: no dark frame at all.
  await h.set({ whitelist: ['stream.test'] });
  await lightFrames(h.url('stream.html?stream=200&off'));
  assert.ok(await page.evaluate(() => frames_.every((f) => f.page === 'rgba(0, 0, 0, 0)' && f.boxes.every((b) => b === 'rgb(255, 255, 255)'))));
  await h.reset();
});

test('so is a slow page on a site with its own dark mode', async () => {
  await lightFrames(h.url('stream-dark.html?stream=200'));
  assert.equal((await h.get('seen:stream-dark.test')).method, 'system');
  for (const n of [2, 3]) assert.ok((await lightFrames(h.url(`stream-dark.html?stream=200&${n}`))) <= 1, `visit ${n}`);
  assert.equal(await page.locator('[data-br]').count(), 0);
});
