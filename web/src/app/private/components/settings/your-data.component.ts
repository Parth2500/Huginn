import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService, isUnreachable } from 'src/app/core/auth.service';
import { ConfirmDialogComponent } from 'src/app/shared/confirm-dialog/confirm-dialog.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { ToastService } from 'src/app/shared/toast/toast.service';

/** What the delete dialog needs to know: whether a password can prove it's you. */
export interface DeletableAccount {
  username: string;
  methods: { password: boolean; heimdall: { linked: boolean } };
}

/** "Export my data" and "Delete my account" (product-spec.md §7.1). */
@Component({
  selector: 'app-your-data',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConfirmDialogComponent, IconComponent],
  styleUrls: ['./settings-rows.scss'],
  styles: `
    /* Its sections follow the page's others, with the same line between. */
    :host { margin-top: 32px; padding-top: 24px; border-top: 1px solid var(--line); }
    form { display: grid; gap: 6px; margin-top: 16px; }
    label { font-size: 14px; font-weight: 600; }
  `,
  template: `
    <section aria-labelledby="export-title">
      <h3 id="export-title">Export my data</h3>
      <p class="note">
        One JSON file with your profile, settings, devices, call history and every message you can see.
        Anyone who has the file can read it, so keep it somewhere safe.
      </p>
      <button type="button" class="btn btn-secondary start" (click)="download()" [attr.aria-disabled]="exporting()">
        @if (exporting()) {
          <span class="spinner" aria-hidden="true"></span>
        } @else {
          <app-icon name="download" />
        }
        {{ exporting() ? 'Preparing your file…' : 'Export my data' }}
      </button>
      <div role="status">
        @if (exportNote()) {
          <p class="note">{{ exportNote() }}</p>
        }
      </div>
    </section>
    <section aria-labelledby="delete-title">
      <h3 id="delete-title">Delete my account</h3>
      <p class="note">
        This can't be undone. Export your data first if you want a copy.
      </p>
      <button #deleteButton type="button" class="btn btn-secondary quiet-danger start" (click)="ask()" [disabled]="!account()">
        <app-icon name="trash" />Delete my account…
      </button>
    </section>
    @if (asking() && account(); as a) {
      <app-confirm-dialog title="Delete your account for good?" [body]="consequences()"
        [action]="deleting() ? 'Deleting…' : 'Delete my account'" [busy]="deleting()"
        (confirm)="remove(proof.value)" (cancel)="cancel()">
        <form (submit)="$event.preventDefault(); remove(proof.value)">
          <label for="delete-proof">{{ a.methods.password ? 'Your password' : 'Type your username, ' + a.username }}</label>
          <input #proof id="delete-proof" class="input" autofocus [type]="a.methods.password ? 'password' : 'text'"
            [attr.autocomplete]="a.methods.password ? 'current-password' : 'off'" autocapitalize="none" spellcheck="false"
            [readOnly]="deleting()" [class.invalid]="!!problem()" [attr.aria-invalid]="!!problem()"
            aria-describedby="delete-problem" (input)="problem.set(null)" />
          <div id="delete-problem" role="alert">
            @if (problem(); as text) {
              <p class="field-error"><app-icon name="alert-circle" />{{ text }}</p>
            }
          </div>
        </form>
      </app-confirm-dialog>
    }
  `,
})
export class YourDataComponent {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly deleteButton = viewChild<ElementRef<HTMLElement>>('deleteButton');
  private readonly proof = viewChild<ElementRef<HTMLInputElement>>('proof');

  /** Null until it has loaded. */
  readonly account = input<DeletableAccount | null>(null);
  readonly deleted = output<void>();

  readonly exporting = signal(false);
  readonly exportNote = signal('');
  readonly asking = signal(false);
  readonly deleting = signal(false);
  readonly problem = signal<string | null>(null);

  readonly consequences = computed(
    () =>
      'Your profile, settings, notes to self and sign-ins are deleted now. Messages you sent stay with the people ' +
      'you sent them to, from “Deleted account”. Groups you own pass to another member.' +
      (this.account()?.methods.heimdall.linked ? ' Your Heimdall account itself is not deleted.' : ''),
  );

  async download() {
    // Not `disabled` meanwhile: that would drop the keyboard focus.
    if (this.exporting()) {
      return;
    }
    this.exporting.set(true);
    this.exportNote.set('');
    try {
      const file = await firstValueFrom(this.http.get('api/account/export', { responseType: 'blob' }));
      save(file, `huginn-export-${new Date().toISOString().slice(0, 10)}.json`);
      this.exportNote.set('Your file is in your downloads.');
    } catch (error) {
      this.toast.error(
        (error as HttpErrorResponse).status === 429
          ? 'Your export is already being made. Wait for it to finish.'
          : isUnreachable(error)
            ? "Couldn't export your data. Check your connection and try again."
            : "Couldn't export your data. Try again.",
      );
    } finally {
      this.exporting.set(false);
    }
  }

  ask() {
    this.problem.set(null);
    this.asking.set(true);
  }

  cancel() {
    this.asking.set(false);
    afterNextRender(() => this.deleteButton()?.nativeElement.focus(), { injector: this.injector });
  }

  async remove(typed: string) {
    if (this.deleting()) {
      return;
    }
    const byPassword = !!this.account()?.methods.password;
    if (!typed.trim()) {
      this.refuse(byPassword ? 'Enter your password.' : 'Type your username.');
      return;
    }
    this.deleting.set(true);
    try {
      await this.auth.deleteAccount(byPassword ? { password: typed } : { username: typed.trim() });
      this.deleted.emit();
    } catch (error) {
      const { status, error: body } = error as HttpErrorResponse;
      this.refuse(
        isUnreachable(error)
          ? "Can't reach the server, so nothing was deleted. Try again when you're back online."
          : status < 500 && typeof body?.message === 'string'
            ? body.message
            : "Your account couldn't be deleted. Try again.",
      );
    } finally {
      this.deleting.set(false);
    }
  }

  private refuse(why: string) {
    this.problem.set(why);
    this.proof()?.nativeElement.focus();
  }
}

/** Hands the browser a file to keep. */
function save(file: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  // The download has its own hold on the data once it has started.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
