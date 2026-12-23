// Applies the stored appearance before the first paint, so a dark load never flashes light. It reads the same
// storage as src/composables/useAppearance.ts, which keeps the `dark` class current once the app runs, so a change
// to the key or to the `app` field there must be made here too.
(function () {
  var choice = 'system';
  try {
    var stored = JSON.parse(localStorage.getItem('openmeet:appearance') || '{}');
    if (stored && (stored.app === 'light' || stored.app === 'dark')) choice = stored.app;
  } catch {
    // Blocked or malformed storage falls back to the device setting.
  }
  var dark =
    choice === 'dark' ||
    (choice === 'system' && !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  if (!dark) return;
  document.documentElement.classList.add('dark');
  // The first paint's system bar colour; src/services/system-bars.ts follows the page background from here.
  var themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.setAttribute('content', '#111416');
})();
