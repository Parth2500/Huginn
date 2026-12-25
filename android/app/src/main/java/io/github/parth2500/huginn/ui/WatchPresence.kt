package io.github.parth2500.huginn.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.SyncEngine

/** Keeps `engine.online` and `engine.lastSeen` up to date about [userIds] while the caller is on screen. */
@Composable
fun WatchPresence(engine: SyncEngine, userIds: List<Long>) {
    DisposableEffect(engine, userIds) {
        engine.watch(userIds)
        onDispose { engine.unwatch(userIds) }
    }
}

/** Everyone in the chat but you. */
fun otherIds(chat: Chat, meId: Long) = chat.members.map { it.id }.filter { it != meId }
