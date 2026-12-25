// Writes dist/chrome and dist/firefox from one source tree. `--zip` also packs them.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const info = JSON.parse(fs.readFileSync(path.join(root, 'extension.json'), 'utf8'));
require(path.join(root, 'src', 'colour.js'));
require(path.join(root, 'src', 'themes.js'));
const { THEMES, coverRules } = globalThis.BR;
const slug = info.name.toLowerCase().replace(/[^a-z\d]+/g, '-');
const tokens = {
  __NAME__: info.name,
  __VERSION__: info.version,
  __DESCRIPTION__: info.description,
  __AUTHOR__: info.author,
  __FIREFOX_ID__: info.firefoxId,
};
const fill = (text) => text.replace(/__[A-Z_]+__/g, (t) => tokens[t] ?? t);

function copy(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, entry.name);
    const b = path.join(to, entry.name);
    if (entry.isDirectory()) copy(a, b);
    else if (/\.(js|html|css)$/.test(entry.name)) fs.writeFileSync(b, fill(fs.readFileSync(a, 'utf8')));
    else if (/\.png$/.test(entry.name)) fs.copyFileSync(a, b);
  }
}

for (const browser of ['chrome', 'firefox']) {
  const out = path.join(root, 'dist', browser);
  fs.rmSync(out, { recursive: true, force: true });
  copy(path.join(root, 'src'), out);
  // One ready-made copy of early.js per theme.
  const early = fs.readFileSync(path.join(root, 'src', 'early.js'), 'utf8');
  fs.rmSync(path.join(out, 'early.js'));
  fs.mkdirSync(path.join(out, 'early'));
  for (const [id, theme] of Object.entries(THEMES)) {
    fs.writeFileSync(path.join(out, 'early', `${id}.js`), early.replace('__RULES__', () => JSON.stringify(coverRules(theme))));
  }
  const manifest = JSON.parse(fill(fs.readFileSync(path.join(root, 'manifests', `${browser}.json`), 'utf8')));
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  if (process.argv.includes('--zip')) {
    const zip = path.join(root, 'dist', `${slug}-${info.version}-${browser}.zip`);
    fs.rmSync(zip, { force: true });
    execFileSync('zip', ['-qr', '-X', zip, '.'], { cwd: out });
    console.log('packed', path.relative(root, zip));
  }
  console.log('built', path.relative(root, out));
}
// Mozilla rebuilds the extension from this, because the build fills in names and theme colours.
if (process.argv.includes('--zip')) {
  const zip = path.join(root, 'dist', `${slug}-${info.version}-source.zip`);
  fs.rmSync(zip, { force: true });
  execFileSync('zip', ['-qr', '-X', zip, 'README.md', 'PRIVACY.md', 'extension.json', 'package.json', 'package-lock.json', 'src', 'manifests', 'scripts', 'tests'], { cwd: root });
  console.log('packed', path.relative(root, zip));
}
