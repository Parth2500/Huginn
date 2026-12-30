package io.github.parth2500.huginn.ui

import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.derivedStateOf
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.ui.geometry.Offset
import io.github.parth2500.huginn.core.partnerOf
import io.github.parth2500.huginn.core.groupFallbackUrl
import io.github.parth2500.huginn.core.groupPictureUrl
import io.github.parth2500.huginn.core.sameRun
import kotlin.math.abs
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.produceState
import kotlinx.coroutines.delay
import io.github.parth2500.huginn.core.MessageInfo
import io.github.parth2500.huginn.core.statusLine
import com.yogesharc.thinkingorbs.Orb
import com.yogesharc.thinkingorbs.OrbState
import androidx.compose.animation.AnimatedVisibility
import android.content.ClipData
import android.content.ClipboardManager
import android.widget.Toast
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.ui.platform.LocalContext
import io.github.parth2500.huginn.core.canDeleteForAll
import io.github.parth2500.huginn.core.canEdit
import io.github.parth2500.huginn.core.plainText
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.activity.compose.BackHandler
import androidx.compose.material3.SheetValue
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.ImeAction
import io.github.parth2500.huginn.core.SearchQuery
import io.github.parth2500.huginn.core.listTime
import io.github.parth2500.huginn.core.searchMessages
import io.github.parth2500.huginn.core.searchQuery
import io.github.parth2500.huginn.core.snippet
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Button
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.Drafts
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Message
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.Status
import io.github.parth2500.huginn.core.Stored
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.TextStyle
import io.github.parth2500.huginn.core.Tick
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.clockTime
import io.github.parth2500.huginn.core.ChatChange
import io.github.parth2500.huginn.core.canReact
import io.github.parth2500.huginn.core.isMuted
import io.github.parth2500.huginn.core.myReaction
import io.github.parth2500.huginn.core.joinRequestsText
import io.github.parth2500.huginn.core.composerNotice
import io.github.parth2500.huginn.core.dayLabel
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.richText
import io.github.parth2500.huginn.core.systemText
import io.github.parth2500.huginn.core.tick
import io.github.parth2500.huginn.core.messageText
import io.github.parth2500.huginn.core.tombstone
import io.github.parth2500.huginn.core.tone
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

private const val MAX_LENGTH = 2000 // the server's limit

// The web's dark --tone-0-text to --tone-7-text; in light the avatar tones read well as they are.
private val DarkNames = listOf(0xFFFCA5A5, 0xFF5EEAD4, 0xFFFCD34D, 0xFFD8B4FE, 0xFF86EFAC, 0xFFF9A8D4, 0xFF7DD3FC, 0xFFFDBA74)
    .map(::Color)
private val LightNames = listOf(0xFFB91C1C, 0xFF0F766E, 0xFF92400E, 0xFF7E22CE, 0xFF15803D, 0xFFBE185D, 0xFF0369A1, 0xFFC2410C)
    .map(::Color)
// Bright enough to tell from the plain tick at arm's length.
private val ReadTick = Color(0xFF22D3EE)

