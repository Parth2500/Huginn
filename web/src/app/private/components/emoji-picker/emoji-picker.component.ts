import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { searchEmoji } from '../../helpers/emoji';

/** Every reaction on offer, with search. A native modal, so focus stays inside and Esc closes it. */
@Component({
  selector: 'app-emoji-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog tabindex="-1" aria-label="Choose a reaction" (cancel)="$event.preventDefault(); close.emit()" (click)="onBackdrop($event)">
      <input class="input" type="search" placeholder="Search emoji" aria-label="Search emoji" autocomplete="off" autofocus
        [value]="query()" (input)="query.set($any($event.target).value)" (keydown.enter)="chooseFirst($event)" />
      <div class="groups">
        @for (group of groups(); track group.name) {
          <h3>{{ group.name }}</h3>
          <div class="grid">
            @for (emoji of group.emoji; track emoji.char) {
              <button type="button" [attr.aria-label]="emoji.name" [title]="emoji.name" [attr.aria-pressed]="mine() === emoji.char"
                (click)="choose.emit(mine() === emoji.char ? null : emoji.char)">{{ emoji.char }}</button>
            }
          </div>
        } @empty {
          <p role="status">No emoji called “{{ query() }}”.</p>
        }
      </div>
    </dialog>
  `,
  styleUrls: ['./emoji-picker.component.scss'],
})
export class EmojiPickerComponent implements AfterViewInit {
  /** Your reaction now; choosing it again takes it away. */
  readonly mine = input<string | null>(null);
  readonly choose = output<string | null>();
  readonly close = output<void>();
  readonly query = signal('');
  readonly groups = computed(() => searchEmoji(this.query()));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  ngAfterViewInit() {
    const dialog = this.dialog().nativeElement;
    dialog.showModal();
    // On a touch screen, focus in the search box would raise the keyboard over the emoji.
    if (matchMedia('(hover: none)').matches) {
      dialog.focus();
    }
  }

  /** Enter in the search box takes the first match, once something was searched for. */
  chooseFirst(event: Event) {
    event.preventDefault();
    const first = this.groups()[0]?.emoji[0];
    if (first && this.query().trim()) {
      this.choose.emit(first.char);
    }
  }

  onBackdrop(event: MouseEvent) {
    if (event.target === this.dialog().nativeElement) {
      this.close.emit();
    }
  }
}
