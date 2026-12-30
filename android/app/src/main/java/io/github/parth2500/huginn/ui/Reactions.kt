package io.github.parth2500.huginn.ui

import android.graphics.Paint
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.EmojiGroups
import io.github.parth2500.huginn.core.Message
import io.github.parth2500.huginn.core.QuickReactions
import io.github.parth2500.huginn.core.Reaction
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.emojiName
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.searchEmoji
import io.github.parth2500.huginn.core.whoReacted

/** The reactions under a bubble, with counts from two up. Tapping one shows who reacted. */
@Composable
internal fun ReactionChips(reactions: List<Reaction>, meId: Long, mine: Boolean, onOpen: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 4.dp), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        FlowRow(
            Modifier.widthIn(max = 310.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp, if (mine) Alignment.End else Alignment.Start),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            for ((emoji, userIds) in reactions) {
                val yours = meId in userIds
                val count = userIds.size
                val who = if (!yours) "$count" else if (count == 1) "from you" else "$count, with yours"
                Row(
                    Modifier.clip(CircleShape)
                        .background(if (yours) colors.primaryContainer else colors.surface)
                        .border(1.dp, if (yours) colors.primary else colors.outlineVariant, CircleShape)
                        .clickable(onClickLabel = "Show who reacted", role = Role.Button, onClick = onOpen)
                        .height(32.dp).padding(horizontal = 10.dp)
                        .semantics(mergeDescendants = true) { contentDescription = "${emojiName(emoji)}, $who" },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(emoji, Modifier.clearAndSetSemantics { }, fontSize = 16.sp)
                    if (count > 1) {
                        Text(
                            "$count", Modifier.clearAndSetSemantics { }, style = MaterialTheme.typography.labelLarge,
                            color = if (yours) colors.onPrimaryContainer else colors.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

/**
 * One emoji to choose; [chosen] is the one you have. Drawn straight onto the canvas: the picker shows about sixty
 * at once, and a [Text] for each made it slow to open.
 */
@Composable
private fun EmojiButton(char: String, name: String, chosen: Boolean, paint: Paint, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box(
        modifier.clip(CircleShape)
            .then(if (chosen) Modifier.background(colors.primaryContainer).border(2.dp, colors.primary, CircleShape) else Modifier)
            .clickable(role = Role.Button, onClickLabel = if (chosen) "Remove your reaction" else "React", onClick = onClick)
            .semantics { contentDescription = name; selected = chosen }
            .drawBehind {
                val middle = size.height / 2 - (paint.ascent() + paint.descent()) / 2
                drawIntoCanvas { it.nativeCanvas.drawText(char, size.width / 2, middle, paint) }
            },
    )
}

@Composable
private fun emojiPaint(): Paint {
    val size = with(LocalDensity.current) { 26.sp.toPx() }
    return remember(size) { Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = size; textAlign = Paint.Align.CENTER } }
}

/** An older Android draws the newest emoji as empty boxes, so those are left out. */
private val drawnEmoji by lazy { Paint().let { paint -> EmojiGroups.map { (name, all) -> name to all.filter { paint.hasGlyph(it.char) } } } }

/** The six quick reactions and a plus, on top of a message's actions. Choosing yours again takes it away. */
@Composable
internal fun QuickReactionBar(mine: String?, onReact: (String?) -> Unit, onMore: () -> Unit) {
    val paint = emojiPaint()
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
        for ((char, name) in QuickReactions) EmojiButton(char, name, char == mine, paint, Modifier.size(48.dp)) { onReact(char.takeIf { it != mine }) }
        IconButton(onClick = onMore, Modifier.size(48.dp)) { Icon(painterResource(R.drawable.ic_add), "More reactions") }
    }
}

/** Every emoji Huginn offers, in groups, with search. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun EmojiPicker(mine: String?, onDismiss: () -> Unit, onReact: (String?) -> Unit) {
    val colors = MaterialTheme.colorScheme
    var term by remember { mutableStateOf("") }
    val groups = remember(term) { searchEmoji(term, drawnEmoji) }
    val paint = emojiPaint()
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded))) {
        // Not focused at once: the keyboard would cover the emoji.
        TextField(
            term, { term = it.take(40) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            placeholder = { Text("Search emoji") }, singleLine = true, shape = RoundedCornerShape(28.dp),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = colors.surfaceContainerHigh, unfocusedContainerColor = colors.surfaceContainerHigh,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
            ),
        )
        // One height, so the sheet doesn't jump while you type; less where the phone is too short for it.
        LazyVerticalGrid(GridCells.Adaptive(48.dp), Modifier.weight(1f, fill = false).fillMaxWidth().height(400.dp).padding(horizontal = 12.dp)) {
            for ((name, all) in groups) {
                item(key = name, span = { GridItemSpan(maxLineSpan) }) {
                    Text(
                        name, Modifier.padding(start = 4.dp, top = 16.dp, bottom = 4.dp).semantics { heading() },
                        style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = colors.onSurfaceVariant,
                    )
                }
                items(all, key = { it.char }) { emoji ->
                    EmojiButton(emoji.char, emoji.name, emoji.char == mine, paint, Modifier.aspectRatio(1f)) { onReact(emoji.char.takeIf { it != mine }) }
                }
            }
            if (groups.isEmpty()) item(key = "none", span = { GridItemSpan(maxLineSpan) }) {
                Text("No emoji match that.", Modifier.padding(16.dp), color = colors.onSurfaceVariant)
            }
        }
    }
}

/** Who reacted, and with what. You come first; [onRemove] is null where you can't react any more. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ReactionsSheet(chat: Chat, message: Message, session: Session, onDismiss: () -> Unit, onRemove: (() -> Unit)?) {
    val rows = whoReacted(message, chat.members, session.userId)
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Text(
            if (rows.size == 1) "1 reaction" else "${rows.size} reactions",
            Modifier.padding(horizontal = 16.dp, vertical = 8.dp).semantics { heading() },
            style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold,
        )
        LazyColumn(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
            items(rows, key = { it.userId }) { row ->
                val person = chat.members.find { it.id == row.userId }
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Avatar(row.name ?: "?", row.userId, 40.dp, person?.let { pictureUrl(session.server, it.id, it.avatarUrl) })
                    Text(row.name ?: "Someone who left", Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                    if (row.userId == session.userId && onRemove != null) TextButton(onClick = onRemove) { Text("Remove") }
                    Text(row.emoji, Modifier.semantics { contentDescription = emojiName(row.emoji) }, fontSize = 22.sp)
                }
            }
        }
    }
}
