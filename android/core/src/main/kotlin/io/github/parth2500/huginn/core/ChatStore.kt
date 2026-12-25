package io.github.parth2500.huginn.core

import kotlinx.coroutines.flow.Flow

/** A message of yours the server hasn't confirmed yet. */
data class Pending(
    val clientMessageId: String,
    val chatId: Long,
    val text: String,
    val createdAt: String,
    val failed: Boolean,
    val replyTo: Long? = null,
)

sealed interface Stored {
    data class Sent(val message: Message) : Stored
    data class Waiting(val pending: Pending) : Stored
}

/** What the phone keeps. Screens read only from here. */
interface ChatStore {
    /** All or nothing, and one at a time: used for every read-then-write. */
    suspend fun <T> transaction(block: suspend () -> T): T

    suspend fun lastSeq(): Long?
    suspend fun setLastSeq(seq: Long)

    fun chats(): Flow<List<Chat>>
    suspend fun chat(id: Long): Chat?
    suspend fun putChats(chats: List<Chat>)

    /** The chat and its messages. */
    suspend fun removeChat(id: Long)

    /** Oldest first by id, then the unconfirmed ones in the order they were written. */
    fun messages(chatId: Long): Flow<List<Stored>>
    suspend fun message(id: Long): Message?
    /** The history lines of ended calls, newest first. */
    fun callLines(): Flow<List<Message>>

    /** A message also removes the pending row with its `clientMessageId`. */
    suspend fun putMessages(messages: List<Message>)
    suspend fun removeMessages(ids: List<Long>)
    suspend fun clearUpTo(chatId: Long, messageId: Long)

    suspend fun putPending(pending: Pending)
    suspend fun removePending(clientMessageId: String)
    suspend fun pending(clientMessageId: String): Pending?

    /** Marks every pending message as not sent. */
    suspend fun failSending()

    /** Chats, messages and `lastSeq`. Unsent messages stay. */
    suspend fun clearSynced()
    suspend fun wipe()
}
