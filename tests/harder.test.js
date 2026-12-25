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
const of = (target, sel, prop, pseudo) => target.$eval(sel, (el, [p, ps]) => getComputedStyle(el, ps)[p], [prop, pseudo]);
const isDark = (text) => C.parse(text).a === 0 || C.lightness(C.parse(text)) < 30;
const reads = (fg, bg) => C.contrast(C.parse(fg), C.parse(bg)) >= 4.5;

test('hovering a text link: blue underline, nothing else', async () => {
  await go('link.html');
  const box = () => page.$eval('#row', (e) => JSON.stringify([e, ...e.querySelectorAll('*')].map((x) => x.getBoundingClientRect())));
  for (const sel of ['#a', '#ta']) {
    const [colour, layout] = [await of(page, sel, 'color'), await box()];
    await page.hover(sel);
    await page.waitForTimeout(400);
    assert.equal(await of(page, sel, 'color'), colour, 'text colour kept');
    assert.equal(await of(page, sel, 'textDecorationLine'), 'underline');
    assert.equal(await of(page, sel, 'textDecorationColor'), 'rgb(110, 168, 254)');
    assert.equal(await of(page, sel, 'boxShadow'), 'none');
    for (const s of [sel, '#row', '#tr', '#td']) assert.equal(await of(page, s, 'backgroundColor'), 'rgba(0, 0, 0, 0)', `${s} while hovering ${sel}`);
    assert.equal(await box(), layout, 'layout did not move');
  }
  await page.hover('#td');
  assert.equal(await of(page, '#tr', 'backgroundColor'), 'rgb(35, 35, 35)', 'rows use the raised surface');
  await page.hover('#btn');
  await page.waitForTimeout(100);
  assert.ok(isDark(await of(page, '#btn', 'backgroundColor')));
  assert.equal(await of(page, '#btn', 'textDecorationLine'), 'none');
  await page.hover('#menu');
  assert.equal(await of(page, '#menu', 'textDecorationLine'), 'none');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert.equal(await of(page, '#a', 'textDecorationColor'), 'rgb(110, 168, 254)');
  assert.equal(await of(page, '#a', 'outlineStyle'), 'solid');
});

test('content added later, class changes, transitions, pseudo-elements and new colour formats', async () => {
  await go('late.html');
  // Look on the very next frame: new content must never show up light.
  const first = await page.evaluate(() => new Promise((done) => {
    document.querySelector('#list').innerHTML = '<div class=x id=x>one</div><div class="ok" id=ok>ok</div><div class=g id=g>grad</div><div class=semi id=semi>semi</div>';
    requestAnimationFrame(() => setTimeout(() => done(getComputedStyle(document.querySelector('#x')).backgroundColor)));
  }));
  assert.ok(isDark(first), first);
  await page.waitForTimeout(100);
  for (const id of ['x', 'ok', 'semi']) {
    assert.ok(isDark(await of(page, `#${id}`, 'backgroundColor')), id);
    assert.ok(reads(await of(page, `#${id}`, 'color'), '#232323'), id);
  }
  assert.equal(await of(page, '#g', 'backgroundImage'), 'none');
  assert.ok(isDark(await of(page, '#x', 'backgroundColor', '::before')));
  assert.ok(reads(await of(page, '#x', 'color', '::before'), await of(page, '#x', 'backgroundColor', '::before')));
  await page.$eval('#x', (e) => e.classList.add('on'));
  await page.waitForTimeout(600);
  assert.ok(isDark(await of(page, '#x', 'backgroundColor')));
  assert.ok(reads(await of(page, '#x', 'color'), '#232323'));
  await page.$eval('#x', (e) => (e.style.cssText = 'background:#1e1e1e;color:#ddd;transition:none'));
  await page.waitForTimeout(150);
  assert.equal(await of(page, '#x', 'backgroundColor'), 'rgb(30, 30, 30)', 'now dark, so left alone');
});

test('iframes follow the top page', async () => {
  await go('frames.html', 700);
  const [other, srcdoc] = [page.frames().find((f) => f.url().includes('other.test')), page.frames().find((f) => f.url() === 'about:srcdoc')];
  assert.ok(isDark(await of(other, '#card', 'backgroundColor')));
  assert.equal(await of(other, '#p', 'color'), 'rgb(228, 228, 228)');
  assert.equal(await of(srcdoc, '#p', 'color'), 'rgb(228, 228, 228)');
  await h.set({ whitelist: ['frames.test'] });
  assert.equal(await other.locator('[data-br],[data-br-style]').count(), 0);
  assert.equal(await of(other, '#p', 'color'), 'rgb(0, 0, 0)');
  // Whitelisting the framed site alone changes nothing: the top page decides.
  await h.set({ whitelist: ['other.test'] });
  await page.waitForTimeout(500);
  assert.equal(await of(other, '#p', 'color'), 'rgb(228, 228, 228)');
  await h.reset();
});

test('open shadow roots, including ones attached late', async () => {
  await go('shadow.html', 1200);
  const inside = (host, sel, prop) => page.$eval(host, (el, [s, p]) => getComputedStyle(el.shadowRoot.querySelector(s))[p], [sel, prop]);
  assert.ok(isDark(await inside('#c', '#b', 'backgroundColor')));
  assert.ok(reads(await inside('#c', '#t', 'color'), '#232323'));
  assert.ok(reads(await of(page, '#slotted', 'color'), '#232323'));
  assert.ok(isDark(await inside('#l', '#q', 'backgroundColor')));
  await page.hover('#c');
  await page.waitForTimeout(200);
  assert.ok(isDark(await inside('#c', '#b', 'backgroundColor')), 'hover inside a shadow root');
});

test('no white flash on a site converted before, and none of our dark on other sites', async () => {
  await go('flash.html', 900);
  await go('flash.html', 900);
  const seen = await page.evaluate(() => window.seen);
  assert.ok(seen.filter((c) => c === 'rgba(0, 0, 0, 0)').length === 0, seen.join(' '));
  assert.equal(seen.at(-1), 'rgb(24, 24, 24)');
  await h.set({ whitelist: ['flash.test'] });
  await go('flash.html', 900);
  assert.ok((await page.evaluate(() => window.seen)).every((c) => c === 'rgba(0, 0, 0, 0)'));
  await h.reset();
});
