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

@Database(entities = [ChatRow::class, MessageRow::class, PendingRow::class, MetaRow::class], version = 2, exportSchema = true, autoMigrations = [AutoMigration(from = 1, to = 2)])
abstract class HuginnDatabase : RoomDatabase() {
    abstract fun dao(): HuginnDao
}