/** docs/mockups/pages/Chat.html, with what works today. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(store: ChatStore, engine: SyncEngine, session: Session, chatId: Long, onInfo: (Chat) -> Unit, onRequests: () -> Unit, onBack: () -> Unit) {
    val meId = session.userId
    val chat by remember(chatId) { store.chats().map { all -> all.find { it.id == chatId } } }.collectAsState(null)
    val stored by remember(chatId) { store.messages(chatId) }.collectAsState(null)
    val status by engine.status.collectAsState()
    val hasOlder by engine.hasOlder.collectAsState()
    val encryptNew by engine.encryptNew.collectAsState()

    val online by engine.online.collectAsState()
    // In a group too, for "2 of 4 others online".
    WatchPresence(engine, chat?.let { otherIds(it, meId) }.orEmpty())
    val partnerId = chat?.takeIf { it.kind == "direct" }?.members?.firstOrNull { it.id != meId }?.id
    val lastSeen = engine.lastSeen.collectAsState().value.let { seen -> partnerId?.let(seen::get) }
    val typing by engine.typing.collectAsState()
    // Enter sends unless the setting says it starts a new line.
    val enterToSend = engine.settings.collectAsState().value?.enterToSend ?: true
    var infoFor by remember(chatId) { mutableStateOf<Message?>(null) }
    var actionsFor by remember(chatId) { mutableStateOf<Message?>(null) }
    var deleting by remember(chatId) { mutableStateOf<Message?>(null) }
    // The messages the emoji picker and the list of who reacted are open for.
    var reactingTo by remember(chatId) { mutableStateOf<Long?>(null) }
    var reactionsOf by remember(chatId) { mutableStateOf<Long?>(null) }
    var blocking by remember(chatId) { mutableStateOf(false) }
    val withMic = rememberWithMic()
    var attaching by remember(chatId) { mutableStateOf(false) }
    var picking by remember(chatId) { mutableStateOf(false) }
    var forwarding by remember(chatId) { mutableStateOf<Message?>(null) }
    var muteMenu by remember(chatId) { mutableStateOf(false) }
    var clearing by remember(chatId) { mutableStateOf(false) }
    // Select messages: null when not selecting, else the ticked ids.
    var selected by remember(chatId) { mutableStateOf<Set<Long>?>(null) }
    var deletingSelected by remember(chatId) { mutableStateOf(false) }
    var replyingTo by rememberSaveable(chatId) { mutableStateOf<Long?>(null) }
    var editing by rememberSaveable(chatId) { mutableStateOf<Long?>(null) }
    val draftKey = "c$chatId"
    var options by remember(chatId) { mutableStateOf(false) }
    // Search in chat: over what this phone has stored, newest match first.
    var searching by remember(chatId) { mutableStateOf(false) }
    var term by remember(chatId) { mutableStateOf("") }
    var hit by remember(chatId) { mutableIntStateOf(0) }
    // The results as a list, over the messages, until one is chosen.
    var listing by remember(chatId) { mutableStateOf(true) }
    val query = remember(term) { searchQuery(term) }
    val matches = remember(stored, query) { searchMessages(stored.orEmpty(), query) }
    val focus = matches.getOrNull(hit.coerceAtMost((matches.size - 1).coerceAtLeast(0)))?.id
    val keyboard = LocalFocusManager.current
    BackHandler(searching) { searching = false; term = "" }
    BackHandler(selected != null) { selected = null }
    // Read position and unread count as they were on arrival: opening the chat moves them.
    var arrival by remember(chatId) { mutableStateOf<Pair<Long, Int>?>(null) }
    var editText by rememberSaveable(chatId) { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    fun report(problem: String?) {
        if (problem == null) return
        val text = if (problem == "Not connected" || problem == "Timed out") "No connection. Try again when you're back." else problem
        Toast.makeText(context, text, Toast.LENGTH_LONG).show()
    }
    fun find(id: Long?) = stored?.filterIsInstance<Stored.Sent>()?.find { it.message.id == id }?.message
    fun react(messageId: Long, emoji: String?) { scope.launch { report(engine.react(messageId, emoji)) } }

    LaunchedEffect(chat == null) {
        chat?.let { if (arrival == null && it.unreadCount > 0) arrival = it.me.lastReadMessageId to it.unreadCount }
    }

    DisposableEffect(chatId) {
        engine.open(chatId)
        onDispose { engine.close(chatId) }
    }

    forwarding?.let { return ForwardPage(store, session, 1) { forwarding = null } }
    if (attaching) AttachTray { attaching = false }
    if (picking) DatePickDialog { picking = false }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding().navigationBarsPadding().imePadding()) {
        if (searching) ChatSearchBar(
            term, { term = it; hit = 0; listing = true }, matches.size, hit.coerceAtMost((matches.size - 1).coerceAtLeast(0)),
            // From the list, an arrow first shows the current match.
            onUp = { if (listing) listing = false else if (hit < matches.size - 1) hit++ },
            onDown = { if (listing) listing = false else if (hit > 0) hit-- },
            older = hasOlder && status == Status.ONLINE, onOlder = { scope.launch { engine.older(chatId) } },
            onClose = { searching = false; term = "" }, onDate = { picking = true },
            onList = { keyboard.clearFocus(); listing = true }.takeIf { !listing && matches.isNotEmpty() },
        ) else if (selected != null) SelectionBar(
            selected.orEmpty().size,
            onClose = { selected = null },
            onCopy = {
                val text = stored.orEmpty().filterIsInstance<Stored.Sent>().map { it.message }
                    .filter { it.id in selected.orEmpty() && !it.deleted }.joinToString("\n") { it.text.orEmpty() }
                context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Messages", text))
                selected = null
            },
            onDelete = { deletingSelected = true },
        ) else Header(
            chat, session, onBack, chat?.let { statusLine(it, meId, online, typing.values.toList(), lastSeen) }, typing.isNotEmpty(),
            here = chat?.members?.any { it.id != meId && it.id in online } == true,
            onInfo = onInfo, onOptions = { options = true },
            onCall = {
                // Voice calls are one to one; the call screen takes over once the server says it is ringing.
                val other = chat?.takeIf { it.kind == "direct" }?.members?.firstOrNull { it.id != meId }
                if (other == null) notYet(context) else withMic { scope.launch { report(engine.startCall(other)) } }
            },
        )
        StatusStrip(status)
        joinRequestsText(chat?.joinRequests)?.let {
            Text(
                it, Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.primaryContainer)
                    .clickable(role = Role.Button, onClickLabel = "Review", onClick = onRequests).padding(horizontal = 16.dp, vertical = 14.dp),
                color = MaterialTheme.colorScheme.onPrimaryContainer, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center,
            )
        }
        if (encryptNew && chat != null && chat?.mls == null) {
            Text(
                "Not encrypted", Modifier.fillMaxWidth().padding(vertical = 4.dp), textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium,
            )
        }
        val list = stored
        val current = chat
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
            when {
                // A chat with a preview has messages: still on their way, not "none".
                list == null || current == null ||
                    (list.isEmpty() && (status == Status.CONNECTING || status == Status.ONLINE && current.lastMessage != null)) ->
                    Orb(OrbState.Searching, size = 64.dp, color = MaterialTheme.colorScheme.primary, label = "Loading messages")
                list.isEmpty() -> Text(
                    if (status == Status.ONLINE) "No messages yet. Say hello." else "No messages on this phone yet.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                else -> {
                    val covered = searching && listing && query != null
                    Box(if (covered) Modifier.clearAndSetSemantics { } else Modifier) {
                        CompositionLocalProvider(LocalSearch provides query.takeIf { searching }) {
                            Messages(current, list, meId, engine, hasOlder && status == Status.ONLINE, arrival, focus, selected.orEmpty(), { reactionsOf = it.id }) { message ->
                                selected?.let { now -> selected = if (message.id in now) now - message.id else now + message.id } ?: run { actionsFor = message }
                            }
                        }
                    }
                    if (covered) SearchResults(current, session, matches, query) { hit = it; listing = false; keyboard.clearFocus() }
                }
            }
        }
        if (current != null && current.me.status == "request") {
            // A first message from a stranger: read it, then decide.
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(onClick = { scope.launch { report(engine.changeState(listOf(chatId), ChatChange.Delete) ?: run { onBack(); null }) } }, Modifier.weight(1f)) { Text("Delete") }
                TextButton(onClick = { blocking = true }, Modifier.weight(1f)) { Text("Block", color = MaterialTheme.colorScheme.error) }
                Button(onClick = { scope.launch { report(engine.changeState(listOf(chatId), ChatChange.Accept)) } }, Modifier.weight(1f)) { Text("Accept") }
            }
        } else if (current != null && current.me.blocked) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "You blocked ${chatTitle(current, meId)}.", Modifier.weight(1f),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                val other = current.members.find { it.id != meId }
                TextButton(onClick = { other?.let { scope.launch { report(engine.block(it.id, false)) } } }) { Text("Unblock") }
            }
        } else if (current != null) {
            val notice = composerNotice(current)
            if (notice != null) {
                Text(
                    notice, Modifier.fillMaxWidth().padding(16.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center,
                )
            } else {
                val edited = find(editing)
                val quoted = find(replyingTo)
                if (current.me.awaitingAcceptance) {
                    Text(
                        "${chatTitle(current, meId)} hasn't accepted your message request yet.",
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                        color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center,
                    )
                }
                Composer(
                    text = if (edited != null) editText else Drafts[draftKey],
                    onText = {
                        if (edited != null) editText = it
                        else {
                            Drafts[draftKey] = it
                            if (it.isNotBlank() && current.kind != "self") engine.typingNow()
                        }
                    },
                    banner = when {
                        edited != null -> "Editing" to plainText(edited.text.orEmpty())
                        quoted != null -> "Replying to ${quoteName(current, quoted.sender?.id, meId)}" to plainText(messageText(quoted))
                        else -> null
                    },
                    onCancel = { editing = null; replyingTo = null },
                    onEmoji = { notYet(context) }, onAttach = { attaching = true }, enterToSend = enterToSend,
                ) {
                    if (edited != null) {
                        val text = editText
                        scope.launch {
                            val problem = engine.edit(edited.id, text)
                            if (problem == null) editing = null else report(problem)
                        }
                    } else {
                        engine.send(chatId, Drafts[draftKey], quoted?.id)
                        Drafts[draftKey] = ""
                        replyingTo = null
                    }
                }
            }
        }
    }

    val current = chat
    if (current != null && options) {
        ModalBottomSheet(onDismissRequest = { options = false }) {
            val group = current.kind == "group"
            if (current.kind != "self") {
                Entry(if (group) "Group info" else "Contact info", if (group) R.drawable.ic_contacts else R.drawable.ic_you, inset = 24.dp) {
                    options = false
                    onInfo(current)
                }
            }
            Entry("Search in chat", R.drawable.ic_search, inset = 24.dp) { options = false; listing = true; searching = true }
            Entry("Select messages", R.drawable.ic_check, inset = 24.dp) { options = false; selected = emptySet() }
            if (isMuted(current)) {
                Entry("Unmute notifications", R.drawable.ic_bell, inset = 24.dp) {
                    options = false
                    scope.launch { report(engine.changeState(listOf(chatId), ChatChange.Mute(null))) }
                }
            } else {
                Entry("Mute notifications", R.drawable.ic_muted, inset = 24.dp) { options = false; muteMenu = true }
            }
            Entry("Clear chat", R.drawable.ic_close, inset = 24.dp) { options = false; clearing = true }
            if (partnerOf(current, meId)?.deleted == false && current.me.status != "request") {
                Entry(if (current.me.blocked) "Unblock" else "Block", R.drawable.ic_close, danger = !current.me.blocked, inset = 24.dp) {
                    options = false
                    val other = current.members.find { it.id != meId }
                    if (current.me.blocked) other?.let { scope.launch { report(engine.block(it.id, false)) } } else blocking = true
                }
            }
            // Leaving can need a new owner, so it lives in the group info.
            if (group && current.me.status == "active") Entry("Leave group", R.drawable.ic_back, danger = true, inset = 24.dp) { options = false; onInfo(current) }
            Spacer(Modifier.height(16.dp))
        }
    }
    val picked = actionsFor
    if (current != null && picked != null) {
        // Opens in full, and scrolls when the phone is sideways, so Delete is never cut off.
        ModalBottomSheet({ actionsFor = null }, sheetState = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded))) {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                @Composable
                fun action(label: String, onClick: () -> Unit) = ListItem(
                    headlineContent = { Text(label) },
                    modifier = Modifier.clickable(role = Role.Button) { actionsFor = null; onClick() },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                )
                if (canReact(current, picked)) {
                    val mine = myReaction(find(picked.id) ?: picked, meId)
                    QuickReactionBar(mine, { actionsFor = null; react(picked.id, it) }) { actionsFor = null; reactingTo = picked.id }
                }
                if (!picked.deleted) {
                    if (composerNotice(current) == null) action("Reply") { editing = null; replyingTo = picked.id }
                    if (picked.ciphertext == null) action("Copy text") {
                        context.getSystemService(ClipboardManager::class.java)
                            .setPrimaryClip(ClipData.newPlainText("Message", picked.text.orEmpty()))
                    }
                    if (canEdit(picked, meId)) {
                        action("Edit") { replyingTo = null; editText = picked.text.orEmpty(); editing = picked.id }
                    }
                }
                if (!picked.deleted && picked.ciphertext == null) action("Forward") { forwarding = picked }
                if (picked.sender?.id == meId && current.kind != "self") action("Info") { infoFor = picked }
                action("Delete") { deleting = picked }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
    find(reactingTo)?.takeIf { current != null && canReact(current, it) }?.let { message ->
        EmojiPicker(myReaction(message, meId), { reactingTo = null }) { reactingTo = null; react(message.id, it) }
    }
    val reacted = find(reactionsOf)?.takeIf { it.reactions.isNotEmpty() }
    // The last reaction went: don't open again when the next one comes.
    LaunchedEffect(reacted == null) { if (reacted == null) reactionsOf = null }
    if (current != null && reacted != null) {
        val remove = { reactionsOf = null; react(reacted.id, null) }
        ReactionsSheet(current, reacted, session, { reactionsOf = null }, remove.takeIf { canReact(current, reacted) })
    }
    if (current != null && blocking) {
        val name = chatTitle(current, meId)
        val other = current.members.find { it.id != meId }
        AlertDialog(
            onDismissRequest = { blocking = false },
            title = { Text("Block $name?") },
            text = { Text("They can't message you, and won't be told. Their messages are never delivered to you. They can't see when you're online, and can't add you to groups.") },
            confirmButton = {
                TextButton(onClick = {
                    blocking = false
                    other?.let {
                        scope.launch {
                            val problem = engine.block(it.id, true)
                            report(problem)
                            if (problem == null && current.me.status == "request") onBack()
                        }
                    }
                }) { Text("Block", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { blocking = false }) { Text("Cancel") } },
        )
    }
    if (current != null && muteMenu) Tray({ muteMenu = false }) {
        listOf("8h" to "For 8 hours", "1w" to "For 1 week", "always" to "Always").forEach { (value, label) ->
            Entry(label, R.drawable.ic_muted, inset = 24.dp) {
                muteMenu = false
                scope.launch { report(engine.changeState(listOf(chatId), ChatChange.Mute(value))) }
            }
        }
    }
    if (current != null && clearing) ConfirmChange(listOf(current), ChatChange.Clear, meId, { clearing = false }) {
        clearing = false
        scope.launch { report(engine.changeState(listOf(chatId), ChatChange.Clear)) }
    }
    val picked2 = selected.orEmpty()
    if (current != null && deletingSelected) {
        val chosen = stored.orEmpty().filterIsInstance<Stored.Sent>().map { it.message }.filter { it.id in picked2 }
        fun delete(forAll: Boolean) {
            deletingSelected = false
            selected = null
            scope.launch { report(engine.delete(chosen.map { it.id }, forAll)) }
        }
        AlertDialog(
            onDismissRequest = { deletingSelected = false },
            title = { Text(if (chosen.size == 1) "Delete 1 message?" else "Delete ${chosen.size} messages?") },
            confirmButton = {
                Column(horizontalAlignment = Alignment.End) {
                    if (chosen.isNotEmpty() && chosen.all { canDeleteForAll(current, it, meId) }) {
                        TextButton(onClick = { delete(true) }) { Text("Delete for everyone") }
                    }
                    TextButton(onClick = { delete(false) }) { Text("Delete for me") }
                    TextButton(onClick = { deletingSelected = false }) { Text("Cancel") }
                }
            },
        )
    }
    val asked = infoFor
    if (current != null && asked != null) InfoSheet(engine, current, asked) { infoFor = null }
    val doomed = deleting
    if (current != null && doomed != null) {
        fun delete(forAll: Boolean) {
            deleting = null
            scope.launch { report(engine.delete(listOf(doomed.id), forAll)) }
        }
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("Delete this message?") },
            confirmButton = {
                Column(horizontalAlignment = Alignment.End) {
                    if (canDeleteForAll(current, doomed, meId)) TextButton(onClick = { delete(true) }) { Text("Delete for everyone") }
                    TextButton(onClick = { delete(false) }) { Text("Delete for me") }
                    TextButton(onClick = { deleting = null }) { Text("Cancel") }
                }
            },
        )
    }
}

private fun quoteName(chat: Chat, senderId: Long?, meId: Long) =
    if (senderId == meId) "You" else personName(chat.members.find { it.id == senderId })

@Composable
private fun Header(
    chat: Chat?, session: Session, onBack: () -> Unit, status: String?, typing: Boolean, here: Boolean, onInfo: (Chat) -> Unit,
    onCall: () -> Unit, onOptions: () -> Unit,
) {
    val meId = session.userId
    val colors = MaterialTheme.colorScheme
    // The same bar as every other page: back, then the title, then plain icon buttons.
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack) { Icon(painterResource(R.drawable.ic_back), "Back") }
        if (chat == null) return@Row
        val title = chatTitle(chat, meId)
        val partner = chat.members.find { it.id != meId }
        val gone = partnerOf(chat, meId)?.deleted == true
        Row(
            Modifier.weight(1f).clip(RoundedCornerShape(12.dp))
                .clickable(enabled = chat.kind != "self", onClickLabel = "Details") { onInfo(chat) }.padding(vertical = 4.dp, horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (chat.kind == "self") {
                NotesAvatar(44.dp)
            } else {
                Avatar(
                    title, if (chat.kind == "direct") partner?.id ?: chat.id else chat.id, 44.dp,
                    partner?.takeIf { chat.kind == "direct" }?.let { pictureUrl(session.server, it.id, it.avatarUrl) }
                        ?: groupPictureUrl(session.server, chat.id, chat.avatarUrl),
                    fallback = if (chat.kind == "group") groupFallbackUrl(session.server, chat.id) else null,
                )
            }
            Column {
                Text(
                    title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (typing) {
                        TypingDots(colors.primary)
                    } else if (chat.kind != "self" && !gone) {
                        val dot = if (here) OnlineGreen else colors.outline
                        Box(Modifier.padding(end = 2.dp).size(8.dp).background(dot, CircleShape))
                    }
                    status?.takeIf { it.isNotEmpty() }?.let {
                        Text(it, style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        if (chat.kind != "self" && !gone) {
            IconButton(onClick = onCall) { Icon(painterResource(R.drawable.ic_call), "Call") }
        }
        IconButton(onClick = onOptions) { Icon(painterResource(R.drawable.ic_more), "Chat options") }
    }
}

@Composable
private fun Messages(
    chat: Chat, list: List<Stored>, meId: Long, engine: SyncEngine, showOlder: Boolean, unread: Pair<Long, Int>?, focus: Long?, marked: Set<Long>,
    onReactions: (Message) -> Unit, onActions: (Message) -> Unit,
) {
    val state = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var flash by remember(chat.id) { mutableStateOf<Long?>(null) }
    var loading by remember(chat.id) { mutableStateOf(false) }
    // Newest first, drawn from the bottom up.
    val rows = remember(list) { list.asReversed() }

    // The oldest message from someone else that was unread on arrival.
    val firstUnread = remember(rows, unread) {
        unread?.let { (readUpTo, _) ->
            rows.filterIsInstance<Stored.Sent>().lastOrNull {
                it.message.id > readUpTo && it.message.sender?.id != meId && it.message.kind != "system"
            }?.message?.id
        }
    }

    // Follow new messages when already at the bottom, and always your own.
    val newest = rows.firstOrNull()?.key()
    LaunchedEffect(newest) {
        val mine = when (val first = rows.firstOrNull()) {
            is Stored.Waiting -> true
            is Stored.Sent -> first.message.sender?.id == meId
            null -> false
        }
        if (mine || state.firstVisibleItemIndex <= 1) state.scrollToItem(0)
    }

    // Opens on the first unread message, once.
    val unreadAt = rows.indexOfFirst { it is Stored.Sent && it.message.id == firstUnread }
    var jumped by remember(chat.id) { mutableStateOf(false) }
    LaunchedEffect(unreadAt) {
        if (!jumped && unreadAt >= 0) {
            jumped = true
            state.scrollToItem(unreadAt)
        }
    }
    // A search match: scrolled to and kept lit.
    LaunchedEffect(focus) {
        val at = rows.indexOfFirst { it is Stored.Sent && it.message.id == focus }
        if (focus != null && at >= 0) state.animateScrollToItem(at)
    }
    val away by remember { derivedStateOf { state.firstVisibleItemIndex > 2 } }

    // The day of the topmost message stays pinned (as on the web) once its own label has scrolled away.
    val pinned by remember(rows) {
        derivedStateOf {
            val layout = state.layoutInfo
            val top = layout.visibleItemsInfo.lastOrNull { it.index < rows.size } ?: return@derivedStateOf null
            val day = dayLabel(rows[top.index].at())
            val startsDay = rows.getOrNull(top.index + 1)?.let { dayLabel(it.at()) } != day
            val labelInView = top.offset + top.size <= layout.viewportEndOffset - layout.beforeContentPadding
            if (startsDay && labelInView) null else day
        }
    }

    var scrolled by remember(chat.id) { mutableStateOf(false) }
    LaunchedEffect(state.isScrollInProgress) {
        if (state.isScrollInProgress) scrolled = true
        else if (scrolled) {
            delay(2_500)
            scrolled = false
        }
    }

    Box(Modifier.fillMaxSize()) {
    LazyColumn(
        Modifier.fillMaxSize(), state = state, reverseLayout = true,
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
    ) {
        items(rows.size, key = { rows[it].key() }) { index ->
            val item = rows[index]
            val day = dayLabel(item.at())
            val older = rows.getOrNull(index + 1)
            val first = !sameRun(older, item, meId)
            val last = !sameRun(item, rows.getOrNull(index - 1), meId)
            Column(Modifier.animateItem().fillMaxWidth().padding(top = if (first) 8.dp else 2.dp)) {
                if (older == null || dayLabel(older.at()) != day) Chip(day)
                if (item is Stored.Sent && item.message.id == firstUnread && unread != null) UnreadLine(unread.second)
                when (item) {
                    is Stored.Sent ->
                        if (item.message.kind == "system") {
                            Note(systemText(item.message.system, meId, chat.members))
                        } else {
                            Bubble(
                                chat, item.message, meId, first, last, flash == item.message.id || focus == item.message.id || item.message.id in marked,
                                onQuote = { id ->
                                    val at = rows.indexOfFirst { it is Stored.Sent && it.message.id == id }
                                    // shortcut: only what's already on screen's list; older quotes need "Load earlier messages".
                                    if (at >= 0) scope.launch {
                                        state.animateScrollToItem(at)
                                        flash = id
                                        delay(1_200)
                                        flash = null
                                    }
                                },
                            ) { onActions(item.message) }
                            if (item.message.reactions.isNotEmpty()) {
                                ReactionChips(item.message.reactions, meId, item.message.sender?.id == meId) { onReactions(item.message) }
                            }
                        }
                    is Stored.Waiting -> Waiting(
                        item, first, last,
                        onRetry = { engine.retry(item.pending.clientMessageId) },
                        onDiscard = { scope.launch { engine.discard(item.pending.clientMessageId) } },
                    )
                }
            }
        }
        if (showOlder) {
            item(key = "older") {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    TextButton(
                        enabled = !loading,
                        onClick = {
                            loading = true
                            scope.launch {
                                runCatching { engine.older(chat.id) }
                                loading = false
                            }
                        },
                    ) { Text(if (loading) "Loading…" else "Load earlier messages") }
                }
            }
        }
    }
    AnimatedVisibility(
        scrolled, Modifier.align(Alignment.TopCenter).offset(y = (-4).dp).clearAndSetSemantics { },
        enter = fadeIn(), exit = fadeOut(),
    ) { pinned?.let { Chip(it) } }
    AnimatedVisibility(away, Modifier.align(Alignment.BottomEnd).padding(12.dp), enter = fadeIn(), exit = fadeOut()) {
        val colors = MaterialTheme.colorScheme
        IconButton(
            onClick = { scope.launch { state.animateScrollToItem(0) } },
            Modifier.size(44.dp).background(colors.surface, CircleShape).border(1.dp, colors.outlineVariant, CircleShape),
        ) { Icon(painterResource(R.drawable.ic_chevrons_down), "Scroll to the latest message") }
    }
    }
}

@Composable
private fun UnreadLine(count: Int) {
    Text(
        if (count == 1) "1 unread message" else "$count unread messages",
        Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 4.dp).semantics { heading() },
        textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

private fun Stored.key(): String = when (this) {
    is Stored.Sent -> "m${message.id}"
    is Stored.Waiting -> "p${pending.clientMessageId}"
}

private fun Stored.at(): String = when (this) {
    is Stored.Sent -> message.createdAt
    is Stored.Waiting -> pending.createdAt
}

@Composable
private fun Chip(text: String) {
    Box(Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
        Text(
            text,
            Modifier.background(MaterialTheme.colorScheme.surface, CircleShape).padding(horizontal = 12.dp, vertical = 4.dp)
                .semantics { heading() },
            style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun Note(text: String) {
    Text(
        text, Modifier.fillMaxWidth().padding(vertical = 2.dp), textAlign = TextAlign.Center,
        style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** The bubble's shape and side; [content] flows so a short message keeps its time beside it. */
