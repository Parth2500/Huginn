package io.github.parth2500.huginn.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.yogesharc.thinkingorbs.Orb
import com.yogesharc.thinkingorbs.OrbState
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.handle
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.User
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.groupFallbackUrl
import io.github.parth2500.huginn.core.groupPictureUrl
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.visibleChats
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** How many of each kind show before "Show all". */
private const val FEW = 3

/** docs/mockups/pages/Search.html: a page of its own, opened from the search field on Chats. */
@Composable
fun SearchScreen(
    store: ChatStore, engine: SyncEngine, auth: AuthClient, session: Session,
    query: MutableState<String>, onWrite: (User) -> Unit, onOpen: (Long) -> Unit, onBack: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val all by remember(store) { store.chats() }.collectAsState(emptyList())
    val online by engine.online.collectAsState()
    val term = query.value.trim()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    BackHandler(onBack = onBack)

    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(Modifier.padding(end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(painterResource(R.drawable.ic_back), "Back") }
            TextField(
                query.value, { query.value = it.take(50) },
                Modifier.weight(1f).focusRequester(focus),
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
        if (term.isNotEmpty()) Results(all, term, engine, auth, session, online, onWrite, onOpen)
    }
}

/** Your own people and groups by name, then people you haven't written to. */
@Composable
private fun Results(
    all: List<Chat>, term: String, engine: SyncEngine, auth: AuthClient, session: Session, online: Set<Long>,
    onWrite: (User) -> Unit, onOpen: (Long) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val meId = session.userId
    val scope = rememberCoroutineScope()
    var found by remember { mutableStateOf<List<User>?>(emptyList()) }
    var searching by remember { mutableStateOf(true) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    // The sections opened with "Show all".
    var open by rememberSaveable { mutableStateOf(emptySet<String>()) }

    // Waits for a pause in typing; a newer search cancels this one.
    LaunchedEffect(term) {
        searching = true
        problem = null
        open = emptySet()
        delay(250)
        found = auth.searchUsers(session, term)
        searching = false
    }

    val mine = remember(all) { visibleChats(all) + visibleChats(all, archived = true) }
    fun partner(chat: Chat) = chat.members.find { it.id != meId }.takeIf { chat.kind == "direct" }
    val contacts = mine.filter {
        it.kind != "group" && (chatTitle(it, meId).contains(term, true) || handle(partner(it)).orEmpty().contains(term, true))
    }
    val groups = mine.filter { it.kind == "group" && chatTitle(it, meId).contains(term, true) }
    // Someone whose chat is already listed above isn't listed twice.
    val listed = mine.filter { it.kind == "direct" }.flatMap { chat -> chat.members.map { it.id } }.toSet()
    val people = if (searching) emptyList() else found.orEmpty().filter { it.id != meId && it.id !in listed }
    fun <T> few(name: String, all: List<T>) = if (name in open) all else all.take(FEW)
    fun LazyListScope.more(name: String, total: Int) {
        if (name !in open && total > FEW) item("more $name") {
            Text(
                "Show all $total",
                Modifier.fillMaxWidth().clickable { open = open + name }.padding(horizontal = 18.dp, vertical = 12.dp),
                color = colors.primary, fontWeight = FontWeight.Bold,
            )
        }
    }

    // Room to scroll the last results up past the keyboard.
    LazyColumn(Modifier.fillMaxSize(), contentPadding = WindowInsets.ime.asPaddingValues()) {
        if (contacts.isNotEmpty()) item("contacts") { Section("Contacts") }
        items(few("contacts", contacts), key = { "chat ${it.id}" }) { chat ->
            val who = partner(chat)
            WatchPresence(engine, listOfNotNull(who?.id))
            Result(
                chatTitle(chat, meId), handle(who), who?.id ?: chat.id,
                who?.let { pictureUrl(session.server, it.id, it.avatarUrl) }, who != null && who.id in online,
                notes = chat.kind == "self",
            ) { onOpen(chat.id) }
        }
        more("contacts", contacts.size)
        if (groups.isNotEmpty()) item("groups") { Section("Groups") }
        items(few("groups", groups), key = { "group ${it.id}" }) { chat ->
            Result(
                chatTitle(chat, meId), chat.members.filter { it.id != meId }.joinToString(", ", transform = ::personName),
                chat.id, groupPictureUrl(session.server, chat.id, chat.avatarUrl), false,
                fallback = groupFallbackUrl(session.server, chat.id),
            ) { onOpen(chat.id) }
        }
        more("groups", groups.size)
        if (people.isNotEmpty()) item("people") { Section("New people") }
        items(few("people", people), key = { "user ${it.id}" }) { user ->
            Result(
                personName(user), "@${user.username}", user.id, pictureUrl(session.server, user.id, user.avatarUrl), false,
                enabled = !busy,
            ) {
                busy = true
                problem = null
                scope.launch {
                    engine.openDirect(user.id)
                        .onSuccess { chat -> if (chat != null) onOpen(chat) else onWrite(user) }
                        .onFailure { problem = "Couldn't open that chat. Check your connection." }
                    busy = false
                }
            }
        }
        more("people", people.size)
        item("note") {
            val note = problem ?: when {
                searching -> null
                found == null -> "Couldn't search for people. Check your connection."
                contacts.isEmpty() && groups.isEmpty() && people.isEmpty() -> "No chats or people match “$term”."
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
private fun Result(
    title: String, subtitle: String?, id: Long, picture: String?, online: Boolean,
    enabled: Boolean = true, notes: Boolean = false, fallback: String? = null, onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    ListItem(
        headlineContent = { Text(title, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = subtitle?.takeIf { it.isNotEmpty() && it.removePrefix("@") != title }?.let { { Text(it, maxLines = 1, overflow = TextOverflow.Ellipsis) } },
        leadingContent = {
            Box {
                if (notes) NotesAvatar() else Avatar(title, id, picture = picture, fallback = fallback)
                if (online) {
                    Box(
                        Modifier.align(Alignment.BottomEnd).size(14.dp).background(colors.background, CircleShape)
                            .padding(2.dp).background(OnlineGreen, CircleShape)
                            .semantics { contentDescription = "Online" },
                    )
                }
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.clickable(enabled = enabled, onClick = onClick),
    )
}

@Composable
private fun Section(name: String) {
    Text(
        name, Modifier.padding(horizontal = 18.dp, vertical = 8.dp).padding(top = 6.dp).semantics { heading() },
        style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}
