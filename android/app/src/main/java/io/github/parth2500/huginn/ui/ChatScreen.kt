package io.github.parth2500.huginn.ui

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
import androidx.compose.material3.CircularProgressIndicator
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
@Composable
fun ChatScreen(store: ChatStore, engine: SyncEngine, session: Session, chatId: Long, onBack: () -> Unit) {
    val meId = session.userId
    val chat by remember(chatId) { store.chats().map { all -> all.find { it.id == chatId } } }.collectAsState(null)
    val stored by remember(chatId) { store.messages(chatId) }.collectAsState(null)
    val status by engine.status.collectAsState()
    val hasOlder by engine.hasOlder.collectAsState()

    DisposableEffect(chatId) {
        engine.open(chatId)
        onDispose { engine.close() }
    }

    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
        Header(chat, session, onBack)
        StatusStrip(status)
        val list = stored
        val current = chat
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
            when {
                // A chat with a preview has messages: still on their way, not "none".
                list == null || current == null ||
                    (list.isEmpty() && (status == Status.CONNECTING || status == Status.ONLINE && current.lastMessage != null)) ->
                    CircularProgressIndicator(Modifier.semantics { contentDescription = "Loading messages" })
                list.isEmpty() -> Text(
                    if (status == Status.ONLINE) "No messages yet. Say hello." else "No messages on this phone yet.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                else -> Messages(current, list, meId, engine, hasOlder && status == Status.ONLINE)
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
                Composer(chatId) { engine.send(chatId, it) }
            }
        }
    }
}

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
private fun Messages(chat: Chat, list: List<Stored>, meId: Long, engine: SyncEngine, showOlder: Boolean) {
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
            Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                if (older == null || dayLabel(older.at()) != day) Chip(day)
                when (item) {
                    is Stored.Sent ->
                        if (item.message.kind == "system") {
                            Note(systemText(item.message.system, meId, chat.members))
                        } else {
                            Bubble(chat, item.message, meId)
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
private fun BubbleBox(mine: Boolean, sender: (@Composable () -> Unit)? = null, content: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth(), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        val shape = RoundedCornerShape(
            topStart = 18.dp, topEnd = 18.dp,
            bottomStart = if (mine) 18.dp else 4.dp, bottomEnd = if (mine) 4.dp else 18.dp,
        )
        Column(
            Modifier.widthIn(max = 310.dp).clip(shape)
                .background(if (mine) IndigoBadge else MaterialTheme.colorScheme.surfaceVariant)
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
private fun Bubble(chat: Chat, message: Message, meId: Long) {
    val mine = message.sender?.id == meId
    val colors = MaterialTheme.colorScheme
    val ink = if (mine) Color.White else colors.onSurface
    val soft = if (mine) Color.White.copy(alpha = 0.75f) else colors.onSurfaceVariant
    BubbleBox(
        mine,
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
            Text(if (item.pending.failed) "" else "Sending…", style = MaterialTheme.typography.labelSmall, color = soft)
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
private fun Composer(chatId: Long, onSend: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    var text by rememberSaveable(chatId) { mutableStateOf("") }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        OutlinedTextField(
            text, { text = it.take(MAX_LENGTH) },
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
            onClick = {
                onSend(text)
                text = ""
            },
            enabled = text.isNotBlank(),
            modifier = Modifier.size(56.dp),
            colors = IconButtonDefaults.iconButtonColors(
                containerColor = IndigoBadge, contentColor = Color.White,
                disabledContainerColor = colors.surfaceVariant, disabledContentColor = colors.onSurfaceVariant,
            ),
        ) { Icon(painterResource(R.drawable.ic_send), "Send") }
    }
}
