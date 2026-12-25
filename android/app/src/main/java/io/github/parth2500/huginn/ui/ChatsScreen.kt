package io.github.parth2500.huginn.ui

import androidx.compose.material3.IconButton
import com.yogesharc.thinkingorbs.Orb
import com.yogesharc.thinkingorbs.OrbState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.Status
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.visibleChats
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.ime
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.ChatFilter
import io.github.parth2500.huginn.core.User
import io.github.parth2500.huginn.core.filterChats
import io.github.parth2500.huginn.core.isUnread
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.requestChats
import kotlinx.coroutines.delay
import androidx.compose.ui.semantics.CustomAccessibilityAction
import io.github.parth2500.huginn.core.isMuted
import io.github.parth2500.huginn.core.pinBlocked
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import io.github.parth2500.huginn.core.ChatChange
import io.github.parth2500.huginn.core.undoOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

@Composable
fun ChatsScreen(
    store: ChatStore, engine: SyncEngine, session: Session,
    filter: MutableState<ChatFilter>, archived: MutableState<Boolean>,
    actions: CoroutineScope, onSearch: () -> Unit, onNewGroup: () -> Unit, onSettings: () -> Unit, onNewChat: () -> Unit, onRequests: () -> Unit, onOpen: (Long) -> Unit,
) {
    val all by remember(store) { store.chats() }.collectAsState(null)
    val status by engine.status.collectAsState()
    val online by engine.online.collectAsState()
    val colors = MaterialTheme.colorScheme
    val meId = session.userId
    val inArchive = archived.value
    val snackbar = remember { SnackbarHostState() }
    val ui = rememberCoroutineScope()
    // Null when not selecting; empty right after "Select chats".
    var picked by remember { mutableStateOf<Set<Long>?>(null) }
    val selecting = picked != null
    // The one row left open on its Pin and Mute buttons.
    var swiped by remember { mutableStateOf<Long?>(null) }
    var confirming by remember { mutableStateOf<Pair<List<Chat>, ChatChange>?>(null) }

    val main = remember(all) { visibleChats(all.orEmpty()) }
    val away = remember(all) { visibleChats(all.orEmpty(), archived = true) }
    val waiting = remember(all) { requestChats(all.orEmpty()).size }
    val shown = if (inArchive) away else filterChats(main, filter.value, meId)
    // Read back from what's on screen, so a chat that has gone is no longer selected.
    val chosen = shown.filter { picked?.contains(it.id) == true }
    fun toggle(id: Long) {
        val now = picked.orEmpty()
        picked = (if (id in now) now - id else now + id).ifEmpty { null }
    }

    fun tell(text: String) {
        ui.launch { snackbar.showSnackbar(text) }
    }

    // Sent on the outer scope: opening a chat takes this screen away, and mustn't cancel it.
    fun change(targets: List<Chat>, change: ChatChange, done: String? = null) {
        picked = null
        val back = targets.groupBy({ undoOf(change, it) }, { it.id })
        actions.launch {
            val error = engine.changeState(targets.map { it.id }, change)
            ui.launch {
                if (error != null) {
                    snackbar.showSnackbar(error)
                } else if (done != null) {
                    val undoable = null !in back.keys
                    val pressed = snackbar.showSnackbar(
                        done, if (undoable) "Undo" else null,
                        duration = if (undoable) SnackbarDuration.Long else SnackbarDuration.Short,
                    )
                    if (pressed == SnackbarResult.ActionPerformed) {
                        actions.launch {
                            back.forEach { (inverse, ids) ->
                                inverse?.let { engine.changeState(ids, it) }?.let(::tell)
                            }
                        }
                    }
                }
            }
        }
    }

    /** What swiping a row does, as on the web: left archives, right offers Pin and Mute. */
    fun swipesFor(chat: Chat): Pair<Swipe, List<Swipe>> {
        val archive = if (inArchive) {
            Swipe("Unarchive", R.drawable.ic_unarchive) { change(listOf(chat), ChatChange.Archive(false), "Chat moved back to your chats.") }
        } else {
            Swipe("Archive", R.drawable.ic_archive) { change(listOf(chat), ChatChange.Archive(true), "Chat archived.") }
        }
        val pinned = chat.me.pinnedAt != null
        val pin = Swipe(if (pinned) "Unpin" else "Pin", if (pinned) R.drawable.ic_pin_off else R.drawable.ic_pin) {
            if (!pinned && pinBlocked(all.orEmpty(), listOf(chat))) {
                tell("You can pin up to 5 chats.")
            } else {
                change(listOf(chat), ChatChange.Pin(!pinned), if (pinned) "Chat unpinned." else "Chat pinned.")
            }
        }
        val muted = isMuted(chat)
        val mute = Swipe(if (muted) "Unmute" else "Mute", if (muted) R.drawable.ic_bell else R.drawable.ic_muted) {
            change(listOf(chat), ChatChange.Mute(if (muted) null else "always"), if (muted) "Chat unmuted." else "Chat muted.")
        }
        return archive to listOf(pin, mute)
    }

    BackHandler(selecting || inArchive) {
        if (selecting) picked = null else archived.value = false
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            if (selecting) {
                SelectionBar(
                    chosen, all.orEmpty(), shown, inArchive, canMove = !inArchive && filter.value == ChatFilter.ALL,
                    onClose = { picked = null },
                    onSelectAll = { picked = shown.map { it.id }.toSet() },
                    onChange = ::change,
                    onConfirm = { targets, what -> confirming = targets to what },
                    onMove = { order ->
                        picked = null
                        actions.launch { engine.orderPins(order)?.let(::tell) }
                    },
                    onRefused = ::tell,
                )
            } else {
                ListHeader(
                    inArchive, onBack = { archived.value = false },
                    onSelect = if (shown.isNotEmpty()) { { picked = emptySet() } } else null,
                    // In the menu, not the list: an archived chat should be out of sight.
                    archivedLabel = if (inArchive || away.isEmpty() || Look.folderTabs) null else {
                        val unread = away.count(::isUnread)
                        if (unread > 0) "Archived · $unread unread" else "Archived (${away.size})"
                    },
                    onArchived = { archived.value = true },
                    requestsLabel = if (inArchive || waiting == 0 || Look.folderTabs) null else "Message requests ($waiting)",
                    onRequests = onRequests,
                    onNewGroup = onNewGroup, onSettings = onSettings,
                    onSearch = if (Look.searchIcon && !inArchive) onSearch else null,
                    onReadAll = if ((main + away).any(::isUnread)) {
                        { actions.launch { engine.markAllRead()?.let(::tell) } }
                    } else null,
                )
            }
            StatusStrip(status)
            if (!inArchive) {
                if (!Look.searchIcon) SearchPill(onSearch)
                if (all?.isNotEmpty() == true) FilterPills(filter)
                if (Look.folderTabs && all?.isNotEmpty() == true) {
                    FolderTabs(waiting, away.size, away.count(::isUnread), onRequests = onRequests, onArchived = { archived.value = true })
                }
            }
            val list = all
            when {
                list == null || (list.isEmpty() && status == Status.CONNECTING) ->
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Orb(OrbState.Searching, size = 64.dp, color = colors.primary, label = "Loading chats")
                    }
                else -> {
                    val empty = when {
                        inArchive -> if (away.isEmpty()) "No archived chats" to "Archive a chat to keep your list tidy without leaving it." else null
                        list.isEmpty() ->
                            if (status == Status.ONLINE) "No chats yet" to "Tap the button below to start one."
                            else "No chats on this phone yet." to ""
                        shown.isNotEmpty() -> null
                        filter.value == ChatFilter.UNREAD -> "No unread chats" to "You're all caught up."
                        filter.value == ChatFilter.GROUPS -> "No groups yet" to "Use New group in the ⋮ menu to start one with two or more people."
                        else -> "All your chats are archived" to "Open Archived from the ⋮ menu."
                    }
                    // Keyed, so each folder and filter starts at its top.
                    key(inArchive, filter.value) {
                        // Room for the floating button under the last row.
                        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 88.dp + LocalTabBarInset.current)) {
                            if (inArchive) {
                                item("note") {
                                    Text(
                                        "Archived chats stay here when new messages arrive.", Modifier.padding(16.dp),
                                        style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant,
                                    )
                                }
                            }
                            items(shown, key = { it.id }) {
                                val (archive, buttons) = swipesFor(it)
                                WatchPresence(engine, if (it.kind == "direct") otherIds(it, meId) else emptyList())
                                Box(Modifier.animateItem()) {
                                    SwipeRow(
                                        enabled = !selecting, open = swiped == it.id,
                                        onOpen = { open -> if (open) swiped = it.id else if (swiped == it.id) swiped = null },
                                        archive = archive, buttons = buttons,
                                    ) {
                                        ChatRow(
                                            it, session, online, picked = if (selecting) it.id in picked.orEmpty() else null,
                                            onPick = {
                                                swiped = null
                                                toggle(it.id)
                                            },
                                            swipes = (listOf(archive) + buttons).map { swipe ->
                                                CustomAccessibilityAction(swipe.label) { swipe.run(); true }
                                            },
                                            onClick = {
                                                when {
                                                    selecting -> toggle(it.id)
                                                    swiped != null -> swiped = null // a tap closes a swiped-open row
                                                    else -> onOpen(it.id)
                                                }
                                            },
                                        )
                                    }
                                }
                            }
                            if (empty != null) item("empty") { EmptyNote(empty.first, empty.second) }
                        }
                    }
                }
            }
        }
        // The message sits just above the tab bar, and the button rides up out of its way.
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(bottom = LocalTabBarInset.current), horizontalAlignment = Alignment.End) {
            if (!inArchive && !selecting) {
                FloatingActionButton(
                    onClick = onNewChat, modifier = Modifier.padding(16.dp),
                    containerColor = IndigoBadge, contentColor = Color.White,
                ) {
                    Icon(painterResource(R.drawable.ic_new_chat), "New chat")
                }
            }
            SnackbarHost(snackbar)
        }
    }
    confirming?.let { (targets, what) ->
        ConfirmChange(targets, what, meId, onDismiss = { confirming = null }) {
            confirming = null
            val count = targets.size
            change(
                targets, what,
                when {
                    what == ChatChange.Clear -> "Chat cleared."
                    count == 1 -> "Chat deleted."
                    else -> "$count chats deleted."
                },
            )
        }
    }
}

