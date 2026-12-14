package io.github.parth2500.huginn.core

import java.time.Instant

// Mirrors web/src/app/private/helpers/chat-display.ts.

enum class Tick { SENT, DELIVERED, READ }

fun tick(messageId: Long, receipts: Receipts): Tick = when {
    messageId <= receipts.readUpTo -> Tick.READ
    messageId <= receipts.deliveredUpTo -> Tick.DELIVERED
    else -> Tick.SENT
}

fun personName(user: User?): String =
    user?.displayName?.ifEmpty { null } ?: user?.username?.ifEmpty { null } ?: "Someone"

fun chatTitle(chat: Chat, meId: Long): String {
    if (chat.kind == "self") return "Notes to self"
    val partner = if (chat.kind == "direct") chat.members.find { it.id != meId } else null
    return partner?.let(::personName) ?: chat.title ?: "Chat"
}

fun systemText(event: SystemEvent?, meId: Long, members: List<User>): String {
    val unknown = "Something changed in this chat"
    if (event == null) return unknown
    fun name(id: Long?) = members.find { it.id == id }?.let(::personName)
        ?: event.names?.get(id.toString()) ?: "Someone"
    fun person(id: Long?) = if (id == meId) "you" else name(id)
    val actor = if (event.actorId == meId) "You" else name(event.actorId)
    return when (event.type) {
        "group.created" -> "$actor created the group “${event.title}”"
        "group.renamed" -> "$actor renamed the group to “${event.title}”"
        "group.description" -> "$actor changed the group description"
        "group.photo" -> "$actor changed the group photo"
        "group.setting" -> {
            val what = when (event.setting) {
                "editInfo" -> "who can edit group info"
                "addMember" -> "who can add members"
                else -> "who can send messages"
            }
            "$actor changed $what to ${if (event.value == "all") "All members" else "Only admins"}"
        }
        "group.added" -> "$actor added ${event.userIds.orEmpty().joinToString { person(it) }}"
        "group.removed" -> "$actor removed ${person(event.userId)}"
        "group.role" -> {
            val role = when (event.role) {
                "owner" -> "the owner"
                "admin" -> "an admin"
                else -> "a member"
            }
            "$actor made ${person(event.userId)} $role"
        }
        "group.left" -> "$actor left"
        else -> unknown
    }
}

/** Deleted from your list, and nothing has arrived since (the server's rule for the list). */
private fun isHidden(chat: Chat): Boolean =
    chat.me.hiddenAt?.let { Instant.parse(chat.lastActivityAt) <= Instant.parse(it) } == true

/** The main list: pinned chats in the order they were pinned, then by newest activity. */
fun visibleChats(all: List<Chat>): List<Chat> = all
    .filter { it.me.archivedAt == null && !isHidden(it) }
    .sortedWith(
        compareBy<Chat> { if (it.me.pinnedAt != null) it.me.pinOrder ?: 0 else Int.MAX_VALUE }
            .thenByDescending { Instant.parse(it.lastActivityAt) }
            .thenByDescending { it.id },
    )
