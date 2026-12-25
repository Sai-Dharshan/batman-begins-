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

const style = (sel, prop, pseudo) => page.$eval(sel, (el, [p, ps]) => getComputedStyle(el, ps)[p], [prop, pseudo]);
const hex = async (sel, prop, pseudo) => C.css(C.parse(await style(sel, prop, pseudo)));
const go = async (name) => {
  await page.mouse.move(0, 0);
  await page.goto(h.url(name));
  await page.waitForTimeout(250);
};
const shot = () => page.screenshot({ animations: 'disabled' });
const without = async (name, take) => {
  await h.set({ mode: 'off' });
  await go(name);
  const out = await take();
  await h.set({ mode: 'on' });
  return out;
};

test('plain white page is converted and readable', async () => {
  await go('white.html');
  assert.equal(await hex('html', 'backgroundColor'), '#181818');
  assert.equal(await hex('#card', 'backgroundColor'), '#232323');
  assert.equal(await hex('#card', 'borderTopColor'), '#404040');
  assert.equal(await hex('#p', 'color'), '#e4e4e4');
  assert.equal(await hex('#muted', 'color'), '#a6a6a6');
  assert.equal(await hex('#first', 'color'), '#e4e4e4', 'black first letter');
  assert.equal(await hex('#shape', 'fill'), '#e4e4e4');
  assert.equal(await hex('#brand', 'backgroundColor'), '#ffd54a');
  assert.equal(await hex('#brand', 'color'), '#111111');
  const red = C.parse(await style('#rank', 'color'));
  assert.ok(red.r > 240 && red.g < 90 && red.b < 90, 'red stays red');
  assert.ok(C.contrast(C.parse(await style('#a', 'color')), C.parse('#181818')) >= 4.5);
  assert.equal(await style('html', 'scrollbarColor'), 'rgb(105, 105, 105) rgb(24, 24, 24)');
});

test('dark grey page does not change', async () => {
  const original = await without('grey.html', shot);
  await go('grey.html');
  assert.ok(original.equals(await shot()));
});

test('half-dark page: light half converted, dark half identical', async () => {
  const clip = { x: 500, y: 0, width: 500, height: 600 };
  const original = await without('half.html', () => page.screenshot({ clip }));
  await go('half.html');
  assert.ok(original.equals(await page.screenshot({ clip })));
  assert.ok(C.lightness(C.parse(await style('#l', 'backgroundColor'))) < 20);
  assert.equal(await hex('#lp', 'color'), '#e4e4e4');
});

test('lines are grey, coloured borders stay, none are added', async () => {
  await go('table.html');
  for (const [sel, prop] of [['#td', 'borderTopColor'], ['#hr', 'borderTopColor'], ['#box', 'outlineColor']]) assert.equal(await hex(sel, prop), '#404040', sel);
  assert.equal(await hex('#err', 'borderTopColor'), '#dd0000');
  assert.equal(await style('#none', 'borderTopWidth'), '0px');
  assert.equal(await hex('#ghost', 'borderTopColor'), '#181818');
});

test('theme changes reach open tabs, and Off removes every trace', async () => {
  const original = await without('white.html', () => page.content());
  await go('white.html');
  await h.set({ theme: 'navy' });
  assert.equal(await hex('html', 'backgroundColor'), '#0f172a');
  await h.set({ theme: 'charcoal', lines: '#553311' });
  assert.equal(await hex('#card', 'borderTopColor'), '#553311');
  await h.set({ lines: null, mode: 'off' });
  assert.equal(await page.content(), original);
  await h.set({ mode: 'on' });
});

test('rating table: grey lines, rank colours kept, first letter readable, no hover box', async () => {
  await go('judge.html');
  assert.equal(await hex('#cell', 'borderTopColor'), '#404040');
  assert.equal(await hex('#topic', 'borderTopColor'), '#404040');
  assert.ok(C.lightness(C.parse(await style('#first', 'color'))) > 85);
  const hue = (c) => (C.oklch(C.parse(c)).h * 180) / Math.PI;
  for (const [id, was] of Object.entries({ legend: '#ff0000', red: '#ff0000', violet: '#aa00aa', blue: '#0000ff', cyan: '#03a89e', green: '#008000' })) {
    const now = await style(`#${id}`, 'color');
    const turn = Math.abs(hue(now) - hue(was));
    assert.ok(Math.min(turn, 360 - turn) < 12, `${id}: ${now}`);
    const behind = await page.$eval(`#${id}`, (el) => {
      while (getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)') el = el.parentElement;
      return getComputedStyle(el).backgroundColor;
    });
    assert.ok(C.contrast(C.parse(now), C.parse(behind)) >= 4.5, `${id}: ${now} on ${behind}`);
  }
  const before = await style('#topic', 'backgroundColor');
  await page.hover('#title');
  await page.waitForTimeout(100);
  assert.equal(await style('#title', 'backgroundColor'), 'rgba(0, 0, 0, 0)');
  assert.equal(await style('#topic', 'backgroundColor'), before);
  assert.equal(await hex('#title', 'textDecorationColor'), '#6ea8fe');
});

test('light wallpaper behind the page goes dark, and black first letters stay readable however they are made', async () => {
  const original = await without('snow.html', () => page.content());
  await go('snow.html');
  assert.equal(await style('body', 'backgroundImage'), 'none');
  assert.equal(await hex('body', 'backgroundColor'), '#181818');
  assert.equal(await hex('#text', 'color'), '#e4e4e4');
  assert.equal(await hex('#box', 'borderTopColor'), '#404040');
  for (const id of ['plain', 'strong', 'inline']) assert.equal(await hex(`#${id}`, 'color'), '#e4e4e4', id);
  assert.equal(await hex('#pseudo', 'color', '::first-letter'), '#e4e4e4');
  await h.set({ theme: 'navy' });
  assert.equal(await hex('#inline', 'color'), '#e2e8f0');
  await h.set({ theme: 'charcoal', mode: 'off' });
  assert.equal(await page.content(), original);
  await h.set({ mode: 'on' });
});

test('dark wallpaper is left alone', async () => {
  const original = await without('starry.html', shot);
  await go('starry.html');
  assert.ok(original.equals(await shot()));
});
