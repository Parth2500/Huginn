package io.github.parth2500.huginn.data

import androidx.room.AutoMigration
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

// Chats and messages are kept as the server's JSON; columns are only what queries need.

@Entity(tableName = "chat")
data class ChatRow(@PrimaryKey val id: Long, val json: String)

@Entity(tableName = "message", indices = [Index("chatId", "id")])
data class MessageRow(@PrimaryKey val id: Long, val chatId: Long, val clientMessageId: String?, val json: String)

@Entity(tableName = "pending")
data class PendingRow(
    @PrimaryKey val clientMessageId: String,
    val chatId: Long,
    val text: String,
    val createdAt: String,
    val failed: Boolean,
    val replyTo: Long? = null,
)

/** See [io.github.parth2500.huginn.core.Plain]. */
@Entity(tableName = "plain", indices = [Index("messageId"), Index("chatId")])
data class PlainRow(
    @PrimaryKey val hash: String,
    val chatId: Long,
    val senderId: Long,
    val messageId: Long?,
    val clientMessageId: String?,
    val text: String,
    val excerpt: String?,
)

@Entity(tableName = "meta")
data class MetaRow(@PrimaryKey val key: String, val value: Long)

@Dao
interface HuginnDao {
    @Query("SELECT * FROM chat") fun chats(): Flow<List<ChatRow>>
    @Query("SELECT * FROM chat WHERE id = :id") suspend fun chat(id: Long): ChatRow?
    @Upsert suspend fun putChats(rows: List<ChatRow>)
    @Query("DELETE FROM chat WHERE id = :id") suspend fun removeChat(id: Long)
    @Query("DELETE FROM chat") suspend fun removeChats()

    @Query("SELECT * FROM message WHERE chatId = :chatId ORDER BY id") fun messages(chatId: Long): Flow<List<MessageRow>>
    @Query("SELECT * FROM message WHERE id = :id") suspend fun message(id: Long): MessageRow?
    // shortcut: matches the stored JSON text; a column of its own if calls ever need real queries.
    @Query("SELECT * FROM message WHERE json LIKE '%\"type\":\"call.ended\"%' ORDER BY id DESC LIMIT 200") fun callLines(): Flow<List<MessageRow>>
    @Upsert suspend fun putMessages(rows: List<MessageRow>)
    @Query("DELETE FROM message WHERE id IN (:ids)") suspend fun removeMessages(ids: List<Long>)
    @Query("DELETE FROM message WHERE chatId = :chatId AND id <= :upTo") suspend fun clearUpTo(chatId: Long, upTo: Long)
    @Query("DELETE FROM message") suspend fun removeAllMessages()

    @Query("SELECT * FROM plain WHERE hash = :hash") suspend fun plain(hash: String): PlainRow?
    @Upsert suspend fun putPlain(row: PlainRow)
    @Query("DELETE FROM plain WHERE clientMessageId = :clientMessageId AND messageId IS NULL") suspend fun removeTries(clientMessageId: String)
    @Query("DELETE FROM plain WHERE messageId IN (:ids)") suspend fun removePlain(ids: List<Long>)
    @Query("DELETE FROM plain WHERE chatId = :chatId AND messageId <= :upTo") suspend fun clearPlainUpTo(chatId: Long, upTo: Long)
    @Query("DELETE FROM plain WHERE chatId = :chatId") suspend fun removeChatPlain(chatId: Long)
    @Query("DELETE FROM plain") suspend fun removeAllPlain()

    // rowid keeps the order they were written.
    @Query("SELECT * FROM pending WHERE chatId = :chatId ORDER BY rowid") fun pending(chatId: Long): Flow<List<PendingRow>>
    @Query("SELECT * FROM pending WHERE clientMessageId = :id") suspend fun pendingById(id: String): PendingRow?
    @Upsert suspend fun putPending(row: PendingRow)
    @Query("DELETE FROM pending WHERE clientMessageId IN (:ids)") suspend fun removePending(ids: List<String>)
    @Query("UPDATE pending SET failed = 1") suspend fun failPending()
    @Query("DELETE FROM pending") suspend fun removeAllPending()

    @Query("SELECT value FROM meta WHERE `key` = :key") suspend fun meta(key: String): Long?
    @Upsert suspend fun putMeta(row: MetaRow)
    @Query("DELETE FROM meta WHERE `key` = :key") suspend fun removeMeta(key: String)
}

@Database(entities = [ChatRow::class, MessageRow::class, PendingRow::class, PlainRow::class, MetaRow::class], version = 3, exportSchema = true, autoMigrations = [AutoMigration(from = 1, to = 2), AutoMigration(from = 2, to = 3)])
abstract class HuginnDatabase : RoomDatabase() {
    abstract fun dao(): HuginnDao
}
