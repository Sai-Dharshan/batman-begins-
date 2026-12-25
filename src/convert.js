// Converts the light parts of a page. Works from what each element really looks
// like: measure the original colours, decide, then override only what must change.
//
// Every element gets a context that its children build on:
//   orig / now        visible background before and after, both opaque
//   conv              true inside a section we converted
//   keep              true inside a small light part we left alone on purpose
//   img               true when a picture is behind the content
//   level             'background' or 'raised', whichever surface we used last
//   origText/nowText  inherited text colour before and after
//   touched           true if an ancestor's text colour was overridden
(() => {
  const BR = (globalThis.BR ??= {});
  const { parse, lightness, contrast, blend, chroma, oklch, difference, css, lighten, gradientColour } = BR.colour;

  // Starting values, tuned on the test pages.
  const LIGHT = 55; // L* above this is a light background
  const LARGE_AREA = 40000; // px²; smaller light parts inside dark sections are left alone
  const LARGE_SIDE = 48; // px
  const ICON = 64; // px; bigger SVGs are illustrations
  const COLOURED = 0.08; // OKLCH chroma of a "brand" background
  const TEXT_CONTRAST = 4.5;
  const HOVER_BLUE = '#6ea8fe';
  const FRAME_BUDGET = 12; // ms of work per frame once the page has loaded
  const LOADING_BUDGET = 60; // and while it loads, when unfinished work would show as a white flash

  const ATTR = { self: 'data-br', before: 'data-br-b', after: 'data-br-a', letter: 'data-br-f', zone: 'data-br-c', link: 'data-br-l' };
  const ALL_ATTRS = Object.values(ATTR);
  const MEDIA = new Set(['IMG', 'VIDEO', 'CANVAS', 'PICTURE', 'IFRAME', 'EMBED', 'OBJECT', 'AUDIO', 'FRAME', 'FRAMESET']);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'HEAD', 'TEMPLATE', 'NOSCRIPT', 'BR', 'WBR', 'PARAM', 'SOURCE', 'TRACK', 'BASE']);
  const CONTROL = new Set(['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'PROGRESS', 'METER']);
  const SHAPES = 'path,rect,circle,ellipse,line,polyline,polygon,text,use';
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
  const WHITE = { r: 255, g: 255, b: 255, a: 1 };
  const strength = (n) => `:not(${'#br'.repeat(n)})`;

  const isLight = (c) => lightness(c) > LIGHT;
  const same = (a, b) => a && b && Math.abs(a.r - b.r) < 1.5 && Math.abs(a.g - b.g) < 1.5 && Math.abs(a.b - b.b) < 1.5 && Math.abs(a.a - b.a) < 0.02;
  const neutral = (c) => {
    const { L, C } = oklch(c);
    return C < 0.04 || (L < 0.3 && C < 0.08);
  };

  let on = false;
  let pal; // theme colours, parsed
  let inFrame = false;
  let records; // element -> { ctx }
  let ruleIds; // declarations -> id
  let ruleList; // rules that go into every root's stylesheet
  let roots; // Document | ShadowRoot -> { style, pseudo, unreadable, observer }
  let didConvert = false;
  let onChange = () => {};

  BR.isOurs = (node) => node?.nodeType === 1 && node.hasAttribute('data-br-style');

  // ---------- applying without being fooled by CSS transitions ----------

  // Run `change`, then finish only the transitions that it started. Animations
  // and transitions the site already had running are left alone.
  function quietly(change) {
    const animations = () => {
      const all = [];
      for (const root of roots.keys()) for (const a of root.getAnimations?.() ?? []) all.push(a);
      return all;
    };
    const before = new Set(animations());
    change();
    for (const a of animations()) {
      if (!before.has(a) && typeof a.transitionProperty === 'string' && /colou?r|background|shadow|fill|stroke/.test(a.transitionProperty)) a.cancel();
    }
  }

  // ---------- stylesheets ----------

  function newStyle(root) {
    const style = document.createElement('style');
    style.setAttribute('data-br-style', '');
    (root === document ? (document.head ?? document.documentElement) : root).append(style);
    return style;
  }
  const insert = (style, rule) => {
    try {
      style.sheet?.insertRule(rule, style.sheet.cssRules.length);
    } catch {
      // A selector this browser doesn't know. The rest still apply.
    }
  };

  function ruleFor(target, decls) {
    const body = Object.entries(decls).map(([k, v]) => `${k}:${v}!important`).join(';');
    if (!body) return null;
    const key = `${target}|${body}`;
    let id = ruleIds.get(key);
    if (id === undefined) {
      id = String(ruleIds.size);
      ruleIds.set(key, id);
      const pseudo = target === 'before' ? '::before' : target === 'after' ? '::after' : target === 'letter' ? '::first-letter' : '';
      const rules = [`[${ATTR[target]}="${id}"]${strength(4)}${pseudo}{${body}}`];
      if (target === 'self' && 'background-color' in decls) rules.push(`[${ATTR.self}="${id}"]${strength(4)}::placeholder{color:${css(pal.muted)}!important}`);
      ruleList.push(...rules);
      for (const { style } of roots.values()) for (const r of rules) insert(style, r);
    }
    return id;
  }

  const strip = (selector) => selector.replace(/:(?:hover|focus-within|focus-visible|focus|active)(?![-\w])/g, '');
  const splitSelectors = (text) => {
    const out = [];
    let depth = 0;
    let from = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '(' || text[i] === '[') depth++;
      else if (text[i] === ')' || text[i] === ']') depth--;
      else if (text[i] === ',' && !depth) {
        out.push(text.slice(from, i));
        from = i + 1;
      }
    }
    out.push(text.slice(from));
    return out.map((s) => s.trim());
  };

  // var(--x, fallback) using the page's root values. Null when it can't be known.
  function resolve(value, depth = 0) {
    if (!value.includes('var(')) return value;
    if (depth > 8) return null;
    const m = /var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/.exec(value);
    if (!m) return null;
    const host = document.body ?? document.documentElement;
    const found = getComputedStyle(host).getPropertyValue(m[1]).trim() || m[2];
    return found ? resolve(value.replace(m[0], found), depth + 1) : null;
  }

  // Find the site's hover and focus rules, and which elements can have
  // ::before, ::after or ::first-letter.
  function scan(root, info) {
    const before = [];
    const after = [];
    const letter = [];
    const hover = [];
    info.unreadable = false;
    info.hoverShadow = false;
    const visit = (selectorText, style) => {
      const interactive = /:(hover|focus|active)/.test(selectorText);
      if (!interactive && !/:(before|after|first-letter)/.test(selectorText)) return;
      for (const selector of splitSelectors(selectorText)) {
        const pseudo = /::?(before|after|first-letter)\s*$/.exec(selector);
        const plain = pseudo ? selector.slice(0, pseudo.index) || '*' : selector;
        if (pseudo) ({ before, after, 'first-letter': letter })[pseudo[1]].push(strip(plain).replace(/([>+~\s])$/, '$1*') || '*');
        if (!/:(hover|focus|active)/.test(plain) || hover.length > 1500) continue;
        const bg = style.backgroundColor || style.background;
        const image = style.backgroundImage || '';
        const shadow = style.boxShadow;
        const hasBg = !!bg || /gradient/.test(image) || !!style.getPropertyValue('background');
        if (shadow && shadow !== 'none') info.hoverShadow = true;
        if (hasBg || shadow || style.color || style.borderColor || style.borderTopColor) {
          hover.push({
            plain,
            pseudo: pseudo ? `::${pseudo[1]}` : '',
            bg: hasBg ? bg || style.getPropertyValue('background') || image : '',
            shadow: !!shadow && shadow !== 'none',
            color: style.color,
            border: style.borderColor || style.borderTopColor || style.borderBottomColor,
          });
        }
      }
    };
    for (const { rules } of BR.sheets.list(root)) {
      if (rules) BR.sheets.eachStyle(rules, visit);
      else info.unreadable = true;
    }
    const valid = (list) => {
      const text = [...new Set(list)].join(',');
      try {
        document.createElement('i').matches(`:is(${text || 'br-none'})`);
        return `:is(${text || 'br-none'})`;
      } catch {
        return '*';
      }
    };
    info.before = info.unreadable ? '*' : valid(before);
    info.after = info.unreadable ? '*' : valid(after);
    info.letter = info.unreadable ? '*' : valid(letter);
    info.hover = hover;
  }

  function hoverRules(root, info) {
    const out = [];
    const link = `[${ATTR.link}]`;
    const dark = `[${ATTR.zone}="0"]`;
    const light = `[${ATTR.zone}="1"]`;
    const hostConverted = root !== document && contextOf(root.host)?.conv;
    const zone = `${hostConverted ? '' : `:is(${light},${light} *)`}:not(${dark},${dark} *)`;
    for (const h of info.hover) {
      const base = `:is(${h.plain})${zone}`;
      if (h.bg) {
        const value = resolve(h.bg);
        const colour = value && !/gradient|url\(/.test(value) ? parse(value) ?? firstColour(value) : null;
        const clear = colour?.a === 0 || value === 'none' || value === 'transparent';
        if (!clear && (!colour || isLight(blend(colour, WHITE)))) {
          const image = /gradient/.test(value ?? '') ? 'background-image:none!important;' : '';
          out.push(`${base}:not(${link}):not(:has(${link}:hover))${strength(5)}${h.pseudo}{${image}background-color:${css(pal.raised)}!important}`);
        }
        // Nothing around a hovered text link may light up or darken. Elements we
        // recoloured keep their resting colour, because that rule is stronger.
        const off = `background-color:transparent!important;${/gradient/.test(value ?? '') ? 'background-image:none!important;' : ''}`;
        out.push(`${base}:is(:has(${link}:hover),${link}:hover *)${strength(3)}${h.pseudo}{${off}}`);
      }
      if (h.shadow) out.push(`${base}:is(:has(${link}:hover),${link}:hover *)${strength(3)}${h.pseudo}{box-shadow:none!important}`);
      if (h.color) {
        const value = resolve(h.color);
        const colour = value && parse(value);
        if (colour && contrast(blend(colour, pal.raised), pal.raised) < TEXT_CONTRAST) {
          out.push(`${base}${strength(3)}${h.pseudo}{color:${css(readable(colour, WHITE, pal.raised))}!important}`);
        }
      }
      if (h.border) {
        const value = resolve(h.border);
        const colour = value && parse(value);
        if (colour && colour.a > 0 && lineColour(colour)) out.push(`${base}${strength(3)}${h.pseudo}{border-color:${css(pal.lines)}!important}`);
      }
    }
    const underline = `text-decoration:underline ${HOVER_BLUE}!important`;
    out.push(`${link}:hover${strength(6)}{background-color:transparent!important;background-image:none!important;box-shadow:none!important;${underline}}`);
    out.push(`${link}:focus-visible${strength(6)}{${underline};outline:2px solid ${HOVER_BLUE}!important;outline-offset:2px!important}`);
    return out;
  }
  const firstColour = (value) => {
    for (const part of value.match(/[a-z-]+\([^()]*\)|#[\da-f]{3,8}\b|[a-z]+/gi) ?? []) {
      const c = parse(part);
      if (c) return c;
    }
    return null;
  };

  function writeSheet(root) {
    const info = roots.get(root);
    if (!info.style.isConnected || !info.style.sheet) info.style = newStyle(root);
    const { sheet } = info.style;
    while (sheet.cssRules.length) sheet.deleteRule(0);
    for (const rule of ruleList) insert(info.style, rule);
    for (const rule of hoverRules(root, info)) insert(info.style, rule);
  }

  function addRoot(root) {
    if (roots.has(root)) return;
    const info = { style: newStyle(root), hover: [] };
    roots.set(root, info);
    scan(root, info);
    writeSheet(root);
    info.observer = new MutationObserver((list) => mutated(root, list));
    info.observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['class', 'style', 'bgcolor', 'color', 'data-theme', 'aria-selected', 'aria-expanded', 'aria-current', 'disabled', 'open', 'href'],
    });
    root.addEventListener('load', sheetLoaded, true);
    root.addEventListener('transitionend', settled, true);
    refetch(root);
  }
  const refetch = (root) =>
    BR.sheets.load(root).then((arrived) => {
      if (!on || !arrived || !roots.has(root)) return;
      scan(root, roots.get(root));
      writeSheet(root);
    });
  const sheetLoaded = (e) => {
    if (e.target.localName === 'link') sheetsChanged(e.currentTarget);
  };
  // A site's own colour transition has finished, so its real colour is now known.
  const settled = (e) => {
    if (/colou?r|background/.test(e.propertyName) && !e.pseudoElement) queue(e.target);
  };
  function sheetsChanged(root) {
    const info = roots.get(root);
    if (!on || !info) return;
    scan(root, info);
    writeSheet(root);
    refetch(root);
    queue(root === document ? document.documentElement : root.host, document.readyState !== 'loading');
  }

  // ---------- contexts ----------

  const flatParent = (el) => el.assignedSlot ?? el.parentElement ?? el.getRootNode().host ?? null;
  function contextOf(el) {
    for (; el; el = flatParent(el)) {
      const rec = records.get(el);
      if (rec) return rec.ctx;
    }
    return null;
  }

  function rootContext() {
    const html = document.documentElement;
    const scheme = getComputedStyle(html).colorScheme;
    const darkCanvas = /dark/.test(scheme) && (!/light/.test(scheme) || matchMedia('(prefers-color-scheme: dark)').matches);
    const base = darkCanvas ? { r: 18, g: 18, b: 18, a: 1 } : WHITE;
    return { orig: base, now: base, conv: false, keep: false, img: false, level: 'raised', origText: { r: 0, g: 0, b: 0, a: 1 }, nowText: { r: 0, g: 0, b: 0, a: 1 }, touched: false };
  }

  // ---------- measuring ----------

  // Raw computed values for an element or one of its pseudo-elements.
  function measure(el, p, pseudo) {
    const s = getComputedStyle(el, pseudo);
    if (pseudo && (s.content === 'none' || s.content === 'normal' || s.display === 'none')) return null;
    const raw = parse(s.color) ?? { r: 0, g: 0, b: 0, a: 1 };
    // A colour inherited from an ancestor we changed is ours, not the site's.
    const color = p.touched && same(raw, p.nowText) ? p.origText : raw;
    const own = (value) => {
      const c = parse(value);
      return c && same(c, raw) ? color : c;
    };
    const m = { s, color, own, bg: own(s.backgroundColor) ?? { r: 0, g: 0, b: 0, a: 0 }, image: s.backgroundImage };
    m.hasImage = m.image !== 'none' && /url\(|image-set|element\(/.test(m.image);
    m.gradient = m.image !== 'none' && !m.hasImage && /gradient/.test(m.image);
    return m;
  }

  const px = (v) => parseFloat(v) || 0;
  function sizeOf(el, m, pseudo) {
    if (pseudo) return { w: px(m.s.width) + px(m.s.paddingLeft) + px(m.s.paddingRight), h: px(m.s.height) + px(m.s.paddingTop) + px(m.s.paddingBottom) };
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height };
  }

  const hasOwnText = (el) => {
    if (CONTROL.has(el.tagName)) return true;
    for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && /\S/.test(n.data)) return true;
    return el.tagName === 'LI' || el.tagName === 'SUMMARY';
  };
  const isButton = (el) => /^(BUTTON|INPUT)$/.test(el.tagName) || /\bbutton\b/.test(el.getAttribute('role') ?? '') || /\b(btn|button)/i.test(el.getAttribute('class') ?? '');

  // ---------- deciding ----------

  // A text colour that reads on `now`, changed as little as possible.
  function readable(color, orig, now) {
    if (contrast(blend(color, now), now) >= TEXT_CONTRAST) return color;
    if (!neutral(color)) return lighten(blend(color, orig), now, TEXT_CONTRAST);
    const wanted = contrast(blend(color, orig), orig) < 9 ? pal.muted : pal.text;
    return contrast(wanted, now) >= TEXT_CONTRAST ? wanted : lighten(wanted, now, TEXT_CONTRAST);
  }

  // True when a border colour is a plain line, not a coloured one that means something.
  const lineColour = (c) => {
    const { C } = oklch(c);
    return C <= 0.06 || (lightness(c) > 80 && C < 0.1);
  };

  // ---------- wallpaper ----------

  const isTiled = (s) => s.backgroundRepeat.split(',').some((v) => /^\s*(?:repeat|round|space)/.test(v));
  const isCovering = (s) => /cover|contain|100%/.test(s.backgroundSize) || /^repeat(?: repeat)?$/.test(s.backgroundRepeat);
  const wallpapers = new WeakMap(); // element -> { image, light }
  let undecided = new Set(); // wallpapers with no text on them yet
  let assumeLight = false; // what this site's wallpaper turned out to be last time
  let foundLight = false;

  // Fills the window, or is the unfinished end of a page that is still arriving.
  const fillsWindow = (el, w, h) => w >= innerWidth * 0.95 && (h >= innerHeight * 0.9 || (document.readyState === 'loading' && !el.nextElementSibling));

  // A picture behind the whole page, rather than one that is part of the content.
  function isWallpaper(el, m, pseudo) {
    if (!m.hasImage) return false;
    if (!pseudo && (el === document.documentElement || el === document.body)) return isTiled(m.s) || isCovering(m.s);
    const { w, h } = sizeOf(el, m, pseudo);
    return isTiled(m.s) && fillsWindow(el, w, h);
  }

  // We can't see the picture's colours without downloading it again, but the text
  // placed straight on it tells: dark text means a light wallpaper.
  function isLightWallpaper(el, m) {
    const known = wallpapers.get(el);
    if (known?.image === m.image) return known.light;
    const top = /\S/.test(el.textContent) ? el : document.body;
    const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    let [dark, all, steps] = [0, 0, 0];
    while (all < 1500 && steps++ < 3000 && walker.nextNode()) {
      const { data, parentElement: holder } = walker.currentNode;
      const length = Math.min(data.trim().length, 200);
      if (!length || SKIP.has(holder.tagName) || !holder.getClientRects().length) continue;
      let direct = true;
      for (let e = holder; e && e !== top && direct; e = e.parentElement) {
        const s = getComputedStyle(e);
        direct = !(parse(s.backgroundColor)?.a > 0.3) && s.backgroundImage === 'none';
      }
      if (!direct) continue;
      const colour = records.get(holder)?.ctx.origText ?? parse(getComputedStyle(holder).color);
      if (!colour?.a) continue;
      all += length;
      if (lightness(colour) < 60) dark += length;
    }
    if (!all) {
      undecided.add(el);
      return m.bg.a ? isLight(blend(m.bg, WHITE)) : assumeLight;
    }
    undecided.delete(el);
    const light = dark * 2 > all;
    foundLight ||= light;
    wallpapers.set(el, { image: m.image, light });
    return light;
  }

  function decideBackground(el, m, p, pseudo, out) {
    const ctx = { ...p };
    const { s } = m;
    if (p.keep) return ctx;

    const root = el === document.documentElement && !pseudo;
    const wallpaper = isWallpaper(el, m, pseudo) && isLightWallpaper(el, m);
    // The body's wallpaper is painted across the whole window only while <html> has
    // no background, so when it stays, <html> must stay as it is too.
    let bodyStays = false;
    if (root && !m.bg.a && m.image === 'none' && document.body) {
      const b = measure(document.body, p);
      bodyStays = b.hasImage && isCovering(b.s) && !isLightWallpaper(document.body, b);
    }
    if (bodyStays || (m.hasImage && isCovering(s) && !wallpaper)) {
      Object.assign(ctx, { img: true, conv: false });
      if (p.conv) out.zone = '0';
      return ctx;
    }

    let colour = m.bg;
    if (wallpaper) {
      out.css['background-image'] = 'none';
      if (!colour.a || !isLight(blend(colour, p.orig))) colour = WHITE;
    }
    if (m.gradient && s.backgroundClip !== 'text' && s.webkitBackgroundClip !== 'text') {
      const under = blend(m.bg, p.orig);
      colour = gradientColour(m.image, under) ?? colour;
    }
    if (root && !colour.a) colour = document.body ? canvasFromBody() ?? p.orig : p.orig;
    if (!colour.a || s.backgroundClip === 'text') return ctx;

    // An element with a mask is an icon drawn with its background colour.
    const mask = s.maskImage ?? s.webkitMaskImage;
    if (mask && mask !== 'none' && !el.childElementCount) {
      if (p.conv && !m.gradient) {
        const c = readable(colour, p.orig, p.now);
        if (c !== colour) out.css['background-color'] = css(c);
      }
      return ctx;
    }
    if (p.img && colour.a < 0.5) return ctx;

    const vis = blend(colour, p.orig);
    const { w, h } = sizeOf(el, m, pseudo);
    if (p.conv && !root && ((w > 0 && w <= 3) || (h > 0 && h <= 3)) && lineColour(vis)) {
      if (difference(vis, p.orig) > 2) out.css['background-color'] = css(pal.lines);
      else out.css['background-color'] = css(p.now);
      if (m.gradient) out.css['background-image'] = 'none';
      return ctx;
    }

    if (!isLight(vis)) {
      Object.assign(ctx, { orig: vis, now: blend(colour, p.now), conv: false, img: false });
      if (p.conv) out.zone = '0';
      return ctx;
    }

    const leave = () => {
      Object.assign(ctx, { orig: vis, now: vis, conv: false, keep: true, img: false });
      if (p.conv) out.zone = '0';
      return ctx;
    };
    if (!root && !p.conv) {
      // Light part inside a dark section: only large ones count.
      if (w * h < LARGE_AREA || Math.min(w, h) < LARGE_SIDE) {
        if (!pseudo) watchSize(el);
        return leave();
      }
    }
    if (p.conv && chroma(vis) > COLOURED && (isButton(el) || w * h < LARGE_AREA)) {
      const label = parse(s.webkitTextFillColor) ?? m.color;
      if (!el.textContent.trim() && !CONTROL.has(el.tagName)) return leave();
      if (contrast(blend(same(label, p.nowText) ? m.color : label, vis), vis) >= TEXT_CONTRAST) return leave();
    }

    if (root) ctx.level = 'background';
    else if (!p.conv) ctx.level = w * h >= innerWidth * innerHeight * 0.45 ? 'background' : 'raised';
    else if (difference(vis, p.orig) >= 0.8) ctx.level = p.level === 'raised' ? 'background' : 'raised';
    // A wrapper that fills the window is the page itself, not a card on it.
    if (!pseudo && ctx.level === 'raised' && fillsWindow(el, w, h)) ctx.level = 'background';
    const target = ctx.level === 'raised' ? pal.raised : pal.background;
    const alpha = !root && !m.gradient && isLight({ ...colour, a: 1 }) ? colour.a : 1;
    Object.assign(ctx, { orig: vis, now: blend({ ...target, a: alpha }, p.now), conv: true, img: false });
    if (!p.conv) out.zone = '1';
    // A see-through frame keeps showing the page behind it, which is already dark.
    if (!(root && inFrame && !m.bg.a && !canvasFromBody())) {
      out.css['background-color'] = css(target, alpha);
      if (m.gradient) out.css['background-image'] = 'none';
      didConvert = true;
    }
    return ctx;
  }

  // The body's background covers the whole page when <html> has none of its own.
  function canvasFromBody() {
    const s = getComputedStyle(document.body);
    const c = parse(s.backgroundColor);
    if (/gradient/.test(s.backgroundImage) && !/url\(/.test(s.backgroundImage)) return gradientColour(s.backgroundImage, c?.a ? blend(c, WHITE) : WHITE);
    return c?.a ? blend(c, WHITE) : null;
  }

  function decideLines(el, m, p, ctx, out) {
    if (p.keep || ctx.keep || ctx.img || !(ctx.conv || (p.conv && !m.bg.a))) return;
    const { s } = m;
    const sides = [];
    const triangle = px(s.width) === 0 && px(s.height) === 0 && SIDES.filter((side) => px(s[`border${side}Width`]) > 2).length >= 2;
    for (const side of SIDES) {
      const style = s[`border${side}Style`];
      if (!px(s[`border${side}Width`]) || style === 'none' || style === 'hidden') continue;
      const c = m.own(s[`border${side}Color`]);
      if (!c || c.a < 0.03) continue;
      const seen = blend(c, ctx.orig);
      let to = null;
      if (triangle) to = isLight(seen) ? pal.raised : null;
      else if (difference(seen, ctx.orig) < 2 || (difference(seen, p.orig) < 2 && !m.bg.a)) to = ctx.now; // couldn't be seen before either
      else if (lineColour(seen)) to = pal.lines;
      if (!to) continue;
      sides.push([side, css(to)]);
      // Bevelled styles paint two edges in a lighter shade of the colour.
      if (/inset|outset|groove|ridge/.test(style)) out.css[`border-${side.toLowerCase()}-style`] = 'solid';
    }
    if (sides.length === 4 && sides.every(([, c]) => c === sides[0][1])) out.css['border-color'] = sides[0][1];
    else for (const [side, c] of sides) out.css[`border-${side.toLowerCase()}-color`] = c;

    if (px(s.outlineWidth) && !/none|auto/.test(s.outlineStyle) && !el.matches(':focus')) {
      const c = m.own(s.outlineColor);
      if (c?.a > 0.03 && lineColour(blend(c, p.orig))) out.css['outline-color'] = css(pal.lines);
    }
    if (px(s.columnRuleWidth) && s.columnRuleStyle !== 'none') out.css['column-rule-color'] = css(pal.lines);
    if (s.boxShadow !== 'none') {
      // Light shadows are outlines or glows. Dark ones are depth, and stay.
      const changed = s.boxShadow.replace(/(?:rgba?|color|oklch|oklab|lab|lch)\([^()]*\)/g, (text) => {
        const c = parse(text);
        return c && c.a > 0.2 && lightness(c) > LIGHT && lineColour(c) ? css(pal.lines, c.a) : text;
      });
      if (changed !== s.boxShadow || roots.get(el.getRootNode())?.hoverShadow) out.css['box-shadow'] = changed;
    }
  }

  function decideText(el, m, p, ctx, out, hasText, always) {
    ctx.origText = m.color;
    let wanted = m.color;
    if (ctx.conv) wanted = readable(m.color, ctx.orig, ctx.now);
    const changed = !same(wanted, m.color);
    // Entering a part we leave alone: hand its text colour back.
    const pin = p.touched && !ctx.conv;
    if (always || pin || (hasText && (changed || p.touched))) {
      out.css.color = css(wanted);
      ctx.nowText = wanted;
      ctx.touched = !pin;
    } else ctx.nowText = p.touched && same(m.color, p.origText) ? p.nowText : m.color;

    if (hasText && ctx.conv) {
      const fill = m.own(m.s.webkitTextFillColor);
      if (m.s.backgroundClip === 'text' || m.s.webkitBackgroundClip === 'text') {
        const g = m.gradient ? gradientColour(m.image, ctx.orig) : null;
        if (g && contrast(blend(g, ctx.now), ctx.now) < TEXT_CONTRAST) out.css['-webkit-text-fill-color'] = css(neutral(g) ? pal.text : lighten(blend(g, WHITE), ctx.now, TEXT_CONTRAST));
      } else if (fill?.a && !same(fill, m.color)) {
        const to = readable(fill, ctx.orig, ctx.now);
        if (!same(to, fill)) out.css['-webkit-text-fill-color'] = css(to);
      }
      if (changed && m.s.textShadow !== 'none') {
        const c = firstColour(m.s.textShadow);
        if (c && isLight(c)) out.css['text-shadow'] = 'none';
      }
    }
  }

  function isTextLink(el, m, ctx) {
    if (el.localName !== 'a' || !el.hasAttribute('href') || !ctx.conv) return false;
    if (m.bg.a || m.image !== 'none' || m.s.boxShadow !== 'none' || !el.textContent.trim()) return false;
    if (SIDES.filter((side) => px(m.s[`border${side}Width`]) && m.s[`border${side}Style`] !== 'none').length > 1) return false;
    if (/button|menuitem|tab|option/.test(el.getAttribute('role') ?? '') || isButton(el)) return false;
    if (el.querySelector('img,picture,video,canvas')) return false;
    if (el.querySelector('div,p,section,article,h1,h2,h3,h4,h5,h6')?.nextElementSibling) return false; // a clickable card
    return !el.closest('nav,[role=navigation],[role=menu],[role=menubar],[role=tablist],[role=toolbar],[class*="menu" i]:not(html,body),[class*="navbar" i]:not(html,body)');
  }

  // Text laid over a picture that isn't one of its ancestors.
  function overPicture(el, m) {
    if (m.s.position !== 'absolute' || !el.offsetParent) return false;
    const r = el.getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    for (const pic of el.offsetParent.querySelectorAll('img,video,canvas')) {
      if (el.contains(pic)) continue;
      const q = pic.getBoundingClientRect();
      if (q.width * q.height > 10000 && q.left <= x && q.right >= x && q.top <= y && q.bottom >= y) return true;
    }
    return false;
  }

  function decide(el, p) {
    const out = { css: {}, before: {}, after: {}, letter: {}, zone: null, link: false };
    if (MEDIA.has(el.tagName)) return { out, ctx: p, stop: true };
    if (el.namespaceURI === 'http://www.w3.org/2000/svg') return decideSvg(el, p, out);
    const m = measure(el, p);
    if (m.s.display === 'contents' || excited(el)) m.bg = { r: 0, g: 0, b: 0, a: 0 };
    let base = p;
    if (!m.bg.a && p.conv && overPicture(el, m)) {
      base = { ...p, img: true, conv: false };
      out.zone = '0';
    }
    const ctx = decideBackground(el, m, base, null, out);
    decideLines(el, m, p, ctx, out);
    const page = el === document.documentElement || el === document.body;
    out.link = isTextLink(el, m, ctx);
    decideText(el, m, p, ctx, out, page || hasOwnText(el), out.link);

    if (CONTROL.has(el.tagName) && ctx.conv) out.css['color-scheme'] = 'dark';
    if (out.zone === '1') out.css['scrollbar-color'] = `${css(pal.thumb)} ${css(pal.background)}`;
    if (out.zone === '0' && (contextOf(flatParent(el))?.conv ?? false)) {
      const bar = m.s.scrollbarColor;
      out.css['scrollbar-color'] = !bar || same(firstColour(bar), pal.thumb) ? 'auto' : bar;
    }

    if (ctx.conv) {
      const info = roots.get(el.getRootNode());
      for (const which of ['before', 'after']) {
        if (!info || !el.matches(info[which])) continue;
        const pm = measure(el, ctx, `::${which}`);
        if (!pm) continue;
        const po = { css: {} };
        const pc = decideBackground(el, pm, ctx, `::${which}`, po);
        decideLines(el, pm, ctx, pc, po);
        if (/[^"'\s]/.test(pm.s.content)) decideText(el, pm, ctx, pc, po, true, false);
        out[which] = po.css;
      }
      if (info && el.matches(info.letter)) {
        const c = parse(getComputedStyle(el, '::first-letter').color);
        if (c?.a && !(info.unreadable && same(c, parse(m.s.color)))) {
          const to = readable(c, ctx.orig, ctx.now);
          if (!same(to, c)) out.letter = { color: css(to) };
        }
      }
    }
    return { out, ctx };
  }

  function decideSvg(el, p, out) {
    if (el.localName !== 'svg') {
      const rec = records.get(el.ownerSVGElement ?? el);
      const icon = rec?.icon;
      if (el.localName === 'foreignObject') return { out, ctx: p };
      if (!p.conv || !el.matches(SHAPES)) return { out, ctx: p };
      const s = getComputedStyle(el);
      if (icon) {
        for (const prop of ['fill', 'stroke']) {
          const c = parse(s[prop]);
          if (!c?.a) continue;
          const orig = p.touched && same(c, p.nowText) ? p.origText : c;
          const to = readable(orig, p.orig, p.now);
          if (!same(to, c) || !same(to, orig)) out.css[prop] = css(to);
        }
      } else if (el.localName === 'text' && rec?.loose) {
        const c = parse(s.fill);
        if (c?.a) out.css.fill = css(readable(c, p.orig, p.now));
      }
      return { out, ctx: p };
    }
    if (!p.conv) return { out, ctx: p };
    const { width, height } = el.getBoundingClientRect();
    const small = width <= ICON && height <= ICON;
    const shapes = [...el.querySelectorAll(SHAPES)].slice(0, 200);
    if (small) {
      const colours = new Set();
      for (const shape of shapes) {
        const s = getComputedStyle(shape);
        for (const v of [s.fill, s.stroke]) if (parse(v)?.a) colours.add(v);
      }
      return { out, ctx: p, svg: { icon: colours.size === 1 } };
    }
    // A drawing with no backdrop of its own sits on our background, so its labels must read there.
    const backdrop = shapes.slice(0, 5).some((shape) => {
      const b = shape.getBoundingClientRect();
      return b.width >= width * 0.8 && b.height >= height * 0.8 && parse(getComputedStyle(shape).fill)?.a > 0.5;
    });
    return { out, ctx: p, svg: { loose: !backdrop && !el.querySelector('image') } };
  }

  // Small light parts in dark sections may be collapsed panels that grow later.
  let sizes;
  const watchSize = (el) => sizes?.observe(el);

  // ---------- walking ----------

  function* walk(el) {
    if (!el || SKIP.has(el.tagName) || BR.isOurs(el)) return;
    yield el;
    if (MEDIA.has(el.tagName)) return;
    const shadow = el.shadowRoot ?? shadowOf(el);
    if (shadow) for (const child of shadow.children) yield* walk(child);
    for (const child of el.children) yield* walk(child);
  }
  function shadowOf(el) {
    if (!el.localName.includes('-')) return null;
    try {
      return el.openOrClosedShadowRoot ?? null; // Firefox
    } catch {
      return null;
    }
  }

  const set = (el, name, value) => {
    if (value === null || value === undefined) {
      if (el.hasAttribute(name)) el.removeAttribute(name);
    } else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  };

  // True while a hover or focus rule is changing how this element looks, which
  // is the wrong moment to measure it.
  const excited = (el) => {
    if (!el.matches(':hover,:focus,:focus-within')) return false;
    return !!roots.get(el.getRootNode())?.hover.some((h) => {
      try {
        return !h.pseudo && el.matches(h.plain);
      } catch {
        return false;
      }
    });
  };
  const later = new WeakSet();
  function whenCalm(el) {
    if (later.has(el)) return;
    later.add(el);
    const again = () => {
      if (excited(el)) return;
      later.delete(el);
      el.removeEventListener('pointerleave', again);
      el.removeEventListener('focusout', settle);
      queue(el);
    };
    const settle = () => setTimeout(again, 0);
    el.addEventListener('pointerleave', again);
    el.addEventListener('focusout', settle);
  }

  // The site's inline `!important` beats any stylesheet, so those few properties
  // are replaced inline, and put back whenever we take our marks off.
  const forced = new Map(); // element -> { before, after, props }
  function force(el, decls) {
    if (!el.style?.length) return;
    const props = Object.keys(decls).filter((k) => el.style.getPropertyPriority(k) === 'important');
    if (!props.length) return;
    const entry = { before: el.getAttribute('style'), props: props.map((k) => [k, el.style.getPropertyValue(k)]) };
    for (const k of props) el.style.setProperty(k, decls[k], 'important');
    entry.after = el.getAttribute('style');
    entry.ours = props.map((k) => el.style.getPropertyValue(k));
    forced.set(el, entry);
  }
  function unforce(el) {
    const entry = forced.get(el);
    if (!entry) return;
    forced.delete(el);
    if (el.getAttribute('style') === entry.after) return el.setAttribute('style', entry.before);
    // The site has edited its inline style since, so only undo what is still ours.
    entry.props.forEach(([k, value], i) => {
      if (el.style.getPropertyValue(k) === entry.ours[i]) el.style.setProperty(k, value, 'important');
    });
  }
  // Don't react to the inline edits we just made ourselves.
  function ignoreOwnEdits(elements) {
    for (const [root, info] of roots) {
      const rest = info.observer.takeRecords().filter((r) => !(r.attributeName === 'style' && elements.has(r.target)));
      if (rest.length) mutated(root, rest);
    }
  }

  let stamp = 0;
  // Works through elements in chunks: remove our marks, measure all, then write all.
  function run(iterator, budget) {
    const stop = performance.now() + budget;
    while (true) {
      const chunk = [];
      let done = false;
      while (chunk.length < 300) {
        const next = iterator.next();
        if (next.done) {
          done = true;
          break;
        }
        const el = next.value;
        const rec = records.get(el);
        if (rec?.stamp === stamp) continue;
        const shadow = el.shadowRoot ?? shadowOf(el);
        if (shadow) addRoot(shadow);
        if (excited(el)) {
          whenCalm(el);
          if (rec) continue; // keep what was decided at rest
        }
        chunk.push(el);
      }
      if (chunk.length) {
        const inline = new Set(chunk.filter((el) => forced.has(el)));
        quietly(() => {
          for (const el of chunk) {
            if (!records.has(el)) continue;
            for (const a of ALL_ATTRS) set(el, a, null);
            unforce(el);
          }
        });
        const results = [];
        for (const el of chunk) {
          if (!el.isConnected) continue;
          const parent = flatParent(el);
          const p = parent ? contextOf(parent) : rootContext();
          if (!p) continue;
          const r = decide(el, p);
          records.set(el, { ctx: r.ctx, stamp, ...r.svg });
          results.push([el, r.out]);
        }
        quietly(() => {
          for (const [el, out] of results) {
            set(el, ATTR.self, ruleFor('self', out.css));
            set(el, ATTR.before, ruleFor('before', out.before));
            set(el, ATTR.after, ruleFor('after', out.after));
            set(el, ATTR.letter, ruleFor('letter', out.letter));
            force(el, out.css);
            if (forced.has(el)) inline.add(el);
            set(el, ATTR.zone, out.zone);
            set(el, ATTR.link, out.link ? '' : null);
          }
        });
        if (inline.size) ignoreOwnEdits(inline);
      }
      if (done) return true;
      if (performance.now() > stop) return false;
    }
  }

  // ---------- work queue ----------

  const pending = new Set();
  let current = null;
  let ticking = false;
  let slowTimer = 0;
  const slow = new Set();

  function queue(el, wait = false) {
    if (!on || !el) return;
    if (el === document.body) el = document.documentElement; // its background may be the whole page's
    if (wait) {
      slow.add(el);
      slowTimer ||= setTimeout(() => {
        slowTimer = 0;
        for (const e of slow) pending.add(e);
        slow.clear();
        tick();
      }, 250);
    } else {
      pending.add(el);
      tick();
    }
  }
  function tick() {
    if (ticking || !on) return;
    ticking = true;
    // Before the next paint, so new content never shows up white first.
    if (document.hidden) setTimeout(work, 50);
    else requestAnimationFrame(work);
  }
  function* everything(list) {
    for (const el of list) if (el.isConnected) yield* walk(el);
  }
  let working = false;
  function work() {
    ticking = false;
    if (!on || working) return;
    working = true;
    const was = didConvert;
    if (!current) {
      const list = [...pending].filter((el) => {
        for (let e = flatParent(el); e; e = flatParent(e)) if (pending.has(e)) return false;
        return true;
      });
      pending.clear();
      if (!list.length) {
        working = false;
        return;
      }
      stamp++;
      current = everything(list);
    }
    if (run(current, document.readyState === 'complete' ? FRAME_BUDGET : LOADING_BUDGET)) current = null;
    for (const [root, info] of roots) if (root !== document && !root.host.isConnected) dropRoot(root, info);
    working = false;
    if (was !== didConvert) onChange();
    if (current || pending.size) tick();
  }

  const colourPart = (text) =>
    (text ?? '').match(/(?:^|;)\s*(?:[a-z-]*(?:color|background|border|shadow|fill|stroke|filter|mask)[a-z-]*|--[\w-]+)\s*:[^;]*/gi)?.filter((d) => !/^[;\s]*--/.test(d) || /#|rgb|hsl|lab|lch|color/i.test(d)).join() ?? '';

  function mutated(root, list) {
    let sheets = false;
    for (const r of list) {
      if (r.type === 'attributes') {
        const el = r.target;
        if (r.attributeName === 'style' && colourPart(r.oldValue) === colourPart(el.getAttribute('style'))) continue;
        if (r.attributeName === 'class' && r.oldValue === el.getAttribute('class')) continue;
        if (el.localName === 'link' || el.localName === 'style') sheets = true;
        // Restyling a big part of the page can wait a moment, so scrolling stays smooth.
        else queue(el, el.childElementCount > 0 && el.getElementsByTagName('*').length > 500);
        continue;
      }
      if (r.target.localName === 'style' && !BR.isOurs(r.target)) sheets = true;
      let text = false;
      for (const n of r.addedNodes) {
        if (n.nodeType === 1) {
          if (BR.isOurs(n)) continue;
          if (/^(style|link)$/.test(n.localName) || (n.childElementCount && n.querySelector('style,link[rel~=stylesheet]'))) sheets = true;
          queue(n);
        } else if (n.nodeType === 3) text = true;
      }
      if (text) queue(r.target);
      for (const n of r.removedNodes) {
        if (/^(style|link)$/.test(n.localName ?? '')) {
          if (n === roots.get(root)?.style) writeSheet(root);
          else if (!BR.isOurs(n)) sheets = true;
        }
      }
    }
    if (sheets) sheetsChanged(root);
    // While the page arrives, convert each piece the moment it is added. Waiting
    // for the next frame can be one frame too late.
    if (document.readyState === 'loading' && pending.size) work();
  }

  // Things that can change without the page's own elements changing: custom elements
  // gaining a shadow root, and wallpapers that had no text on them to judge by.
  const lookAgain = () => {
    if (!on) return;
    for (const el of undecided) queue(el);
    for (const el of document.querySelectorAll('*')) {
      const shadow = el.localName.includes('-') && (el.shadowRoot ?? shadowOf(el));
      if (shadow && !roots.has(shadow)) queue(el);
    }
  };

  function dropRoot(root, info) {
    info.observer.disconnect();
    root.removeEventListener('load', sheetLoaded, true);
    root.removeEventListener('transitionend', settled, true);
    info.style.remove();
    roots.delete(root);
  }

  const parsePalette = (palette) => Object.fromEntries(Object.entries(palette).filter(([k]) => k !== 'name').map(([k, v]) => [k, parse(v)]));
  let timers = [];

  BR.convert = {
    start(palette, options = {}) {
      if (on) return;
      on = true;
      pal = parsePalette(palette);
      inFrame = !!options.frame;
      onChange = options.onChange ?? (() => {});
      records = new WeakMap();
      undecided = new Set();
      assumeLight = !!options.lightWallpaper;
      foundLight = false;
      ruleIds = new Map();
      ruleList = [];
      roots = new Map();
      didConvert = false;
      sizes = new ResizeObserver((entries) => {
        for (const { target } of entries) {
          const r = target.getBoundingClientRect();
          if (r.width * r.height >= LARGE_AREA && Math.min(r.width, r.height) >= LARGE_SIDE) {
            sizes.unobserve(target);
            queue(target);
          }
        }
      });
      addRoot(document);
      stamp++;
      current = walk(document.documentElement);
      if (!run(current, options.budget ?? 150)) tick();
      else current = null;
      timers = [500, 1500, 4000, 10000].map((ms) => setTimeout(lookAgain, ms));
    },
    // Sizes and wallpapers judged while the page was arriving can be wrong. Look again.
    recheck() {
      if (on) queue(document.documentElement);
    },
    get lightWallpaper() {
      return foundLight;
    },
    // Whether anything light was found and converted.
    get changed() {
      return didConvert;
    },
    get active() {
      return on;
    },
    stop() {
      if (!on) return;
      on = false;
      timers.forEach(clearTimeout);
      clearTimeout(slowTimer);
      slowTimer = 0;
      pending.clear();
      slow.clear();
      current = null;
      sizes.disconnect();
      quietly(() => {
        for (const root of roots.keys()) BR.convert.clean(root);
        for (const el of [...forced.keys()]) unforce(el);
      });
      for (const [root, info] of roots) dropRoot(root, info);
    },
    // Take every trace of us out of a document or shadow root.
    clean(root) {
      for (const el of root.querySelectorAll(ALL_ATTRS.map((a) => `[${a}]`).join())) for (const a of ALL_ATTRS) el.removeAttribute(a);
      for (const el of root.querySelectorAll('[data-br-style]:not([data-br-cover], [data-br-adjust])')) el.remove();
    },
  };
})();
