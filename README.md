# Noctule

A dark-mode extension for Chrome and Firefox by Sai Dharshan. It changes as little as possible:

1. If a site has its own dark mode, it turns that on.
2. If not, it converts only the light parts of the page.
3. Anything already dark is left alone.

The full brief is in [SPEC.md](SPEC.md).

## Build

You need Node 22 or newer, on Linux, macOS or Windows. Building uses no other packages, so there is nothing to install.

```bash
npm run build
```

This writes `dist/chrome` and `dist/firefox`. `npm run zip` also packs both for the stores, plus the source code that Mozilla asks for (it needs the `zip` command). The code is not minified. The build only fills in the name, version and theme colours.

## Install in Chrome

Needs Chrome 121 or newer.

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `dist/chrome` folder.

## Install in Firefox

Needs Firefox 140 or newer.

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and choose `dist/firefox/manifest.json`.

Firefox removes temporary add-ons when it closes. To keep it installed, the zip has to be signed by Mozilla. If pages don't change, open `about:addons`, choose the extension, and allow access to all websites under **Permissions**.

## Use

The toolbar button opens a popup with:

- **Off / Auto / On.** Auto runs between set hours, 19:00 to 07:00 unless you change them.
- **What happened on this page.**
- **Theme**, for converted pages. Sites using their own dark mode keep their own colours.
- **Brightness** and **Contrast**, from 60% to 140%, for every page the extension changes, images included. That covers converted pages and sites whose own dark mode it turned on. Pages it leaves alone are not adjusted.
- **Whitelist this site?** Whitelisted sites are never touched.

Settings has the whitelist, the Auto hours, a custom theme and the colour of lines and scrollbars.

If you switch a site back to light with its own control, the extension leaves that site alone. The popup then offers **Turn dark mode back on**.

## Privacy

The full policy is in [PRIVACY.md](PRIVACY.md). No analytics, accounts or remote code. Everything is kept in the browser's local extension storage:

- your settings
- which sites were converted, so they can start dark without a white flash (forgotten after three months without a visit, and never saved from private windows)
- which sites you switched back to light yourself
- any theme value it changed in a site's own storage, so it can be put back

The only requests it makes are for stylesheets the current page already uses, sent without cookies.

## Develop

```bash
npm install
```

```bash
npm test
```

runs the unit tests, and the browser tests in Chromium with the extension loaded. If Playwright has no browser yet, run `npx playwright install chromium` first.

```bash
npm run lint:firefox
```

```bash
npm run run:firefox
```

| File | What it does |
|---|---|
| `src/content.js` | Follows the decision order on each page |
| `src/native-dark.js` | Finds a site's own dark mode, turns it on, checks it, undoes it |
| `src/convert.js` | Converts the light parts of a page |
| `src/early.js` | Makes sites converted before dark from the first paint. The build writes one copy per theme |
| `src/page.js` | Makes `matchMedia` report dark, in the page's own context |
| `src/sheets.js` | Reads the page's stylesheets |
| `src/colour.js`, `src/themes.js` | Colour maths and themes |
| `src/background.js` | Auto hours, messages between frames, stylesheet requests |
| `extension.json` | Name, version and Firefox ID. Rename the extension here |

The values that may be tuned are at the top of `src/convert.js` and `src/native-dark.js`. After editing `src/icons/icon.svg`, run `node scripts/icons.js`.

## Known limits

- Dark modes saved to an account or server are not switched on. Those sites are converted.
- Images are never recoloured, so a dark logo on a transparent background can be hard to see.
- Browsers don't let extensions change some pages, such as the Chrome Web Store and Firefox Add-ons.
