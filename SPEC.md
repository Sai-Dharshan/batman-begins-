# batman rises! – build spec

A dark-mode extension for Chrome and Firefox by Sai Dharshan. This file is the brief for Claude Code. Nothing has been built yet.

## Goal

Existing dark-mode extensions repaint everything, including pages that are already dark grey. This one changes as little as possible:

1. If a site has its own dark mode, turn that on.
2. If that isn't possible, convert only the light parts of the page.
3. Leave anything already dark alone, whether it is black or a shade of grey.

## How to work on this

- Build one milestone at a time (see [Milestones](#milestones)). Run its checks and commit before starting the next.
- Use plain JavaScript, HTML and CSS. No UI framework.
- Check browser APIs against the current MDN and Chrome extension docs. The API notes here are starting points and have not been tested.
- Values marked *starting value* may be tuned during testing. Everything else is a requirement, so ask before changing it.
- Ask before creating the GitHub repo or pushing to it.

## Decision order

Run these checks in order for every page and stop at the first match.

| # | Check | Result |
|---|---|---|
| 1 | Mode is Off, or Auto and outside its hours | Do nothing |
| 2 | Site is whitelisted | Do nothing |
| 3 | Site is already showing its own dark mode | Do nothing |
| 4 | Site has a dark mode that is off | Turn it on and verify. If it works, stop |
| 5 | Anything else | Convert the light parts |

"Do nothing" means no injected styles, no scrollbar changes and no hover changes.

A dark page with no dark mode of its own goes to step 5, where only its light sections change.

## Features

### 1. Turn on the site's own dark mode

**Detect.** Strong signs, any one of which is enough:

- `<meta name="color-scheme">` or a root `color-scheme` that includes `dark`
- `@media (prefers-color-scheme: dark)` rules that restyle `:root`, `html` or `body`, or set colour variables there
- A stylesheet `<link>` with a dark `media` query

Weak signs, which need a second sign such as a visible theme switch:

- Root-level `.dark`, `[data-theme="dark"]` or similar selectors. Some CSS frameworks ship these even when the site has no dark mode.

**Turn it on.** Try in this order:

1. **Sites that follow the system setting.** Make the page behave as if the system is dark: apply its dark media rules, make `matchMedia` report dark, and set the root `color-scheme` to dark if the page supports it.
2. **Sites with a saved switch.** Set the root class or attribute the site's CSS expects. Update a `localStorage` theme key only if it already exists and holds a recognisable light value.

Don't click buttons on the page, change cookies, or call the site's servers.

**Verify.** Once the page settles, check that it really went dark:

- Most of the visible area has a dark background (*starting value: 70%*).
- Visible text is readable against what is behind it (*starting value: 4.5:1 contrast for 95% of sampled text*).

If either check fails, restore every class, attribute, style and storage value that was changed, then convert the page instead. Try once per page load and never cause a reload loop.

**Respect the user's choice.** If the user switches the site back to light with its own control, don't fight it. Remember that for the site, leave it alone, and offer "Turn dark mode back on" in the popup.

**Not in version 1:** dark modes saved to an account or on a server. Those sites get converted.

### 2. Off / Auto / On

One three-part control at the top of the popup. The selected part is highlighted.

- **Off:** never runs.
- **On:** always runs.
- **Auto:** runs only during set hours. Default is 19:00 to 07:00 local time, editable in settings. Ranges that cross midnight must work.

Open tabs update when the mode changes or an Auto time is reached.

### 3. Whitelist

**In the popup:** a "Whitelist this site?" row with the current hostname below it and a switch.

**In settings:** a "Whitelisted sites" page with:

- a heading with the count, such as "37 whitelisted sites"
- a scrolling list, one site per row, with an × to remove each
- a box to add a site by hand

Rules:

- Entries are saved in extension storage and stay until the user removes them. They survive browser restarts and extension updates.
- Changes save immediately, so there is no Save button.
- Drop a leading `www.` when adding. An entry covers that host and its subdomains: `reddit.com` covers `old.reddit.com`, but `web.whatsapp.com` does not cover `whatsapp.com`.
- Whitelisting also blocks step 4: the extension must not turn on the site's own dark mode.
- Apply the change to open tabs at once. If a page can't be restored cleanly, show "Reload to finish" in the popup. Don't reload automatically, because the user could lose a half-filled form.

### 4. Themes

| Theme | Background | Raised surface | Text | Muted text | Lines |
|---|---|---|---|---|---|
| Midnight | `#000000` | `#121212` | `#e6e6e6` | `#a0a0a0` | `#333333` |
| Charcoal (default) | `#181818` | `#232323` | `#e4e4e4` | `#a6a6a6` | `#404040` |
| Navy | `#0f172a` | `#1b2540` | `#e2e8f0` | `#9fb0c8` | `#3a4560` |
| Forest | `#0f1a14` | `#1a2820` | `#e0eae3` | `#9db3a5` | `#38483e` |
| Coffee | `#1c1613` | `#29211c` | `#ede4dc` | `#b8a89b` | `#4a3e36` |

In every preset, main text is at least 12:1 against both backgrounds and muted text is at least 6:1.

Also include a **Custom** theme where the user picks the background and text colours. Work out the raised surface and muted text from those. Block pairs below 7:1 contrast and backgrounds that aren't dark, and say why.

Theme changes apply to open tabs without a reload. Themes affect converted pages only. A site using its own dark mode keeps its own colours.

### 5. Lines and scrollbars in grey, never white

**Problem to avoid:** on Codeforces, another extension turned black table borders and box outlines nearly white. They stand out more than the content.

- Table borders, box outlines, dividers and `<hr>` use the theme's Lines colour.
- The scrollbar track uses the theme background. The thumb is the Lines colour mixed 25% towards the text colour.
- Never make a line lighter by inverting it.
- Keep coloured borders that carry meaning, such as a red error outline.
- Don't add borders where the site had none.

Settings has a **Lines and scrollbars** colour picker that works with every theme, plus "Reset to theme default".

### 6. Hovering over links

**Problem to avoid:** hovering a Codeforces heading link painted a near-black box across the whole row.

On converted pages, hovering a text link must:

- add no background, shadow or box to the link or anything around it
- show a blue underline, `#6ea8fe` (*starting value*), as Wikipedia does
- keep the link's text colour and not move the layout

Show the same underline for keyboard focus and keep the focus outline visible.

This applies to text links only. Buttons, menu items, image links and clickable table rows don't get the underline. If the site gives those a light hover background, use the theme's raised surface.

## Conversion rules

- **Judge by the visible background.** Measure perceived lightness, not whether the colour is pure black. Greys such as `#1e1e1e`, `#2b2b2b` and `#36393f` are dark and must not change.
- **Decide per section.** On a half-dark page, convert the light half and leave the dark half exactly as it was.
- **Large areas only inside dark sections.** A small white button in a dark header is a design choice, so leave it. A large white panel gets converted.
- **Keep depth.** The page uses the background colour. Cards and panels that stood out use the raised surface.
- **Change text only when needed.** Adjust it when its background changed and contrast fell below 4.5:1.
- **Keep the hue of coloured text.** Lighten it if needed, but don't turn everything blue. Codeforces username colours show rank, so a red name must stay red.
- **Catch small text pieces.** On Codeforces, some usernames have a black first letter in its own element, which became invisible. Every piece of text needs its own contrast check.
- **Leave media alone:** photos, video, canvas and large illustrations. Small single-colour SVG icons follow the text rules.
- **Keep bright brand buttons** if their labels are readable.

## Popup

From top to bottom:

1. Name and the Off / Auto / On control
2. One status line, for example:
   - "Turned on this site's own dark mode"
   - "This site is already dark, so nothing changed"
   - "Converted the light parts of this page"
   - "Whitelisted, so left alone"
   - "Can't run on this page" (browser-protected pages)
3. Theme picker with colour swatches
4. "Whitelist this site?" row
5. Settings button

The popup and settings page use the selected theme, work by keyboard, and have labels on every control.

Settings has three pages: Whitelisted sites, Auto hours, and Colours.

## Technical notes

### Structure

One codebase and a small build script that writes `dist/chrome` and `dist/firefox`, with a manifest for each.

```
batman-rises/
  src/
    background.js     mode, schedule, messages between frames
    native-dark.js    detect, turn on, verify, undo
    convert.js        section analysis and conversion
    colour.js         colour parsing, lightness, contrast
    themes.js         presets
    popup/
    settings/
    icons/
  manifests/          chrome.json, firefox.json
  scripts/build.js
  tests/
  README.md
```

### Browsers

- Manifest V3 in both. Chrome uses a background service worker and Firefox uses background scripts.
- Firefox: set an add-on ID, `strict_min_version` of `140.0`, and `data_collection_permissions` with `"required": ["none"]`. Mozilla requires that last key for new extensions.
- Ask only for the permissions that are used. The extension needs access to all sites to do its job.
- Keep the extension name in one place so it can be renamed easily.

### Privacy

No analytics, accounts or remote code. Settings stay in `storage.local`. Requests are allowed only to re-read stylesheets the current page already uses.

### Known traps

- **Don't use Firefox's global colour-scheme override.** `browserSettings.overrideContentColorScheme` affects every site, which would break the whitelist. Use the per-page method in both browsers.
- **`matchMedia` must be patched before the site's scripts run**, in the page's own context, and never on whitelisted sites or while the mode is Off.
- **Stylesheets from other domains** may be unreadable from the page and need fetching by the background script.
- **Measure original colours, not our own.** Reading a colour after our styles apply, or during a CSS transition, gives wrong answers.
- **Don't cancel the site's animations** while measuring.
- **Hover states change backgrounds** after the first pass. Check them, or a row can flash white behind light text.
- **Pages that load content later** need a mutation observer. Batch the work and ignore changes that don't affect colour.
- **Also handle** open shadow roots, iframes, `::before`/`::after`, gradients, semi-transparent backgrounds, and newer colour formats such as `oklch()`.
- **An iframe follows the top page's decision**, so the two never disagree.
- **White flash on load:** on sites converted before, apply the dark background as early as possible. Don't darken sites that will be left alone.

## Milestones

1. **Skeleton:** build script, both manifests, popup shell, Off / On, saved settings.
2. **Conversion:** section analysis, presets, text contrast, lines and scrollbars.
3. **Native dark mode:** detect, turn on, verify, undo.
4. **Controls:** whitelist, Auto hours, Custom theme, lines colour picker, status line.
5. **Harder cases:** hover rules, late-loading content, iframes, shadow roots, white flash.
6. **Release:** real-site testing, README with install steps, icon, zip files for both browsers.

## Testing

Use Playwright with Chromium and small local test pages. For Firefox, run `web-ext lint` and test by hand with `web-ext run`.

### Local test pages

| Page | Expected result |
|---|---|
| Plain white page | Converted, text readable |
| Dark grey page, no dark mode of its own | No visible change |
| Half white, half `#2b2b2b` | White half converted, dark half identical |
| Follows system dark setting | Its own dark mode turns on |
| Has a saved light/dark switch | Its own dark mode turns on |
| Claims dark mode but it's broken | Changes undone, then converted |
| Black-bordered table on white | Borders use the Lines colour |
| Heading link on white | Blue underline on hover, no box |
| Whitelisted copy of each page above | Identical to the extension being off |

### Real sites

- **Codeforces:** grey table lines, rank colours kept, black first letters readable, no hover box.
- **Wikipedia:** its own dark mode turns on.
- **One already dark site:** nothing changes.
- **One heavy site with endless scrolling:** no visible lag, and new content is converted.

## Done when

- All local test pages give the expected result in Chromium.
- The real-site checks pass by hand in Chrome and Firefox.
- `web-ext lint` reports no errors.
- The README explains how to load the extension in each browser.

## Not in version 1

- Dark modes saved to an account or server
- Recolouring images, or fixing dark logos on transparent backgrounds
- Brightness slider
- Different themes for different sites
- Syncing settings between devices

Browser-protected pages, such as the Chrome Web Store and Firefox Add-ons, can't be changed by any extension.

## Open question

**Name:** "Batman" is a trademark, so a store listing with that name could be rejected or taken down. Decide before publishing. The icon must be original, with no bat emblem.
