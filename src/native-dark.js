// Finds a site's own dark mode, turns it on, checks that it worked, and undoes it.
(() => {
  const BR = (globalThis.BR ??= {});
  const { parse, blend, contrast, lightness, gradientColour } = BR.colour;

  // Starting values.
  const DARK_AREA = 0.7; // share of the visible area that must be dark
  const READABLE = 0.95; // share of sampled text that must reach 4.5:1
  const DARK = 45; // L* below this is a dark background

  const PCS = /prefers-color-scheme/i;
  const asDark = (query) =>
    query.replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, '(min-width: 0px)').replace(/\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi, '(max-width: 0px)');
  const DARK_MEDIA = /prefers-color-scheme\s*:\s*dark/i;
  const COLOUR_PROPS = ['background', 'background-color', 'color', 'color-scheme'];
  const setsColour = (style) => {
    for (const prop of style) if (prop.startsWith('--') || COLOUR_PROPS.includes(prop)) return true;
    return !!style.background;
  };

  // ---------- talking to page.js ----------

  const page = {
    // 'none' | 'released' | 'active' | 'consulted' (the page asked, and was told dark)
    state() {
      let reply = 'none';
      const on = (e) => (reply = e.detail ?? 'active');
      document.addEventListener('br:pong', on);
      document.dispatchEvent(new CustomEvent('br:ping'));
      document.removeEventListener('br:pong', on);
      return reply;
    },
    engage: () => document.dispatchEvent(new CustomEvent('br:engage')),
    release: () => document.dispatchEvent(new CustomEvent('br:release')),
  };

  // ---------- detect ----------

  const DARK_WORD = /(?:^|[-_])(?:dark|night)$/i;
  // Class names that mean "the whole page is dark". Leaves out .bg-dark, .btn-dark and friends.
  const DARK_CLASS = /^(?:dark|night)$|^(?:is[-_]|has[-_])?(?:dark|night)[-_]?(?:mode|theme)?$|^(?:theme|mode|skin|scheme|color[-_]?(?:scheme|mode)|t|body|page|site)[-_]+(?:[\w-]*[-_])?(?:dark|night)$/i;

  // The page-wide dark switches named by the first part of a selector, such as
  // html.dark or [data-theme="dark"]. Null if there are none.
  function tokensIn(selector) {
    const first = selector.trim().replace(/^(?::(?:is|where)\()+/, '').replace(/:not\([^)]*\)/g, '').split(/[\s>+~,)]/)[0];
    const rootNamed = /^(?:html|body|:root)/.test(first);
    if (!rootNamed && !/^[.[]/.test(first)) return null; // td.dark is a cell, not the page
    const tokens = [];
    for (const [, name] of first.matchAll(/\.((?:[\w-]|\\.)+)/g)) {
      if (name.includes('\\')) return null;
      if (DARK_CLASS.test(name) || (rootNamed && DARK_WORD.test(name))) tokens.push({ className: name });
      else if (!rootNamed) return null; // .card.dark is a card, not the page
    }
    for (const [, attr, , value] of first.matchAll(/\[([\w-]+)\s*(?:~?=\s*(["']?)([^"'\]]*)\2\s*[is]?)?\]/g)) {
      if (attr === 'class' || attr === 'id') continue;
      if (value === undefined ? /^(?:data-)?(?:dark|dark-?mode|dark-?theme)$/.test(attr) : DARK_WORD.test(value)) tokens.push({ attr, value: value ?? '' });
    }
    return tokens.length ? { tokens, body: /^body/.test(first) } : null;
  }

  const LIGHT_WORD = '(?:light|day|white|os|auto|system|default)';
  // The light class that a dark one replaces: theme-dark -> theme-light.
  const lightTwin = (el, dark) => {
    const pattern = new RegExp(`^${dark.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/dark|night/i, LIGHT_WORD)}$`, 'i');
    return [...el.classList].filter((c) => pattern.test(c));
  };
  const rootFor = (candidate) => {
    const { documentElement: html, body } = document;
    if (candidate.body) return body;
    const marked = (el) => candidate.tokens.some((t) => (t.attr ? el.hasAttribute(t.attr) : lightTwin(el, t.className).length));
    return body && marked(body) && !marked(html) ? body : html;
  };
  const hasTokens = (el, tokens) => tokens.every((t) => (t.attr ? el.getAttribute(t.attr) === t.value : el.classList.contains(t.className)));

  const THEME_KEY = /theme|dark|appearance|colou?r[-_]?(?:mode|scheme)|scheme/i;
  // What a saved light value becomes when it is switched to dark. Null if it isn't one we recognise.
  function darkValue(key, value) {
    const swap = { light: 'dark', day: 'night', Light: 'Dark', LIGHT: 'DARK' };
    const m = /^("?)(light|day|Light|LIGHT)\1$/.exec(value);
    if (m) return m[1] + swap[m[2]] + m[1];
    if (/dark/i.test(key) && !/light/i.test(key)) return { false: 'true', '"false"': '"true"', 0: '1', off: 'on', no: 'yes' }[value] ?? null;
    return null;
  }
  function savedSwitches() {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!THEME_KEY.test(key)) continue;
        const value = localStorage.getItem(key);
        const to = darkValue(key, value);
        if (to !== null) out.push({ key, from: value, to });
      }
    } catch {
      // Storage is blocked here.
    }
    return out;
  }

  const SWITCH = /(?:dark|light|night)[-_ ]?(?:mode|theme)|(?:theme|colou?r[-_ ]?(?:mode|scheme))[-_ ]?(?:toggle|switch|select|button|picker|change)|(?:toggle|switch|change|select)[-_ ]?(?:the[-_ ])?(?:theme|dark|colou?r[-_ ]?(?:mode|scheme))|^theme$|^appearance$/i;
  function hasVisibleSwitch() {
    let looked = 0;
    for (const el of document.querySelectorAll('button,[role=switch],[role=button],input[type=checkbox],input[type=radio],select,a[href^="#"],label,summary')) {
      if (++looked > 1500) break;
      const words = [el.getAttribute('aria-label'), el.title, el.id, el.getAttribute('name'), ...el.classList, el.textContent.length < 40 ? el.textContent.trim() : ''];
      if (!words.some((w) => w && SWITCH.test(w))) continue;
      const r = (el.offsetWidth ? el : (el.labels?.[0] ?? el)).getBoundingClientRect();
      if (r.width && r.height) return true;
    }
    return false;
  }

  function supportsDarkScheme() {
    const meta = document.querySelector('meta[name="color-scheme" i]')?.content ?? '';
    return /\bdark\b/i.test(meta) || /\bdark\b/.test(getComputedStyle(document.documentElement).colorScheme);
  }

  // { strong, weak, scheme, candidates } - what the page's own code says about dark mode.
  function detect() {
    let media = false;
    const found = new Map();
    const rootSelector = /(?:^|,)\s*(?:html|body|:root|:host)(?:[.[:#][^\s>+~,]*)*\s*(?:,|$)/;
    const visit = (rules, inDark) => {
      for (const rule of rules ?? []) {
        if (rule.styleSheet) continue; // listed on its own
        const dark = inDark || (rule.media && DARK_MEDIA.test(rule.media.mediaText));
        if (rule.selectorText !== undefined && rule.style) {
          if (dark && rootSelector.test(rule.selectorText) && setsColour(rule.style)) media = true;
          if (!dark && /dark|night/i.test(rule.selectorText)) {
            for (const part of rule.selectorText.split(/,(?![^(]*\))/)) {
              const hit = tokensIn(part);
              if (!hit) continue;
              const key = JSON.stringify(hit);
              const entry = found.get(key) ?? { ...hit, score: 0 };
              entry.score += setsColour(rule.style) ? 1 : 0;
              found.set(key, entry);
            }
          }
        }
        if (rule.cssRules) visit(rule.cssRules, dark);
      }
    };
    for (const { sheet, rules } of BR.sheets.list(document)) {
      let sheetDark = false;
      try {
        sheetDark = DARK_MEDIA.test(sheet.media?.mediaText ?? '');
      } catch {
        // Unreadable; its link element is checked below.
      }
      visit(rules, sheetDark);
    }
    const linked = [...document.querySelectorAll('link[rel~="stylesheet" i][media]')].some((l) => DARK_MEDIA.test(l.media));
    const scheme = supportsDarkScheme();
    const candidates = [...found.values()].filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
    const strong = media || linked || scheme;
    const second = () => savedSwitches().length > 0 || candidates.some((c) => rootFor(c) && isMarkedLight(rootFor(c), c)) || hasVisibleSwitch();
    return { strong, weak: candidates.length > 0 && (strong || second()), scheme, candidates };
  }
  const isMarkedLight = (el, c) =>
    c.tokens.some((t) => (t.attr ? new RegExp(`(?:^|[-_])${LIGHT_WORD}$`, 'i').test(el.getAttribute(t.attr) ?? '') : lightTwin(el, t.className).length > 0));

  // Does the page itself currently say it is in dark mode?
  function saysDark(signs) {
    const { documentElement: html, body } = document;
    if (/^(?:only )?dark$/.test(getComputedStyle(html).colorScheme.trim())) return true;
    return signs.candidates.some((c) => [html, body].some((el) => el && hasTokens(el, c.tokens)));
  }

  // ---------- look at the page ----------

  function elementAt(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }
  const canvasColour = () => {
    const scheme = getComputedStyle(document.documentElement).colorScheme;
    const dark = /dark/.test(scheme) && (!/light/.test(scheme) || matchMedia('(prefers-color-scheme: dark)').matches);
    return parse(dark ? '#121212' : '#ffffff');
  };
  // The colour behind an element, or null when it's a picture.
  function backgroundOf(el, cache = new Map()) {
    if (!el) return canvasColour();
    if (cache.has(el)) return cache.get(el);
    let out;
    if (/^(IMG|VIDEO|CANVAS|IFRAME|EMBED|OBJECT|PICTURE)$/.test(el.tagName)) out = null;
    else {
      const s = getComputedStyle(el);
      const c = parse(s.backgroundColor);
      const image = s.backgroundImage;
      if (/url\(/.test(image) && (/cover|contain|100%/.test(s.backgroundSize) || s.backgroundRepeat === 'repeat') && el.clientWidth * el.clientHeight > 10000) out = null;
      else if (c?.a >= 1 && !/gradient/.test(image)) out = c;
      else {
        const parent = el.assignedSlot ?? el.parentElement ?? el.getRootNode().host ?? null;
        out = backgroundOf(parent, cache);
        if (parent === null && document.body && !c?.a) {
          const b = parse(getComputedStyle(document.body).backgroundColor);
          if (b?.a) out = blend(b, out);
        }
        if (out && c?.a) out = blend(c, out);
        if (out && /gradient/.test(image) && s.backgroundClip !== 'text') {
          const g = gradientColour(image, out);
          if (g) out = { ...g, a: 1 };
        }
      }
    }
    cache.set(el, out);
    return out;
  }

  function look() {
    const cache = new Map();
    let dark = 0;
    let known = 0;
    const [cols, rows] = [16, 12];
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const el = elementAt(((i + 0.5) / cols) * innerWidth, ((j + 0.5) / rows) * innerHeight);
        const c = backgroundOf(el ?? document.documentElement, cache);
        if (!c) continue;
        known++;
        if (lightness(c) < DARK) dark++;
      }
    }
    if (!known) {
      known = 1;
      dark = lightness(backgroundOf(document.documentElement, cache) ?? canvasColour()) < DARK ? 1 : 0;
    }

    let good = 0;
    let texts = 0;
    let letters = 0;
    let steps = 0;
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
    while (texts < 250 && steps++ < 5000 && walker.nextNode()) {
      const node = walker.currentNode;
      const el = node.parentElement;
      if (!/\S/.test(node.data) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(el.tagName) || el.closest('[disabled],[aria-disabled=true]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const s = getComputedStyle(el);
      const colour = parse(s.webkitTextFillColor) ?? parse(s.color);
      if (s.visibility !== 'visible' || !colour?.a || s.backgroundClip === 'text') continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true })) continue;
      const bg = backgroundOf(el, cache);
      if (!bg) continue;
      texts++;
      // By length, so a few coloured one-letter badges don't outweigh the article.
      const length = Math.min(node.data.trim().length, 500);
      letters += length;
      if (contrast(blend(colour, bg), bg) >= 4.5) good += length;
    }
    return { dark: dark / known >= DARK_AREA, share: dark / known, readable: !letters || good / letters >= READABLE };
  }

  // ---------- turn on and undo ----------

  let undo = []; // newest last
  let timer = 0;
  let observer = null;

  function setAttr(el, name, value) {
    const before = el.getAttribute(name);
    el.setAttribute(name, value);
    undo.push(() => {
      if (el.getAttribute(name) !== value) return; // the site changed it since
      if (before === null) el.removeAttribute(name);
      else el.setAttribute(name, before);
    });
  }

  function darkScheme() {
    if (!supportsDarkScheme()) return;
    const html = document.documentElement;
    const before = html.getAttribute('style');
    const value = html.style.getPropertyValue('color-scheme');
    const priority = html.style.getPropertyPriority('color-scheme');
    html.style.setProperty('color-scheme', 'dark', 'important');
    const after = html.getAttribute('style');
    undo.push(() => {
      if (html.getAttribute('style') === after) {
        if (before === null) html.removeAttribute('style');
        else html.setAttribute('style', before);
      } else if (value) html.style.setProperty('color-scheme', value, priority);
      else html.style.removeProperty('color-scheme');
    });
  }

  const counts = new WeakMap();
  // Switch every prefers-color-scheme rule in the page to its dark answer.
  function flipMedia() {
    const flip = (rules, record) => {
      for (const rule of rules ?? []) {
        if (rule.media && PCS.test(rule.media.mediaText)) {
          const before = rule.media.mediaText;
          rule.media.mediaText = asDark(before);
          if (record) undo.push(() => (rule.media.mediaText = before));
        }
        if (rule.cssRules) flip(rule.cssRules, record);
      }
    };
    for (const el of document.querySelectorAll('link[media],style[media],source[media]')) {
      if (PCS.test(el.media) && !BR.isOurs(el)) setAttr(el, 'media', asDark(el.getAttribute('media')));
    }
    for (const { sheet, rules, foreign } of BR.sheets.list(document)) {
      if (!rules || counts.get(sheet) === rules.length) continue;
      if (!foreign) {
        flip(rules, true);
        counts.set(sheet, rules.length);
        undo.push(() => counts.delete(sheet));
      } else if (sheet.ownerNode && [...rules].some((r) => PCS.test(r.cssText))) {
        // We can't edit this one, so swap in an edited copy at the same place.
        const style = document.createElement('style');
        style.setAttribute('data-br-style', '');
        if (sheet.media.mediaText) style.media = asDark(sheet.media.mediaText);
        sheet.ownerNode.after(style);
        for (const rule of rules) {
          try {
            style.sheet.insertRule(rule.cssText, style.sheet.cssRules.length);
          } catch {
            // Skip what this browser can't parse.
          }
        }
        flip(style.sheet.cssRules, false);
        sheet.disabled = true;
        undo.push(() => {
          sheet.disabled = false;
          style.remove();
        });
      }
    }
  }

  function followSystem() {
    page.engage();
    flipMedia();
    darkScheme();
    // Styles added later need the same treatment.
    let runs = 0;
    const again = () => {
      flipMedia();
      timer = setTimeout(again, ++runs < 10 ? 1000 : 4000);
    };
    timer = setTimeout(again, 1000);
    observer = new MutationObserver((list) => {
      if (list.some((r) => [...r.addedNodes].some((n) => /^(style|link)$/.test(n.localName ?? '')))) flipMedia();
    });
    observer.observe(document, { childList: true, subtree: true });
    document.addEventListener('load', flipMedia, true);
  }

  const recordKey = `undo:${location.origin}`;
  // Private windows keep this in the tab instead, so that nothing outlives them.
  const records = BR.isPrivate
    ? {
        read: async () => JSON.parse(sessionStorage.getItem('br-changed') ?? 'null'),
        write: async (record) => sessionStorage.setItem('br-changed', JSON.stringify(record)),
        clear: async () => sessionStorage.removeItem('br-changed'),
      }
    : {
        read: async () => (await BR.api.storage.local.get(recordKey))[recordKey] ?? null,
        write: (record) => BR.api.storage.local.set({ [recordKey]: record }),
        clear: () => BR.api.storage.local.remove(recordKey),
      };
  const readRecord = () => records.read().catch(() => null);

  function savedSwitch(candidate) {
    const el = rootFor(candidate);
    if (!el) return;
    for (const t of candidate.tokens) {
      if (t.attr) setAttr(el, t.attr, t.value);
      else if (!el.classList.contains(t.className)) {
        const hadClass = el.hasAttribute('class');
        const twins = lightTwin(el, t.className);
        el.classList.remove(...twins);
        el.classList.add(t.className);
        undo.push(() => {
          if (!el.classList.contains(t.className)) return; // the site changed it since
          el.classList.remove(t.className);
          el.classList.add(...twins);
          if (!hadClass && !el.classList.length) el.removeAttribute('class');
        });
      }
    }
    darkScheme();
    const saved = savedSwitches();
    for (const { key, from, to } of saved) {
      localStorage.setItem(key, to);
      undo.push(() => localStorage.getItem(key) === to && localStorage.setItem(key, from));
    }
    if (saved.length) {
      // Kept so the value can be put back even after this page is gone.
      records.write(Object.fromEntries(saved.map(({ key, from, to }) => [key, { from, to }])));
      undo.push(() => records.clear());
    }
  }

  function undoAll() {
    clearTimeout(timer);
    observer?.disconnect();
    observer = null;
    document.removeEventListener('load', flipMedia, true);
    for (const step of undo.reverse()) {
      try {
        step();
      } catch {
        // The node or sheet is gone, so there is nothing left to put back.
      }
    }
    undo = [];
  }

  BR.native = {
    page,
    detect,
    saysDark,
    look,
    savedSwitches,
    readRecord,
    // The ways to try, in order: { name, turnOn }.
    methods(signs) {
      const out = [];
      if (signs.strong) out.push({ name: 'system', turnOn: followSystem });
      if (signs.weak) out.push({ name: 'switch', turnOn: () => savedSwitch(signs.candidates[0]) });
      return out;
    },
    // The way that worked on this site last time, if the page still has it.
    knownMethod(name, signs) {
      if (name === 'system' && signs.strong) return followSystem;
      if (name === 'switch' && signs.candidates.length) return () => savedSwitch(signs.candidates[0]);
      return null;
    },
    undo: undoAll,
    // Put back values that an earlier page load changed. True if any were.
    async restoreSaved() {
      const record = await readRecord();
      if (!record) return false;
      let changed = false;
      try {
        for (const [key, { from, to }] of Object.entries(record)) {
          if (localStorage.getItem(key) !== to) continue;
          localStorage.setItem(key, from);
          changed = true;
        }
      } catch {
        // Storage is blocked here.
      }
      await records.clear();
      return changed;
    },
  };
})();
