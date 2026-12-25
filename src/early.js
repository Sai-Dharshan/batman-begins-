// Registered only for sites that were converted before. The build writes one copy
// per theme with the colours already in it, because reading settings first would
// let a white frame through. content.js takes this off once the page is converted.
(() => {
  const style = document.createElement('style');
  style.setAttribute('data-br-style', '');
  style.setAttribute('data-br-cover', '');
  (document.head ?? document.documentElement)?.append(style);
  for (const rule of __RULES__) style.sheet?.insertRule(rule);
  setTimeout(() => style.remove(), 8000); // never leave a page stuck like this
})();
