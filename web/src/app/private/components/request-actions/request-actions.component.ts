import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Chat } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { ConfirmDialogComponent } from 'src/app/shared/confirm-dialog/confirm-dialog.component';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { chatPartner, chatTitle } from '../../helpers/chat-display';
import { ChatService } from '../../services/chat.service';
import { BlockDialogComponent } from '../block-dialog/block-dialog.component';

/** Accept, Delete or Block a message request (product-spec.md §2.3), in the folder or the chat. */
@Component({
  selector: 'app-request-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConfirmDialogComponent, BlockDialogComponent],
  template: `
    <div class="buttons" role="group" [attr.aria-label]="'Message request from ' + name()">
      <button type="button" class="btn btn-primary" (click)="accept()" [disabled]="busy()">Accept</button>
      <button type="button" class="btn btn-secondary" (click)="ask('delete', $event)" [disabled]="busy()">Delete</button>
      <button type="button" class="btn btn-secondary danger" (click)="ask('block', $event)" [disabled]="busy()">Block</button>
    </div>
    @if (asking() === 'delete') {
      <app-confirm-dialog title="Delete this request?" [body]="name() + ' isn\\'t told. If they write again, it comes back.'"
        action="Delete request" (confirm)="delete()" (cancel)="dismiss()" />
    }
    @if (asking() === 'block' && person(); as user) {
      <app-block-dialog [person]="user" [request]="true" (confirm)="leave()" (cancel)="dismiss()" />
    }
  `,
  styleUrls: ['./request-actions.component.scss'],
})
export class RequestActionsComponent {
  private readonly chatService = inject(ChatService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);

  readonly chat = input.required<Chat>();
  readonly me = input.required<IUser>();
  /** Accept was chosen; the request is about to become an ordinary chat. */
  readonly accepted = output<void>();
  /** Delete or Block was confirmed; the request is about to go. */
  readonly removed = output<void>();

  readonly busy = signal(false);
  readonly asking = signal<'delete' | 'block' | null>(null);
  readonly person = computed(() => chatPartner(this.chat(), this.me()));
  readonly name = computed(() => chatTitle(this.chat(), this.me()));
  private returnFocus: HTMLElement | null = null;

  async accept() {
    this.busy.set(true);
    const { id } = this.chat();
    // Outputs go before waiting: once it works, the request (and this component) is gone.
    this.accepted.emit();
    await this.change(id, { accept: true });
  }

  ask(what: 'delete' | 'block', event: Event) {
    this.returnFocus = event.currentTarget as HTMLElement;
    this.asking.set(what);
  }

  /** Everything outside a modal dialog is inert, so focus moves once the dialog has gone. */
  dismiss() {
    this.asking.set(null);
    afterNextRender(() => this.returnFocus?.focus(), { injector: this.injector });
  }

  async delete() {
    const { id } = this.chat();
    this.leave();
    if (await this.change(id, { delete: true })) {
      this.toast.show('Request deleted.');
    }
  }

  leave() {
    this.asking.set(null);
    this.removed.emit();
  }

  private async change(chatId: number, change: { accept: true } | { delete: true }) {
    const error = await this.chatService.changeState([chatId], change);
    this.busy.set(false);
    if (error) {
      this.toast.error(error);
    }
    return !error;
  }
}
