// Runs in the page's own world, before its scripts, on sites where the extension
// may act. Makes matchMedia('(prefers-color-scheme: ...)') report dark until released.
(() => {
  let already = false;
  const pong = () => (already = true);
  document.addEventListener('br:pong', pong);
  document.dispatchEvent(new CustomEvent('br:ping'));
  document.removeEventListener('br:pong', pong);
  if (already) return document.dispatchEvent(new CustomEvent('br:engage'));

  const original = window.matchMedia;
  const nativeMatches = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'matches').get;
  const queries = new Set(); // WeakRefs to the lists we handed out
  let active = true;
  let consulted = false;

  const asDark = (query) =>
    query.replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, '(min-width: 0px)').replace(/\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi, '(max-width: 0px)');

  function matchMedia(query) {
    const list = original.call(this ?? window, query);
    if (!/prefers-color-scheme/i.test(String(query))) return list;
    const dark = original.call(window, asDark(String(query)));
    Object.defineProperty(list, 'matches', {
      configurable: true,
      enumerable: true,
      get() {
        if (!active) return nativeMatches.call(list);
        if (dark.matches !== nativeMatches.call(list)) consulted = true;
        return dark.matches;
      },
    });
    queries.add(new WeakRef(list));
    return list;
  }

  function setActive(next) {
    const before = [...queries].map((ref) => [ref, ref.deref()?.matches]);
    active = next;
    if (next && window.matchMedia === original) window.matchMedia = matchMedia;
    if (!next && window.matchMedia === matchMedia) window.matchMedia = original;
    for (const [ref, was] of before) {
      const list = ref.deref();
      if (!list) queries.delete(ref);
      else if (list.matches !== was) list.dispatchEvent(new MediaQueryListEvent('change', { matches: list.matches, media: list.media }));
    }
  }

  window.matchMedia = matchMedia;
  document.addEventListener('br:ping', () => document.dispatchEvent(new CustomEvent('br:pong', { detail: active && consulted ? 'consulted' : active ? 'active' : 'released' })));
  document.addEventListener('br:engage', () => active || setActive(true));
  document.addEventListener('br:release', () => active && setActive(false));
})();
