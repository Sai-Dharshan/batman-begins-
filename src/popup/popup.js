const mode = document.getElementById('mode');
BR.getSettings().then((s) => {
  const current = mode.querySelector(`[value="${s.mode}"]`);
  if (current) current.checked = true;
});
mode.addEventListener('change', (e) => BR.setSettings({ mode: e.target.value }));
