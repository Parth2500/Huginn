import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { Chat, ChatMessage } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { ConfirmDialogComponent } from 'src/app/shared/confirm-dialog/confirm-dialog.component';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { isUnreadable } from '../../helpers/chat-display';
import { ChatService } from '../../services/chat.service';
import { REPORT_REASONS, ReportReason, ReportsService } from '../../services/reports.service';
import { ChatsStore } from '../../state/chats.store';
import { MessagesStore } from '../../state/messages.store';

/** How many of someone's messages go along when their profile is reported. */
const RECENT = 5;

/** "Report @sam?" (product-spec.md §5.3), the same for a message, a person and a group. */
@Component({
  selector: 'app-report-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConfirmDialogComponent],
  styleUrls: ['./report-dialog.component.scss'],
  template: `
    <app-confirm-dialog [title]="title()" [body]="body()" [action]="sending() ? 'Sending…' : 'Send report'"
      (confirm)="send()" (cancel)="cancel.emit()">
      @if (message(); as reported) {
        <blockquote>{{ reported.text }}</blockquote>
      }
      <div class="reasons" role="radiogroup" aria-label="What's wrong?" [attr.aria-describedby]="problem() ? 'report-problem' : null">
        @for (item of reasons; track item.id) {
          <label><input type="radio" name="report-reason" [checked]="reason() === item.id" (change)="reason.set(item.id)" /> {{ item.label }}</label>
        }
      </div>
      <label class="field" for="report-note">Details (optional)</label>
      <textarea id="report-note" class="input" #words rows="2" maxlength="500" [value]="note()" (input)="note.set(words.value)"></textarea>
      <div class="extras">
        @if (recent().length) {
          <label><input type="checkbox" [checked]="withRecent()" (change)="withRecent.set(!withRecent())" />
            {{ recent().length === 1 ? 'Include their last message to you' : 'Include their last ' + recent().length + ' messages to you' }}</label>
        }
        @if (canBlock()) {
          <label><input type="checkbox" [checked]="alsoBlock()" (change)="alsoBlock.set(!alsoBlock())" /> Also block &#64;{{ person()!.username }}</label>
        }
      </div>
      <p id="report-problem" class="problem" role="alert">{{ problem() }}</p>
    </app-confirm-dialog>
  `,
})
export class ReportDialogComponent implements OnInit {
  private readonly reports = inject(ReportsService);
  private readonly chatService = inject(ChatService);
  private readonly chats = inject(ChatsStore);
  private readonly histories = inject(MessagesStore);
  private readonly toast = inject(ToastService);

  /** One of these: who or which group it's about. */
  readonly person = input<IUser>();
  readonly group = input<Chat>();
  /** The message of theirs that is being reported. */
  readonly message = input<ChatMessage>();
  /** Sent: close this dialog. For a group, also say so: Group info covers the toasts. */
  readonly sent = output<void>();
  readonly cancel = output<void>();

  readonly reasons = REPORT_REASONS;
  readonly reason = signal<ReportReason | null>(null);
  readonly note = signal('');
  readonly recent = signal<ChatMessage[]>([]);
  readonly withRecent = signal(true);
  readonly alsoBlock = signal(false);
  readonly sending = signal(false);
  readonly problem = signal('');

  readonly canBlock = computed(() => !!this.person() && !this.chatService.blockedIds().has(this.person()!.Id));
  readonly title = computed(() => {
    const person = this.person();
    if (this.message()) {
      return 'Report this message?';
    }
    return person ? `Report @${person.username}?` : `Report “${this.group()?.title}”?`;
  });
  readonly body = computed(() => {
    const untold = this.person() ? `@${this.person()!.username} isn't told.` : "The group isn't told.";
    return this.message()
      ? `The moderators of this server get a copy of it, and your name. ${untold}`
      : `The moderators of this server get your report, and your name. ${untold}`;
  });

  async ngOnInit() {
    const person = this.person();
    const chat = person && !this.message() ? this.chats.directWith(person.Id!) : undefined;
    if (chat) {
      await this.histories.restore(chat.id);
      const theirs = (this.histories.history(chat.id)?.messages ?? []).filter(
        (m) => m.sender?.Id === person!.Id && m.text && !m.deleted && !isUnreadable(m),
      );
      this.recent.set(theirs.slice(-RECENT));
    }
  }

  async send() {
    if (this.sending()) {
      return;
    }
    const reason = this.reason();
    if (!reason) {
      this.problem.set("Choose what's wrong first.");
      return;
    }
    const person = this.person();
    const block = this.alsoBlock() && this.canBlock();
    const message = this.message();
    this.problem.set('');
    this.sending.set(true);
    const error = await this.reports.send(
      person ? { personId: person.Id! } : { groupId: this.group()!.id },
      reason,
      this.note(),
      message ? [message] : this.withRecent() ? this.recent() : [],
    );
    this.sending.set(false);
    if (error) {
      this.problem.set(error);
      return;
    }
    // Before waiting: blocking can take away whatever opened this dialog, and the dialog with it.
    this.sent.emit();
    if (!person) {
      return;
    }
    const notBlocked = block ? await this.chatService.setBlocked(person.Id!, true) : null;
    if (notBlocked) {
      this.toast.error(`Report sent, but blocking failed: ${notBlocked}`);
    } else {
      this.toast.show(block ? `Report sent. You blocked @${person.username}.` : 'Report sent.');
    }
  }
}
