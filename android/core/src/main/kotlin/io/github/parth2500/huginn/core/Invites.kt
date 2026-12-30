package io.github.parth2500.huginn.core

import kotlinx.serialization.Serializable
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** Joining a group by link (product-spec.md §4.9). */
@Serializable
data class GroupInvite(
    val id: Long,
    val code: String,
    val createdAt: String,
    /** Null: works until it is revoked. */
    val expiresAt: String? = null,
    val needsApproval: Boolean = false,
    /** How many people joined with it. */
    val joins: Int = 0,
)

@Serializable
data class JoinRequest(val user: User, val createdAt: String)

@Serializable
data class GroupInvites(val invites: List<GroupInvite>, val requests: List<JoinRequest>)

@Serializable
data class InvitePreview(
    val chatId: Long,
    val title: String? = null,
    val avatarUrl: String? = null,
    val memberCount: Int,
    val needsApproval: Boolean = false,
    /** `open`, `waiting`, `declined`, `member` or `full`. */
    val state: String,
)

/** The code in an invite link, and the server it belongs to (ends in a slash, like [Session.server]). */
data class InviteLink(val server: String, val code: String)

private val CODE = Regex("[A-Za-z0-9_-]+")

/** Reads `https://<server>/join/<code>`; null for any other address. */
fun inviteLink(text: String): InviteLink? {
    val url = text.trim().toHttpUrlOrNull() ?: return null
    val code = url.pathSegments.takeIf { it.size == 2 && it[0] == "join" }?.get(1) ?: return null
    if (!CODE.matches(code)) return null
    return serverUrl(url.toString())?.let { InviteLink(it.toString(), code) }
}

/** [server] ends in a slash. */
fun inviteUrl(server: String, code: String): String = server + "join/" + code

/** Where you stand with a group's link, when there is nothing to choose; else null. */
fun inviteStanding(state: String): String? = when (state) {
    "open" -> null
    "waiting" -> "You asked to join. The group shows up in your chats once an admin lets you in."
    "declined" -> "An admin turned down your request, so this link won't let you in."
    "full" -> "This group is full. Ask an admin to make room, then open the link again."
    "member" -> "You're already in this group."
    else -> "Update Huginn to use this link."
}

/** For the group's admins, over the chat; null when nobody is waiting. */
fun joinRequestsText(count: Int?): String? = when {
    count == null || count <= 0 -> null
    count == 1 -> "1 person wants to join"
    else -> "$count people want to join"
}