@Composable
private fun ListHeader(
    inArchive: Boolean, onBack: () -> Unit, onSelect: (() -> Unit)?, archivedLabel: String?, onArchived: () -> Unit,
    requestsLabel: String?, onRequests: () -> Unit,
    onNewGroup: () -> Unit, onReadAll: (() -> Unit)?, onSettings: () -> Unit, onSearch: (() -> Unit)?,
) {
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(start = if (inArchive) 4.dp else 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (inArchive) {
            IconButton(onClick = onBack) { Icon(painterResource(R.drawable.ic_back), "Back to chats") }
        }
        Text(
            if (inArchive) "Archived" else "Huginn", Modifier.weight(1f).semantics { heading() },
            style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold,
        )
        if (onSearch != null) {
            IconButton(onClick = onSearch) { Icon(painterResource(R.drawable.ic_search), "Search") }
        }
        if (!inArchive || onSelect != null) {
            Box {
                IconButton(onClick = { menu = true }) { Icon(painterResource(R.drawable.ic_more), "More options") }
                if (menu) Tray({ menu = false }) {
                    @Composable
                    fun item(label: String, icon: Int, enabled: Boolean = true, run: () -> Unit) =
                        Entry(label, icon, enabled = enabled, inset = 24.dp) { menu = false; run() }
                    if (!inArchive) item("New group", R.drawable.ic_contacts, run = onNewGroup)
                    if (requestsLabel != null) item(requestsLabel, R.drawable.ic_inbox, run = onRequests)
                    if (archivedLabel != null) item(archivedLabel, R.drawable.ic_archive, run = onArchived)
                    if (!inArchive) item("Mark all as read", R.drawable.ic_ticks, enabled = onReadAll != null) { onReadAll?.invoke() }
                    if (onSelect != null) item("Select chats", R.drawable.ic_check, run = onSelect)
                    if (!inArchive) item("Settings", R.drawable.ic_gear, run = onSettings)
                }
            }
        }
    }
}

