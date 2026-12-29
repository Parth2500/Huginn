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

/**
 * The text of an encrypted message. It can be decrypted only once and the server can't send it
 * again, so it's kept apart from the synced copy, under the [hash] of its ciphertext.
 */
data class Plain(
    val hash: String,
    val chatId: Long,
    /** Who MLS says wrote it. */
    val senderId: Long,
    /** Null for one of yours until the server has given it an id. */
    val messageId: Long?,
    val clientMessageId: String?,
    val text: String,
    val excerpt: String?,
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

    /** The chat and its messages, with their [Plain] text. */
    suspend fun removeChat(id: Long)

    /** Oldest first by id, then the unconfirmed ones in the order they were written. */
    fun messages(chatId: Long): Flow<List<Stored>>
    suspend fun message(id: Long): Message?
    /** The history lines of ended calls, newest first. */
    fun callLines(): Flow<List<Message>>

    /** A message also removes the pending row with its `clientMessageId`. */
    suspend fun putMessages(messages: List<Message>)
    /** These two also remove the [Plain] text. */
    suspend fun removeMessages(ids: List<Long>)
    suspend fun clearUpTo(chatId: Long, messageId: Long)

    suspend fun plain(hash: String): Plain?
    /** One with an id replaces the rows of earlier tries to send it. */
    suspend fun putPlain(plain: Plain)
    /** Only the [Plain] text of these messages. */
    suspend fun removePlain(messageIds: List<Long>)

    suspend fun putPending(pending: Pending)
    suspend fun removePending(clientMessageId: String)
    suspend fun pending(clientMessageId: String): Pending?

    /** Marks every pending message as not sent. */
    suspend fun failSending()

    /** Chats, messages and `lastSeq`. Unsent messages and [Plain] texts stay. */
    suspend fun clearSynced()
    suspend fun wipe()
}
