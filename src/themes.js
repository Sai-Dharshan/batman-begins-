// Theme presets, and how a custom theme is worked out from two colours.
(() => {
  const BR = (globalThis.BR ??= {});
  const { parse, contrast, mix, css, lightness, round } = BR.colour;

  BR.THEMES = {
    midnight: { name: 'Midnight', background: '#000000', raised: '#121212', text: '#e6e6e6', muted: '#a0a0a0', lines: '#333333' },
    charcoal: { name: 'Charcoal', background: '#181818', raised: '#232323', text: '#e4e4e4', muted: '#a6a6a6', lines: '#404040' },
    navy: { name: 'Navy', background: '#0f172a', raised: '#1b2540', text: '#e2e8f0', muted: '#9fb0c8', lines: '#3a4560' },
    forest: { name: 'Forest', background: '#0f1a14', raised: '#1a2820', text: '#e0eae3', muted: '#9db3a5', lines: '#38483e' },
    coffee: { name: 'Coffee', background: '#1c1613', raised: '#29211c', text: '#ede4dc', muted: '#b8a89b', lines: '#4a3e36' },
  };

  const MAX_BACKGROUND_LIGHTNESS = 30;
  const MIN_CUSTOM_CONTRAST = 7;

  // Why this pair can't be used, or null if it can.
  BR.customProblem = ({ background, text }) => {
    const [bg, fg] = [parse(background), parse(text)];
    if (!bg || !fg) return 'Pick a background and a text colour.';
    if (lightness(bg) > MAX_BACKGROUND_LIGHTNESS) return "That background isn't dark enough. Pick a darker one.";
    const ratio = contrast(bg, fg);
    if (ratio < MIN_CUSTOM_CONTRAST) {
      return `The text is too hard to read on that background: contrast is ${(Math.floor(ratio * 10) / 10).toFixed(1)}:1 and needs to be at least 7:1. Pick a lighter text colour or a darker background.`;
    }
    return null;
  };

  BR.customTheme = ({ background, text }) => {
    const [bg, fg] = [parse(background), parse(text)];
    const raised = round(mix(bg, fg, 0.06));
    let muted;
    for (let t = 0.35; t >= 0; t -= 0.05) {
      muted = round(mix(fg, bg, Math.max(t, 0)));
      if (contrast(muted, raised) >= 6 && contrast(muted, bg) >= 6) break;
    }
    return { name: 'Custom', background: css(bg), raised: css(raised), text: css(fg), muted: css(muted), lines: css(mix(bg, fg, 0.2)) };
  };

  // Makes a whole page dark at once, without looking at it. Only for the moment
  // before the page can be converted properly.
  BR.coverRules = (p) => [
    `html,body{background:${p.background}!important;color:${p.text}!important}`,
    `body *:not(img,video,canvas,svg,svg *,picture,iframe){background-color:transparent!important;background-image:none!important;color:${p.text}!important;border-color:${p.lines}!important}`,
  ];

  // The full palette for the current settings, including the user's lines colour.
  BR.palette = (settings) => {
    const useCustom = settings.theme === 'custom' && !BR.customProblem(settings.custom);
    const theme = useCustom ? BR.customTheme(settings.custom) : (BR.THEMES[settings.theme] ?? BR.THEMES.charcoal);
    const lines = parse(settings.lines) ? settings.lines : theme.lines;
    return { ...theme, lines, themeLines: theme.lines, thumb: css(mix(parse(lines), parse(theme.text), 0.25)) };
  };
})();
