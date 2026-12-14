import { Component, ElementRef, Injector, afterNextRender, afterRenderEffect, inject, input, output, signal, viewChild, ChangeDetectionStrategy } from '@angular/core';
import { FormArray, FormControl, FormGroup, Validators, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { IUser } from 'src/app/models/user.interface';
import { ConfirmDialogComponent } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { AvatarComponent } from '../../../shared/avatar/avatar.component';
import { IconComponent } from '../../../shared/icon/icon.component';
import { DisplayNamePipe } from '../../../shared/pipes/display-name.pipe';

import { SelectUsersComponent } from '../select-users/select-users.component';

/** What the form produces; the dashboard sends it as `group.create`. */
export interface NewGroup {
  title: string;
  description?: string;
  memberIds: number[];
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
    selector: 'app-create-room',
    templateUrl: './create-room.component.html',
    styleUrls: ['./create-room.component.scss'],
    imports: [
    IconComponent,
    FormsModule,
    ReactiveFormsModule,
    SelectUsersComponent,
    ConfirmDialogComponent,
    AvatarComponent,
    DisplayNamePipe
],
})
export class CreateRoomComponent {
  readonly me = input<IUser>({});
  readonly onlineIds = input<Set<number> | null>(null);
  /** People to tick off without searching. */
  readonly contacts = input<IUser[]>([]);
  private readonly picker = viewChild('picker', { read: ElementRef });
  private readonly backButton = viewChild<ElementRef<HTMLButtonElement>>('backButton');
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');
  readonly created = output<NewGroup>();
  readonly cancel = output<void>();

  form: FormGroup = new FormGroup({
    name: new FormControl<string | null>(null, [Validators.required, Validators.maxLength(60)]),
    description: new FormControl<string | null>(null, [Validators.maxLength(140)]),
    // Groups are for three or more; one other person is a direct chat.
    users: new FormArray<FormControl<IUser>>([], [Validators.required, Validators.minLength(2)]),
  });

  private readonly injector = inject(Injector);
  /** Pick people, then name the group. */
  readonly step = signal<'people' | 'name'>('people');
  readonly confirmingDiscard = signal(false);
  /** Someone is picked, so leaving has to ask. */
  readonly hasPicks = signal(false);
  peopleSubmitted = false;
  submitted = false;
  /** True while the picker is looking up or offering a person, so the empty-people error waits. */
  peoplePending = false;

  constructor() {
    // Each step starts in its first field.
    afterRenderEffect(() => {
      // On a touch screen, focusing the search would cover the contacts with the keyboard.
      const search = matchMedia('(pointer: coarse)').matches
        ? this.backButton()?.nativeElement
        : this.picker()?.nativeElement.querySelector('input');
      (this.nameInput()?.nativeElement ?? search)?.focus();
    });
  }

  picked(user: IUser): boolean {
    return this.users.value.some((u: IUser) => u.Id === user.Id);
  }

  toggle(user: IUser) {
    if (this.picked(user)) {
      this.removeUser(user);
    } else {
      this.addUser(user);
    }
  }

  keepGroup() {
    this.confirmingDiscard.set(false);
    // Everything outside a modal dialog is inert, so focus moves once the dialog has gone.
    afterNextRender(() => this.backButton()?.nativeElement.focus(), { injector: this.injector });
  }

  next() {
    this.peopleSubmitted = true;
    if (this.users.valid) {
      this.step.set('name');
    }
  }

  /** The back arrow: one step back, then out, asking first if people were picked. */
  back() {
    if (this.step() === 'name') {
      this.step.set('people');
    } else {
      this.leave();
    }
  }

  // shortcut: leaving through the desktop sidebar discards without asking; needs a route guard.
  leave() {
    if (this.users.length > 0) {
      this.confirmingDiscard.set(true);
    } else {
      this.cancel.emit();
    }
  }

  create() {
    // Enter in the people search submits the form too: that only moves on.
    if (this.step() === 'people') {
      this.next();
      return;
    }
    this.submitted = true;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.created.emit({
      title: this.name.value.trim(),
      description: this.description.value?.trim() || undefined,
      memberIds: this.users.value.map((u: IUser) => u.Id!),
    });
  }

  addUser(user: IUser) {
    if (this.users.value.some((u: IUser) => u.Id === user.Id)) {
      return;
    }
    this.users.push(
      new FormControl<IUser>({ Id: user.Id, username: user.username }, { nonNullable: true })
    );
    this.hasPicks.set(true);
  }

  removeUser(user: IUser) {
    const index = this.users.value.findIndex((u: IUser) => u.Id === user.Id);
    if (index > -1) {
      this.users.removeAt(index);
      this.hasPicks.set(this.users.length > 0);
    }
  }

  showError(control: FormControl | FormArray): boolean {
    // The people list has no blur of its own, so it only complains after Next.
    const engaged = control instanceof FormArray ? this.peopleSubmitted : control.touched || this.submitted;
    return control.invalid && engaged;
  }

  get name(): FormControl {
    return this.form.get('name') as FormControl;
  }

  get description(): FormControl {
    return this.form.get('description') as FormControl;
  }

  get users(): FormArray {
    return this.form.get('users') as FormArray;
  }
}
