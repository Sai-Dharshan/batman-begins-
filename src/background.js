if (typeof importScripts === 'function') importScripts('colour.js', 'themes.js', 'shared.js');

const { api } = BR;
const PAGES = ['http://*/*', 'https://*/*'];

// Stylesheets the page already uses but isn't allowed to read. No cookies are sent.
async function fetchCss(href) {
  const url = new URL(href);
  if (!/^https?:$/.test(url.protocol)) return null;
  const response = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
  if (!response.ok || !/^text\/css\b/i.test(response.headers.get('content-type') ?? '')) return null;
  return response.text();
}

// page.js has to run before a site's own scripts, so it is registered ahead of
// time, and only for sites where the extension is allowed to act.
async function registerPageScript() {
  const settings = await BR.getSettings();
  const existing = await api.scripting.getRegisteredContentScripts({ ids: ['page'] });
  if (!BR.running(settings)) {
    if (existing.length) await api.scripting.unregisterContentScripts({ ids: ['page'] });
    return;
  }
  const skip = [...settings.whitelist.map((host) => `*://*.${host}/*`), ...settings.lightChosen.flatMap((host) => [`*://${host}/*`, `*://www.${host}/*`])];
  const script = { id: 'page', js: ['page.js'], matches: PAGES, excludeMatches: skip, runAt: 'document_start', world: 'MAIN', persistAcrossSessions: true };
  // Replaced rather than updated, because an update can't empty excludeMatches in every browser.
  if (existing.length) await api.scripting.unregisterContentScripts({ ids: ['page'] });
  await api.scripting.registerContentScripts([script]);
}

async function setAlarm() {
  const { mode, autoStart, autoEnd } = await BR.getSettings();
  await api.alarms.clear('auto');
  if (mode === 'auto') await api.alarms.create('auto', { when: BR.nextBoundary(autoStart, autoEnd) });
}

const tellTabs = async (message) => {
  for (const tab of await api.tabs.query({})) api.tabs.sendMessage(tab.id, message).catch(() => {});
};

let queue = Promise.resolve();
const sync = () => (queue = queue.then(registerPageScript).then(setAlarm).catch((error) => console.error(error)));

api.runtime.onInstalled.addListener(async () => {
  sync();
  if (typeof importScripts !== 'function') return; // Firefox adds content scripts to open tabs itself
  const { js } = api.runtime.getManifest().content_scripts[0];
  for (const tab of await api.tabs.query({ url: PAGES })) {
    api.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: js }).catch(() => {});
  }
});
api.runtime.onStartup.addListener(async () => {
  sync();
  // Forget sites that haven't been visited for three months.
  const old = Date.now() - 90 * 24 * 3600 * 1000;
  const all = await api.storage.local.get(null);
  api.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('seen:') && all[k].at < old));
});
api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && ['mode', 'autoStart', 'autoEnd', 'whitelist', 'lightChosen'].some((k) => k in changes)) sync();
});
api.alarms.onAlarm.addListener(async () => {
  await sync();
  tellTabs({ type: 'evaluate' });
});

api.runtime.onMessage.addListener((message, sender, reply) => {
  const tabId = sender.tab?.id;
  if (tabId === undefined) return;
  const answer = (promise, fallback) => {
    promise.then(reply, () => reply(fallback));
    return true;
  };
  switch (message.type) {
    case 'fetch-css':
      return answer(fetchCss(message.href).then((text) => ({ text })), { text: null });
    case 'inject-page':
      return answer(api.scripting.executeScript({ target: { tabId, frameIds: [sender.frameId] }, files: ['page.js'], world: 'MAIN' }).then(() => ({ ok: true })), { ok: false });
    case 'ask-top':
      return answer(api.tabs.sendMessage(tabId, { type: 'status' }, { frameId: 0 }), null);
    case 'top-state':
      if (sender.frameId === 0) api.tabs.sendMessage(tabId, { type: 'follow', state: message.state }).catch(() => {});
  }
});
