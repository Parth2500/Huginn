import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Reaction } from 'src/app/models/chat.interface';
import { emojiName } from '../../helpers/emoji';

/** The reactions under a bubble, with counts. Clicking one shows who reacted. */
@Component({
  selector: 'app-reaction-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (chip of chips(); track chip.emoji) {
      <button type="button" [class.mine]="chip.mine" [attr.aria-label]="chip.label" (click)="open.emit()">
        <span class="emoji">{{ chip.emoji }}</span>
        @if (chip.count > 1) { <span class="count">{{ chip.count }}</span> }
      </button>
    }
  `,
  styles: `
    :host { display: flex; flex-wrap: wrap; gap: 4px; margin: 3px 0 4px; }
    button {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 26px;
      padding: 0 8px;
      border: 1px solid var(--line);
      border-radius: 99px;
      background: var(--surface);
      color: var(--text-2);
      font-size: 12px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
    }
    button:hover { border-color: var(--line-2); }
    button.mine { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-ink); }
    .emoji { font-size: 15px; line-height: 1; }
    @media (hover: none) { button { height: 32px; padding: 0 10px; } }
  `,
})
export class ReactionChipsComponent {
  readonly reactions = input.required<Reaction[]>();
  readonly meId = input<number | undefined>();
  readonly open = output<void>();

  readonly chips = computed(() =>
    this.reactions().map(({ emoji, userIds }) => {
      const mine = userIds.includes(this.meId()!);
      const count = userIds.length;
      const who = mine ? (count === 1 ? 'from you' : `${count}, with yours`) : `${count}`;
      return { emoji, count, mine, label: `${emojiName(emoji)}, ${who}. Show who reacted.` };
    }),
  );
}
