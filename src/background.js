if (typeof importScripts === 'function') importScripts('colour.js', 'themes.js', 'shared.js');

const { api } = BR;

// Stylesheets the page already uses but isn't allowed to read. No cookies are sent.
async function fetchCss(href) {
  const url = new URL(href);
  if (!/^https?:$/.test(url.protocol)) return null;
  const response = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
  if (!response.ok || !/^text\/css\b/i.test(response.headers.get('content-type') ?? '')) return null;
  return response.text();
}

api.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === 'fetch-css' && sender.tab) {
    fetchCss(message.href).then((text) => reply({ text }), () => reply({ text: null }));
    return true;
  }
});
