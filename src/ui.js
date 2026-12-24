// Shared by the popup and settings: theme the page, and the theme picker.
(() => {
  const BR = globalThis.BR;
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  BR.ui = {
    el,
    paint(settings) {
      const p = BR.palette(settings);
      for (const [name, value] of Object.entries({ bg: p.background, raised: p.raised, text: p.text, muted: p.muted, lines: p.lines })) {
        document.documentElement.style.setProperty(`--${name}`, value);
      }
    },
    // Radio buttons drawn as swatches. `box` is a <fieldset> with its legend already in it.
    themePicker(box, settings) {
      const themes = { ...BR.THEMES, custom: BR.customProblem(settings.custom) ? null : BR.customTheme(settings.custom) };
      if (!box.querySelector('input')) {
        for (const id of Object.keys(themes)) {
          const input = el('input', { type: 'radio', name: 'theme', value: id });
          input.addEventListener('change', () => BR.setSettings({ theme: id }));
          const name = BR.THEMES[id]?.name ?? 'Custom';
          box.append(el('label', { title: name }, input, el('span', { className: 'swatch' }, el('i')), el('span', { className: 'swatch-name', textContent: name })));
        }
      }
      for (const input of box.querySelectorAll('input')) {
        const t = themes[input.value];
        input.checked = input.value === settings.theme;
        const swatch = input.nextElementSibling;
        if (t) {
          swatch.style.background = `linear-gradient(135deg, ${t.background} 50%, ${t.raised} 50%)`;
          swatch.style.borderColor = t.lines;
          swatch.firstChild.style.background = t.text;
        }
      }
    },
  };
})();
