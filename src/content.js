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
  let early = null;
  let dead = false;

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const domReady = () =>
    document.readyState === 'loading' ? new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true })) : Promise.resolve();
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
    if (isTop) send({ type: 'top-state', state });
  }

  // ---------- what happened here last time ----------

  const seenKey = `seen:${host}`;
  const seen = async () => (await api.storage.local.get(seenKey))[seenKey];
  const remember = (result) => {
    if (isTop && !api.extension?.inIncognitoContext) api.storage.local.set({ [seenKey]: { result, at: Date.now() } });
  };

  // A dark page from the first paint, on sites we converted before.
  function earlyDark() {
    if (early || document.body?.childElementCount > 20) return;
    const p = BR.palette(settings);
    early = document.createElement('style');
    early.setAttribute('data-br-style', '');
    (document.head ?? document.documentElement)?.append(early);
    early.sheet?.insertRule(`html,body{background:${p.background}!important;color:${p.text}!important}`);
  }
  const endEarly = () => {
    early?.remove();
    early = null;
  };

  // ---------- the decision ----------

  async function start() {
    running = true;
    reload = false;
    const mine = ++session;
    const stale = () => mine !== session || dead;
    setState('starting');

    const last = await seen();
    if (stale()) return;
    if (last?.result === 'converted' || last?.result === 'failed') earlyDark();
    if (native.page.state() === 'none') await send({ type: 'inject-page' });
    await domReady();
    if (stale()) return;
    if (!document.body || !/html|text\//.test(document.contentType)) {
      endEarly();
      return setState(/^(image|video|audio)\//.test(document.contentType) ? 'already-dark' : 'unsupported');
    }
    await Promise.race([BR.sheets.load(document), wait(800)]);
    if (stale()) return;

    endEarly();
    const signs = native.detect();
    const asked = native.page.state() === 'consulted';
    if (native.look().dark && (signs.scheme || native.saysDark(signs) || (signs.strong && systemDark()) || (signs.strong && asked))) {
      const ours = !systemDark() && (asked || !!(await native.readRecord()));
      if (stale()) return;
      if (!ours) native.page.release();
      setState(ours ? 'native' : 'already-dark');
      if (ours) watchChoice(mine);
      return;
    }

    const skip = last?.result === 'failed' && Date.now() - last.at < FAILED_FOR;
    if ((signs.strong || signs.weak) && !skip) {
      if (await tryNative(signs, stale)) return keepNative(mine, stale);
      if (stale()) return;
    }
    startConvert();
    remember(skip || signs.strong || signs.weak ? 'failed' : 'converted');

    // Pages built by scripts may only show their dark mode once they have loaded.
    if (signs.strong || signs.weak) return;
    await loaded();
    await wait(1000);
    if (stale()) return;
    const now = native.detect();
    if (!now.strong && !now.weak) return;
    convert.stop();
    if (native.look().dark && (now.scheme || native.saysDark(now))) return setState('already-dark');
    if (await tryNative(now, stale)) return keepNative(mine, stale);
    if (stale()) return;
    startConvert();
    remember('failed');
  }

  function startConvert(frame = false) {
    native.page.release();
    palette = JSON.stringify(BR.palette(settings));
    convert.start(BR.palette(settings), { frame, onChange: () => setState(outcome()) });
    setState(frame ? 'converted' : outcome());
  }
  const outcome = () => (convert.changed ? 'converted' : 'nothing-light');

  const works = () => {
    const { dark, readable } = native.look();
    return dark && readable;
  };
  // Turn the site's dark mode on. False means it didn't work and everything was put back.
  async function tryNative(signs, stale) {
    for (const turnOn of native.methods(signs)) {
      native.page.engage();
      turnOn();
      for (const ms of [350, 400]) {
        await wait(ms);
        if (stale()) return false; // whoever stopped us has undone it
        if (works()) return true;
      }
      native.undo();
    }
    native.page.release();
    await wait(50);
    return false;
  }

  async function keepNative(mine, stale) {
    setState('native');
    remember('native');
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

  // ---------- noticing that the user switched the site back to light ----------

  let unwatch = () => {};
  function watchChoice(mine) {
    unwatch();
    let touched = 0;
    let retried = false;
    let checking = 0;
    const input = (e) => e.isTrusted && (touched = Date.now());
    const chooseLight = async () => {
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
    await domReady();
    if (stale() || !document.body) return;
    settings ??= await BR.getSettings();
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
    settings = await BR.getSettings();
    if (convert.active) {
      const next = JSON.stringify(BR.palette(settings));
      if (next !== palette && (!isTop || BR.gate(settings, host) === 'run')) {
        convert.stop();
        palette = next;
        convert.start(BR.palette(settings), { frame: !isTop, budget: 1000, onChange: () => setState(outcome()) });
      }
    }
    if (!isTop) return;
    const gate = BR.gate(settings, host);
    if (gate === 'run') {
      if (!running) start();
    } else if (state !== gate) stop(gate);
  }

  // If an older copy of this script is still here after an update, retire it.
  document.dispatchEvent(new CustomEvent('br:shutdown'));
  convert.clean(document);
  document.addEventListener('br:shutdown', () => {
    session++;
    dead = true;
    unwatch();
    endEarly();
    convert.stop();
    native.undo();
  });

  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some((k) => k in BR.DEFAULTS)) evaluate();
  });
  api.runtime.onMessage.addListener((message, _sender, reply) => {
    if (dead) return;
    if (message.type === 'status' && isTop) reply({ state, host, reload });
    else if (message.type === 'evaluate') evaluate();
    else if (message.type === 'follow' && !isTop) follow(message.state);
  });
  document.addEventListener('visibilitychange', () => !document.hidden && settings?.mode === 'auto' && evaluate());

  if (isTop) evaluate();
  else send({ type: 'ask-top' }).then((r) => follow(r?.state));
})();