@Composable
private fun BubbleBox(
    mine: Boolean, first: Boolean = true, last: Boolean = true, sender: (@Composable () -> Unit)? = null, onLongPress: (() -> Unit)? = null, flash: Boolean = false,
    content: @Composable () -> Unit,
) {
    Box(Modifier.fillMaxWidth(), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        // The sender's side: tight where bubbles of a run touch, and the tail only on the last.
        val top = if (first) 18.dp else 6.dp
        val bottom = if (last) 4.dp else 6.dp
        val shape = RoundedCornerShape(
            topStart = if (mine) 18.dp else top, topEnd = if (mine) top else 18.dp,
            bottomStart = if (mine) 18.dp else bottom, bottomEnd = if (mine) bottom else 18.dp,
        )
        Column(
            Modifier.widthIn(max = 310.dp).clip(shape)
                .background(if (mine) IndigoBadge else MaterialTheme.colorScheme.surfaceVariant)
                .background(animateColorAsState(MaterialTheme.colorScheme.primary.copy(alpha = if (flash) 0.45f else 0f), label = "flash").value)
                .then(
                    if (onLongPress == null) Modifier
                    else Modifier.combinedClickable(onLongClickLabel = "Message actions", onLongClick = onLongPress) {},
                )
                .padding(horizontal = 12.dp, vertical = 8.dp)
                .semantics(mergeDescendants = true) { },
        ) {
            sender?.invoke()
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                itemVerticalAlignment = Alignment.Bottom,
            ) { content() }
        }
    }
}

