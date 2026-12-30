import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnInit, inject, output, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { YourDataComponent } from './your-data.component';
import { ProfileService } from '../../services/profile.service';

/** How the person can sign in (GET api/auth/methods). */
interface SignInMethods {
  password: boolean;
  heimdall: { available: boolean; linked: boolean; email: string | null };
}

/** What `?heimdall=` means when the API's Heimdall callback sends the browser back here. */
const LINK_OUTCOMES: Record<string, { ok: boolean; text: string }> = {
  linked: { ok: true, text: 'Heimdall is linked. You can sign in with it now.' },
  'already-linked': { ok: true, text: 'Heimdall was already linked to your account.' },
  taken: { ok: false, text: 'That Heimdall account is already linked to another Huginn account.' },
  cancelled: { ok: false, text: 'Linking Heimdall was cancelled.' },
  failed: { ok: false, text: "Heimdall couldn't confirm the sign-in. Try again." },
  unavailable: { ok: false, text: "Can't reach Heimdall right now. Try again later." },
};

/** Your email, how you sign in, and signing out (product-spec.md §7). */
@Component({
  selector: 'app-account-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, YourDataComponent],
  styleUrls: ['./settings-rows.scss'],
  template: `
    <section aria-labelledby="methods-title">
      <h3 id="methods-title">How you sign in</h3>
      @if (account(); as a) {
        <ul class="rows">
          <li class="row">
            <app-icon name="mail" />
            <div class="text">
              <span class="name">Email</span>
              <span class="detail">{{ a.email ?? 'None: you sign in with Heimdall.' }}</span>
            </div>
          </li>
          <li class="row">
            <app-icon name="key" />
            <div class="text">
              <span class="name">Password</span>
              <span class="detail">{{ a.methods.password ? 'Email and password' : 'Not set' }}</span>
            </div>
          </li>
          @if (a.methods.heimdall; as heimdall) {
            @if (heimdall.available || heimdall.linked) {
              <li class="row">
                <app-icon name="shield" />
                <div class="text">
                  <span class="name">Heimdall</span>
                  <span class="detail">
                    @if (heimdall.linked) {
                      Linked{{ heimdall.email ? ': ' + heimdall.email : '' }}
                    } @else {
                      Not linked. Link it to sign in with Heimdall too.
                    }
                  </span>
                </div>
                @if (!heimdall.linked) {
                  <a class="btn btn-secondary" href="/api/auth/heimdall/start?intent=link">Link</a>
                } @else if (a.methods.password) {
                  <button type="button" class="btn quiet-danger" (click)="unlinkHeimdall()" [disabled]="unlinking()">
                    {{ unlinking() ? 'Unlinking…' : 'Unlink' }}
                  </button>
                }
              </li>
            }
          }
        </ul>
        @if (a.methods.heimdall.linked && !a.methods.password) {
          <p class="note">Heimdall is your only way to sign in, so it stays linked.</p>
        }
      } @else if (failed()) {
        <p class="note" role="status">Couldn't load your account. Check your connection.</p>
        <button type="button" class="btn btn-secondary start" (click)="load()">Try again</button>
      } @else {
        <p class="note" role="status">Loading your account…</p>
      }
    </section>
    <section aria-label="Sign out">
      <button type="button" class="btn btn-secondary quiet-danger start" (click)="logout.emit()">
        <app-icon name="log-out" />Sign out
      </button>
      <p class="note">Signing out removes your chats from this browser. They stay in your account.</p>
    </section>
    <app-your-data [account]="account()" (deleted)="deleted.emit()" />
  `,
})
export class AccountSettingsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly profiles = inject(ProfileService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly logout = output<void>();
  /** The account is gone; this device forgets it. */
  readonly deleted = output<void>();
  readonly account = signal<{ username: string; email: string | null; methods: SignInMethods } | null>(null);
  readonly failed = signal(false);
  readonly unlinking = signal(false);

  ngOnInit() {
    void this.load();
    const outcome = LINK_OUTCOMES[this.route.snapshot.queryParamMap.get('heimdall') ?? ''];
    if (outcome) {
      if (outcome.ok) {
        this.toast.success(outcome.text);
      } else {
        this.toast.error(outcome.text);
      }
      // Drop the query, so a reload doesn't repeat the message.
      void this.router.navigate([], { queryParams: { heimdall: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  async load() {
    this.failed.set(false);
    try {
      const [me, methods] = await Promise.all([
        firstValueFrom(this.profiles.loadMe()),
        firstValueFrom(this.http.get<SignInMethods>('api/auth/methods')),
      ]);
      this.account.set({ username: me.username ?? '', email: me.email ?? null, methods });
    } catch {
      this.failed.set(true);
    }
  }

  async unlinkHeimdall() {
    this.unlinking.set(true);
    try {
      await firstValueFrom(this.http.delete('api/auth/heimdall/link'));
      this.toast.show('Heimdall is unlinked. Sign in with your password from now on.');
      await this.load();
    } catch (error) {
      const message = (error as HttpErrorResponse).error?.message;
      this.toast.error(typeof message === 'string' ? message : "Couldn't unlink Heimdall. Try again.");
    } finally {
      this.unlinking.set(false);
    }
  }
}
