import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { IUser } from 'src/app/models/user.interface';
import { AvatarComponent } from 'src/app/shared/avatar/avatar.component';
import { DisplayNamePipe } from 'src/app/shared/pipes/display-name.pipe';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { ChatService } from '../../services/chat.service';

/** Everyone you blocked, with Unblock (ux-design.md §6). */
@Component({
  selector: 'app-blocked-people',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvatarComponent, DisplayNamePipe],
  template: `
    <h3 #heading tabindex="-1">Blocked people</h3>
    @if (chatService.blocked(); as people) {
      @if (people.length) {
        <ul aria-label="Blocked people">
          @for (person of people; track person.Id) {
            <li>
              <app-avatar [user]="person" />
              <span class="lines">
                <span class="name">{{ person | displayName }}</span>
                <span class="handle">&#64;{{ person.username }}</span>
              </span>
              <button type="button" class="btn btn-secondary" (click)="unblock(person)" [disabled]="busy() === person.Id"
                [attr.aria-label]="'Unblock @' + person.username">Unblock</button>
            </li>
          }
        </ul>
        <p>Blocked people can't message you, see when you're online or add you to groups.</p>
      } @else {
        <p>You haven't blocked anyone.</p>
      }
    } @else if (failed()) {
      <p role="status">
        Couldn't load blocked people.
        <button type="button" class="btn btn-secondary" (click)="load()">Try again</button>
      </p>
    } @else {
      <p role="status">Loading…</p>
    }
  `,
  styleUrls: ['./blocked-people.component.scss'],
})
export class BlockedPeopleComponent implements OnInit {
  readonly chatService = inject(ChatService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  readonly failed = signal(false);
  readonly busy = signal<number | undefined>(undefined);

  ngOnInit() {
    void this.load();
  }

  async load() {
    this.failed.set(false);
    this.failed.set(!(await this.chatService.loadBlocked()));
  }

  async unblock(person: IUser) {
    this.busy.set(person.Id);
    const error = await this.chatService.setBlocked(person.Id!, false);
    this.busy.set(undefined);
    if (error) {
      this.toast.error(error);
      return;
    }
    this.toast.show(`You unblocked @${person.username}.`);
    // The row and its button are gone: keep the keyboard here.
    afterNextRender(() => this.heading().nativeElement.focus(), { injector: this.injector });
  }
}
