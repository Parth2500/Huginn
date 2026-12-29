import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  output,
  viewChild,
} from '@angular/core';
import { Reaction } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { personName } from '../../helpers/chat-display';
import { emojiName } from '../../helpers/emoji';

/** Who reacted, and with what. You come first, with Remove. */
@Component({
  selector: 'app-reactions-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, IconComponent],
  template: `
    <dialog #dialog aria-labelledby="reactions-title" (cancel)="$event.preventDefault(); close.emit()" (click)="onBackdrop($event)">
      <header>
        <h2 id="reactions-title">{{ rows().length === 1 ? '1 reaction' : rows().length + ' reactions' }}</h2>
        <button type="button" class="icon-btn" aria-label="Close reactions" autofocus (click)="close.emit()"><app-icon name="x" /></button>
      </header>
      <ul>
        @for (row of rows(); track row.id) {
          <li>
            <app-avatar [user]="row.user" size="sm" />
            <span class="name">{{ row.name }}</span>
            @if (row.mine && canRemove()) {
              <button type="button" class="btn btn-secondary" (click)="remove.emit()">Remove</button>
            }
            <span class="emoji" role="img" [attr.aria-label]="row.label">{{ row.emoji }}</span>
          </li>
        }
      </ul>
    </dialog>
  `,
  styleUrls: ['./reactions-dialog.component.scss'],
})
export class ReactionsDialogComponent implements AfterViewInit {
  readonly reactions = input.required<Reaction[]>();
  readonly people = input.required<IUser[]>();
  readonly me = input.required<IUser>();
  readonly canRemove = input(false);
  readonly remove = output<void>();
  readonly close = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly rows = computed(() => {
    const meId = this.me().Id;
    const people = new Map(this.people().map((person) => [person.Id, person]));
    return this.reactions()
      .flatMap(({ emoji, userIds }) =>
        userIds.map((id) => {
          const mine = id === meId;
          const person = people.get(id);
          return {
            id,
            emoji,
            mine,
            label: emojiName(emoji),
            user: mine ? this.me() : (person ?? null),
            name: mine ? 'You' : person ? personName(person) : 'Someone who left',
          };
        }),
      )
      .sort((a, b) => Number(b.mine) - Number(a.mine));
  });

  ngAfterViewInit() {
    this.dialog().nativeElement.showModal();
  }

  onBackdrop(event: MouseEvent) {
    if (event.target === this.dialog().nativeElement) {
      this.close.emit();
    }
  }
}
