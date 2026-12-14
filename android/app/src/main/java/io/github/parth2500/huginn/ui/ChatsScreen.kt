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
    store: ChatStore, engine: SyncEngine, auth: AuthClient, session: Session,
    filter: MutableState<ChatFilter>, archived: MutableState<Boolean>, query: MutableState<String>,
    actions: CoroutineScope, onNewGroup: () -> Unit, onSettings: () -> Unit, onNewChat: () -> Unit, onWrite: (User) -> Unit, onOpen: (Long) -> Unit,
) {
    val all by remember(store) { store.chats() }.collectAsState(null)
    val status by engine.status.collectAsState()
    val online by engine.online.collectAsState()
    val colors = MaterialTheme.colorScheme
    val meId = session.userId
    val term = query.value.trim()
    val inArchive = archived.value
    val snackbar = remember { SnackbarHostState() }
    val ui = rememberCoroutineScope()
    // Null when not selecting; empty right after "Select chats".
    var picked by remember { mutableStateOf<Set<Long>?>(null) }
    val selecting = picked != null && term.isEmpty()
    // The one row left open on its Pin and Mute buttons.
    var swiped by remember { mutableStateOf<Long?>(null) }
    var confirming by remember { mutableStateOf<Pair<List<Chat>, ChatChange>?>(null) }

    val main = remember(all) { visibleChats(all.orEmpty()) }
    val away = remember(all) { visibleChats(all.orEmpty(), archived = true) }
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

    BackHandler(selecting || term.isNotEmpty() || inArchive) {
        when {
            selecting -> picked = null
            query.value.isNotEmpty() -> query.value = ""
            else -> archived.value = false
        }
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
                    onSelect = if (term.isEmpty() && shown.isNotEmpty()) { { picked = emptySet() } } else null,
                    // In the menu, not the list: an archived chat should be out of sight.
                    archivedLabel = if (inArchive || term.isNotEmpty() || away.isEmpty()) null else {
                        val unread = away.count(::isUnread)
                        if (unread > 0) "Archived · $unread unread" else "Archived (${away.size})"
                    },
                    onArchived = { archived.value = true },
                    onNewGroup = onNewGroup, onSettings = onSettings,
                    onReadAll = if ((main + away).any(::isUnread)) {
                        { actions.launch { engine.markAllRead()?.let(::tell) } }
                    } else null,
                )
            }
            StatusStrip(status)
            if (!inArchive) {
                SearchField(query)
                if (term.isEmpty() && all?.isNotEmpty() == true) FilterPills(filter)
            }
            val list = all
            when {
                list == null || (list.isEmpty() && term.isEmpty() && status == Status.CONNECTING) ->
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Orb(OrbState.Searching, size = 64.dp, color = colors.primary, label = "Loading chats")
                    }
                term.isNotEmpty() -> SearchResults(list, term, engine, auth, session, online, onWrite, onOpen)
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
                        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 88.dp)) {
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
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth(), horizontalAlignment = Alignment.End) {
            if (!inArchive && term.isEmpty() && !selecting) {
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
    onNewGroup: () -> Unit, onReadAll: (() -> Unit)?, onSettings: () -> Unit,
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
        if (!inArchive || onSelect != null) {
            Box {
                IconButton(onClick = { menu = true }) { Icon(painterResource(R.drawable.ic_more), "More options") }
                DropdownMenu(menu, onDismissRequest = { menu = false }) {
                    @Composable
                    fun item(label: String, enabled: Boolean = true, run: () -> Unit) =
                        DropdownMenuItem(text = { Text(label) }, enabled = enabled, onClick = { menu = false; run() })
                    if (!inArchive) item("New group", run = onNewGroup)
                    if (archivedLabel != null) item(archivedLabel, run = onArchived)
                    if (!inArchive) item("Mark all as read", enabled = onReadAll != null) { onReadAll?.invoke() }
                    if (onSelect != null) item("Select chats", run = onSelect)
                    if (!inArchive) item("Settings", run = onSettings)
                }
            }
        }
    }
}

@Composable
private fun SearchField(query: MutableState<String>) {
    val colors = MaterialTheme.colorScheme
    TextField(
        query.value, { query.value = it.take(50) },
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        placeholder = { Text("Search people and chats") },
        leadingIcon = { Icon(painterResource(R.drawable.ic_search), null) },
        trailingIcon = if (query.value.isEmpty()) null else {
            { IconButton(onClick = { query.value = "" }) { Icon(painterResource(R.drawable.ic_close), "Clear search") } }
        },
        singleLine = true,
        shape = RoundedCornerShape(28.dp),
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
        colors = TextFieldDefaults.colors(
            focusedContainerColor = colors.surfaceContainerHigh, unfocusedContainerColor = colors.surfaceContainerHigh,
            focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
        ),
    )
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

/** Your own chats by name, then people you could write to. */
@Composable
private fun SearchResults(
    all: List<Chat>, term: String, engine: SyncEngine, auth: AuthClient, session: Session, online: Set<Long>,
    onWrite: (User) -> Unit, onOpen: (Long) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    var found by remember { mutableStateOf<List<User>?>(emptyList()) }
    var searching by remember { mutableStateOf(true) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    // Waits for a pause in typing; a newer search cancels this one.
    LaunchedEffect(term) {
        searching = true
        problem = null
        delay(250)
        found = auth.searchUsers(session, term)
        searching = false
    }

    val chats = filterChats(visibleChats(all) + visibleChats(all, archived = true), ChatFilter.ALL, session.userId, term)
    // Someone whose chat is already listed above isn't listed twice.
    val listed = chats.filter { it.kind == "direct" }.flatMap { chat -> chat.members.map { it.id } }.toSet()
    val people = if (searching) emptyList() else found.orEmpty().filter { it.id != session.userId && it.id !in listed }

    // Room to scroll the last results up past the keyboard.
    LazyColumn(Modifier.fillMaxSize(), contentPadding = WindowInsets.ime.asPaddingValues()) {
        if (chats.isNotEmpty()) item("chats") { Section("Chats") }
        items(chats, key = { it.id }) { ChatRow(it, session, online, onClick = { onOpen(it.id) }) }
        if (people.isNotEmpty()) item("people") { Section("People") }
        items(people, key = { "user ${it.id}" }) { user ->
            ListItem(
                headlineContent = { Text(personName(user)) },
                supportingContent = if (personName(user) == user.username) null else { { Text("@${user.username}") } },
                leadingContent = { Avatar(personName(user), user.id, picture = pictureUrl(session.server, user.id, user.avatarUrl)) },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                modifier = Modifier.clickable(enabled = !busy) {
                    busy = true
                    problem = null
                    scope.launch {
                        engine.openDirect(user.id)
                            .onSuccess { chat -> if (chat != null) onOpen(chat) else onWrite(user) }
                            .onFailure { problem = "Couldn't open that chat. Check your connection." }
                        busy = false
                    }
                },
            )
        }
        item("note") {
            val note = problem ?: when {
                searching -> null
                found == null -> "Couldn't search for people. Check your connection."
                chats.isEmpty() && people.isEmpty() -> "No chats or people match “$term”."
                else -> null
            }
            if (searching) {
                Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                    Orb(OrbState.Searching, size = 40.dp, color = colors.primary, label = "Searching")
                }
            }
            note?.let { Text(it, Modifier.padding(16.dp), color = if (problem == null) colors.onSurfaceVariant else colors.error) }
        }
    }
}

@Composable
private fun Section(name: String) {
    Text(
        name, Modifier.padding(horizontal = 16.dp, vertical = 8.dp).semantics { heading() },
        style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary,
    )
}