/** docs/mockups/pages/Main.html: the two folders as buttons under the filters. */
@Composable
private fun FolderTabs(requests: Int, archived: Int, unread: Int, onRequests: () -> Unit, onArchived: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    @Composable
    fun Tab(label: String, icon: Int, count: String?, hot: Boolean, modifier: Modifier, onClick: () -> Unit) {
        Row(
            modifier.heightIn(min = 40.dp).clip(RoundedCornerShape(12.dp)).background(colors.surfaceContainerHigh)
                .clickable(role = Role.Button, onClick = onClick).padding(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(painterResource(icon), null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
            Text(label, Modifier.weight(1f), fontWeight = FontWeight.SemiBold, maxLines = 1)
            count?.let { Text(it, color = if (hot) colors.primary else colors.onSurfaceVariant, style = MaterialTheme.typography.labelLarge) }
        }
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Tab("Requests", R.drawable.ic_inbox, requests.takeIf { it > 0 }?.toString(), requests > 0, Modifier.weight(1f), onRequests)
        Tab(
            "Archived", R.drawable.ic_archive,
            if (unread > 0) "$unread ●" else archived.takeIf { it > 0 }?.toString(), unread > 0, Modifier.weight(1f), onArchived,
        )
    }
}

/** Looks like the search field; tapping it opens the Search page. */
@Composable
private fun SearchPill(onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).clip(RoundedCornerShape(28.dp))
            .background(colors.surfaceContainerHigh).clickable(role = Role.Button, onClickLabel = "Search", onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(R.drawable.ic_search), null, tint = colors.onSurfaceVariant)
        Text("Search people and chats", color = colors.onSurfaceVariant)
    }
}

@Composable
private fun FilterPills(filter: MutableState<ChatFilter>) {
    Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ChatFilter.entries.forEach {
            FilterChip(
                selected = filter.value == it, onClick = { filter.value = it },
                label = { Text(it.label) }, shape = CircleShape,
            )
        }
    }
}

@Composable
private fun EmptyNote(title: String, body: String) {
    Column(Modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        if (body.isNotEmpty()) {
            Text(body, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
    }
}
