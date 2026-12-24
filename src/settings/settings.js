const { ui } = BR;
const $ = (id) => document.getElementById(id);
const pages = ['whitelist', 'hours', 'colours'];

function showPage(focus) {
  const current = pages.includes(location.hash.slice(1)) ? location.hash.slice(1) : pages[0];
  for (const id of pages) $(id).hidden = id !== current;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${current}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
  if (focus) $(current).querySelector('h2').focus();
}
addEventListener('hashchange', () => showPage(true));
showPage(false);

function drawSites({ whitelist }) {
  $('count').textContent = `${whitelist.length} whitelisted ${whitelist.length === 1 ? 'site' : 'sites'}`;
  $('sites').replaceChildren(
    ...[...whitelist].sort().map((host) => {
      const remove = ui.el('button', { type: 'button', textContent: '×', title: 'Remove' });
      remove.setAttribute('aria-label', `Remove ${host}`);
      remove.addEventListener('click', async () => {
        const index = [...$('sites').children].indexOf(remove.parentElement);
        const now = await BR.getSettings();
        await BR.setSettings({ whitelist: now.whitelist.filter((h) => h !== host) });
        await draw();
        const buttons = $('sites').querySelectorAll('button');
        (buttons[Math.min(index, buttons.length - 1)] ?? $('new-site')).focus();
      });
      return ui.el('li', {}, ui.el('span', { textContent: host }), remove);
    }),
  );
}

let drawn = '';
async function draw() {
  const settings = await BR.getSettings();
  ui.paint(settings);
  ui.themePicker($('themes'), settings);
  if (drawn !== settings.whitelist.join()) {
    drawn = settings.whitelist.join();
    drawSites(settings);
  } else if (!settings.whitelist.length) drawSites(settings);
  if (document.activeElement !== $('start')) $('start').value = settings.autoStart;
  if (document.activeElement !== $('end')) $('end').value = settings.autoEnd;
  $('hours-note').textContent = settings.autoStart === settings.autoEnd ? 'The times are the same, so Auto runs all day.' : '';
  if (!$('custom-problem').textContent) {
    $('custom-background').value = settings.custom.background;
    $('custom-text').value = settings.custom.text;
  }
  const palette = BR.palette(settings);
  $('lines').value = palette.lines;
  $('lines-reset').disabled = !settings.lines;
}

$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const host = BR.cleanHost($('new-site').value);
  const { whitelist } = await BR.getSettings();
  const cover = host && BR.coveredBy(whitelist, host)[0];
  $('add-problem').textContent = !host ? 'Enter a site address, such as example.com.' : cover ? `${cover} is already on the list${cover === host ? '' : `, and covers ${host}`}.` : '';
  if (!host || cover) return;
  await BR.setSettings({ whitelist: [...whitelist, host] });
  $('new-site').value = '';
});
$('new-site').addEventListener('input', () => ($('add-problem').textContent = ''));

for (const [id, key] of [['start', 'autoStart'], ['end', 'autoEnd']]) {
  $(id).addEventListener('change', (e) => e.target.value && BR.setSettings({ [key]: e.target.value }));
}

const customChanged = () => {
  const custom = { background: $('custom-background').value, text: $('custom-text').value };
  const problem = BR.customProblem(custom);
  $('custom-problem').textContent = problem ? `${problem} Not saved.` : '';
  if (!problem) BR.setSettings({ custom, theme: 'custom' });
};
$('custom-background').addEventListener('change', customChanged);
$('custom-text').addEventListener('change', customChanged);
$('lines').addEventListener('change', (e) => BR.setSettings({ lines: e.target.value }));
$('lines-reset').addEventListener('click', () => BR.setSettings({ lines: null }));

draw();
BR.api.storage.onChanged.addListener(draw);
