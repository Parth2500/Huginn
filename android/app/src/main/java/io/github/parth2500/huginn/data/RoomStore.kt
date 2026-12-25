package io.github.parth2500.huginn.data

import androidx.room.withTransaction
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.HuginnJson
import io.github.parth2500.huginn.core.Message
import io.github.parth2500.huginn.core.Pending
import io.github.parth2500.huginn.core.Plain
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.Stored
import io.github.parth2500.huginn.core.upgradeCache
import java.nio.ByteBuffer
import java.security.MessageDigest
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map

private const val SEQ = "seq"
private const val USER = "userId"
private const val SERVER = "server"
private const val CACHE = "cacheVersion"

class RoomStore(private val db: HuginnDatabase) : ChatStore {
    private val dao = db.dao()

    /** Whether these are this person's messages. Ids repeat between servers, so the server counts too. */
    suspend fun belongsTo(session: Session) =
        dao.meta(USER) == session.userId && dao.meta(SERVER) == serverId(session)

    suspend fun setOwner(session: Session) {
        dao.putMeta(MetaRow(USER, session.userId))
        dao.putMeta(MetaRow(SERVER, serverId(session)))
    }

    private fun serverId(session: Session) =
        ByteBuffer.wrap(MessageDigest.getInstance("SHA-256").digest(session.server.encodeToByteArray())).long

    /** Before anything reads the cache: see [CACHE_VERSION]. */
    suspend fun upgrade() = transaction { dao.putMeta(MetaRow(CACHE, upgradeCache(this, dao.meta(CACHE)))) }

    override suspend fun <T> transaction(block: suspend () -> T): T = db.withTransaction { block() }

    override suspend fun lastSeq() = dao.meta(SEQ)
    override suspend fun setLastSeq(seq: Long) = dao.putMeta(MetaRow(SEQ, seq))

    override fun chats(): Flow<List<Chat>> = dao.chats().map { rows -> rows.map { it.chat() } }
    override suspend fun chat(id: Long) = dao.chat(id)?.chat()
    override suspend fun putChats(chats: List<Chat>) =
        dao.putChats(chats.map { ChatRow(it.id, HuginnJson.encodeToString(Chat.serializer(), it)) })

    override suspend fun removeChat(id: Long) = db.withTransaction {
        dao.removeChat(id)
        dao.clearUpTo(id, Long.MAX_VALUE)
        dao.removeChatPlain(id)
    }

    override fun messages(chatId: Long): Flow<List<Stored>> =
        combine(dao.messages(chatId), dao.pending(chatId)) { sent, waiting ->
            sent.map { Stored.Sent(it.message()) } + waiting.map { Stored.Waiting(it.pending()) }
        }

    override suspend fun message(id: Long) = dao.message(id)?.message()

    override fun callLines(): Flow<List<Message>> = dao.callLines().map { rows -> rows.map { it.message() } }

    override suspend fun putMessages(messages: List<Message>) = db.withTransaction {
        dao.putMessages(messages.map { MessageRow(it.id, it.chatId, it.clientMessageId, HuginnJson.encodeToString(Message.serializer(), it)) })
        dao.removePending(messages.mapNotNull { it.clientMessageId })
    }

    override suspend fun removeMessages(ids: List<Long>) = db.withTransaction {
        dao.removeMessages(ids)
        dao.removePlain(ids)
    }

    override suspend fun clearUpTo(chatId: Long, messageId: Long) = db.withTransaction {
        dao.clearUpTo(chatId, messageId)
        dao.clearPlainUpTo(chatId, messageId)
    }

    override suspend fun plain(hash: String) =
        dao.plain(hash)?.run { Plain(hash, chatId, senderId, messageId, clientMessageId, text, excerpt) }

    override suspend fun putPlain(plain: Plain) = db.withTransaction {
        with(plain) {
            if (messageId != null) clientMessageId?.let { dao.removeTries(it) }
            dao.putPlain(PlainRow(hash, chatId, senderId, messageId, clientMessageId, text, excerpt))
        }
    }

    override suspend fun removePlain(messageIds: List<Long>) = dao.removePlain(messageIds)

    override suspend fun removePending(clientMessageId: String) = dao.removePending(listOf(clientMessageId))
    override suspend fun putPending(pending: Pending) = with(pending) {
        dao.putPending(PendingRow(clientMessageId, chatId, text, createdAt, failed, replyTo))
    }

    override suspend fun pending(clientMessageId: String) = dao.pendingById(clientMessageId)?.pending()
    override suspend fun failSending() = dao.failPending()

    override suspend fun clearSynced() = db.withTransaction {
        dao.removeChats()
        dao.removeAllMessages()
        dao.removeMeta(SEQ)
    }

    override suspend fun wipe() = db.withTransaction {
        clearSynced()
        dao.removeAllPending()
        dao.removeAllPlain()
        dao.removeMeta(USER)
        dao.removeMeta(SERVER)
    }

    private fun ChatRow.chat() = HuginnJson.decodeFromString(Chat.serializer(), json)
    private fun MessageRow.message() = HuginnJson.decodeFromString(Message.serializer(), json)
    private fun PendingRow.pending() = Pending(clientMessageId, chatId, text, createdAt, failed, replyTo)
}
