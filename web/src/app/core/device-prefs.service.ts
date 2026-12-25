import { Injectable, signal } from '@angular/core';
import { Settings } from 'src/app/models/chat.interface';

/** Also read by public/theme.js. */
const KEY = 'huginn.prefs';

type Prefs = Pick<Settings, 'theme' | 'textSize' | 'enterToSend'>;
const DEFAULTS: Prefs = { theme: 'system', textSize: 'default', enterToSend: true };

/**
 * This device's copy of the settings it needs before the server answers, or without it: the
 * theme, the text size, and what Enter does. The account's settings are the source; signing out
 * clears this.
 */
@Injectable({ providedIn: 'root' })
export class DevicePrefs {
  readonly enterToSend = signal(true);

  constructor() {
    try {
      this.set({ ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) });
    } catch {
      // Storage blocked or unreadable: the defaults.
    }
  }

  apply({ theme, textSize, enterToSend }: Prefs) {
    this.set({ theme, textSize, enterToSend });
    try {
      localStorage.setItem(KEY, JSON.stringify({ theme, textSize, enterToSend }));
    } catch {
      // Not remembered here; the server's copy still applies on each visit.
    }
  }

  clear() {
    this.set(DEFAULTS);
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Nothing stored.
    }
  }

  private set({ theme, textSize, enterToSend }: Prefs) {
    this.enterToSend.set(enterToSend);
    const { dataset } = document.documentElement;
    if (theme === 'light' || theme === 'dark') {
      dataset['theme'] = theme;
    } else {
      delete dataset['theme'];
    }
    if (textSize === 'small' || textSize === 'large') {
      dataset['textSize'] = textSize;
    } else {
      delete dataset['textSize'];
    }
  }
}
