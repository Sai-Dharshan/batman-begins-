const { test } = require('node:test');
const assert = require('node:assert/strict');
globalThis.chrome = { storage: { local: {} } };
require('../src/colour.js');
require('../src/themes.js');
require('../src/shared.js');
const { colour: C } = BR;
const near = (text, want, tol = 2) => {
  const c = C.parse(text);
  assert.ok(c, text);
  want.forEach((v, i) => assert.ok(Math.abs([c.r, c.g, c.b][i] - v) <= tol, `${text} -> ${JSON.stringify(c)}, wanted ${want}`));
};

test('parses the colour formats browsers report', () => {
  near('#fff', [255, 255, 255], 0);
  near('rgb(1, 2, 3)', [1, 2, 3], 0);
  assert.equal(C.parse('rgba(0, 0, 0, 0.5)').a, 0.5);
  assert.equal(C.parse('rgb(0 0 0 / 25%)').a, 0.25);
  near('hsl(120 100% 25%)', [0, 128, 0]);
  near('oklch(0.627955 0.257683 29.2339)', [255, 0, 0]);
  near('oklab(1 0 0)', [255, 255, 255]);
  near('lab(54.29 80.8 69.89)', [255, 0, 0], 4);
  near('lch(100 0 0)', [255, 255, 255]);
  near('color(srgb 1 0.5 0)', [255, 127.5, 0]);
  near('color(display-p3 1 1 1)', [255, 255, 255]);
  assert.equal(C.parse('currentcolor'), null);
  assert.equal(C.parse('var(--x)'), null);
});

test('greys count as dark, white and pastels as light', () => {
  for (const c of ['#000', '#1e1e1e', '#2b2b2b', '#36393f']) assert.ok(C.lightness(C.parse(c)) < 30, c);
  for (const c of ['#fff', '#eee', '#fff3cd']) assert.ok(C.lightness(C.parse(c)) > 85, c);
});

test('lightening keeps the hue', () => {
  const bg = C.parse('#181818');
  for (const c of ['#ff0000', '#0000cc', '#008000', '#800080']) {
    const out = C.lighten(C.parse(c), bg, 4.5);
    assert.ok(C.contrast(out, bg) >= 4.5, c);
    const turn = Math.abs(C.oklch(out).h - C.oklch(C.parse(c)).h);
    assert.ok(Math.min(turn, 2 * Math.PI - turn) < 0.15, c);
  }
});

test('presets meet the contrast promises', () => {
  for (const [id, t] of Object.entries(BR.THEMES)) {
    for (const surface of [t.background, t.raised]) {
      assert.ok(C.contrast(C.parse(t.text), C.parse(surface)) >= 12, `${id} text`);
      assert.ok(C.contrast(C.parse(t.muted), C.parse(surface)) >= 6, `${id} muted`);
    }
  }
});

test('custom themes', () => {
  assert.match(BR.customProblem({ background: '#ffffff', text: '#000000' }), /dark/);
  assert.match(BR.customProblem({ background: '#181818', text: '#777777' }), /7:1/);
  assert.equal(BR.customProblem({ background: '#101020', text: '#f0f0f0' }), null);
  const t = BR.customTheme({ background: '#101020', text: '#f0f0f0' });
  assert.ok(C.contrast(C.parse(t.muted), C.parse(t.raised)) >= 6);
  assert.equal(BR.palette({ theme: 'charcoal', custom: {}, lines: '#ff0000' }).lines, '#ff0000');
});

test('hosts and whitelist cover', () => {
  assert.equal(BR.cleanHost('https://www.Reddit.com/r/x'), 'reddit.com');
  assert.equal(BR.cleanHost('localhost:3000'), 'localhost');
  for (const bad of ['', 'not a site', 'http://', 'ftp://a.com', '*.com']) assert.equal(BR.cleanHost(bad), null, bad);
  assert.ok(BR.covers('reddit.com', 'old.reddit.com'));
  assert.ok(!BR.covers('web.whatsapp.com', 'whatsapp.com'));
  assert.ok(!BR.covers('reddit.com', 'notreddit.com'));
});

test('auto hours, including ranges that cross midnight', () => {
  const at = (h, m = 0) => new Date(2026, 0, 15, h, m);
  assert.ok(BR.inHours('19:00', '07:00', at(23)));
  assert.ok(BR.inHours('19:00', '07:00', at(6, 59)));
  assert.ok(!BR.inHours('19:00', '07:00', at(7)));
  assert.ok(BR.inHours('19:00', '07:00', at(19)));
  assert.ok(BR.inHours('09:00', '17:00', at(12)));
  assert.ok(!BR.inHours('09:00', '17:00', at(18)));
  assert.equal(BR.nextBoundary('19:00', '07:00', at(12)), at(19).getTime());
  assert.equal(BR.nextBoundary('19:00', '07:00', at(23)), new Date(2026, 0, 16, 7).getTime());
});

test('brightness and contrast settings become a filter that keeps text readable', () => {
  assert.equal(BR.adjustment(BR.DEFAULTS), '');
  assert.equal(BR.adjustment({ brightness: 80, contrast: 110 }), 'contrast(110%) brightness(80%)');
  assert.equal(BR.adjustment({ brightness: 5, contrast: 'x' }), 'brightness(60%)');
  const { min, max } = BR.ADJUST;
  const seen = (c, brightness, contrast) => Object.fromEntries(['r', 'g', 'b'].map((k) => [k, Math.min(255, Math.max(0, ((c[k] / 255 - 0.5) * contrast + 0.5) * brightness * 255))]));
  for (const [id, t] of Object.entries(BR.THEMES)) {
    for (const [b, c] of [[min, 100], [max, 100], [100, min], [100, max]]) {
      const [text, raised] = [t.text, t.raised].map((x) => seen(C.parse(x), b / 100, c / 100));
      assert.ok(C.contrast(text, raised) >= 4.5, `${id} at ${b}/${c}`);
    }
  }
});