@Composable
private fun Bubble(
    chat: Chat, message: Message, meId: Long, first: Boolean, last: Boolean, flash: Boolean, onQuote: (Long) -> Unit, onLongPress: () -> Unit,
) {
    val mine = message.sender?.id == meId
    val colors = MaterialTheme.colorScheme
    val ink = if (mine) Color.White else colors.onSurface
    val soft = if (mine) Color.White.copy(alpha = 0.75f) else colors.onSurfaceVariant
    BubbleBox(
        mine,
        first = first,
        last = last,
        onLongPress = onLongPress,
        flash = flash,
        sender = if (chat.kind != "group" || mine || !first) null else {
            {
                val id = message.sender?.id ?: 0
                Text(
                    personName(chat.members.find { it.id == id } ?: message.sender), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold,
                    color = (if (LocalDark.current) DarkNames else LightNames)[tone(id)],
                )
            }
        },
    ) {
        message.replyTo?.takeUnless { message.deleted }?.let { quote ->
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(ink.copy(alpha = 0.12f))
                    .clickable(onClickLabel = "Show the quoted message") { onQuote(quote.id) }
                    .padding(horizontal = 8.dp, vertical = 4.dp),
            ) {
                Text(quoteName(chat, quote.senderId, meId), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = ink)
                Text(
                    quote.excerpt?.let(::plainText) ?: if (chat.mls != null) "Message" else "Deleted message", color = soft,
                    style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (message.deleted) {
            Text(tombstone(message, meId), color = soft, fontStyle = FontStyle.Italic)
        } else {
            Formatted(messageText(message), ink)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            val edited = if (message.editedAt != null && !message.deleted) " · edited" else ""
            Text(clockTime(message.createdAt) + edited, style = MaterialTheme.typography.labelLarge, color = soft)
            if (mine && chat.kind != "self" && !message.deleted) {
                val state = tick(message.id, chat.receipts)
                Icon(
                    painterResource(if (state == Tick.SENT) R.drawable.ic_tick else R.drawable.ic_ticks),
                    state.name.lowercase().replaceFirstChar { it.uppercase() },
                    Modifier.size(17.dp),
                    tint = if (state == Tick.READ) ReadTick else soft,
                )
            }
        }
    }
}

@Composable
private fun Waiting(item: Stored.Waiting, first: Boolean, last: Boolean, onRetry: () -> Unit, onDiscard: () -> Unit) {
    val soft = Color.White.copy(alpha = 0.75f)
    Column(horizontalAlignment = Alignment.End, modifier = Modifier.fillMaxWidth()) {
        BubbleBox(mine = true, first = first, last = last) {
            Formatted(item.pending.text, Color.White)
            if (!item.pending.failed) Orb(OrbState.Working, size = 20.dp, color = soft, label = "Sending")
        }
        if (item.pending.failed) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Not sent", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.error)
                TextButton(onClick = onRetry) { Text("Retry") }
                TextButton(onClick = onDiscard) { Text("Delete") }
            }
        }
    }
}

