import { ChangeDetectionStrategy, Component, DestroyRef, Injectable, inject, input, signal } from '@angular/core';
import { Settings } from 'src/app/models/chat.interface';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { ChatService } from '../../services/chat.service';

/** How long the "Saved" tick stays. */
const SAVED_MS = 2000;

/** Saves a setting the moment it changes, and remembers which control to tick (ux-design.md §6). */
@Injectable()
export class SettingSaver {
  private readonly chatService = inject(ChatService);
  private readonly toast = inject(ToastService);
  private timer: ReturnType<typeof setTimeout> | undefined;

  readonly saving = signal<string | null>(null);
  readonly saved = signal<string | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  /** True when the server took it. If not, a toast says why and the old value stays. */
  async save(change: Partial<Settings>): Promise<boolean> {
    const key = Object.keys(change)[0];
    this.saving.set(key);
    this.saved.set(null);
    const error = await this.chatService.updateSettings(change);
    this.saving.set(null);
    if (error) {
      this.toast.error(error);
      return false;
    }
    this.saved.set(key);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saved.set(null), SAVED_MS);
    return true;
  }
}

/** The quiet "Saved" tick beside a control. */
@Component({
  selector: 'app-saved-tick',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `<span role="status">@if (saver.saved() === for()) {<app-icon name="check" />Saved}</span>`,
  styles: `
    :host { flex: none; }
    span { display: flex; align-items: center; gap: 4px; font-size: 13px; color: var(--success); }
    app-icon { width: 14px; height: 14px; }
  `,
})
export class SavedTickComponent {
  readonly saver = inject(SettingSaver);
  /** The setting's name. */
  readonly for = input.required<string>();
}
