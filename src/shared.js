// Settings and the rules for when the extension may run. Loaded everywhere.
(() => {
  const BR = (globalThis.BR ??= {});
  const api = (BR.api = globalThis.browser ?? globalThis.chrome);

  // Nothing about a site may be saved from a private window.
  BR.isPrivate = !!api.extension?.inIncognitoContext;

  BR.DEFAULTS = {
    mode: 'on', // 'off' | 'auto' | 'on'
    autoStart: '19:00',
    autoEnd: '07:00',
    whitelist: [],
    theme: 'charcoal',
    custom: { background: '#181818', text: '#e4e4e4' },
    lines: null, // null = the theme's own Lines colour
    brightness: 100, // percent, for the pages we change
    contrast: 100,
    lightChosen: [], // sites the user switched back to light with the site's own control
  };

  // Within these limits, either slider alone keeps main text at 4.5:1 in every theme.
  BR.ADJUST = { min: 60, max: 140, step: 5 };
  // The CSS filter for the brightness and contrast settings, or '' when neither is changed.
  BR.adjustment = (settings) => {
    const [brightness, contrast] = [settings.brightness, settings.contrast].map((v) => Math.min(BR.ADJUST.max, Math.max(BR.ADJUST.min, Number(v) || 100)));
    // Contrast first, so that brightness evenly dims the finished picture.
    return [contrast !== 100 && `contrast(${contrast}%)`, brightness !== 100 && `brightness(${brightness}%)`].filter(Boolean).join(' ');
  };

  BR.getSettings = async () => ({ ...BR.DEFAULTS, ...(await api.storage.local.get(Object.keys(BR.DEFAULTS))) });
  BR.setSettings = (patch) => api.storage.local.set(patch);

  // "https://www.Example.com:8080/x" -> "example.com". Returns null if it isn't a host.
  BR.cleanHost = (input) => {
    const text = String(input).trim();
    if (!text || /\s/.test(text)) return null;
    let url;
    try {
      url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(url.protocol)) return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\.(?=.*\.)/, '');
    return /^(?:[a-z\d_](?:[a-z\d_-]*[a-z\d_])?\.)*[a-z\d_](?:[a-z\d_-]*[a-z\d_])?$/.test(host) ? host : null;
  };

  // An entry covers its host and every subdomain of it.
  BR.covers = (entry, host) => host === entry || host.endsWith(`.${entry}`);
  BR.coveredBy = (list, host) => list.filter((entry) => BR.covers(entry, host));

  const minutes = (hhmm) => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };
  BR.inHours = (start, end, now = new Date()) => {
    const s = minutes(start);
    const e = minutes(end);
    const t = now.getHours() * 60 + now.getMinutes();
    if (s === e) return true; // same start and end means all day
    return s < e ? t >= s && t < e : t >= s || t < e;
  };
  // The next moment the Auto range starts or ends.
  BR.nextBoundary = (start, end, now = new Date()) =>
    Math.min(
      ...[start, end].map((hhmm) => {
        const at = new Date(now);
        at.setHours(0, minutes(hhmm), 0, 0);
        if (at <= now) {
          at.setDate(at.getDate() + 1);
          at.setHours(0, minutes(hhmm), 0, 0);
        }
        return at.getTime();
      }),
    );

  BR.running = (s, now) => s.mode === 'on' || (s.mode === 'auto' && BR.inHours(s.autoStart, s.autoEnd, now));

  // Steps 1 and 2 of the decision order, plus the user's own choice of light.
  BR.gate = (s, host) => {
    if (!BR.running(s)) return s.mode === 'auto' ? 'outside-hours' : 'off';
    if (BR.coveredBy(s.whitelist, host).length) return 'whitelisted';
    if (s.lightChosen.includes(host)) return 'light-chosen';
    return 'run';
  };
})();
