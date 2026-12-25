const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./harness');

let h, page;
before(async () => {
  h = await open();
  page = await h.context.newPage();
});
after(async () => { await h?.close(); });
for (const brightness of [100, 80]) test(`a heavy page with endless scrolling stays smooth at ${brightness}% brightness`, async (t) => {
  await h.set({ brightness });
  await page.goto(h.url('late.html', 'heavy.test'));
  await page.waitForTimeout(200);
  const result = await page.evaluate(async () => {
    const list = document.querySelector('#list');
    const item = (i) => `<div class=x><h3>Post ${i}</h3><p style="color:#444">Text <a href="#${i}">link</a> <span class=ok>tag</span></p><ul><li>a</li><li>b</li></ul><button>Like</button></div>`;
    const add = (n) => { for (let i = 0; i < n; i++) list.insertAdjacentHTML('beforeend', item(i)); };
    add(1500);
    await new Promise((r) => setTimeout(r, 3000));
    let worst = 0;
    const gaps = [];
    let last = performance.now();
    const until = last + 2000;
    let n = 0;
    while (performance.now() < until) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      gaps.push(now - last);
      last = now;
      scrollBy(0, 80);
      if (++n % 20 === 0) add(20);
    }
    gaps.sort((a, b) => a - b);
    await new Promise((r) => setTimeout(r, 300));
    const x = [...document.querySelectorAll('.x')];
    return { elements: document.querySelectorAll('*').length, median: gaps[gaps.length >> 1], p95: gaps[Math.floor(gaps.length * 0.95)], worst: gaps.at(-1), light: x.filter((e) => !e.hasAttribute('data-br')).length };
  });
  t.diagnostic(JSON.stringify(result));
  assert.equal(result.light, 0, 'everything converted');
  assert.ok(result.p95 < 60, `95th percentile frame ${result.p95} ms`);
});
