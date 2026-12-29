import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, viewChild } from '@angular/core';
import { deviceZone, sameClock, zoneName } from '../../helpers/notify-rules';
import { ChatService } from '../../services/chat.service';
import { SavedTickComponent, SettingSaver } from './setting-saver';

type End = 'quietStart' | 'quietEnd';

/** A time field changes with every digit typed, so it is saved after a pause, or on leaving it. */
const TYPING_MS = 1000;

/** When quiet hours start and end, and on whose clock (product-spec.md §6.2). */
@Component({
  selector: 'app-quiet-times',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SavedTickComponent],
  styleUrls: ['./settings-rows.scss'],
  styles: `
    .row { flex-wrap: wrap; gap: 8px 20px; }
    label { display: flex; align-items: center; gap: 8px; font-weight: 600; }
    .input { width: auto; }
    /* On a phone the fields sit one above the other: line them up. */
    @media (max-width: 767px) { label span { min-width: 40px; } }
    .ticks { display: flex; margin-left: auto; }
    .zone { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; flex-basis: 100%; }
    .zone .detail { flex: 1 1 240px; margin: 0; }
  `,
  template: `
    <div class="row" role="group" aria-label="Quiet hours times" [attr.aria-describedby]="otherZone() ? 'quiet-zone' : null">
      <label><span>From</span>
        <input #start type="time" class="input" required [value]="settings().quietStart"
          (change)="typed('quietStart', start)" (blur)="save('quietStart', start)" />
      </label>
      <label><span>To</span>
        <input #end type="time" class="input" required [value]="settings().quietEnd"
          (change)="typed('quietEnd', end)" (blur)="save('quietEnd', end)" />
      </label>
      <span class="ticks">
        <app-saved-tick for="quietStart" /><app-saved-tick for="quietEnd" /><app-saved-tick for="quietZone" />
      </span>
      @if (otherZone(); as name) {
        <div class="zone">
          <p class="detail" id="quiet-zone">These times are in {{ name }}, which isn't this device's time zone.</p>
          <button type="button" class="btn btn-secondary" (click)="useThisZone()">Use this device's zone</button>
        </div>
      }
    </div>
  `,
})
export class QuietTimesComponent implements OnDestroy {
  readonly settings = inject(ChatService).notificationSettings;
  private readonly saver = inject(SettingSaver);
  private readonly start = viewChild.required<ElementRef<HTMLInputElement>>('start');
  private pending: { key: End; input: HTMLInputElement; timer: ReturnType<typeof setTimeout> } | null = null;

  /** The name of the zone the times are in, when this device's clock is another one. */
  readonly otherZone = computed(() => {
    const zone = this.settings().quietZone;
    const now = new Date();
    return zone && !sameClock(zone, deviceZone(), now) ? zoneName(zone, now) : null;
  });

  ngOnDestroy() {
    if (this.pending) {
      void this.save(this.pending.key, this.pending.input);
    }
  }

  typed(key: End, input: HTMLInputElement) {
    clearTimeout(this.pending?.timer);
    this.pending = { key, input, timer: setTimeout(() => void this.save(key, input), TYPING_MS) };
  }

  async save(key: End, input: HTMLInputElement) {
    clearTimeout(this.pending?.timer);
    this.pending = null;
    const time = input.value;
    if (time === this.settings()[key]) {
      return;
    }
    // An emptied field, or a time the server refused, goes back to what is saved.
    if (!time || !(await this.saver.save({ [key]: time }))) {
      if (input.value === time) {
        input.value = this.settings()[key];
      }
    }
  }

  async useThisZone() {
    if (await this.saver.save({ quietZone: deviceZone() })) {
      this.start().nativeElement.focus(); // the button is gone
    }
  }
}
