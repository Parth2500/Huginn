import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { Chat, ChatMessage, DraftChat, OpenChat } from 'src/app/models/chat.interface';
import { IUser } from 'src/app/models/user.interface';
import { AuthService } from 'src/app/core/auth.service';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { AvatarComponent } from '../../../shared/avatar/avatar.component';
import { LoadFailedComponent } from 'src/app/shared/load-failed/load-failed.component';
import { LogoComponent } from 'src/app/shared/logo/logo.component';
import { IconComponent } from '../../../shared/icon/icon.component';
import { DisplayNamePipe } from '../../../shared/pipes/display-name.pipe';
import { ChatListComponent } from '../../components/chat-list/chat-list.component';
import { ChatRoomComponent } from '../../components/chat-room/chat-room.component';
import { ChatSearchComponent } from '../../components/chat-search/chat-search.component';
import { CallPanelComponent } from '../../components/call-panel/call-panel.component';
import { CallsComponent } from '../../components/calls/calls.component';
import { ContactsComponent } from '../../components/contacts/contacts.component';
import { backStack } from '../../helpers/back-stack';
import { contacts } from '../../helpers/chat-display';
import { CreateRoomComponent, type NewGroup } from '../../components/create-room/create-room.component';
import { SettingsComponent, type SettingsSection } from '../../components/settings/settings.component';
import { ProfilePanelComponent } from '../../components/profile-panel/profile-panel.component';
import { NotifyBannerComponent } from '../../components/notify-banner/notify-banner.component';
import { StartChatComponent } from '../../components/start-chat/start-chat.component';
import { chatPartner, isHidden, isMuted, personName } from '../../helpers/chat-display';
import { shortcutOf } from '../../helpers/shortcuts';
import { CallsService } from '../../services/calls.service';
import { ChatService } from '../../services/chat.service';
import { NotificationsService } from '../../services/notifications.service';
import { ChatsStore } from '../../state/chats.store';

const APP_TITLE = 'Huginn';

