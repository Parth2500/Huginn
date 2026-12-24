import { Injectable, signal } from '@angular/core';
import { Settings, Theme } from 'src/app/models/chat.interface';

/** Also read by public/theme.js. */
const KEY = 'huginn.prefs';

/**
 * This device's copy of the settings it needs before the server answers, or without it: the
 * theme, and what Enter does. The account's settings are the source; signing out clears this.
 */
@Injectable({ providedIn: 'root' })
export class DevicePrefs {
  readonly theme = signal<Theme>('system');
  readonly enterToSend = signal(true);

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
      this.set(saved.theme ?? 'system', saved.enterToSend ?? true);
    } catch {
      // Storage blocked or unreadable: the defaults.
    }
  }

  apply({ theme, enterToSend }: Pick<Settings, 'theme' | 'enterToSend'>) {
    this.set(theme, enterToSend);
    try {
      localStorage.setItem(KEY, JSON.stringify({ theme, enterToSend }));
    } catch {
      // Not remembered here; the server's copy still applies on each visit.
    }
  }

  clear() {
    this.set('system', true);
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Nothing stored.
    }
  }

  private set(theme: Theme, enterToSend: boolean) {
    this.theme.set(theme);
    this.enterToSend.set(enterToSend);
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.dataset['theme'] = theme;
    } else {
      delete document.documentElement.dataset['theme'];
    }
  }
}
