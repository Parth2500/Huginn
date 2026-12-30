package io.github.parth2500.huginn.ui

import android.content.Context
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.handle
import io.github.parth2500.huginn.core.groupFallbackUrl
import io.github.parth2500.huginn.core.groupPictureUrl
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.ChatChange
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.GroupAction
import io.github.parth2500.huginn.core.GroupChange
import io.github.parth2500.huginn.core.Profile
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.User
import io.github.parth2500.huginn.core.can
import io.github.parth2500.huginn.core.isMuted
import io.github.parth2500.huginn.core.joinRequestsText
import io.github.parth2500.huginn.core.lastSeenText
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.pictureUrl
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

internal fun date(iso: String, pattern: String) =
    Instant.parse(iso).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH))

/** For what the mockups show and Huginn can't do yet. */
internal fun toast(context: Context, text: String) = Toast.makeText(context, text, Toast.LENGTH_SHORT).show()

internal fun notYet(context: Context) = Toast.makeText(context, "Not available yet.", Toast.LENGTH_SHORT).show()

internal fun report(context: Context, problem: String?) {
    if (problem == null) return
    val text = if (problem == "Not connected" || problem == "Timed out") "No connection. Try again when you're back." else problem
    Toast.makeText(context, text, Toast.LENGTH_LONG).show()
}

/** A clear, leave or delete waiting for a yes. */
internal class Ask(val title: String, val body: String, val action: String, val run: () -> Unit)

@Composable
internal fun Confirm(ask: Ask, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(ask.title) },
        text = { Text(ask.body) },
        confirmButton = { TextButton(onClick = { onDismiss(); ask.run() }) { Text(ask.action, color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Back, an optional title, and whatever sits on the right. */
@Composable
internal fun Page(title: String?, onBack: () -> Unit, actions: @Composable RowScope.() -> Unit = {}, content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)
            .statusBarsPadding().navigationBarsPadding().imePadding(),
    ) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(painterResource(R.drawable.ic_back), "Back") }
            if (title != null) {
                Text(
                    title, Modifier.weight(1f).padding(start = 8.dp).semantics { heading() },
                    style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
                )
            } else {
                Spacer(Modifier.weight(1f))
            }
            actions()
        }
        content()
    }
}

/** The big name under the picture, and the line below it. */
@Composable
private fun Identity(name: String, detail: String) {
    Text(
        name, Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp).semantics { heading() },
        style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center,
    )
    Text(detail, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
}

@Composable
private fun RowScope.Tile(label: String, icon: Int, onClick: () -> Unit) {
    Column(
        Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surface)
            .clickable(role = Role.Button, onClick = onClick).padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(painterResource(icon), null)
        Text(label, style = MaterialTheme.typography.labelLarge)
    }
}

/** Mute offers how long; muted unmutes at once. */
@Composable
private fun RowScope.MuteTile(chat: Chat, onMute: (String?) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    val muted = isMuted(chat)
    Box(Modifier.weight(1f)) {
        Row {
            Tile(if (muted) "Unmute" else "Mute", if (muted) R.drawable.ic_bell else R.drawable.ic_muted) {
                if (muted) onMute(null) else menu = true
            }
        }
        if (menu) Tray({ menu = false }) {
            listOf("8h" to "For 8 hours", "1w" to "For 1 week", "always" to "Always").forEach { (value, label) ->
                Entry(label, R.drawable.ic_muted, inset = 24.dp) { menu = false; onMute(value) }
            }
        }
    }
}

/** The app's one kind of menu: a tray from the bottom, with [Entry] rows. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Tray(
    onDismiss: () -> Unit,
    /** Opens all the way and scrolls, for a tray whose button at the bottom must not be missed. */
    whole: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = whole)) {
        if (whole) Column(Modifier.verticalScroll(rememberScrollState()), content = content) else content()
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
internal fun Entry(
    label: String, icon: Int?, trailing: String? = null, danger: Boolean = false, enabled: Boolean = true, inset: Dp = 28.dp,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val tint = (if (danger) colors.error else colors.onBackground).copy(alpha = if (enabled) 1f else 0.4f)
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled, role = Role.Button, onClick = onClick).heightIn(min = 52.dp).padding(horizontal = inset),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        icon?.let { Icon(painterResource(it), null, tint = tint) }
        Text(label, Modifier.weight(1f), color = tint, fontWeight = FontWeight.SemiBold)
        trailing?.let { Text(it, color = colors.onSurfaceVariant) }
    }
}

