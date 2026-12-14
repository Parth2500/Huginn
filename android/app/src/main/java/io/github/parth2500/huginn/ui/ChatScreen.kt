package io.github.parth2500.huginn.ui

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
import androidx.compose.foundation.isSystemInDarkTheme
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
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
import io.github.parth2500.huginn.core.composerNotice
import io.github.parth2500.huginn.core.dayLabel
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.richText
import io.github.parth2500.huginn.core.systemText
import io.github.parth2500.huginn.core.tick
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
fun ChatScreen(store: ChatStore, engine: SyncEngine, session: Session, chatId: Long, onBack: () -> Unit) {
    val meId = session.userId
    val chat by remember(chatId) { store.chats().map { all -> all.find { it.id == chatId } } }.collectAsState(null)
    val stored by remember(chatId) { store.messages(chatId) }.collectAsState(null)
    val status by engine.status.collectAsState()
    val hasOlder by engine.hasOlder.collectAsState()

    var actionsFor by remember(chatId) { mutableStateOf<Message?>(null) }
    var deleting by remember(chatId) { mutableStateOf<Message?>(null) }
    var replyingTo by rememberSaveable(chatId) { mutableStateOf<Long?>(null) }
    var editing by rememberSaveable(chatId) { mutableStateOf<Long?>(null) }
    var draft by rememberSaveable(chatId) { mutableStateOf("") }
    var editText by rememberSaveable(chatId) { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    fun report(problem: String?) {
        if (problem == null) return
        val text = if (problem == "Not connected" || problem == "Timed out") "No connection. Try again when you're back." else problem
        Toast.makeText(context, text, Toast.LENGTH_LONG).show()
    }
    fun find(id: Long?) = stored?.filterIsInstance<Stored.Sent>()?.find { it.message.id == id }?.message

    DisposableEffect(chatId) {
        engine.open(chatId)
        onDispose { engine.close(chatId) }
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding().navigationBarsPadding().imePadding()) {
        Header(chat, session, onBack)
        StatusStrip(status)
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
                else -> Messages(current, list, meId, engine, hasOlder && status == Status.ONLINE) { actionsFor = it }
            }
        }
        if (current != null) {
            val notice = composerNotice(current)
            if (notice != null) {
                Text(
                    notice, Modifier.fillMaxWidth().padding(16.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center,
                )
            } else {
                val edited = find(editing)
                val quoted = find(replyingTo)
                Composer(
                    text = if (edited != null) editText else draft,
                    onText = { if (edited != null) editText = it else draft = it },
                    banner = when {
                        edited != null -> "Editing" to plainText(edited.text.orEmpty())
                        quoted != null -> "Replying to ${quoteName(current, quoted.sender?.id, meId)}" to plainText(quoted.text.orEmpty())
                        else -> null
                    },
                    onCancel = { editing = null; replyingTo = null },
                ) {
                    if (edited != null) {
                        val text = editText
                        scope.launch {
                            val problem = engine.edit(edited.id, text)
                            if (problem == null) editing = null else report(problem)
                        }
                    } else {
                        engine.send(chatId, draft, quoted?.id)
                        draft = ""
                        replyingTo = null
                    }
                }
            }
        }
    }

    val current = chat
    val picked = actionsFor
    if (current != null && picked != null) {
        ModalBottomSheet(onDismissRequest = { actionsFor = null }) {
            @Composable
            fun action(label: String, onClick: () -> Unit) = ListItem(
                headlineContent = { Text(label) },
                modifier = Modifier.clickable(role = Role.Button) { actionsFor = null; onClick() },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
            )
            if (!picked.deleted) {
                if (composerNotice(current) == null) action("Reply") { editing = null; replyingTo = picked.id }
                action("Copy text") {
                    context.getSystemService(ClipboardManager::class.java)
                        .setPrimaryClip(ClipData.newPlainText("Message", picked.text.orEmpty()))
                }
                if (canEdit(picked, meId)) {
                    action("Edit") { replyingTo = null; editText = picked.text.orEmpty(); editing = picked.id }
                }
            }
            action("Delete") { deleting = picked }
            Spacer(Modifier.height(16.dp))
        }
    }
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
private fun Header(chat: Chat?, session: Session, onBack: () -> Unit) {
    val meId = session.userId
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        IconButton(onClick = onBack, Modifier.background(colors.surface, CircleShape).border(1.dp, colors.outlineVariant, CircleShape)) {
            Icon(painterResource(R.drawable.ic_back), "Back")
        }
        if (chat == null) return@Row
        val title = chatTitle(chat, meId)
        val partner = chat.members.find { it.id != meId }
        Row(
            Modifier.weight(1f).background(colors.surface, CircleShape).border(1.dp, colors.outlineVariant, CircleShape).padding(8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (chat.kind == "self") {
                NotesAvatar(36.dp)
            } else {
                Avatar(
                    title, if (chat.kind == "direct") partner?.id ?: chat.id else chat.id, 36.dp,
                    partner?.takeIf { chat.kind == "direct" }?.let { pictureUrl(session.server, it.id, it.avatarUrl) },
                )
            }
            Column {
                Text(
                    title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                val under = when (chat.kind) {
                    "self" -> "Only you can see this"
                    "direct" -> partner?.let { "@${it.username}" }
                    else -> if (chat.members.size == 1) "1 member" else "${chat.members.size} members"
                }
                under?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant) }
            }
        }
    }
}

