const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./harness');

let h, page;
before(async () => {
  h = await open();
  page = await h.context.newPage();
});
after(async () => { await h?.close(); });
const filter = () => page.$eval('html', (e) => getComputedStyle(e).filter);
const becomes = (want) => page.waitForFunction((w) => getComputedStyle(document.documentElement).filter === w, want);
// What is really on screen at a point, 0-255.
const pixel = async (x, y) => {
  const png = (await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' })).toString('base64');
  return h.worker.evaluate(async (d) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${d}`)).blob());
    const c = new OffscreenCanvas(1, 1).getContext('2d');
    c.drawImage(image, 0, 0);
    return c.getImageData(0, 0, 1, 1).data[0];
  }, png);
};
const near = (got, want) => assert.ok(Math.abs(got - want) <= 2, `${got}, wanted ${want}`);

test('the popup sliders change the page at once, and Reset puts it back', async () => {
  await page.goto(h.url('white.html'));
  await page.waitForTimeout(200);
  assert.equal(await filter(), 'none');
  near(await pixel(900, 600), 24);
  const p = await h.popup(page);
  assert.ok(await p.getByRole('button', { name: /Reset/ }).isDisabled());
  await p.getByLabel('Brightness').focus();
  for (let i = 0; i < 8; i++) await p.keyboard.press('ArrowLeft');
  await becomes('brightness(0.6)');
  assert.equal(await p.getByLabel('Brightness').inputValue(), '60');
  assert.equal(await p.locator('output').first().textContent(), '60%');
  await page.bringToFront();
  near(await pixel(900, 600), 24 * 0.6);
  await p.bringToFront();
  await p.getByLabel('Contrast').fill('80');
  await becomes('contrast(0.8) brightness(0.6)');
  // A theme change restarts the converter, and must not lose the filter.
  await p.getByLabel('Navy').check();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).backgroundColor === 'rgb(15, 23, 42)');
  assert.equal(await filter(), 'contrast(0.8) brightness(0.6)');
  await page.reload();
  await becomes('contrast(0.8) brightness(0.6)');
  await p.getByRole('button', { name: /Reset/ }).click();
  await becomes('none');
  assert.equal(await page.locator('[data-br-adjust]').count(), 0);
  await p.waitForFunction(() => document.querySelector('#contrast').value === '100');
  await p.close();
  await h.reset();
});

test('only pages the extension changes are adjusted', async () => {
  await h.set({ brightness: 70 });
  await page.goto(h.url('system.html'));
  await becomes('brightness(0.7)'); // the site's own dark mode, turned on by us
  for (const n of [1, 2]) {
    await page.goto(h.url(`grey.html?${n}`)); // already dark
    await page.waitForTimeout(500);
    assert.equal(await filter(), 'none');
  }
  await page.goto(h.url('white.html'));
  await becomes('brightness(0.7)');
  await h.set({ whitelist: ['white.test'] });
  assert.equal(await filter(), 'none');
  await h.set({ whitelist: [] });
  await becomes('brightness(0.7)');
  await h.set({ mode: 'off' });
  assert.equal(await filter(), 'none');
  await h.reset();
});

test("dialogs are adjusted once, and a site's own filter is kept", async () => {
  await h.set({ brightness: 60 });
  await page.goto(h.url('white.html', 'dialog.test'));
  await becomes('brightness(0.6)');
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<dialog style="position:fixed;margin:0;left:0;top:300px;width:200px;height:100px;padding:0;border:0;background:#646464"></dialog>');
    document.querySelector('dialog').showModal();
  });
  await page.waitForTimeout(200);
  near(await pixel(100, 350), 100 * 0.6);

  await page.goto(h.url('own-filter.html'));
  await becomes('grayscale(1) brightness(0.6)');
  await h.reset();
  await becomes('grayscale(1)');
});

test('the brightness does not jump while a known page arrives', async () => {
  await h.set({ brightness: 70 });
  for (const name of ['stream.html', 'stream-dark.html']) {
    for (const n of [1, 2, 3]) {
      await page.goto(h.url(`${name}?stream=200&${n}`));
      await page.waitForFunction(() => frames_.at(-1)?.t > 1700);
      if (n === 1) continue;
      // The setting has to be read first, so the first frame or two can come before it.
      const missing = await page.evaluate(() => frames_.filter((f) => f.t > 100 && f.filter !== 'brightness(0.7)').map((f) => f.t));
      assert.equal(missing.length, 0, `${name} visit ${n}: ${missing}`);
    }
  }
  await h.reset();
});
