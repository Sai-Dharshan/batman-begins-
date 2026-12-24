// Runs in every page: decides what to do and keeps it in step with the settings.
(() => {
  const BR = globalThis.BR;
  const { api, convert } = BR;
  const host = BR.cleanHost(location.hostname) ?? location.hostname;
  let state = 'starting';

  function apply(settings) {
    const gate = BR.gate(settings, host);
    convert.stop();
    if (gate !== 'run') {
      state = gate;
      return;
    }
    convert.start(BR.palette(settings), { budget: 1000 });
    state = 'converted';
  }

  const refresh = async () => apply(await BR.getSettings());
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some((k) => k in BR.DEFAULTS)) refresh();
  });
  api.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message.type === 'status') reply({ state, host });
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh, { once: true });
  else refresh();
})();