/** What is being searched for in the chat, so bubbles can highlight it. */
private val LocalSearch = compositionLocalOf<SearchQuery?> { null }

private fun marked(text: AnnotatedString, query: SearchQuery, style: SpanStyle) = buildAnnotatedString {
    append(text)
    query.any.findAll(text.text).forEach { addStyle(style, it.range.first, it.range.last + 1) }
}

@Composable
private fun Formatted(text: String, color: Color) {
    val query = LocalSearch.current
    val annotated = remember(text, query) {
        val plain = buildAnnotatedString {
            for (part in richText(text)) {
                val href = part.href
                if (href != null) {
                    withLink(LinkAnnotation.Url(href, TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline)))) {
                        append(part.text)
                    }
                    continue
                }
                val style = when (part.style) {
                    TextStyle.BOLD -> SpanStyle(fontWeight = FontWeight.Bold)
                    TextStyle.ITALIC -> SpanStyle(fontStyle = FontStyle.Italic)
                    TextStyle.STRIKE -> SpanStyle(textDecoration = TextDecoration.LineThrough)
                    TextStyle.CODE -> SpanStyle(fontFamily = FontFamily.Monospace)
                    null -> SpanStyle()
                }
                withStyle(style) { append(part.text) }
            }
        }
        // Amber reads on both the indigo and the grey bubbles.
        if (query == null) plain else marked(plain, query, SpanStyle(background = Color(0x80F59E0B)))
    }
    Text(annotated, color = color, style = MaterialTheme.typography.bodyLarge)
}

