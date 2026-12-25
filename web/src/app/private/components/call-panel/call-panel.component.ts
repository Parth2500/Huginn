import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { DisplayNamePipe } from 'src/app/shared/pipes/display-name.pipe';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { callLength } from '../../helpers/chat-display';
import { CallPhase, CallsService } from '../../services/calls.service';

const LINES: Record<CallPhase, string> = {
  incoming: 'Incoming voice call',
  calling: 'Calling…',
  connecting: 'Connecting…',
  active: 'Connected',
  failed: 'The call failed.',
};

/** The call, over everything but in nobody's way: you can keep chatting. It never takes focus. */
@Component({
  selector: 'app-call-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, IconComponent, DisplayNamePipe],
  template: `
    @if (calls.live(); as live) {
      <section class="call" [attr.aria-label]="'Call with ' + (live.peer | displayName)">
        <app-avatar [user]="live.peer" />
        <div class="who">
          <strong>{{ live.peer | displayName }}</strong>
          <span role="status" [class.visually-hidden]="calls.phase() === 'active'">{{ line() }}</span>
          @if (calls.phase() === 'active') {
            <span role="timer" class="tabular">{{ length() }}</span>
          }
        </div>
        <div class="actions">
          @switch (calls.phase()) {
            @case ('incoming') {
              <button type="button" class="btn btn-danger" (click)="calls.hangUp()">Decline</button>
              <button type="button" class="btn answer" [disabled]="calls.busy()" (click)="answer()">
                <app-icon name="phone" />Answer
              </button>
            }
            @case ('failed') {
              <button type="button" class="btn btn-secondary" (click)="calls.hangUp()">Close</button>
            }
            @default {
              <button type="button" class="btn" [attr.aria-pressed]="calls.muted()"
                [class.btn-primary]="calls.muted()" [class.btn-secondary]="!calls.muted()" (click)="calls.toggleMute()">
                <app-icon [name]="calls.muted() ? 'mic-off' : 'mic'" />Mute
              </button>
              <button type="button" class="btn btn-danger" (click)="calls.hangUp()">
                <app-icon name="phone" class="down" />{{ calls.phase() === 'calling' ? 'Cancel' : 'Hang up' }}
              </button>
            }
          }
        </div>
      </section>
    }
  `,
  styleUrls: ['./call-panel.component.scss'],
})
export class CallPanelComponent {
  readonly calls = inject(CallsService);
  private readonly toast = inject(ToastService);
  private readonly now = signal(Date.now());

  readonly line = computed(() => this.calls.failure() ?? LINES[this.calls.phase() ?? 'calling']);
  readonly length = computed(() =>
    callLength(Math.max(0, Math.floor((this.now() - (this.calls.connectedAt() ?? this.now())) / 1000))),
  );

  constructor() {
    effect((onCleanup) => {
      if (this.calls.connectedAt()) {
        const timer = setInterval(() => this.now.set(Date.now()), 500);
        onCleanup(() => clearInterval(timer));
      }
    });
  }

  async answer() {
    const error = await this.calls.accept();
    if (error) {
      this.toast.error(error);
    }
  }
}
