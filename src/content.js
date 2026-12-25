// Runs in every page: follows the decision order, and keeps the page in step
// with the settings. Frames do whatever the top page decided.
(() => {
  const BR = globalThis.BR;
  const { api, convert, native } = BR;
  const isTop = window === window.top;
  const host = BR.cleanHost(location.hostname) ?? location.hostname;
  const FAILED_FOR = 24 * 3600 * 1000; // don't retry a broken dark mode for a day

  // 'off' 'outside-hours' 'whitelisted' 'light-chosen' 'already-dark' 'native'
  // 'converted' 'unsupported', or 'starting' until one of those is known.
  let state = 'starting';
  let reload = false; // the page couldn't be put back without a reload
  let running = false;
  let session = 0; // goes up whenever we start or stop, so old async work can give up
  let settings = null;
  let palette = '';
  let dead = false;

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const domReady = () =>
    document.readyState === 'loading' ? new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true })) : Promise.resolve();
  // The body exists and the stylesheets before it have arrived, which is also
  // when the browser first paints. Most of the page may still be on its way.
  async function styled() {
    if (!document.body && document.readyState === 'loading') {
      await new Promise((done) => {
        const observer = new MutationObserver(() => {
          if (!document.body && document.readyState === 'loading') return;
          observer.disconnect();
          done();
        });
        observer.observe(document, { childList: true, subtree: true });
      });
    }
    const missing = [...document.querySelectorAll('link[rel~="stylesheet" i]')].filter((l) => !l.sheet && l.href && !l.disabled && matchMedia(l.media || 'all').matches);
    if (!missing.length) return;
    const arrive = (l) => new Promise((done) => ['load', 'error'].forEach((type) => l.addEventListener(type, done, { once: true })));
    await Promise.race([Promise.all(missing.map(arrive)), wait(1500)]);
  }
  const loaded = () => (document.readyState === 'complete' ? Promise.resolve() : new Promise((r) => window.addEventListener('load', r, { once: true })));
  const systemDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
  const send = (message) => {
    try {
      return api.runtime.sendMessage(message).catch(() => null);
    } catch {
      return Promise.resolve(null); // the extension was updated or removed
    }
  };

  function setState(next) {
    state = next;
    adjust();
    if (isTop) send({ type: 'top-state', state });
  }

  // ---------- what happened here last time ----------

  const seenKey = `seen:${host}`;
  let last = null; // { result, at, method, lightWallpaper, unchanged }
  const remember = (result, method) => {
    if (!isTop || !host || BR.isPrivate) return; // a blank tab has no host
    const entry = { result, at: Date.now() };
    if (method) entry.method = method;
    if (convert.lightWallpaper) entry.lightWallpaper = true;
    if (state === 'nothing-light') entry.unchanged = true;
    last = entry;
    api.storage.local.set({ [seenKey]: entry });
  };

  // Everything dark from the first paint, on sites we converted before. It only
  // stays until the page's own styles are ready to be measured.
  function earlyDark() {
    if (document.querySelector('[data-br-cover]') || document.readyState !== 'loading') return;
    const early = document.createElement('style');
    early.setAttribute('data-br-style', '');
    early.setAttribute('data-br-cover', '');
    (document.head ?? document.documentElement)?.append(early);
    for (const rule of BR.coverRules(BR.palette(settings))) early.sheet?.insertRule(rule);
  }
  const endEarly = () => {
    const covers = document.querySelectorAll('[data-br-cover]'); // ours, or the one from early.js
    if (!covers.length) return;
    // Taking it off can start the site's own colour transitions, which would
    // make every colour we measure next wrong. Finish the ones we caused.
    const before = new Set(document.getAnimations());
    for (const cover of covers) cover.remove();
    for (const a of document.getAnimations()) if (!before.has(a) && a.transitionProperty) a.cancel();
  };

  // ---------- brightness and contrast ----------

  let adjuster = null; // our <style>
  let siteFilter = ''; // a filter the site itself puts on the page, which has to stay
  let adjusted = '';
  // Only pages we change are adjusted. While that isn't known yet, go by last
  // time, so the brightness doesn't jump on every page.
  const adjusts = () => {
    if (state === 'converted' || state === 'native') return true;
    if (state !== 'starting' && !(state === 'nothing-light' && document.readyState === 'loading')) return false;
    return !!running && !!last && !last.unchanged && !(last.result === 'native' && systemDark());
  };
  // A filter on the whole page covers its images and frames too, so only the top
  // page needs one. It costs nothing at 100%, because then there is no filter.
  function adjust(again = false) {
    if (!isTop) return;
    const filter = settings && !dead && adjusts() ? BR.adjustment(settings) : '';
    if (filter === adjusted && !again) return;
    adjusted = filter;
    if (!filter || again) {
      adjuster?.remove();
      adjuster = null;
    }
    if (!filter) return;
    if (!adjuster) {
      const own = getComputedStyle(document.documentElement).filter;
      siteFilter = own && own !== 'none' ? `${own} ` : '';
      adjuster = document.createElement('style');
      adjuster.setAttribute('data-br-style', '');
      adjuster.setAttribute('data-br-adjust', '');
      (document.head ?? document.documentElement).append(adjuster);
    }
    const { sheet } = adjuster;
    while (sheet?.cssRules.length) sheet.deleteRule(0);
    sheet?.insertRule(`html:not(#br#br){filter:${siteFilter}${filter}!important}`);
    // Chrome draws open dialogs and popovers outside the page's filter. Firefox doesn't.
    sheet?.insertRule(`@supports not (-moz-appearance:none){dialog:modal:not(#br#br),:popover-open:not(#br#br){filter:${filter}!important}}`);
  }

  // ---------- the decision ----------

  async function start() {
    running = true;
    reload = false;
    const mine = ++session;
    const stale = () => mine !== session || dead;
    setState('starting');

    // Work from what happened here last time, so the page is dark from the start.
    const skip = last?.result === 'failed' && Date.now() - last.at < FAILED_FOR;
    const convertNow = last?.result === 'converted' || skip;
    if (convertNow || (last?.result === 'native' && !systemDark())) earlyDark();
    if (!convertNow && native.page.state() === 'none') await send({ type: 'inject-page' });
    await styled();
    if (stale()) return;
    if (!document.body || !/html|text\//.test(document.contentType)) {
      endEarly();
      return setState(/^(image|video|audio)\//.test(document.contentType) ? 'already-dark' : 'unsupported');
    }
    const arriving = document.readyState === 'loading';
    const readSheets = () => Promise.race([BR.sheets.load(document), wait(800)]);
    if (!convertNow) await readSheets();
    if (stale()) return;
    endEarly();

    let signs = convertNow ? null : native.detect();
    const known = last?.result === 'native' && !systemDark() && native.knownMethod(last.method, signs);
    if (known) {
      native.page.engage();
      known();
      await domReady();
      if (await settles(stale)) return keepNative(mine, stale, last.method);
      if (stale()) return;
      native.undo();
    } else if (convertNow || (!signs.strong && !signs.candidates.length && arriving && native.page.state() !== 'consulted')) {
      startConvert();
      await domReady();
      await readSheets(); // more may have come with the rest of the page
      if (stale()) return;
      signs = native.detect();
      if (skip || (!signs.strong && !signs.weak)) {
        if (arriving) convert.recheck();
        await wait(300);
        if (stale()) return;
        if (!skip) remember('converted');
        return skip ? undefined : checkLater(mine, stale);
      }
      convert.stop(); // it has a dark mode after all
    } else {
      await domReady();
      await readSheets();
      if (stale()) return;
      signs = native.detect();
    }

    const asked = native.page.state() === 'consulted';
    if (native.look().dark && (signs.scheme || native.saysDark(signs) || (signs.strong && systemDark()) || (signs.strong && asked))) {
      const ours = !systemDark() && (asked || !!(await native.readRecord()));
      if (stale()) return;
      if (!ours) native.page.release();
      setState(ours ? 'native' : 'already-dark');
      if (ours) watchChoice(mine);
      return;
    }

    if (signs.strong || signs.weak) {
      const method = await tryNative(signs, stale);
      if (method) return keepNative(mine, stale, method);
      if (stale()) return;
      startConvert();
      return remember('failed');
    }
    startConvert();
    remember('converted');
    return checkLater(mine, stale);
  }

  // Pages built by scripts may only show their dark mode once they have loaded.
  async function checkLater(mine, stale) {
    await loaded();
    await wait(1000);
    if (stale()) return;
    const now = native.detect();
    if (!now.strong && !now.weak) return;
    convert.stop();
    if (native.look().dark && (now.scheme || native.saysDark(now))) return setState('already-dark');
    const method = await tryNative(now, stale);
    if (method) return keepNative(mine, stale, method);
    if (stale()) return;
    startConvert();
    remember('failed');
  }

  function startConvert(frame = false) {
    native.page.release();
    palette = JSON.stringify(BR.palette(settings));
    convert.start(BR.palette(settings), { frame, lightWallpaper: last?.lightWallpaper, onChange: () => setState(outcome()) });
    setState(frame ? 'converted' : outcome());
  }
  const outcome = () => (convert.changed ? 'converted' : 'nothing-light');

  const works = () => {
    const { dark, readable } = native.look();
    return dark && readable;
  };
  // Give a dark mode that was just turned on a moment to take effect.
  async function settles(stale) {
    for (const ms of [350, 400]) {
      await wait(ms);
      if (stale()) return false; // whoever stopped us has undone it
      if (works()) return true;
    }
    return false;
  }
  // Turn the site's dark mode on. Returns the way that worked, or null when none
  // did and everything was put back.
  async function tryNative(signs, stale) {
    for (const { name, turnOn } of native.methods(signs)) {
      native.page.engage();
      turnOn();
      if (await settles(stale)) return name;
      if (stale()) return null;
      native.undo();
    }
    native.page.release();
    await wait(50);
    return null;
  }

  async function keepNative(mine, stale, method) {
    setState('native');
    remember('native', method);
    watchChoice(mine);
    if (document.readyState === 'complete') return;
    // Check once more when everything has arrived.
    await loaded();
    await wait(600);
    if (stale() || state !== 'native' || works()) return;
    await wait(600);
    if (stale() || state !== 'native' || works()) return;
    giveUpNative();
  }
  function giveUpNative() {
    unwatch();
    native.undo();
    startConvert();
    remember('failed');
  }

  // In a private window the choice lasts only as long as the tab.
  const LIGHT_HERE = 'br-light-chosen';
  const lightHere = () => {
    try {
      return BR.isPrivate && sessionStorage.getItem(LIGHT_HERE) !== null;
    } catch {
      return false; // storage is blocked here
    }
  };
  const gateNow = () => {
    const gate = BR.gate(settings, host);
    return gate === 'run' && lightHere() ? 'light-chosen' : gate;
  };

  // ---------- noticing that the user switched the site back to light ----------

  let unwatch = () => {};
  function watchChoice(mine) {
    unwatch();
    let touched = 0;
    let retried = false;
    let checking = 0;
    const input = (e) => e.isTrusted && (touched = Date.now());
    const chooseLight = async () => {
      if (BR.isPrivate) {
        try {
          sessionStorage.setItem(LIGHT_HERE, '');
        } catch {
          // Storage is blocked here, so it can only be left alone until the next page.
        }
        return stop('light-chosen');
      }
      const { lightChosen } = await BR.getSettings();
      if (!lightChosen.includes(host)) await BR.setSettings({ lightChosen: [...lightChosen, host] });
    };
    const changed = () => {
      const byUser = Date.now() - touched < 1500;
      clearTimeout(checking);
      checking = setTimeout(() => {
        if (mine !== session || native.look().dark) return;
        if (byUser) chooseLight();
        else if (!retried) {
          // The site's own script put it back while loading. Try once more.
          retried = true;
          native.undo();
          tryNative(native.detect(), () => mine !== session).then((ok) => mine === session && !ok && giveUpNative());
        } else giveUpNative();
      }, 400);
    };
    const observer = new MutationObserver(changed);
    for (const el of [document.documentElement, document.body]) observer.observe(el, { attributes: true });
    // Some switches save the choice and then reload the page.
    const leaving = () => {
      if (Date.now() - touched < 3000 && native.savedSwitches().length) chooseLight();
    };
    const events = ['pointerdown', 'keydown', 'click'];
    for (const type of events) window.addEventListener(type, input, true);
    window.addEventListener('pagehide', leaving);
    unwatch = () => {
      clearTimeout(checking);
      observer.disconnect();
      for (const type of events) window.removeEventListener(type, input, true);
      window.removeEventListener('pagehide', leaving);
      unwatch = () => {};
    };
  }

  // ---------- stopping ----------

  async function stop(reason) {
    const wasNative = state === 'native';
    const first = !running && state === 'starting';
    running = false;
    const mine = ++session;
    unwatch();
    endEarly();
    convert.stop();
    native.undo();
    native.page.release();
    setState(reason);
    if (!isTop || reason === 'light-chosen') return;
    const restored = await native.restoreSaved().catch(() => false);
    if (!wasNative && !(first && restored)) return;
    await domReady();
    await wait(300);
    if (mine !== session || systemDark()) return;
    if (native.look().dark && native.saysDark(native.detect())) reload = true;
    else if (wasNative && native.look().dark) reload = true;
  }

  // ---------- frames ----------

  async function follow(topState) {
    if (dead) return;
    if (topState === 'starting' || topState === undefined) return;
    if (!/^(converted|nothing-light|native)$/.test(topState)) return stop(topState);
    const goal = topState === 'native' ? 'native' : 'converted';
    if (running === goal) return;
    if (running) await stop('starting');
    running = goal;
    const mine = ++session;
    const stale = () => mine !== session || dead;
    settings ??= await BR.getSettings();
    await (goal === 'converted' ? styled() : domReady());
    if (stale() || !document.body) return;
    if (goal === 'converted') return startConvert(true);
    await Promise.race([BR.sheets.load(document), wait(800)]);
    if (stale()) return;
    const signs = native.detect();
    if (!signs.strong && !signs.weak) return;
    await send({ type: 'inject-page' });
    if (!stale()) await tryNative(signs, stale);
  }

  // ---------- keeping in step ----------

  async function evaluate() {
    if (dead) return;
    // One read for both, because every millisecond here is a white one.
    const stored = await api.storage.local.get([...Object.keys(BR.DEFAULTS), seenKey]);
    last = stored[seenKey] ?? null;
    settings = { ...BR.DEFAULTS, ...stored };
    adjust();
    if (convert.active) {
      const next = JSON.stringify(BR.palette(settings));
      if (next !== palette && (!isTop || gateNow() === 'run')) {
        convert.stop();
        palette = next;
        convert.start(BR.palette(settings), { frame: !isTop, budget: 1000, lightWallpaper: last?.lightWallpaper, onChange: () => setState(outcome()) });
      }
    }
    if (!isTop) return;
    const gate = gateNow();
    if (gate === 'run') {
      if (!running) start();
    } else if (state !== gate) stop(gate);
  }

  // If an older copy of this script is still here after an update, retire it.
  document.dispatchEvent(new CustomEvent('br:shutdown'));
  convert.clean(document);
  document.querySelector('[data-br-adjust]')?.remove();
  document.addEventListener('br:shutdown', () => {
    session++;
    dead = true;
    unwatch();
    endEarly();
    convert.stop();
    native.undo();
    adjust();
  });
  // The site's own styles have arrived by now, and with them any filter of its own.
  document.addEventListener('DOMContentLoaded', () => adjust(true));

  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some((k) => k in BR.DEFAULTS)) evaluate();
  });
  api.runtime.onMessage.addListener((message, _sender, reply) => {
    if (dead) return;
    if (message.type === 'status' && isTop) reply({ state, host, reload });
    else if (message.type === 'evaluate') evaluate();
    else if (message.type === 'dark-again' && isTop) {
      if (lightHere()) sessionStorage.removeItem(LIGHT_HERE);
      evaluate();
    }
    else if (message.type === 'follow' && !isTop) follow(message.state);
  });
  document.addEventListener('visibilitychange', () => !document.hidden && settings?.mode === 'auto' && evaluate());

  if (isTop) evaluate();
  else send({ type: 'ask-top' }).then((r) => follow(r?.state));
})();
