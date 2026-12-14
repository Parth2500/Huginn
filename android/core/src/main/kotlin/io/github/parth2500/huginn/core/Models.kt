package io.github.parth2500.huginn.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

// The server's shapes (api/src/chat/chat.types.ts), only the fields used. Dates stay ISO-8601 text.
val HuginnJson: Json = Json { ignoreUnknownKeys = true }

@Serializable
data class User(
    @SerialName("Id") val id: Long,
    val username: String,
    val displayName: String? = null,
    val avatarUrl: String? = null,
    val role: String? = null,
)

/** How far one other person got with your message. Times are missing for people who hide them. */
@Serializable
data class InfoEntry(
    val user: User,
    val delivered: Boolean,
    val deliveredAt: String? = null,
    val read: Boolean,
    val readAt: String? = null,
)

@Serializable
data class MessageInfo(val entries: List<InfoEntry>, val readCount: Int)

/** One change to your own view of some chats: the server takes exactly one at a time. */
sealed interface ChatChange {
    data class Pin(val on: Boolean) : ChatChange
    data class Archive(val on: Boolean) : ChatChange
    /** "8h", "1w", "always", or null to unmute. */
    data class Mute(val duration: String?) : ChatChange
    data class Unread(val on: Boolean) : ChatChange
    data object Clear : ChatChange
    data object Delete : ChatChange
}

/** One class for every event: [type] says which of the optional fields are set. */
@Serializable
data class SystemEvent(
    val type: String,
    val actorId: Long,
    val names: Map<String, String>? = null,
    val title: String? = null,
    val setting: String? = null,
    val value: String? = null,
    val userIds: List<Long>? = null,
    val userId: Long? = null,
    val role: String? = null,
)

@Serializable
data class Message(
    val id: Long,
    val chatId: Long,
    val clientMessageId: String? = null,
    val sender: User? = null,
    val kind: String,
    val text: String? = null,
    val system: SystemEvent? = null,
    val createdAt: String,
    val editedAt: String? = null,
    val deleted: Boolean = false,
    val deletedById: Long? = null,
    val replyTo: Reply? = null,
)

/** What a reply quotes; no excerpt once the original is deleted. */
@Serializable
data class Reply(val id: Long, val senderId: Long? = null, val excerpt: String? = null)

@Serializable
data class ChatState(
    val role: String = "member",
    val status: String = "active",
    val pinnedAt: String? = null,
    val pinOrder: Int? = null,
    val archivedAt: String? = null,
    val mutedUntil: String? = null,
    val markedUnread: Boolean = false,
    val lastDeliveredMessageId: Long = 0,
    val lastReadMessageId: Long = 0,
    val clearedBeforeMessageId: Long = 0,
    val hiddenAt: String? = null,
)

@Serializable
data class Receipts(val deliveredUpTo: Long = 0, val readUpTo: Long = 0)

/** Who may send in a group: "all" or "admins". */
@Serializable
data class Policies(val send: String = "all")

@Serializable
data class Chat(
    val id: Long,
    val kind: String,
    val title: String? = null,
    val members: List<User>,
    val lastMessage: Message? = null,
    val unreadCount: Int = 0,
    val me: ChatState,
    val receipts: Receipts = Receipts(),
    val policies: Policies = Policies(),
    val lastActivityAt: String,
    val avatarUrl: String? = null,
)

@Serializable
data class Update(val seq: Long, val type: String, val data: JsonObject)