@Composable
private fun PersonRow(user: User, session: Session, here: Boolean, name: String, detail: String, badge: String?, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box {
            Avatar(name, user.id, 44.dp, pictureUrl(session.server, user.id, user.avatarUrl))
            if (here) {
                Box(Modifier.align(Alignment.BottomEnd).size(14.dp).background(colors.background, CircleShape).padding(2.dp).background(OnlineGreen, CircleShape))
            }
        }
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Text(detail, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
        }
        badge?.let { Text(it, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold) }
    }
}

private enum class GroupPage { INFO, ADD, SETTINGS, INVITES, EDIT, MEDIA }

/** docs/mockups/pages/Info.html, with AddMembers.html and GroupSettings.html behind it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GroupInfoScreen(
    store: ChatStore, auth: AuthClient, engine: SyncEngine, session: Session, chatId: Long,
    onPerson: (User) -> Unit,
    /** Opened to answer the people asking to join. */
    review: Boolean,
    /** The group is no longer on this phone. */
    onGone: () -> Unit,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val all by remember { store.chats() }.collectAsState(null)
    val online by engine.online.collectAsState()
    var page by rememberSaveable { mutableStateOf(if (review) GroupPage.INVITES else GroupPage.INFO) }
    var ask by remember { mutableStateOf<Ask?>(null) }
    var findMember by remember { mutableStateOf(false) }
    var memberQuery by remember { mutableStateOf("") }
    var menuFor by remember { mutableStateOf<User?>(null) }
    var heirs by remember { mutableStateOf(false) }

    val chat = all?.find { it.id == chatId }
    LaunchedEffect(all != null && chat == null) { if (all != null && chat == null) onGone() }
    if (chat == null) return

    val meId = session.userId
    WatchPresence(engine, otherIds(chat, meId))
    val active = chat.me.status == "active"
    val role = chat.me.role
    fun may(action: GroupAction, target: String? = null) = active && can(action, role, chat.policies, target)
    fun change(change: GroupChange) = scope.launch { report(context, engine.changeGroup(chatId, change)) }
    fun state(change: ChatChange) = scope.launch { report(context, engine.changeState(listOf(chatId), change)) }
    val others = chat.members.filter { it.id != meId }

    BackHandler { if (page == GroupPage.INFO) onBack() else page = GroupPage.INFO }

    when (page) {
        GroupPage.ADD -> AddPeople(store, auth, session, chat.members.map { it.id }.toSet(), onBack = { page = GroupPage.INFO }) {
            change(GroupChange.Add(it))
            page = GroupPage.INFO
        }
        GroupPage.SETTINGS -> Page("Group settings", { page = GroupPage.INFO }) {
            val policies = chat.policies
            fun set(edit: Boolean = policies.editInfo == "admins", add: Boolean = policies.addMember == "admins", send: Boolean = policies.send == "admins") {
                scope.launch { report(context, engine.groupPermissions(chatId, edit, add, send)) }
            }
            Column(Modifier.padding(horizontal = 12.dp).clip(RoundedCornerShape(16.dp))) {
                Permission("Who can edit group info", null, policies.editInfo == "admins") { set(edit = it) }
                Permission("Who can add members", null, policies.addMember == "admins") { set(add = it) }
                Permission("Who can send messages", "Choose Admins for announcements", policies.send == "admins") { set(send = it) }
            }
            Spacer(Modifier.size(12.dp))
            Entry("Transfer ownership", R.drawable.ic_contacts, "later") { notYet(context) }
        }
        // No longer an admin: the server would refuse it all.
        GroupPage.INVITES -> if (may(GroupAction.INVITE)) InvitesPage(auth, session, chat) { page = GroupPage.INFO } else LaunchedEffect(Unit) { page = GroupPage.INFO }
        GroupPage.EDIT -> EditGroup(auth, engine, session, chat) { page = GroupPage.INFO }
        GroupPage.MEDIA -> MediaPage { page = GroupPage.INFO }
        GroupPage.INFO -> Page(null, onBack, actions = {
            if (may(GroupAction.EDIT_INFO)) {
                IconButton(onClick = { page = GroupPage.EDIT }) { Icon(painterResource(R.drawable.ic_edit), "Edit group") }
            }
        }) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
                val title = chat.title.orEmpty()
                Avatar(title, chat.id, 96.dp, groupPictureUrl(session.server, chat.id, chat.avatarUrl), groupFallbackUrl(session.server, chat.id))
                val count = "${chat.members.size} members".takeIf { active }
                Identity(title, listOfNotNull(count, chat.createdAt?.let { "Created ${date(it, "d MMM yyyy")}" }).joinToString(" · "))
                chat.description?.let {
                    Text(it, Modifier.padding(horizontal = 24.dp, vertical = 8.dp), textAlign = TextAlign.Center)
                }
                if (active) {
                    Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (may(GroupAction.ADD_MEMBER)) Tile("Add", R.drawable.ic_add) { page = GroupPage.ADD }
                        Tile("Search", R.drawable.ic_search) { findMember = true }
                        MuteTile(chat) { state(ChatChange.Mute(it)) }
                        Tile("Call", R.drawable.ic_call) { notYet(context) }
                    }
                } else {
                    Text(
                        if (chat.me.status == "left") "You left this group." else "You were removed from this group.",
                        Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Entry("Media, links and files", R.drawable.ic_image) { page = GroupPage.MEDIA }
                if (chat.joinRequests != null && may(GroupAction.INVITE)) {
                    Entry("Invite links", R.drawable.ic_link, joinRequestsText(chat.joinRequests)?.let { "${chat.joinRequests} waiting" }) { page = GroupPage.INVITES }
                }
                if (may(GroupAction.SETTINGS)) Entry("Group settings", R.drawable.ic_gear) { page = GroupPage.SETTINGS }
                if (active) {
                    // Long lists get a box to find someone in; the Search tile opens it for short ones.
                    if (findMember || chat.members.size > 8) {
                        TextField(
                            memberQuery, { memberQuery = it.take(50) },
                            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                            placeholder = { Text("Search members") }, singleLine = true,
                            shape = RoundedCornerShape(28.dp),
                            colors = TextFieldDefaults.colors(
                                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                            ),
                        )
                    }
                    // You first, then by rank.
                    val found = chat.members.filter {
                        memberQuery.isBlank() || personName(it).contains(memberQuery.trim(), true) || it.username.contains(memberQuery.trim(), true)
                    }
                    if (found.isEmpty()) Text("No members match “${memberQuery.trim()}”.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    found.sortedBy { if (it.id == meId) -1 else listOf("owner", "admin", "member").indexOf(it.role) }.forEach { member ->
                        val mine = member.id == meId
                        val here = !mine && member.id in online
                        PersonRow(
                            member, session, here,
                            name = if (mine) "You" else personName(member),
                            detail = if (here) "online" else "@${member.username}",
                            badge = when (if (mine) role else member.role) {
                                "owner" -> "Owner"
                                "admin" -> "Admin"
                                else -> null
                            },
                        ) {
                            if (mine) return@PersonRow
                            if (may(GroupAction.SET_ROLE) || may(GroupAction.REMOVE_MEMBER, member.role)) menuFor = member else onPerson(member)
                        }
                    }
                }
                Entry("Clear chat", R.drawable.ic_close) {
                    ask = Ask("Clear $title?", "Every message so far will be removed for you. Other members keep theirs.", "Clear chat") { state(ChatChange.Clear) }
                }
                if (active) {
                    Entry("Leave group", R.drawable.ic_back, danger = true) {
                        if (role == "owner" && others.isNotEmpty()) {
                            heirs = true
                        } else {
                            ask = Ask("Leave $title?", "You won't get its messages any more.", "Leave") { change(GroupChange.Leave(null)) }
                        }
                    }
                    if (may(GroupAction.DELETE)) {
                        Entry("Delete group for everyone", R.drawable.ic_delete, danger = true) {
                            ask = Ask("Delete $title?", "The group and its messages will be removed for everyone.", "Delete group") { change(GroupChange.Delete) }
                        }
                    }
                } else {
                    Entry("Delete group", R.drawable.ic_delete, danger = true) {
                        ask = Ask("Delete $title?", "It will be removed from your chats.", "Delete group") { state(ChatChange.Delete) }
                    }
                }
                Spacer(Modifier.size(16.dp))
            }
        }
    }

    menuFor?.let { member ->
        ModalBottomSheet(onDismissRequest = { menuFor = null }) {
            fun pick(run: () -> Unit) = { menuFor = null; run() }
            Text(personName(member), Modifier.padding(horizontal = 28.dp, vertical = 8.dp), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Entry("View profile", R.drawable.ic_you, onClick = pick { onPerson(member) })
            if (may(GroupAction.SET_ROLE)) {
                val admin = member.role == "admin"
                Entry(if (admin) "Dismiss as admin" else "Make admin", R.drawable.ic_check, onClick = pick { change(GroupChange.Role(member.id, !admin)) })
            }
            if (may(GroupAction.REMOVE_MEMBER, member.role)) {
                Entry("Remove from group", R.drawable.ic_close, danger = true, onClick = pick {
                    ask = Ask("Remove ${personName(member)}?", "They won't get new messages from this group.", "Remove") { change(GroupChange.Remove(member.id)) }
                })
            }
        }
    }

    if (heirs) {
        var heir by remember { mutableStateOf(others.first().id) }
        AlertDialog(
            onDismissRequest = { heirs = false },
            title = { Text("Choose a new owner") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    others.forEach {
                        Row(
                            Modifier.fillMaxWidth().clickable(role = Role.RadioButton) { heir = it.id },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(heir == it.id, onClick = { heir = it.id })
                            Text(personName(it))
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { heirs = false; change(GroupChange.Leave(heir)) }) { Text("Leave", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { heirs = false }) { Text("Cancel") } },
        )
    }

    ask?.let { Confirm(it) { ask = null } }
}

/** AddMembers.html: tick people, then one button. */
@Composable
private fun AddPeople(store: ChatStore, auth: AuthClient, session: Session, taken: Set<Long>, onBack: () -> Unit, onAdd: (List<Long>) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var picked by remember { mutableStateOf(emptyList<User>()) }
    Page("Add people", onBack) {
        Box(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize()) {
                People(store, auth, session, query, { query = it }, picked, { picked = it }, {}, taken)
            }
            if (picked.isNotEmpty()) {
                Button(
                    onClick = { onAdd(picked.map { it.id }) },
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(24.dp).heightIn(min = 52.dp),
                    shape = RoundedCornerShape(16.dp),
                ) {
                    Text(if (picked.size == 1) "Add 1 person" else "Add ${picked.size} people")
                }
            }
        }
    }
}

@Composable
private fun EditGroup(auth: AuthClient, engine: SyncEngine, session: Session, chat: Chat, onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf(chat.title.orEmpty()) }
    var description by rememberSaveable { mutableStateOf(chat.description.orEmpty()) }
    var photo by rememberSaveable { mutableStateOf<Uri?>(null) }
    var removed by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val choose = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) {
        if (it != null) {
            photo = it
            removed = false
        }
    }
    val current = groupPictureUrl(session.server, chat.id, chat.avatarUrl.takeIf { !removed })

    Page("Edit group", onDone, actions = {
        IconButton(enabled = !busy && name.isNotBlank(), onClick = {
            busy = true
            scope.launch {
                var problem = engine.changeGroup(chat.id, GroupChange.Info(name, description))
                if (problem == null) {
                    val saved = photo?.let { uri -> smallJpeg(context, uri)?.let { auth.uploadGroupPhoto(session, chat.id, it) } == true }
                        ?: (!removed || chat.avatarUrl == null || auth.removeGroupPhoto(session, chat.id))
                    if (!saved) problem = "Couldn't change the photo."
                }
                busy = false
                if (problem == null) onDone() else report(context, problem)
            }
        }) {
            Icon(painterResource(R.drawable.ic_check), "Save")
        }
    }) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            NameAndPhoto(name, { name = it }, description, { description = it }, photo ?: current) {
                choose.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            }
            if (photo != null || (!removed && chat.avatarUrl != null)) {
                TextButton(onClick = { photo = null; removed = true }, Modifier.padding(horizontal = 16.dp)) {
                    Text("Remove photo", color = Color.Unspecified)
                }
            }
        }
    }
}

