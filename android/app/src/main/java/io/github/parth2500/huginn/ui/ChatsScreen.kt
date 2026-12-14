package io.github.parth2500.huginn.ui

import androidx.compose.material3.IconButton
import com.yogesharc.thinkingorbs.Orb
import com.yogesharc.thinkingorbs.OrbState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.Status
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.Tick
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.isMuted
import io.github.parth2500.huginn.core.listTime
import io.github.parth2500.huginn.core.previewText
import io.github.parth2500.huginn.core.tick
import io.github.parth2500.huginn.core.visibleChats
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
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
import kotlinx.coroutines.launch

@Composable
fun ChatsScreen(
    store: ChatStore, engine: SyncEngine, auth: AuthClient, session: Session,
    filter: MutableState<ChatFilter>, archived: MutableState<Boolean>, query: MutableState<String>,
    onNewChat: () -> Unit, onWrite: (User) -> Unit, onOpen: (Long) -> Unit,
) {
    val all by remember(store) { store.chats() }.collectAsState(null)
    val status by engine.status.collectAsState()
    val online by engine.online.collectAsState()
    val colors = MaterialTheme.colorScheme
    val meId = session.userId
    val term = query.value.trim()
    val inArchive = archived.value

    BackHandler(term.isNotEmpty() || inArchive) {
        if (query.value.isNotEmpty()) query.value = "" else archived.value = false
    }

    Scaffold(
        containerColor = Color.Transparent, contentColor = colors.onBackground, contentWindowInsets = WindowInsets(0),
        floatingActionButton = {
            if (!inArchive && term.isEmpty()) {
                FloatingActionButton(onClick = onNewChat, containerColor = IndigoBadge, contentColor = Color.White) {
                    Icon(painterResource(R.drawable.ic_new_chat), "New chat")
                }
            }
        },
    ) { inside ->
        Column(Modifier.fillMaxSize().padding(inside)) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(start = if (inArchive) 4.dp else 16.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (inArchive) {
                    IconButton(onClick = { archived.value = false }) { Icon(painterResource(R.drawable.ic_back), "Back to chats") }
                }
                Text(
                    if (inArchive) "Archived" else "Huginn", Modifier.weight(1f).semantics { heading() },
                    style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold,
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
                    val main = visibleChats(list)
                    val away = visibleChats(list, archived = true)
                    val shown = if (inArchive) away else filterChats(main, filter.value, meId)
                    val empty = when {
                        inArchive -> if (away.isEmpty()) "No archived chats" to "Archive a chat to keep your list tidy without leaving it." else null
                        list.isEmpty() ->
                            if (status == Status.ONLINE) "No chats yet" to "Tap the button below to start one."
                            else "No chats on this phone yet." to ""
                        shown.isNotEmpty() -> null
                        filter.value == ChatFilter.UNREAD -> "No unread chats" to "You're all caught up."
                        filter.value == ChatFilter.GROUPS -> "No groups yet" to "Use New group on the web to start one with two or more people."
                        else -> null
                    }
                    // Keyed, so each folder and filter starts at its top.
                    key(inArchive, filter.value) {
                        // Room for the floating button under the last row.
                        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 88.dp)) {
                            if (!inArchive && filter.value == ChatFilter.ALL && away.isNotEmpty()) {
                                item("archived") { ArchivedRow(away.size, away.count(::isUnread)) { archived.value = true } }
                            }
                            if (inArchive) {
                                item("note") {
                                    Text(
                                        "Archived chats stay here when new messages arrive.", Modifier.padding(16.dp),
                                        style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant,
                                    )
                                }
                            }
                            items(shown, key = { it.id }) {
                                Box(Modifier.animateItem()) { ChatRow(it, session, online) { onOpen(it.id) } }
                            }
                            if (empty != null) item("empty") { EmptyNote(empty.first, empty.second) }
                        }
                    }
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
private fun ArchivedRow(count: Int, unread: Int, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().clickable(onClickLabel = "Open archived chats", onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(50.dp), contentAlignment = Alignment.Center) {
            Icon(painterResource(R.drawable.ic_archive), null, tint = colors.onSurfaceVariant)
        }
        Text(
            "Archived", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold,
        )
        Text(
            if (unread > 0) "$unread unread" else "$count ${if (count == 1) "chat" else "chats"}",
            style = MaterialTheme.typography.labelLarge, color = colors.onSurfaceVariant,
        )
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

    LazyColumn(Modifier.fillMaxSize()) {
        if (chats.isNotEmpty()) item("chats") { Section("Chats") }
        items(chats, key = { it.id }) { ChatRow(it, session, online) { onOpen(it.id) } }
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

@Composable
private fun ChatRow(chat: Chat, session: Session, online: Set<Long>, onClick: () -> Unit) {
    val meId = session.userId
    val colors = MaterialTheme.colorScheme
    val title = chatTitle(chat, meId)
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (chat.kind == "self") {
            NotesAvatar()
        } else {
            val partner = chat.members.find { it.id != meId }?.takeIf { chat.kind == "direct" }
            Box {
                Avatar(
                    title, partner?.id ?: chat.id,
                    picture = partner?.let { pictureUrl(session.server, it.id, it.avatarUrl) },
                )
                if (partner != null && partner.id in online) {
                    Box(
                        Modifier.align(Alignment.BottomEnd).size(14.dp).background(colors.background, CircleShape)
                            .padding(2.dp).background(OnlineGreen, CircleShape)
                            .semantics { contentDescription = "Online" },
                    )
                }
            }
        }
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(listTime(chat.lastActivityAt), style = MaterialTheme.typography.labelLarge, color = colors.onSurfaceVariant)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val last = chat.lastMessage
                if (chat.kind == "direct" && last?.sender?.id == meId && !last.deleted) {
                    val state = tick(last.id, chat.receipts)
                    Icon(
                        painterResource(if (state == Tick.SENT) R.drawable.ic_tick else R.drawable.ic_ticks),
                        state.name.lowercase().replaceFirstChar { it.uppercase() },
                        Modifier.size(18.dp),
                        tint = if (state == Tick.READ) readTick() else colors.onSurfaceVariant,
                    )
                }
                Text(
                    previewText(chat, meId), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium,
                    color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (chat.me.pinnedAt != null) {
                    Icon(painterResource(R.drawable.ic_pin), "Pinned", Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                }
                if (isMuted(chat)) {
                    Icon(painterResource(R.drawable.ic_muted), "Muted", Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                }
                if (chat.unreadCount > 0 || chat.me.markedUnread) {
                    val count = if (chat.unreadCount > 0) "${chat.unreadCount}" else ""
                    Text(
                        count,
                        Modifier.background(IndigoBadge, CircleShape).defaultMinSize(minWidth = 24.dp, minHeight = 24.dp)
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                            .semantics { contentDescription = if (count.isEmpty()) "Marked unread" else "$count unread" },
                        color = Color.White,
                        style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}