@Composable
private fun Composer(
    text: String,
    onText: (String) -> Unit,
    banner: Pair<String, String>?,
    onCancel: () -> Unit,
    onEmoji: () -> Unit,
    onAttach: () -> Unit,
    enterToSend: Boolean,
    onSend: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    // Kept while it animates away.
    var shown by remember { mutableStateOf(banner) }
    if (banner != null) shown = banner
    AnimatedVisibility(banner != null) {
        val banner = shown ?: return@AnimatedVisibility
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(banner.first, style = MaterialTheme.typography.labelLarge, color = colors.primary)
                Text(banner.second, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            TextButton(onClick = onCancel) { Text("Cancel") }
        }
    }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        OutlinedTextField(
            text, { onText(it.take(MAX_LENGTH)) },
            Modifier.weight(1f).semantics { contentDescription = "Message" },
            placeholder = { Text("Message") },
            leadingIcon = { IconButton(onClick = onEmoji) { Icon(painterResource(R.drawable.ic_smile), "Emoji") } },
            trailingIcon = { IconButton(onClick = onAttach) { Icon(painterResource(R.drawable.ic_attach), "Attach") } },
            maxLines = 5,
            shape = RoundedCornerShape(26.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = colors.surface,
                unfocusedContainerColor = colors.surface,
                unfocusedBorderColor = colors.outlineVariant,
            ),
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.Sentences,
                imeAction = if (enterToSend) ImeAction.Send else ImeAction.Default,
            ),
            keyboardActions = KeyboardActions(onSend = { if (text.isNotBlank()) onSend() }),
        )
        IconButton(
            onClick = onSend,
            enabled = text.isNotBlank(),
            modifier = Modifier.size(56.dp),
            colors = IconButtonDefaults.iconButtonColors(
                containerColor = IndigoBadge, contentColor = Color.White,
                disabledContainerColor = colors.surfaceVariant, disabledContentColor = colors.onSurfaceVariant,
            ),
        ) { Icon(painterResource(R.drawable.ic_send), "Send") }
    }
}

