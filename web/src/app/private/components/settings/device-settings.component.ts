import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfirmDialogComponent } from 'src/app/shared/confirm-dialog/confirm-dialog.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { dayAndTime, deviceName } from '../../helpers/time-words';

/** A signed-in browser or app (GET api/auth/sessions). */
interface Device {
  id: string;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

/** Where you're signed in, with sign out for one device or all the others (product-spec.md §7). */
@Component({
  selector: 'app-device-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConfirmDialogComponent, IconComponent],
  styleUrls: ['./settings-rows.scss'],
  template: `
    <section aria-labelledby="devices-title">
      <h3 #heading id="devices-title" tabindex="-1">Signed-in devices</h3>
      @if (devices(); as list) {
        <ul class="rows" aria-labelledby="devices-title">
          @for (device of list; track device.id) {
            <li class="row">
              <app-icon name="monitor" />
              <div class="text">
                <span class="name">{{ name(device) }}</span>
                <span class="detail">{{ device.current ? 'This device' : 'Last used ' + when(device.lastUsedAt) }} · Signed in {{ when(device.createdAt) }}</span>
              </div>
              @if (!device.current) {
                <button type="button" class="btn quiet-danger" (click)="signOut(device)" [disabled]="busy()"
                  [attr.aria-label]="'Sign out ' + name(device) + ', last used ' + when(device.lastUsedAt)">Sign out</button>
              }
            </li>
          }
        </ul>
        @if (others() > 0) {
          <button #allButton type="button" class="btn btn-secondary quiet-danger start" (click)="asking.set(true)" [disabled]="busy()">
            Sign out all other devices…
          </button>
        } @else {
          <p class="note">You aren't signed in anywhere else.</p>
        }
        <p class="note">A device you sign out has to sign in again to use Huginn.</p>
      } @else if (failed()) {
        <p class="note" role="status">Couldn't load your devices. Check your connection.</p>
        <button type="button" class="btn btn-secondary start" (click)="load()">Try again</button>
      } @else {
        <p class="note" role="status">Loading your devices…</p>
      }
    </section>
    @if (asking()) {
      <app-confirm-dialog title="Sign out all other devices?" action="Sign out"
        [body]="others() === 1 ? 'The other device has to sign in again. This one stays signed in.' : 'The other ' + others() + ' devices have to sign in again. This one stays signed in.'"
        (confirm)="signOutOthers()" (cancel)="cancel()" />
    }
  `,
})
export class DeviceSettingsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly allButton = viewChild<ElementRef<HTMLElement>>('allButton');

  readonly devices = signal<Device[] | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly asking = signal(false);
  readonly others = computed(() => (this.devices() ?? []).filter((d) => !d.current).length);

  readonly when = (iso: string) => dayAndTime(iso);
  readonly name = (device: Device) => deviceName(device.userAgent);

  ngOnInit() {
    void this.load();
  }

  async load() {
    this.failed.set(false);
    try {
      const list = await firstValueFrom(this.http.get<Device[]>('api/auth/sessions'));
      // This device first; the server sorts the rest by use.
      this.devices.set([...list.filter((d) => d.current), ...list.filter((d) => !d.current)]);
    } catch {
      this.failed.set(true);
    }
  }

  async signOut(device: Device) {
    const done = await this.end(device.id, "Couldn't sign that device out. Try again.");
    if (done) {
      this.devices.update((list) => list!.filter((d) => d.id !== device.id));
      this.toast.show(`${this.name(device)} is signed out.`);
      this.focus(this.heading);
    }
  }

  async signOutOthers() {
    this.asking.set(false);
    const done = await this.end('others', "Couldn't sign the others out. Try again.");
    if (done) {
      this.devices.update((list) => list!.filter((d) => d.current));
      this.toast.show('All other devices are signed out.');
    }
    this.focus(done ? this.heading : this.allButton);
  }

  cancel() {
    this.asking.set(false);
    this.focus(this.allButton);
  }

  private async end(which: string, problem: string): Promise<boolean> {
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.delete(`api/auth/sessions/${which}`));
      return true;
    } catch (error) {
      // Already signed out, there or by another device: that's what was asked for.
      if (which !== 'others' && (error as HttpErrorResponse).status === 404) {
        return true;
      }
      this.toast.error(problem);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private focus(target: () => ElementRef<HTMLElement> | undefined) {
    afterNextRender(() => target()?.nativeElement.focus(), { injector: this.injector });
  }
}
