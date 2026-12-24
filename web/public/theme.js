// Runs before the first paint, so a chosen theme doesn't flash the other one while the app loads.
// DevicePrefs (src/app/core/device-prefs.service.ts) keeps the value it reads.
try {
  const { theme } = JSON.parse(localStorage.getItem('huginn.prefs') ?? '{}');
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
  }
} catch {
  // Storage blocked or unreadable: follow the system.
}