/** docs/mockups/pages/Profile.html. */
@Composable
fun ProfileScreen(
    store: ChatStore, auth: AuthClient, engine: SyncEngine, session: Session, person: User,
    /** The direct chat with them if there is one. */
    onMessage: (Long?) -> Unit,
    onOpenGroup: (Long) -> Unit, onBack: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val all by remember { store.chats() }.collectAsState(emptyList())
    val online by engine.online.collectAsState()
    val profile by androidx.compose.runtime.produceState<Profile?>(null, person.id) { value = auth.profile(session, person.id) }
    var expanded by rememberSaveable { mutableStateOf(false) }
    var ask by remember { mutableStateOf<Ask?>(null) }
    // Whether you blocked them, asked again after each change.
    var blockChanges by remember { mutableStateOf(0) }
    var media by rememberSaveable { mutableStateOf(false) }
    val blockedByMe by androidx.compose.runtime.produceState(false, person.id, blockChanges) {
        value = engine.blocked().getOrNull()?.any { it.id == person.id } == true
    }
    if (media) return MediaPage { media = false }
    BackHandler(onBack = onBack)

    val direct = all.find { chat -> chat.kind == "direct" && chat.members.any { it.id == person.id } }
    val common = all.filter { chat -> chat.kind == "group" && chat.me.status == "active" && chat.members.any { it.id == person.id } }
    val name = profile?.let { it.displayName?.takeIf(String::isNotBlank) ?: it.username } ?: personName(person)
    WatchPresence(engine, listOf(person.id))
    val here = person.id in online
    // Null when their privacy, or yours, hides it.
    val lastSeen = engine.lastSeen.collectAsState().value[person.id]
    fun state(change: ChatChange) = direct?.let {
        scope.launch { report(context, engine.changeState(listOf(it.id), change)) }
    }

    Page(null, onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
            Box {
                Avatar(name, person.id, 112.dp, pictureUrl(session.server, person.id, profile?.avatarUrl ?: person.avatarUrl))
                if (here) {
                    Box(Modifier.align(Alignment.BottomEnd).padding(4.dp).size(22.dp).background(MaterialTheme.colorScheme.background, CircleShape).padding(3.dp).background(OnlineGreen, CircleShape))
                }
            }
            Identity(
                name,
                handle(person)?.let { it + if (here) " · online" else lastSeen?.let { " · last seen ${lastSeenText(it)}" }.orEmpty() } ?: "This account no longer exists",
            )
            if (!person.deleted) Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Tile("Message", R.drawable.ic_chat) { onMessage(direct?.id) }
                Tile("Call", R.drawable.ic_call) { notYet(context) }
                if (direct != null) {
                    MuteTile(direct) { state(ChatChange.Mute(it)) }
                } else {
                    Tile("Mute", R.drawable.ic_muted) { report(context, "Send a message first.") }
                }
            }
            profile?.takeIf { !person.deleted }?.let { shown ->
                Column(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp).clip(RoundedCornerShape(16.dp))
                        .background(MaterialTheme.colorScheme.surface).padding(16.dp),
                ) {
                    shown.bio?.takeIf { it.isNotBlank() }?.let { Text(it) }
                    shown.createdAt?.let {
                        Text("Joined ${date(it, "MMMM yyyy")}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            Spacer(Modifier.size(8.dp))
            Entry("Media, links and files", R.drawable.ic_image) { media = true }
            Entry("Groups in common", R.drawable.ic_contacts, "${common.size}") { expanded = !expanded }
            if (expanded) {
                common.forEach { group ->
                    Entry(group.title.orEmpty(), R.drawable.ic_forward) { onOpenGroup(group.id) }
                }
            }
            Entry("Clear chat", R.drawable.ic_close) {
                if (direct != null) {
                    ask = Ask("Clear chat with $name?", "Every message so far will be removed for you. $name keeps theirs.", "Clear chat") { state(ChatChange.Clear) }
                }
            }
            if (!person.deleted) Entry(if (blockedByMe) "Unblock @${person.username}" else "Block @${person.username}", R.drawable.ic_block, danger = !blockedByMe) {
                fun block(on: Boolean) = scope.launch {
                    report(context, engine.block(person.id, on))
                    blockChanges++
                }
                if (blockedByMe) block(false) else ask = Ask(
                    "Block $name?",
                    "They can't message you, and won't be told. Their messages are never delivered to you. They can't see when you're online, and can't add you to groups.",
                    "Block",
                ) { block(true) }
            }
            if (!person.deleted) Entry("Report", R.drawable.ic_flag, "later", danger = true) { notYet(context) }
        }
    }
    ask?.let { Confirm(it) { ask = null } }
}
