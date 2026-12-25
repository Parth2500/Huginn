// Runs before the first paint, so a chosen theme or text size doesn't flash the other one while the app loads.
// DevicePrefs (src/app/core/device-prefs.service.ts) keeps the values it reads.
try {
  const { theme, textSize } = JSON.parse(localStorage.getItem('huginn.prefs') ?? '{}');
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
  }
  if (textSize === 'small' || textSize === 'large') {
    document.documentElement.dataset.textSize = textSize;
  }
} catch {
  // Storage blocked or unreadable: the defaults.
}
