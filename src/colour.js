// Colour parsing, perceived lightness and contrast.
// Colours are {r,g,b,a} with r/g/b 0-255 in sRGB and a 0-1.
(() => {
  const BR = (globalThis.BR ??= {});
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const toLinear = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const fromLinear = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

  const lab2rgb = (L, A, B) => {
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  };
  const fromRgbLinear = (rgb, a) => {
    const [r, g, b] = rgb.map((v) => clamp(fromLinear(clamp(v, 0, 1)), 0, 255));
    return { r, g, b, a };
  };
  const xyz2rgbLinear = (x, y, z) => [
    3.2409699419 * x - 1.5373831776 * y - 0.4986107603 * z,
    -0.9692436363 * x + 1.8759675015 * y + 0.0415550574 * z,
    0.0556300797 * x - 0.2039769589 * y + 1.0569715142 * z,
  ];

  // OKLCH of a colour, ignoring alpha.
  const oklch = ({ r, g, b }) => {
    const [R, G, B] = [toLinear(r), toLinear(g), toLinear(b)];
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { L, C: Math.hypot(A, Bb), h: Math.atan2(Bb, A), A, B: Bb };
  };
  // Back to sRGB, giving up saturation rather than hue when it doesn't fit.
  const fromOklch = (L, C, h) => {
    for (let c = C; ; c -= 0.005) {
      if (c < 0) c = 0;
      const rgb = lab2rgb(L, c * Math.cos(h), c * Math.sin(h));
      if (c === 0 || rgb.every((v) => v >= -0.0005 && v <= 1.0005)) return fromRgbLinear(rgb, 1);
    }
  };

  const num = (t, percentOf = 1) =>
    t === 'none' ? 0 : t.endsWith('%') ? (parseFloat(t) / 100) * percentOf : parseFloat(t);
  const angle = (t) => (t.endsWith('turn') ? 360 : t.endsWith('grad') ? 0.9 : t.endsWith('rad') ? 180 / Math.PI : 1) * num(t);

  function parseFunction(name, args) {
    const [main, slashAlpha] = args.split('/');
    let p = main.trim().split(/[\s,]+/);
    let alpha = slashAlpha?.trim();
    let space = 'srgb';
    if (name === 'color') space = p.shift();
    if (alpha === undefined && p.length === 4) alpha = p.pop();
    const a = alpha === undefined ? 1 : clamp(num(alpha), 0, 1);
    if (p.length !== 3 || p.some((t) => !/^(none|[-+.\d])/.test(t))) return null;
    const rad = (t) => (angle(t) * Math.PI) / 180;
    if (/^rgba?$/.test(name)) {
      const [r, g, b] = p.map((t) => clamp(num(t, 255), 0, 255));
      return { r, g, b, a };
    }
    if (/^hsla?$/.test(name)) {
      const [H, S, L] = [((angle(p[0]) % 360) + 360) % 360, num(p[1]) / (p[1].endsWith('%') ? 1 : 100), num(p[2]) / (p[2].endsWith('%') ? 1 : 100)];
      const f = (n) => {
        const k = (n + H / 30) % 12;
        return 255 * (L - S * Math.min(L, 1 - L) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
      };
      return { r: f(0), g: f(8), b: f(4), a };
    }
    if (name === 'oklab') return fromRgbLinear(lab2rgb(num(p[0]), num(p[1], 0.4), num(p[2], 0.4)), a);
    if (name === 'oklch') {
      const C = num(p[1], 0.4);
      return { ...fromOklch(num(p[0]), C, rad(p[2])), a };
    }
    if (name === 'lab' || name === 'lch') {
      const L = num(p[0], 100);
      const A = name === 'lab' ? num(p[1], 125) : num(p[1], 150) * Math.cos(rad(p[2]));
      const B = name === 'lab' ? num(p[2], 125) : num(p[1], 150) * Math.sin(rad(p[2]));
      const fy = (L + 16) / 116;
      const inv = (t) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));
      const [x, y, z] = [0.9642956 * inv(fy + A / 500), inv(fy), 0.8251046 * inv(fy - B / 200)]; // D50
      return fromRgbLinear(
        xyz2rgbLinear(
          0.9554734 * x - 0.0230985 * y + 0.0632593 * z,
          -0.0283697 * x + 1.0099954 * y + 0.0210414 * z,
          0.0123140 * x - 0.0205077 * y + 1.3303659 * z,
        ),
        a,
      );
    }
    if (name === 'color') {
      const v = p.map((t) => num(t));
      if (space === 'srgb') return { r: clamp(v[0], 0, 1) * 255, g: clamp(v[1], 0, 1) * 255, b: clamp(v[2], 0, 1) * 255, a };
      if (space === 'srgb-linear') return fromRgbLinear(v, a);
      if (space === 'display-p3') {
        const [R, G, B] = v.map((x) => toLinear(clamp(x, 0, 1) * 255));
        return fromRgbLinear([1.2249402 * R - 0.2249402 * G, -0.0420569 * R + 1.0420569 * G, -0.0196376 * R - 0.0786361 * G + 1.0982735 * B], a);
      }
      if (space === 'xyz' || space === 'xyz-d65') return fromRgbLinear(xyz2rgbLinear(...v), a);
    }
    return null;
  }

  let canvas;
  const cache = new Map();
  // Any CSS colour, or null when it isn't one (or can't be resolved without an element).
  function parse(text) {
    if (!text) return null;
    if (cache.has(text)) return cache.get(text);
    const t = text.trim().toLowerCase();
    let c = null;
    const hex = /^#([\da-f]{3,8})$/.exec(t);
    const fn = /^([a-z]+)\(([^()]*)\)$/.exec(t);
    if (hex && hex[1].length !== 5 && hex[1].length !== 7) {
      const h = hex[1].length < 6 ? [...hex[1]].map((x) => x + x).join('') : hex[1];
      const v = (i) => parseInt(h.slice(i, i + 2), 16);
      c = { r: v(0), g: v(2), b: v(4), a: h.length === 8 ? v(6) / 255 : 1 };
    } else if (fn) c = parseFunction(fn[1], fn[2]);
    else if (t === 'transparent') c = { r: 0, g: 0, b: 0, a: 0 };
    if (!c && !/^(currentcolor|inherit|initial|unset|revert|revert-layer|none)$/.test(t) && !t.includes('var(') && globalThis.document?.createElement) {
      // Named colours, color-mix() and anything newer: let the browser work it out.
      canvas ??= document.createElement('canvas').getContext('2d');
      canvas.fillStyle = '#010203';
      canvas.fillStyle = t;
      const out = canvas.fillStyle;
      if (out !== '#010203' && out !== t) c = parse(out);
    }
    if (cache.size > 5000) cache.clear();
    cache.set(text, c);
    return c;
  }

  const luminance = (c) => 0.2126 * toLinear(c.r) + 0.7152 * toLinear(c.g) + 0.0722 * toLinear(c.b);
  // CIE L*, 0 (black) to 100 (white).
  const lightness = (c) => {
    const y = luminance(c);
    return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (y * 24389) / 27;
  };
  const contrast = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const mix = (a, b, t) => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: 1 });
  // `over` painted on top of the opaque colour `under`.
  const blend = (over, under) => (over.a >= 1 ? { ...over, a: 1 } : mix(under, over, over.a));
  const chroma = (c) => oklch(c).C;
  // Rough "can you tell these apart" distance; about 1 is just noticeable.
  const difference = (a, b) => {
    const [p, q] = [oklch(a), oklch(b)];
    return 100 * Math.hypot(p.L - q.L, p.A - q.A, p.B - q.B);
  };
  const round = (c) => ({ r: Math.round(c.r), g: Math.round(c.g), b: Math.round(c.b), a: c.a });
  const css = (c, alpha = c.a) => {
    const { r, g, b } = round(c);
    if (alpha < 1) return `rgba(${r}, ${g}, ${b}, ${+alpha.toFixed(3)})`;
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  };
  // Raise lightness, keeping hue, until the colour reads on a dark background.
  const lighten = (c, bg, target) => {
    const { L, C, h } = oklch(c);
    for (let l = L; l < 1; l += 0.01) {
      const out = round(fromOklch(l, C, h));
      if (contrast(out, bg) >= target) return out;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };

  // Average colour of a gradient's stops, painted over `under`.
  function gradientColour(image, under) {
    const stops = image.match(/(?:rgba?|color|oklch|oklab|lab|lch|hsla?)\([^()]*\)|#[\da-f]{3,8}\b/gi)?.map(parse).filter(Boolean);
    if (!stops?.length) return null;
    const sum = stops.map((s) => blend(s, under)).reduce((a, c) => ({ r: a.r + c.r, g: a.g + c.g, b: a.b + c.b }));
    return { r: sum.r / stops.length, g: sum.g / stops.length, b: sum.b / stops.length, a: Math.max(...stops.map((s) => s.a)) };
  }

  BR.colour = { gradientColour, parse, luminance, lightness, contrast, mix, blend, chroma, oklch, difference, css, lighten, round };
})();
