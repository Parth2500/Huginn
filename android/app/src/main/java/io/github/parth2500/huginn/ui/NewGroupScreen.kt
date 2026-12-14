package io.github.parth2500.huginn.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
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
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.User
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.visibleChats
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** Name a group and tick at least two people: those you already chat with, or found by username. */
@Composable
fun NewGroupScreen(
    store: ChatStore, auth: AuthClient, engine: SyncEngine, session: Session,
    onCreated: (Long) -> Unit, onBack: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    val contacts by remember(store) {
        store.chats().map { all ->
            (visibleChats(all) + visibleChats(all, archived = true))
                .filter { it.kind == "direct" }
                .mapNotNull { chat -> chat.members.find { it.id != session.userId } }
        }
    }.collectAsState(emptyList())
    var name by rememberSaveable { mutableStateOf("") }
    var description by rememberSaveable { mutableStateOf("") }
    var query by rememberSaveable { mutableStateOf("") }
    var picked by remember { mutableStateOf(emptyList<User>()) }
    var found by remember { mutableStateOf<List<User>?>(emptyList()) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var leaving by remember { mutableStateOf(false) }

    fun back() {
        if (picked.isEmpty()) onBack() else leaving = true
    }
    BackHandler { back() }

    val term = query.trim()
    LaunchedEffect(term) {
        found = emptyList()
        if (term.isNotEmpty()) {
            delay(250)
            found = auth.searchUsers(session, term)
        }
    }
    val people = if (term.isEmpty()) (picked + contacts).distinctBy { it.id }
    else found.orEmpty().filter { it.id != session.userId }
    val ready = name.isNotBlank() && picked.size >= 2 && !busy

    Column(Modifier.fillMaxSize().background(colors.background).statusBarsPadding().navigationBarsPadding().imePadding()) {
        Row(Modifier.padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = ::back) { Icon(painterResource(R.drawable.ic_back), "Back") }
            Text(
                "New group", Modifier.padding(start = 8.dp).semantics { heading() },
                style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
            )
            if (picked.isNotEmpty()) {
                Text("${picked.size} picked", Modifier.padding(start = 12.dp), color = colors.onSurfaceVariant)
            }
        }
        LazyColumn(Modifier.weight(1f)) {
            item("form") {
                Column(Modifier.padding(horizontal = 16.dp)) {
                    val sentences = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
                    OutlinedTextField(
                        name, { name = it.take(60) }, Modifier.fillMaxWidth(),
                        label = { Text("Group name") }, singleLine = true, keyboardOptions = sentences,
                    )
                    OutlinedTextField(
                        description, { description = it.take(140) }, Modifier.fillMaxWidth(),
                        label = { Text("Description (optional)") }, singleLine = true, keyboardOptions = sentences,
                    )
                    OutlinedTextField(
                        query, { query = it.take(50) }, Modifier.fillMaxWidth(),
                        label = { Text("Add people by username") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
                    )
                    Text(
                        "Pick at least two people; everyone you add sees the group straight away.",
                        Modifier.padding(top = 12.dp), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant,
                    )
                    if (found == null) Text("Couldn't search. Check your connection.", color = colors.error)
                }
            }
            items(people, key = { it.id }) { user ->
                val on = picked.any { it.id == user.id }
                ListItem(
                    headlineContent = { Text(personName(user)) },
                    supportingContent = if (personName(user) == user.username) null else { { Text("@${user.username}") } },
                    leadingContent = { Avatar(personName(user), user.id, 40.dp, pictureUrl(session.server, user.id, user.avatarUrl)) },
                    trailingContent = { Checkbox(on, onCheckedChange = null) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.toggleable(on, enabled = !busy, role = Role.Checkbox) { add ->
                        picked = if (add) picked + user else picked.filter { it.id != user.id }
                    },
                )
            }
        }
        problem?.let { Text(it, Modifier.padding(horizontal = 16.dp), color = colors.error) }
        Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.CenterEnd) {
            Button(
                enabled = ready,
                onClick = {
                    busy = true
                    problem = null
                    scope.launch {
                        engine.createGroup(name, description, picked.map { it.id })
                            .onSuccess(onCreated)
                            .onFailure { problem = it.message ?: "Couldn't create the group." }
                        busy = false
                    }
                },
            ) { Text(if (busy) "Creating…" else "Create group") }
        }
    }

    if (leaving) {
        AlertDialog(
            onDismissRequest = { leaving = false },
            title = { Text("Discard group?") },
            text = { Text("The people you picked will not be saved.") },
            confirmButton = { TextButton(onClick = onBack) { Text("Discard") } },
            dismissButton = { TextButton(onClick = { leaving = false }) { Text("Keep") } },
        )
    }
}
