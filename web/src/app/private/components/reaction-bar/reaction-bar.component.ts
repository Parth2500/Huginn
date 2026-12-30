import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IconComponent } from 'src/app/shared/icon/icon.component';
import { QUICK_REACTIONS } from '../../helpers/emoji';

/** Six quick reactions and a plus for the rest. Choosing the one you already have takes it away. */
@Component({
  selector: 'app-reaction-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <div class="bar" role="group" aria-label="React">
      @for (emoji of quick; track emoji.char) {
        <button type="button" [attr.aria-label]="emoji.name" [title]="emoji.name" [attr.aria-pressed]="mine() === emoji.char"
          (click)="choose.emit(mine() === emoji.char ? null : emoji.char)">{{ emoji.char }}</button>
      }
      <button type="button" class="more" aria-label="More reactions" title="More reactions" (click)="more.emit()">
        <app-icon name="plus" />
      </button>
    </div>
  `,
  styles: `
    .bar { display: flex; justify-content: center; gap: 2px; }
    button {
      display: grid;
      place-items: center;
      width: 36px;
      height: 36px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      background: none;
      font-size: 22px;
      line-height: 1;
      cursor: pointer;
    }
    button:hover { background: var(--surface-2); }
    button[aria-pressed='true'] { background: var(--accent-soft); box-shadow: inset 0 0 0 2px var(--accent); }
    .more { color: var(--text-2); }
    @media (hover: none) { button { width: 44px; height: 44px; font-size: 26px; } }
  `,
})
export class ReactionBarComponent {
  /** Your reaction now. */
  readonly mine = input<string | null>(null);
  /** The new one, or null to take yours away. */
  readonly choose = output<string | null>();
  readonly more = output<void>();
  readonly quick = QUICK_REACTIONS;
}
