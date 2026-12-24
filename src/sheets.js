// Reads the page's stylesheets, including ones from other domains (fetched again
// by the background script, because the page may not be allowed to read them).
(() => {
  const BR = (globalThis.BR ??= {});
  const fetched = new Map(); // href -> CSSStyleSheet | null while loading or failed

  function parseSheet(text, baseURL) {
    const absolute = text.replace(/url\(\s*(['"]?)(?!data:|blob:|#)([^'")]+)\1\s*\)/gi, (all, _q, url) => {
      try {
        return `url("${new URL(url.trim(), baseURL).href}")`;
      } catch {
        return all;
      }
    });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(absolute);
      return sheet;
    } catch {
      const doc = document.implementation.createHTMLDocument('');
      const style = doc.createElement('style');
      style.textContent = absolute;
      doc.head.append(style);
      return style.sheet;
    }
  }

  const readRules = (sheet) => {
    try {
      return sheet.cssRules;
    } catch {
      return null;
    }
  };

  BR.sheets = {
    fetched,
    readRules,

    // Every sheet of a document or shadow root that is in use: { sheet, rules, foreign }.
    // `foreign` marks a private copy, where editing a rule wouldn't change the page.
    list(root) {
      const out = [];
      const add = (sheet) => {
        if (!sheet || sheet.disabled || BR.isOurs(sheet.ownerNode)) return;
        const rules = readRules(sheet);
        if (rules) {
          out.push({ sheet, rules, foreign: false });
          for (const rule of rules) if (rule.type === 3 /* @import */) add(rule.styleSheet);
        } else if (sheet.href) {
          const copy = fetched.get(sheet.href);
          out.push({ sheet, rules: copy ? copy.cssRules : null, foreign: true });
        }
      };
      for (const sheet of root.styleSheets) add(sheet);
      try {
        for (const sheet of root.adoptedStyleSheets ?? []) add(sheet);
      } catch {
        // Firefox doesn't let content scripts look at these.
      }
      return out;
    },

    // Fetch the unreadable sheets we haven't tried yet. Resolves true if any arrived.
    async load(root) {
      const missing = BR.sheets.list(root).filter((s) => s.foreign && !fetched.has(s.sheet.href)).map((s) => s.sheet.href);
      const results = await Promise.all(
        [...new Set(missing)].map(async (href) => {
          fetched.set(href, null);
          const reply = await BR.api.runtime.sendMessage({ type: 'fetch-css', href }).catch(() => null);
          if (typeof reply?.text !== 'string') return false;
          fetched.set(href, parseSheet(reply.text, href));
          return true;
        }),
      );
      return results.some(Boolean);
    },

    // Visit style rules, with nested selectors resolved. Skips blocks whose condition is false now.
    eachStyle(rules, visit, parent = null) {
      for (const rule of rules ?? []) {
        if (rule.selectorText !== undefined && rule.style) {
          const own = rule.selectorText;
          const selector = parent ? (own.includes('&') ? own.replaceAll('&', `:is(${parent})`) : `:is(${parent}) :is(${own})`) : own;
          visit(selector, rule.style, rule);
          if (rule.cssRules?.length) BR.sheets.eachStyle(rule.cssRules, visit, selector);
        } else if (rule.media && rule.cssRules) {
          if (matchMedia(rule.media.mediaText).matches) BR.sheets.eachStyle(rule.cssRules, visit, parent);
        } else if (rule.cssRules && rule.type !== 7 /* @keyframes */) {
          BR.sheets.eachStyle(rule.cssRules, visit, parent);
        }
      }
    },
  };
})();