/** Who has your message, and who has read it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun InfoSheet(engine: SyncEngine, chat: Chat, message: Message, onClose: () -> Unit) {
    val result by produceState<Result<MessageInfo>?>(null, message.id) { value = engine.info(message.id) }
    val colors = MaterialTheme.colorScheme
    ModalBottomSheet(onDismissRequest = onClose) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
            Text("Message info", Modifier.semantics { heading() }.padding(bottom = 8.dp), style = MaterialTheme.typography.titleMedium)
            val info = result?.getOrNull()
            when {
                result == null -> Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                    Orb(OrbState.Searching, size = 48.dp, color = colors.primary, label = "Loading")
                }
                info == null -> Text("Couldn't load this. Check your connection.", color = colors.onSurfaceVariant)
                else -> {
                    if (chat.kind == "group") {
                        Text("Read by ${info.readCount} of ${info.entries.size}", style = MaterialTheme.typography.labelLarge, color = colors.onSurfaceVariant)
                    }
                    for (entry in info.entries) {
                        fun at(yes: Boolean, time: String?, no: String) =
                            if (!yes) no else time?.let { "${dayLabel(it)}, ${clockTime(it)}" } ?: "Yes"
                        ListItem(
                            headlineContent = { Text(personName(entry.user)) },
                            supportingContent = {
                                Text("Delivered: ${at(entry.delivered, entry.deliveredAt, "Not yet")}\nRead: ${at(entry.read, entry.readAt, "—")}")
                            },
                            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                        )
                    }
                }
            }
        }
    }
}

internal val OnlineGreen = Color(0xFF22C55E)

/** Three dots that light in turn: no taller than the line of text they sit in. */
@Composable
private fun TypingDots(color: Color) {
    val wave by rememberInfiniteTransition(label = "typing").animateFloat(
        0f, 3f, infiniteRepeatable(tween(900, easing = LinearEasing)), label = "wave",
    )
    Canvas(Modifier.padding(end = 2.dp).size(width = 22.dp, height = 6.dp)) {
        repeat(3) { dot ->
            val lit = 1f - minOf(1f, abs((wave - dot + 1.5f) % 3f - 1.5f))
            drawCircle(color, size.height / 2, Offset(size.height / 2 + dot * size.height * 4 / 3, size.height / 2), alpha = 0.3f + 0.7f * lit)
        }
    }
}

