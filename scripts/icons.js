// Renders src/icons/icon.svg to the PNG sizes the manifests use. Run after editing the SVG.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
(async () => {
  const dir = path.join(__dirname, '..', 'src', 'icons');
  const svg = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8');
  const browser = await chromium.launch();
  for (const size of [16, 32, 48, 128]) {
    // The stores want the 128 px icon to have a 16 px clear border.
    const drawn = size === 128 ? 102.4 : size;
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>*{margin:0}body{display:grid;place-items:center;height:${size}px}svg{display:block;width:${drawn}px}</style>${svg}`);
    await page.screenshot({ path: path.join(dir, `${size}.png`), omitBackground: true });
  }
  await browser.close();
})();
