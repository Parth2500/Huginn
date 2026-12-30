package io.github.parth2500.huginn.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

// The server's shapes (api/src/chat/chat.types.ts), only the fields used. Dates stay ISO-8601 text.
val HuginnJson: Json = Json { ignoreUnknownKeys = true }

@Serializable
data class User(
    @SerialName("Id") val id: Long,
    val username: String,
    val displayName: String? = null,
    val avatarUrl: String? = null,
    val role: String? = null,
    /** They deleted their account: only their id means anything, and [displayName] says so. */
    val deleted: Boolean = false,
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
    /** Accepts a message request. */
    data object Accept : ChatChange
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
    /** `call.ended`: which call, who rang, how it ended (`completed`, `declined`, `missed`, `failed`) and talk time. */
    val callId: Long? = null,
    val callerId: Long? = null,
    val reason: String? = null,
    val seconds: Long? = null,
)

/** One audio call. [state] is `ringing`, `active` or `ended`; [reason] is set once it has ended. */
@Serializable
data class Call(
    val id: Long,
    val chatId: Long,
    val callerId: Long,
    val calleeId: Long,
    val state: String,
    val reason: String? = null,
    val startedAt: String,
    val answeredAt: String? = null,
    val endedAt: String? = null,
)

/** A relay the voice can go through, with credentials that expire within the hour. */
@Serializable
data class IceServer(val urls: List<String>, val username: String, val credential: String)

/** The call this phone is in or ringing for, and the other person. */
data class CallState(val call: Call, val peer: User, val incoming: Boolean)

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
    /** An encrypted message this phone couldn't read (yet); once read, [text] is set instead. */
    val ciphertext: String? = null,
    /** The emoji first used comes first. */
    val reactions: List<Reaction> = emptyList(),
)

/** One emoji on a message and who chose it, in the order they did. */
@Serializable
data class Reaction(val emoji: String, val userIds: List<Long>)

/** The MLS group of an encrypted chat, and its epoch when the server sent this. */
@Serializable
data class MlsInfo(val groupId: String, val epoch: Long)

/** What to notify about a new message. No title or body with previews off, and no body when it is encrypted. */
@Serializable
data class MessageNotice(
    val chatId: Long,
    val messageId: Long,
    val title: String? = null,
    val body: String? = null,
    val encrypted: Boolean = false,
    val sound: Boolean = true,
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
    /** Direct chats: you blocked the other person. */
    val blocked: Boolean = false,
    /** Direct chats: your first message is still a request they haven't accepted. */
    val awaitingAcceptance: Boolean = false,
)

@Serializable
data class Receipts(val deliveredUpTo: Long = 0, val readUpTo: Long = 0)

/** Who may do each thing in a group: "all" or "admins". The defaults are the server's. */
@Serializable
data class Policies(val send: String = "all", val editInfo: String = "admins", val addMember: String = "admins")

/** One change to a group. */
sealed interface GroupChange {
    data class Info(val title: String, val description: String) : GroupChange
    data class Add(val userIds: List<Long>) : GroupChange
    data class Remove(val userId: Long) : GroupChange
    data class Role(val userId: Long, val admin: Boolean) : GroupChange
    /** An owner with others left behind names who takes over. */
    data class Leave(val newOwnerId: Long?) : GroupChange
    data object Delete : GroupChange
}

/** What anyone may see about a person. */
@Serializable
data class Profile(
    @SerialName("Id") val id: Long,
    val username: String,
    val displayName: String? = null,
    val avatarUrl: String? = null,
    val bio: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
)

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
    val description: String? = null,
    val createdAt: String? = null,
    /** Set when the chat is encrypted, which never changes. */
    val mls: MlsInfo? = null,
    /** People waiting for an admin to let them in; 0 for everyone else. Null: this server has no invite links. */
    val joinRequests: Int? = null,
)

@Serializable
data class Update(val seq: Long, val type: String, val data: JsonObject)

/** Your settings, the same on every device (product-spec §5.4, §6.2 and §7). Null: this server doesn't have it. */
@Serializable
data class Privacy(
    val lastSeenVisibility: String = "contacts",
    val photoVisibility: String = "everyone",
    val groupAddPolicy: String = "contacts",
    /** Who may ring you: `everyone`, `contacts` or `nobody`. */
    val callPolicy: String = "contacts",
    val readReceipts: Boolean = true,
    val keepArchived: Boolean = true,
    val enterToSend: Boolean = true,
    /** Off lets first messages from strangers straight into your chats. */
    val messageRequests: Boolean? = null,
    /** `system`, `light` or `dark`. */
    val theme: String? = null,
    /** `small`, `default` or `large`. */
    val textSize: String? = null,
    val notifyPreviews: Boolean = true,
    val notifySounds: Boolean = true,
    /** `all`, or `mentions` for only replies to you. */
    val groupNotifyMode: String = "all",
    val mentionsBreakMute: Boolean = true,
    val dndUntil: String? = null,
    /** Do not disturb every day from [quietStart] to [quietEnd] ("HH:MM"), on [quietZone]'s clock. */
    val quietHours: Boolean = false,
    val quietStart: String = "22:00",
    val quietEnd: String = "07:00",
    /** An IANA time zone; null until quiet hours are first turned on. */
    val quietZone: String? = null,
)

/** One signed-in device: a session on the server. */
@Serializable
data class Device(
    val id: String,
    val userAgent: String? = null,
    val provider: String = "local",
    val createdAt: String,
    val lastUsedAt: String,
    val current: Boolean = false,
)

/** What someone's privacy lets you know: whether they are online, and when they were last seen. */
data class Presence(val online: Boolean, val lastSeenAt: String?)

internal fun presence(data: JsonObject) =
    Presence(data.getValue("online").jsonPrimitive.boolean, data["lastSeenAt"]?.jsonPrimitive?.contentOrNull)

/** What the Account page shows: how you sign in. */
data class AccountInfo(val email: String?, val hasPassword: Boolean, val heimdallLinked: Boolean, val heimdallAvailable: Boolean)
