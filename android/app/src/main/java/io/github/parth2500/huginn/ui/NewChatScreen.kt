package io.github.parth2500.huginn.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.yogesharc.thinkingorbs.Orb
import com.yogesharc.thinkingorbs.OrbState
import io.github.parth2500.huginn.Drafts
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.contactChats
import io.github.parth2500.huginn.core.partnerOf
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.User
import io.github.parth2500.huginn.core.NoKeysLeft
import io.github.parth2500.huginn.core.Refused
import io.github.parth2500.huginn.core.WrongDevices
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.pictureUrl
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Find someone by username. An existing chat opens at once; otherwise the first message is written
 * here, because a chat only exists once it has one (as on the web).
 */
@Composable
fun NewChatScreen(
    store: ChatStore, auth: AuthClient, engine: SyncEngine, session: Session,
    onNewGroup: () -> Unit,
    /** Someone already picked (from the list's search): straight to the first message. */
    start: User? = null,
    onOpen: (Long) -> Unit, onBack: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var found by remember { mutableStateOf<List<User>?>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var person by remember { mutableStateOf(start) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    // One id per person, so tapping Send again after a timeout can't send it twice.
    val sendId = remember(person?.id) { UUID.randomUUID().toString() }

    fun back() {
        if (person != null && start == null) {
            person = null
            problem = null
        } else {
            onBack()
        }
    }
    BackHandler { back() }

    // Waits for a pause in typing; a newer search cancels this one.
    LaunchedEffect(query) {
        val term = query.trim()
        searching = term.isNotEmpty()
        if (term.isEmpty()) {
            found = emptyList()
            return@LaunchedEffect
        }
        delay(250)
        found = auth.searchUsers(session, term)
        searching = false
    }

    Column(Modifier.fillMaxSize().background(colors.background).statusBarsPadding().navigationBarsPadding().imePadding()) {
        Row(Modifier.padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = ::back) { Icon(painterResource(R.drawable.ic_back), "Back") }
            Text(
                "New message", Modifier.padding(start = 8.dp).semantics { heading() },
                style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
            )
        }

        val chosen = person
        if (chosen == null) {
            OutlinedTextField(
                query, { query = it.take(50) },
                Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                label = { Text("Search by username") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
            )
            val chats by remember { store.chats() }.collectAsState(emptyList())
            // The people you already talk to, for when nothing is typed yet.
            val contacts = contactChats(chats, session.userId).filter { it.me.status == "active" }
                .mapNotNull { chat -> partnerOf(chat, session.userId)?.let { chat.id to it } }
            val people = found.orEmpty().filter { it.id != session.userId }
            val note = when {
                query.isBlank() -> "Type any part of a username to see matches."
                searching -> null
                found == null -> "Couldn't search right now. Check your connection and try again."
                people.isEmpty() -> "No one else matches “${query.trim()}”."
                else -> null
            }
            problem?.let { Text(it, Modifier.padding(16.dp), color = colors.error) }
            note?.let { Text(it, Modifier.padding(16.dp), color = colors.onSurfaceVariant) }
            if (searching || busy) {
                Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                    Orb(OrbState.Searching, size = 48.dp, color = colors.primary, label = "Searching")
                }
            }
            LazyColumn {
                if (query.isBlank()) {
                    item("group") { Entry("New group", R.drawable.ic_contacts, onClick = onNewGroup) }
                    item("notes") {
                        Entry("Notes to self", R.drawable.ic_bookmark) { chats.find { it.kind == "self" }?.let { onOpen(it.id) } }
                    }
                    if (contacts.isNotEmpty()) item("label") {
                        Text("Contacts", Modifier.padding(start = 28.dp, top = 12.dp, bottom = 4.dp), fontWeight = FontWeight.Bold, color = colors.primary)
                    }
                    items(contacts, key = { "contact ${it.first}" }) { (chatId, user) ->
                        ListItem(
                            headlineContent = { Text(personName(user)) },
                            supportingContent = { Text("@${user.username}") },
                            leadingContent = { Avatar(personName(user), user.id, 40.dp, pictureUrl(session.server, user.id, user.avatarUrl)) },
                            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                            modifier = Modifier.clickable { onOpen(chatId) },
                        )
                    }
                }
                items(if (searching) emptyList() else people, key = { it.id }) { user ->
                    ListItem(
                        headlineContent = { Text(personName(user)) },
                        supportingContent = if (personName(user) == user.username) null else { { Text("@${user.username}") } },
                        leadingContent = { Avatar(personName(user), user.id, 40.dp, pictureUrl(session.server, user.id, user.avatarUrl)) },
                        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                        modifier = Modifier.clickable(enabled = !busy) {
                            busy = true
                            problem = null
                            scope.launch {
                                engine.openDirect(user.id)
                                    .onSuccess { chat -> if (chat != null) onOpen(chat) else person = user }
                                    .onFailure { problem = "Couldn't open that chat. Check your connection." }
                                busy = false
                            }
                        },
                    )
                }
            }
        } else {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Send ${personName(chosen)} a message. The chat appears on their side when it arrives.", color = colors.onSurfaceVariant)
                val draft = "u${chosen.id}"
                val message = Drafts[draft]
                OutlinedTextField(
                    message, { Drafts[draft] = it.take(4000) },
                    Modifier.fillMaxWidth(),
                    label = { Text("Message") },
                    maxLines = 5,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
                problem?.let { Text(it, color = colors.error) }
                Button(
                    enabled = message.isNotBlank() && !busy,
                    onClick = {
                        busy = true
                        problem = null
                        scope.launch {
                            engine.sendFirst(chosen.id, message, sendId)
                                .onSuccess { Drafts[draft] = ""; onOpen(it) }
                                .onFailure { why ->
                                    // The server's or the encryption's own words say more than a guess.
                                    problem = why.message?.takeIf { why is Refused || why is WrongDevices || why is NoKeysLeft }
                                        ?: "Not sent. Check your connection and try again."
                                }
                            busy = false
                        }
                    },
                    modifier = Modifier.align(Alignment.End),
                ) { Text(if (busy) "Sending…" else "Send") }
            }
        }
    }
}
