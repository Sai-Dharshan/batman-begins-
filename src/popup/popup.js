const { api, ui } = BR;
const $ = (id) => document.getElementById(id);

const STATUS = {
  native: "Turned on this site's own dark mode",
  'already-dark': 'This site is already dark, so nothing changed',
  'nothing-light': 'This site is already dark, so nothing changed',
  converted: 'Converted the light parts of this page',
  whitelisted: 'Whitelisted, so left alone',
  'light-chosen': 'You switched this site to light, so it was left alone',
  off: 'Off, so nothing changed',
  starting: 'Checking this page…',
  unsupported: "Can't run on this page",
};

let tab;
let host = null;

async function page() {
  if (!tab) return null;
  return api.tabs.sendMessage(tab.id, { type: 'status' }, { frameId: 0 }).catch(() => null);
}

// While a slider moves, the saved value lags behind it and must not pull it back.
const sliders = [$('brightness'), $('contrast')];
let moves = 0;
let saving = 0;
function drawSliders(settings) {
  for (const slider of sliders) {
    slider.value = settings[slider.id];
    showValue(slider);
  }
  $('adjust-reset').disabled = !BR.adjustment(settings);
}
function showValue(slider) {
  slider.nextElementSibling.value = `${slider.value}%`;
  slider.setAttribute('aria-valuetext', `${slider.value}%`);
}
for (const slider of sliders) {
  Object.assign(slider, BR.ADJUST);
  slider.addEventListener('input', async () => {
    moves++;
    saving++;
    showValue(slider);
    await BR.setSettings({ [slider.id]: Number(slider.value) }).finally(() => saving--);
    draw();
  });
}
$('adjust-reset').addEventListener('click', () => BR.setSettings({ brightness: 100, contrast: 100 }));

async function draw() {
  const before = moves;
  const settings = await BR.getSettings();
  if (before === moves && !saving) drawSliders(settings);
  const now = await page();
  ui.paint(settings);
  ui.themePicker($('themes'), settings);
  $('mode').querySelector(`[value="${settings.mode}"]`).checked = true;

  const web = /^https?:/.test(tab?.url ?? '');
  host = now?.host ?? (web ? BR.cleanHost(new URL(tab.url).hostname) : null);
  let text = STATUS[now?.state];
  if (now?.state === 'outside-hours') text = `Auto turns on at ${settings.autoStart}, so nothing changed`;
  if (!now) text = web ? 'Reload this page to start' : STATUS.unsupported;
  if ($('status').textContent !== text) $('status').textContent = text;
  $('reload').hidden = !now?.reload;
  $('again').hidden = now?.state !== 'light-chosen';

  const entries = host ? BR.coveredBy(settings.whitelist, host) : [];
  $('site').hidden = !host;
  $('whitelist').checked = entries.length > 0;
  $('host').textContent = entries.length && !entries.includes(host) ? `${host} (covered by ${entries[0]})` : (host ?? '');
}

$('mode').addEventListener('change', (e) => BR.setSettings({ mode: e.target.value }));
$('whitelist').addEventListener('change', async (e) => {
  const { whitelist } = await BR.getSettings();
  const rest = whitelist.filter((entry) => !BR.covers(entry, host));
  await BR.setSettings({ whitelist: e.target.checked ? [...rest, host] : rest });
});
$('again').addEventListener('click', async () => {
  const { lightChosen } = await BR.getSettings();
  await BR.setSettings({ lightChosen: lightChosen.filter((h) => h !== host) });
});
$('settings').addEventListener('click', async () => {
  await api.runtime.openOptionsPage();
  window.close();
});

api.tabs.query({ active: true, currentWindow: true }).then(([found]) => {
  tab = found;
  draw();
  api.storage.onChanged.addListener(draw);
  setInterval(draw, 500); // the page's status can change while the popup is open
});