@Composable
private fun Messages(
    chat: Chat, list: List<Stored>, meId: Long, engine: SyncEngine, showOlder: Boolean, onActions: (Message) -> Unit,
) {
    val state = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var loading by remember(chat.id) { mutableStateOf(false) }
    // Newest first, drawn from the bottom up.
    val rows = remember(list) { list.asReversed() }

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

    LazyColumn(
        Modifier.fillMaxSize(), state = state, reverseLayout = true,
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
    ) {
        items(rows.size, key = { rows[it].key() }) { index ->
            val item = rows[index]
            val day = dayLabel(item.at())
            val older = rows.getOrNull(index + 1)
            Column(Modifier.animateItem().fillMaxWidth().padding(top = 8.dp)) {
                if (older == null || dayLabel(older.at()) != day) Chip(day)
                when (item) {
                    is Stored.Sent ->
                        if (item.message.kind == "system") {
                            Note(systemText(item.message.system, meId, chat.members))
                        } else {
                            Bubble(chat, item.message, meId) { onActions(item.message) }
                        }
                    is Stored.Waiting -> Waiting(item, onRetry = { engine.retry(item.pending.clientMessageId) })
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
    mine: Boolean, sender: (@Composable () -> Unit)? = null, onLongPress: (() -> Unit)? = null, content: @Composable () -> Unit,
) {
    Box(Modifier.fillMaxWidth(), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        val shape = RoundedCornerShape(
            topStart = 18.dp, topEnd = 18.dp,
            bottomStart = if (mine) 18.dp else 4.dp, bottomEnd = if (mine) 4.dp else 18.dp,
        )
        Column(
            Modifier.widthIn(max = 310.dp).clip(shape)
                .background(if (mine) IndigoBadge else MaterialTheme.colorScheme.surfaceVariant)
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
private fun Bubble(chat: Chat, message: Message, meId: Long, onLongPress: () -> Unit) {
    val mine = message.sender?.id == meId
    val colors = MaterialTheme.colorScheme
    val ink = if (mine) Color.White else colors.onSurface
    val soft = if (mine) Color.White.copy(alpha = 0.75f) else colors.onSurfaceVariant
    BubbleBox(
        mine,
        onLongPress = onLongPress,
        sender = if (chat.kind != "group" || mine) null else {
            {
                val id = message.sender?.id ?: 0
                Text(
                    personName(chat.members.find { it.id == id } ?: message.sender), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold,
                    color = (if (isSystemInDarkTheme()) DarkNames else LightNames)[tone(id)],
                )
            }
        },
    ) {
        message.replyTo?.takeUnless { message.deleted }?.let { quote ->
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(ink.copy(alpha = 0.12f))
                    .padding(horizontal = 8.dp, vertical = 4.dp),
            ) {
                Text(quoteName(chat, quote.senderId, meId), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = ink)
                Text(
                    quote.excerpt?.let(::plainText) ?: "Deleted message", color = soft,
                    style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (message.deleted) {
            Text(tombstone(message, meId), color = soft, fontStyle = FontStyle.Italic)
        } else {
            Formatted(message.text.orEmpty(), ink)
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
private fun Waiting(item: Stored.Waiting, onRetry: () -> Unit) {
    val soft = Color.White.copy(alpha = 0.75f)
    Column(horizontalAlignment = Alignment.End, modifier = Modifier.fillMaxWidth()) {
        BubbleBox(mine = true) {
            Formatted(item.pending.text, Color.White)
            if (!item.pending.failed) Orb(OrbState.Working, size = 20.dp, color = soft, label = "Sending")
        }
        if (item.pending.failed) {
            Text(
                "Not sent · Retry",
                Modifier.minimumInteractiveComponentSize().clickable(role = Role.Button, onClick = onRetry).padding(horizontal = 8.dp, vertical = 12.dp),
                style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.error,
            )
        }
    }
}

@Composable
private fun Formatted(text: String, color: Color) {
    val annotated = remember(text) {
        buildAnnotatedString {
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
    }
    Text(annotated, color = color, style = MaterialTheme.typography.bodyLarge)
}

@Composable
private fun Composer(
    text: String,
    onText: (String) -> Unit,
    banner: Pair<String, String>?,
    onCancel: () -> Unit,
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
            maxLines = 5,
            shape = RoundedCornerShape(26.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = colors.surface,
                unfocusedContainerColor = colors.surface,
                unfocusedBorderColor = colors.outlineVariant,
            ),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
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
