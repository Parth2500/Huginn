import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, inject, input, output } from '@angular/core';
import { IconComponent } from 'src/app/shared/icon/icon.component';

export type ListMenuChoice = 'select' | 'saved' | 'archived';

/** The chat list's overflow menu (ux-design.md §1.1). Arrow keys move; Esc or a click outside closes it. */
@Component({
  selector: 'app-list-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    @if (canSelect()) {
      <button type="button" role="menuitem" (click)="choose.emit('select')"><app-icon name="list-checks" />Select chats</button>
    }
    <button type="button" role="menuitem" (click)="choose.emit('saved')"><app-icon name="star" />Saved messages</button>
    <button type="button" role="menuitem" (click)="choose.emit('archived')"><app-icon name="archive" />Archived</button>
  `,
  styleUrls: ['./list-menu.component.scss'],
  host: {
    role: 'menu',
    'aria-label': 'More',
    '(keydown)': 'onKey($event)',
    '(document:pointerdown)': 'onOutside($event)',
  },
})
export class ListMenuComponent implements AfterViewInit {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  readonly canSelect = input(false);
  readonly choose = output<ListMenuChoice>();
  /** Closed without a choice; true when focus belongs back on the button. */
  readonly close = output<boolean>();

  ngAfterViewInit() {
    this.items()[0].focus();
  }

  onKey(event: KeyboardEvent) {
    const items = this.items();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      items.at(to % items.length)?.focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      this.close.emit(true);
    }
  }

  onOutside(event: Event) {
    // The button that opened it closes it by itself.
    if (!(event.target as Element).closest?.('app-list-menu, .list-more')) {
      this.close.emit(false);
    }
  }

  private items() {
    return [...this.host.querySelectorAll<HTMLElement>('[role=menuitem]')];
  }
}
