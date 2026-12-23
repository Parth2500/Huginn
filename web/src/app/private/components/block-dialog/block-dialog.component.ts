import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { IUser } from 'src/app/models/user.interface';
import { ConfirmDialogComponent } from 'src/app/shared/confirm-dialog/confirm-dialog.component';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { ChatService } from '../../services/chat.service';

/** "Block @sam?" (product-spec.md §5.2), the same from a row, a profile or a message request. */
@Component({
  selector: 'app-block-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConfirmDialogComponent],
  template: `
    <app-confirm-dialog [title]="'Block @' + person().username + '?'"
      [body]="
        'They can\\'t message you, see when you\\'re online or add you to groups. They aren\\'t told.' +
        (request() ? ' Their request is deleted.' : '')
      "
      action="Block" (confirm)="block()" (cancel)="cancel.emit()" />
  `,
})
export class BlockDialogComponent {
  private readonly chatService = inject(ChatService);
  private readonly toast = inject(ToastService);

  readonly person = input.required<IUser>();
  /** They're in your message requests: blocking deletes the request too. */
  readonly request = input(false);
  /** The choice is made: close this dialog. */
  readonly confirm = output<void>();
  readonly cancel = output<void>();

  async block() {
    const { Id, username } = this.person();
    // Before waiting: blocking can take away whatever opened this dialog, and the dialog with it.
    this.confirm.emit();
    const error = await this.chatService.setBlocked(Id!, true);
    if (error) {
      this.toast.error(error);
    } else {
      this.toast.show(`You blocked @${username}.`);
    }
  }
}