/** Replaces the header while searching: the box, which match you are on, and ↑ older / ↓ newer. */
@Composable
private fun ChatSearchBar(
    term: String, onTerm: (String) -> Unit, count: Int, at: Int, onUp: () -> Unit, onDown: () -> Unit,
    older: Boolean, onOlder: () -> Unit, onClose: () -> Unit, onDate: () -> Unit,
    /** Null while the list is showing, or there is nothing to list. */
    onList: (() -> Unit)?,
) {
    val colors = MaterialTheme.colorScheme
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Column {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onClose) { Icon(painterResource(R.drawable.ic_back), "Close search") }
            TextField(
                term, { onTerm(it.take(100)) }, Modifier.weight(1f).focusRequester(focus),
                placeholder = { Text("Search in chat") }, singleLine = true,
                shape = RoundedCornerShape(28.dp),
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = colors.surfaceContainerHigh, unfocusedContainerColor = colors.surfaceContainerHigh,
                    focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                ),
            )
            IconButton(onClick = onUp, enabled = at < count - 1) {
                Icon(painterResource(R.drawable.ic_chevrons_down), "Older match", Modifier.rotate(180f))
            }
            IconButton(onClick = onDown, enabled = at > 0) { Icon(painterResource(R.drawable.ic_chevrons_down), "Newer match") }
            IconButton(onClick = onDate) { Icon(painterResource(R.drawable.ic_calendar), "Jump to a date") }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                when {
                    term.isBlank() -> "Searches the messages on this phone."
                    count == 0 -> "No matches on this phone."
                    else -> "${at + 1} of $count"
                },
                Modifier.weight(1f), color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelMedium,
            )
            onList?.let { TextButton(onClick = it) { Text("Show list") } }
            if (older) TextButton(onClick = onOlder) { Text("Search older messages") }
        }
    }
}

private const val RESULTS_SHOWN = 200

/** Every match, newest first; choosing one jumps to it. */
@Composable
private fun SearchResults(chat: Chat, session: Session, matches: List<Message>, query: SearchQuery, onPick: (Int) -> Unit) {
    val colors = MaterialTheme.colorScheme
    LazyColumn(Modifier.fillMaxSize().background(colors.background)) {
        items(minOf(matches.size, RESULTS_SHOWN), key = { matches[it].id }) { index ->
            val message = matches[index]
            val sender = chat.members.find { it.id == message.sender?.id } ?: message.sender
            val name = if (sender?.id == session.userId) "You" else personName(sender)
            Row(
                Modifier.fillMaxWidth().clickable(onClickLabel = "Show in chat", role = Role.Button) { onPick(index) }
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                Avatar(personName(sender), sender?.id ?: 0, 40.dp, sender?.let { pictureUrl(session.server, it.id, it.avatarUrl) })
                Column(Modifier.weight(1f)) {
                    Row {
                        Text(name, Modifier.weight(1f), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(listTime(message.createdAt), style = MaterialTheme.typography.labelLarge, color = colors.onSurfaceVariant)
                    }
                    val line = remember(message.text, query) { snippet(message.text.orEmpty(), query) }
                    Text(
                        marked(AnnotatedString(line), query, SpanStyle(fontWeight = FontWeight.Bold, color = colors.onBackground)),
                        color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        if (matches.size > RESULTS_SHOWN) item("more") {
            Text(
                "Showing the newest $RESULTS_SHOWN of ${matches.size}. Add a word to narrow it down.",
                Modifier.padding(16.dp), color = colors.onSurfaceVariant,
            )
        }
    }
}

/** Replaces the header while selecting messages. */
@Composable
private fun SelectionBar(count: Int, onClose: () -> Unit, onCopy: () -> Unit, onDelete: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onClose) { Icon(painterResource(R.drawable.ic_close), "Stop selecting") }
        Text(
            if (count == 0) "Select messages" else "$count selected", Modifier.weight(1f).padding(start = 8.dp),
            style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
        )
        IconButton(enabled = count > 0, onClick = onCopy) { Icon(painterResource(R.drawable.ic_copy), "Copy") }
        IconButton(enabled = count > 0, onClick = onDelete) { Icon(painterResource(R.drawable.ic_delete), "Delete") }
    }
}