/** What the chat pane shows: a saved chat by id, or a draft with a person. */
type Selection = { chatId: number } | { draft: IUser } | null;

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKeydown($event)' },
  imports: [
    LogoComponent,
    ChatListComponent,
    IconComponent,
    ChatSearchComponent,
    AvatarComponent,
    SettingsComponent,
    CreateRoomComponent,
    ChatRoomComponent,
    StartChatComponent,
    ProfilePanelComponent,
    DisplayNamePipe,
    NotifyBannerComponent,
    ContactsComponent,
    CallPanelComponent,
    CallsComponent,
    LoadFailedComponent,
  ],
})
export class DashboardComponent {
  private chatService = inject(ChatService);
  private calls = inject(CallsService);
  private notifications = inject(NotificationsService);
  private store = inject(ChatsStore);
  private auth = inject(AuthService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private title = inject(Title);

  // The route guard has checked the session, so someone is signed in.
  readonly user = signal<IUser>(this.auth.me()!);
  readonly chats = this.store.chats;
  readonly loaded = this.store.loaded;
  readonly connection = this.chatService.connection;
  readonly onlineIds = this.chatService.onlineIds;

  readonly creating = signal(false);
  /** The phone's "New message" screen. */
  readonly composing = signal(false);
  /** Which list the sidebar holds. */
  readonly tab = signal<'chats' | 'calls' | 'people'>('chats');
  readonly unread = this.store.totalUnread;
  readonly people = computed(() => contacts(this.chats(), this.user()));
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  /** The sidebar search has a query, so it replaces the chat list. */
  readonly searching = signal(false);
  /** Settings, in the main pane, and which section; null is the phone's list of sections. */
  readonly settingsOpen = signal(false);
  readonly settingsSection = signal<SettingsSection | null>(null);
  /** Someone's profile panel, open over the chat. */
  readonly profileUser = signal<IUser | null>(null);

  private readonly selection = signal<Selection>(null);
  /** The message to show in the chat being opened. */
  readonly target = signal<ChatMessage | null>(null);

  /**
   * The open chat. A draft turns into the real chat as soon as it exists, whether our first
   * message created it or the other person wrote first.
   */
  readonly openChat = computed<OpenChat | undefined>(() => {
    const selection = this.selection();
    if (!selection) {
      return undefined;
    }
    if ('chatId' in selection) {
      // A chat deleted here or on another device closes.
      const chat = this.store.get(selection.chatId);
      return chat && !isHidden(chat) ? chat : undefined;
    }
    const own = selection.draft.Id === this.user().Id;
    const existing = own ? this.store.selfChat() : this.store.directWith(selection.draft.Id!);
    if (existing) {
      return existing;
    }
    const draft: DraftChat = own
      ? { kind: 'self', title: null, description: null, members: [this.user()] }
      : { kind: 'direct', title: null, description: null, members: [this.user(), selection.draft] };
    return draft;
  });

  /** The chat the list highlights: the open one, unless a form covers it. */
  readonly selectedChatId = computed(() =>
    this.creating() || this.composing() ? undefined : (this.openChat() as Chat | undefined)?.id,
  );

  readonly detailOpen = computed(
    () => !!this.openChat() || this.creating() || this.composing() || this.settingsOpen(),
  );

  // By name: asking for the class would put it in the first download.
  private readonly createRoom = viewChild<CreateRoomComponent>('createRoom');
  private readonly chatList = viewChild(ChatListComponent);
  private readonly chatRoom = viewChild(ChatRoomComponent);
  private readonly chatSearch = viewChild(ChatSearchComponent);
  /** Nothing to list yet: a phone shows the start guide in the list's place. */
  readonly emptyStart = computed(
    () =>
      this.loaded() &&
      this.chats().length === 0 &&
      this.store.requestCount() === 0 &&
      !this.detailOpen() &&
      this.tab() === 'chats' &&
      !this.chatList()?.backLayers(),
  );
  private readonly phone = matchMedia('(max-width: 767px)');

  /** How many screens the phone's back button has to close before it leaves the app. */
  private readonly backDepth = computed(() => {
    const people = this.tab() !== 'chats' ? 1 : 0;
    const screen = (this.detailOpen() ? 1 : 0) + (this.settingsOpen() && this.settingsSection() ? 1 : 0);
    const group = this.creating() ? this.createRoom() : undefined;
    // The name step, and a spare for a group with picks, which asks before it closes.
    const extra = (group?.step() === 'name' ? 1 : 0) + (group?.hasPicks() ? 1 : 0);
    const panel = (this.profileUser() ? 1 : 0) + (this.chatRoom()?.backLayers() ?? 0);
    const list = people ? 0 : (this.chatList()?.backLayers() ?? 0) + (this.searching() ? 1 : 0);
    return this.phone.matches ? people + screen + extra + panel + list : 0;
  });

  constructor() {
    backStack(this.backDepth, () => this.goUp());

    const route = inject(ActivatedRoute);
    this.creating.set(!!route.snapshot.data['create']);
    if (route.snapshot.data['profile']) {
      // Linking Heimdall comes back here, with the outcome for the Account section to show.
      this.openSettings(route.snapshot.queryParamMap.has('heimdall') ? 'account' : 'profile');
    }

    const destroyRef = inject(DestroyRef);
    this.chatService.notices.pipe(takeUntilDestroyed()).subscribe(({ kind, text }) =>
      kind === 'error' ? this.toast.error(text) : this.toast.show(text),
    );
    this.chatService.unauthorized.pipe(takeUntilDestroyed()).subscribe((message) => this.auth.expire(message));
    this.auth.ended.pipe(takeUntilDestroyed()).subscribe((message) => {
      this.toast.error(message);
      void this.leave();
    });
    this.chatService.userUpdated.pipe(takeUntilDestroyed()).subscribe((updated) => {
      if (updated.Id === this.user().Id) {
        this.user.update((me) => ({ ...me, ...updated }));
      }
      const shown = this.profileUser();
      if (shown?.Id === updated.Id) {
        this.profileUser.set({ ...shown, ...updated });
      }
    });

    // A chat deleted while it was open (a request, or from another device) is closed for good, or
    // the next message in it would open it again by itself.
    let shown: number | undefined;
    effect(() => {
      const id = this.openChat()?.id;
      const chat = shown !== undefined ? this.store.get(shown) : undefined;
      const selection = untracked(this.selection);
      if (id === undefined && chat && isHidden(chat) && selection && 'chatId' in selection && selection.chatId === shown) {
        this.selection.set(null);
        this.focusFirst('.folder-back, .room-list .room', true);
      }
      shown = id;
    });

    // Unread total in the tab title.
    effect(() => {
      const total = this.store.totalUnread();
      const caller = this.calls.phase() === 'incoming' ? this.calls.live()?.peer : undefined;
      this.title.setTitle(
        caller ? `${personName(caller)} is calling` : total > 0 ? `(${total}) ${APP_TITLE}` : APP_TITLE,
      );
      // The installed app's icon badge, where there is one.
      void navigator.setAppBadge?.(total).catch(() => undefined);
    });
    destroyRef.onDestroy(() => {
      this.title.setTitle(APP_TITLE);
      void navigator.clearAppBadge?.().catch(() => undefined);
    });

    // A clicked notification: in this tab, or `?chat=` when it opened a new one.
    this.notifications.open.pipe(takeUntilDestroyed()).subscribe((chatId) => this.showChat(chatId));
    const clicked = Number(route.snapshot.queryParamMap.get('chat'));
    if (clicked) {
      this.showChat(clicked);
      void this.router.navigate([], { queryParams: {}, replaceUrl: true });
      // It may be further down the list than this device has loaded.
      const online = effect(() => {
        if (this.connection() === 'online') {
          online.destroy();
          untracked(() => void this.chatService.ensureChat(clicked));
        }
      });
    }

    void this.chatService.start(this.user());
    void this.notifications.start();
  }

  /** Close the top screen, as its own back arrow would. */
  private goUp() {
    if (this.profileUser()) {
      this.profileUser.set(null);
    } else if (this.creating()) {
      this.createRoom()?.back();
    } else if (this.composing()) {
      this.closeCompose();
    } else if (this.settingsOpen()) {
      if (this.settingsSection()) {
        this.settingsSection.set(null);
      } else {
        this.closeSettings();
      }
    } else if (this.openChat()) {
      if (!this.chatRoom()?.closeSearchLayer()) {
        this.closeChat();
      }
    } else if (this.searching()) {
      this.chatSearch()?.clear();
    } else if (this.chatList()?.backLayers()) {
      this.chatList()?.goBack();
    } else {
      this.tab.set('chats');
    }
  }

  // ---- Keyboard shortcuts (ux-design.md §1.3) ---------------------------------------------------

  onKeydown(event: KeyboardEvent) {
    const shortcut = shortcutOf(event);
    // A dialog or menu that's open keeps the keyboard.
    if (!shortcut || event.defaultPrevented || document.querySelector('dialog[open], [role=menu]')) {
      return;
    }
    event.preventDefault();
    if (shortcut === 'search') {
      this.tab.set('chats');
      afterNextRender(() => this.chatSearch()?.focus(), { injector: this.injector });
    } else if (shortcut === 'new') {
      this.openCompose();
    } else if (shortcut === 'mute') {
      void this.toggleMute();
    } else {
      this.stepChat(shortcut === 'next' ? 1 : -1);
    }
  }

  /** The chat above or below the open one in the main list; with none open, the first or last. */
  private stepChat(by: 1 | -1) {
    const chats = this.store.mainChats();
    const at = chats.findIndex((chat) => chat.id === this.selectedChatId());
    const next = at < 0 ? chats.at(by === 1 ? 0 : -1) : chats[at + by];
    if (next) {
      this.selectChat(next);
      afterNextRender(
        () => this.host.nativeElement.querySelector('.room-list [aria-current]')?.scrollIntoView({ block: 'nearest' }),
        { injector: this.injector },
      );
    }
  }

  private async toggleMute() {
    const chat = this.store.get(this.selectedChatId() ?? -1);
    if (!chat || chat.kind === 'self' || chat.me.status !== 'active') {
      return;
    }
    const mute = isMuted(chat) ? null : 'always';
    const error = await this.chatService.changeState([chat.id], { mute });
    if (error) {
      this.toast.error(error);
    } else {
      this.toast.show(mute ? 'Chat muted.' : 'Chat unmuted.');
    }
  }

  selectChat(chat: Chat) {
    this.target.set(null);
    this.closePanels();
    this.selection.set({ chatId: chat.id });
  }

  /** A group from search, which may be further down the list than this device has loaded. */
  async openGroup(chatId: number) {
    if (await this.chatService.ensureChat(chatId)) {
      this.showChat(chatId);
    }
  }

  targetIn(chat: OpenChat): number | null {
    const target = this.target();
    return target && target.chatId === chat.id ? target.id : null;
  }

  /** A saved message, in its chat. */
  async openMessage(message: ChatMessage) {
    if (await this.chatService.ensureChat(message.chatId)) {
      this.target.set(message);
      this.showChat(message.chatId);
    }
  }

  private showChat(chatId: number) {
    if (chatId) {
      this.closePanels();
      this.selection.set({ chatId });
    }
  }

  closeChat() {
    this.selection.set(null);
  }

  showTab(tab: 'chats' | 'calls' | 'people') {
    this.closePanels();
    if (this.phone.matches) {
      // There the tab bar only shows over a list or your profile, so nothing should stay open behind it.
      this.selection.set(null);
    }
    this.chatSearch()?.clear();
    this.tab.set(tab);
    if (this.router.url.includes('profile')) {
      void this.router.navigate(['/private/dashboard']);
    }
  }

  openCompose() {
    this.closePanels();
    this.composing.set(true);
    this.focusFirst('.compose-head button');
  }

  closeCompose() {
    this.composing.set(false);
    this.focusFirst('.fab');
  }

  cancelCreate() {
    this.closeCreate();
    this.focusFirst('.fab, .new-room, .tabs [aria-current]');
  }

  /** Focus the first of these that is on screen, once the screen has changed. */
  private focusFirst(selector: string, onlyIfLost = false) {
    afterNextRender(
      () =>
        (!onlyIfLost || document.activeElement === document.body) &&
        [...this.host.nativeElement.querySelectorAll<HTMLElement>(selector)]
          .find((el) => el.getClientRects().length > 0)
          ?.focus(),
      { injector: this.injector },
    );
  }

  openCreate() {
    this.composing.set(false);
    this.creating.set(true);
    this.settingsOpen.set(false);
    this.profileUser.set(null);
  }

  openSettings(section: SettingsSection | null = null) {
    this.composing.set(false);
    this.settingsSection.set(section);
    this.settingsOpen.set(true);
    this.creating.set(false);
    this.profileUser.set(null);
  }

  closeSettings() {
    this.settingsOpen.set(false);
    if (this.router.url.includes('profile')) {
      void this.router.navigate(['/private/dashboard']);
    }
  }

  openProfile(person: IUser) {
    if (person.Id === this.user().Id) {
      this.openSettings('profile');
      return;
    }
    this.profileUser.set(person);
  }

  /** "Message" from someone's profile panel. */
  messageFromProfile(person: IUser) {
    this.profileUser.set(null);
    void this.openPerson(person);
  }

  /** Whether the open chat is the direct chat with this person. */
  isChatWith(person: IUser | null): boolean {
    return !!person && chatPartner(this.openChat(), this.user())?.Id === person.Id;
  }

  onProfileSaved(me: IUser) {
    this.user.update((u) => ({ ...u, ...me }));
  }

  closeCreate() {
    this.creating.set(false);
    if (this.router.url.includes('create-room')) {
      void this.router.navigate(['/private/dashboard']);
    }
  }

  async onCreated(group: NewGroup) {
    const chat = await this.chatService.createGroup(group);
    if (chat) {
      this.toast.success(`Group “${chat.title}” created.`);
      this.closeCreate();
      this.selectChat(chat);
    }
  }

  /** Open a chat with a person: their existing direct chat, or a draft until the first message. */
  async openPerson(person: IUser) {
    if (person.Id === undefined) {
      return;
    }
    this.closePanels();
    if (person.Id === this.user().Id) {
      // Notes to self: the chat, or a draft until the first note.
      const own = this.store.selfChat();
      this.selection.set(own ? { chatId: own.id } : { draft: this.user() });
      return;
    }
    const found = await this.chatService.findDirect(person.Id);
    if (!found) {
      return;
    }
    // A deleted chat (or request) stays out of sight until someone writes: start from a draft.
    this.selection.set(found.chat && !isHidden(found.chat) ? { chatId: found.chat.id } : { draft: found.partner });
  }

  async logout() {
    this.calls.leave();
    const { provider, redirectTo } = await this.auth.logout();
    await this.notifications.stop().catch(() => undefined);
    if (redirectTo) {
      // Heimdall ends its own session, then sends the browser back to the sign-in page.
      await this.chatService.signOut();
      window.location.assign(redirectTo);
      return;
    }
    await this.leave(provider === 'heimdall' ? { signedOut: 'heimdall-kept' } : {});
  }

  /** Signed out here or elsewhere, or deleted: this account's data leaves the device. */
  async leave(queryParams: Record<string, string> = {}) {
    this.calls.leave();
    await this.notifications.stop().catch(() => undefined);
    await this.chatService.signOut();
    void this.router.navigate(['/public/login'], { queryParams });
  }

  private closePanels() {
    this.composing.set(false);
    this.creating.set(false);
    this.settingsOpen.set(false);
    this.profileUser.set(null);
  }
}
