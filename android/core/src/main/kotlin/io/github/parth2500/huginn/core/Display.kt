package io.github.parth2500.huginn.core

import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs

// Mirrors web/src/app/private/helpers/chat-display.ts.

enum class Tick { SENT, DELIVERED, READ }

fun tick(messageId: Long, receipts: Receipts): Tick = when {
    messageId <= receipts.readUpTo -> Tick.READ
    messageId <= receipts.deliveredUpTo -> Tick.DELIVERED
    else -> Tick.SENT
}

fun personName(user: User?): String =
    user?.displayName?.ifEmpty { null } ?: user?.username?.ifEmpty { null } ?: "Someone"

/** "@maya", or null for someone who deleted their account: that name is nobody's now. */
fun handle(user: User?): String? = user?.takeIf { !it.deleted }?.let { "@${it.username}" }

/** The other person in a direct chat. */
fun partnerOf(chat: Chat, meId: Long): User? = if (chat.kind == "direct") chat.members.find { it.id != meId } else null

/** Direct chats with someone who still has an account. */
fun contactChats(chats: List<Chat>, meId: Long): List<Chat> = chats.filter { partnerOf(it, meId)?.deleted == false }

fun chatTitle(chat: Chat, meId: Long): String {
    if (chat.kind == "self") return "Notes to self"
    return partnerOf(chat, meId)?.let(::personName) ?: chat.title ?: "Chat"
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
        "group.joined" -> "$actor joined with an invite link"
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
        "call.ended" -> when (event.reason) {
            "missed" -> "Missed call"
            "declined" -> "Declined call"
            "completed" -> "Call · ${callDuration(event.seconds ?: 0)}"
            else -> "Call dropped"
        }
        else -> unknown
    }
}

/** Talk time as a phone shows it: `0:07`, `4:05`, `1:02:05`. */
fun callDuration(seconds: Long): String {
    val hours = seconds / 3600
    val minutes = seconds % 3600 / 60
    val rest = seconds % 60
    return if (hours > 0) "%d:%02d:%02d".format(hours, minutes, rest) else "%d:%02d".format(minutes, rest)
}

/** Deleted from your list, and nothing has arrived since (the server's rule for the list). */
private fun isHidden(chat: Chat): Boolean =
    chat.me.hiddenAt?.let { Instant.parse(chat.lastActivityAt) <= Instant.parse(it) } == true

/** A first message from someone you don't share a chat with, waiting for you to accept it. */
fun isRequest(chat: Chat) = chat.me.status == "request"

/** The words of a message, or why there are none. */
fun messageText(message: Message) = message.text ?: if (message.ciphertext != null) "Couldn't decrypt this message" else ""

/** Message requests, newest first. A deleted one is gone until the sender writes again. */
fun requestChats(all: List<Chat>): List<Chat> = all
    .filter { isRequest(it) && !isHidden(it) }
    .sortedWith(compareByDescending<Chat> { Instant.parse(it.lastActivityAt) }.thenByDescending { it.id })

/** The main list: pinned chats in the order they were pinned, then by newest activity. */
fun visibleChats(all: List<Chat>, archived: Boolean = false): List<Chat> = all
    .filter { (it.me.archivedAt != null) == archived && !isHidden(it) && !isRequest(it) }
    .sortedWith(
        compareBy<Chat> { if (it.me.pinnedAt != null) it.me.pinOrder ?: 0 else Int.MAX_VALUE }
            .thenByDescending { Instant.parse(it.lastActivityAt) }
            .thenByDescending { it.id },
    )

/** Muted right now: a mute ends on its own when its time runs out. */
fun isMuted(chat: Chat, now: Instant = Instant.now()): Boolean =
    chat.me.mutedUntil?.let { Instant.parse(it) > now } == true

/** The list's one-line preview. Groups name the sender. */
fun previewText(chat: Chat, meId: Long): String {
    val last = chat.lastMessage ?: return ""
    if (last.kind == "system") return systemText(last.system, meId, chat.members)
    if (last.deleted) return "This message was deleted"
    val text = plainText(messageText(last))
    if (chat.kind != "group") return text
    val who = if (last.sender?.id == meId) "You" else personName(last.sender).substringBefore(' ')
    return "$who: $text"
}

fun listTime(iso: String, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String {
    val at = Instant.parse(iso).atZone(zone)
    val today = now.atZone(zone).toLocalDate()
    val days = ChronoUnit.DAYS.between(at.toLocalDate(), today)
    val pattern = when {
        days <= 0 -> return clockTime(iso, zone)
        days == 1L -> return "Yesterday"
        days < 7 -> "EEE"
        at.year == today.year -> "d MMM"
        else -> "d/M/yy"
    }
    return at.format(DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH))
}

/** As the web's initials pipe: letters only, two of them. */
fun initials(name: String): String {
    val parts = name.split(Regex("[^\\p{L}]+")).filter { it.isNotEmpty() }
    return when (parts.size) {
        0 -> name.trim().take(2).uppercase().ifEmpty { "?" }
        1 -> parts[0].take(2).uppercase()
        else -> "${parts[0][0]}${parts[1][0]}".uppercase()
    }
}

/** Which of the web's eight member colours: the same person, the same colour everywhere. */
fun tone(id: Long): Int = (abs(id) % 8).toInt()

fun clockTime(iso: String, zone: ZoneId = ZoneId.systemDefault()): String =
    Instant.parse(iso).atZone(zone).format(DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH))

fun dayLabel(iso: String, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String {
    val day = Instant.parse(iso).atZone(zone).toLocalDate()
    val today = now.atZone(zone).toLocalDate()
    return when (day) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> day.format(DateTimeFormatter.ofPattern(if (day.year == today.year) "d MMMM" else "d MMMM yyyy", Locale.ENGLISH))
    }
}

/** "today at 2:02 PM", "yesterday at 2:02 PM", or the date. */
fun lastSeenText(iso: String, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String {
    val day = dayLabel(iso, now, zone)
    return if (day == "Today" || day == "Yesterday") "${day.lowercase()} at ${clockTime(iso, zone)}" else "on $day"
}

/** Why the message box is closed, or null when you may send. */
enum class GroupAction { SEND, EDIT_INFO, ADD_MEMBER, REMOVE_MEMBER, SET_ROLE, SETTINGS, INVITE, DELETE }

/** Who may do what in a group: the server's rules (api/src/chat/group-policy.ts), to hide what it would refuse. */
fun can(action: GroupAction, role: String, policies: Policies, target: String? = null): Boolean {
    if (role == "owner") return true
    val admin = role == "admin"
    return when (action) {
        GroupAction.SEND -> admin || policies.send == "all"
        GroupAction.EDIT_INFO -> admin || policies.editInfo == "all"
        GroupAction.ADD_MEMBER -> admin || policies.addMember == "all"
        GroupAction.REMOVE_MEMBER -> admin && target == "member"
        GroupAction.INVITE -> admin
        else -> false
    }
}

fun composerNotice(chat: Chat): String? = when {
    chat.kind == "direct" && chat.members.any { it.deleted } -> "This person deleted their account."
    chat.kind != "group" -> null
    chat.me.status == "left" -> "You left this group."
    chat.me.status == "removed" -> "You were removed from this group."
    chat.policies.send == "admins" && chat.me.role == "member" -> "Only admins can send messages."
    else -> null
}

fun tombstone(message: Message, meId: Long): String = when {
    message.deletedById == meId -> "You deleted this message"
    message.deletedById != null && message.deletedById != message.sender?.id -> "Deleted by an admin"
    else -> "This message was deleted"
}

/** A person's photo, else the picture the server draws for their id. [server] ends in a slash. */
fun pictureUrl(server: String, id: Long, avatarUrl: String?): String =
    server + (avatarUrl?.removePrefix("/")?.ifEmpty { null } ?: "api/avatars/$id.svg")

/** What a group shows when its own photo won't load. */
// shortcut: ?v=2 steps past a 404 some phones cached before the server drew group pictures; drop it when nobody has that cache.
fun groupFallbackUrl(server: String, chatId: Long): String = server + "api/avatars/group/$chatId.svg?v=2"

/** A group's photo, else the landscape the server draws for it. */
fun groupPictureUrl(server: String, chatId: Long, avatarUrl: String?): String =
    server + (avatarUrl?.removePrefix("/")?.ifEmpty { null } ?: "api/avatars/group/$chatId.svg?v=2")

private const val CHANGE_MINUTES = 15L

private fun recent(message: Message, now: java.time.Instant) =
    java.time.Instant.parse(message.createdAt).plusSeconds(CHANGE_MINUTES * 60) >= now

/** Your own text message, under 15 minutes old: the server's rule, so the menu doesn't offer a refusal. */
fun canEdit(message: Message, meId: Long, now: java.time.Instant = java.time.Instant.now()) =
    message.kind == "text" && !message.deleted && message.ciphertext == null && message.sender?.id == meId && recent(message, now)

/** Yours and recent, or anyone's in a group you run. */
fun canDeleteForAll(chat: Chat, message: Message, meId: Long, now: java.time.Instant = java.time.Instant.now()) =
    !message.deleted && chat.kind != "self" &&
        ((chat.kind == "group" && chat.me.role in setOf("owner", "admin")) || canEdit(message, meId, now))

/** Under a chat's name: who is typing, or else who is there. */
fun statusLine(chat: Chat, meId: Long, online: Set<Long>, typing: List<String>, lastSeen: String? = null): String {
    when (typing.size) {
        0 -> Unit
        1 -> return "${typing[0]} is typing…"
        2 -> return "${typing[0]} and ${typing[1]} are typing…"
        else -> return "${typing.size} people are typing…"
    }
    if (chat.kind == "self") return "Only you can see this"
    val others = chat.members.filter { it.id != meId }
    if (chat.kind == "direct") {
        val partner = others.firstOrNull() ?: return ""
        if (partner.deleted) return ""
        // No line at all when their privacy (or yours) hides it.
        return if (partner.id in online) "Online" else lastSeen?.let { "Last seen ${lastSeenText(it)}" } ?: ""
    }
    val here = others.count { it.id in online }
    return when {
        here > 0 -> "$here of ${others.size} others online"
        others.isEmpty() -> "1 member"
        else -> "${others.size + 1} members"
    }
}

private const val RUN_SECONDS = 5 * 60L

/** Whether [b] continues the run [a] started: same person, same day, within five minutes (as on the web). */
fun sameRun(a: Stored?, b: Stored?, meId: Long, zone: ZoneId = ZoneId.systemDefault()): Boolean {
    fun parts(item: Stored) = when (item) {
        is Stored.Sent -> item.message.takeIf { it.kind != "system" }?.let { it.sender?.id to Instant.parse(it.createdAt) }
        is Stored.Waiting -> meId to Instant.parse(item.pending.createdAt)
    }
    val (from, at) = a?.let(::parts) ?: return false
    val (next, later) = b?.let(::parts) ?: return false
    return from == next && later.epochSecond - at.epochSecond < RUN_SECONDS &&
        at.atZone(zone).toLocalDate() == later.atZone(zone).toLocalDate()
}

enum class ChatFilter(val label: String) { ALL("All"), UNREAD("Unread"), GROUPS("Groups") }

fun isUnread(chat: Chat) = chat.unreadCount > 0 || chat.me.markedUnread

fun filterChats(chats: List<Chat>, filter: ChatFilter, meId: Long, query: String = ""): List<Chat> = chats.filter {
    when (filter) {
        ChatFilter.ALL -> true
        ChatFilter.UNREAD -> isUnread(it)
        ChatFilter.GROUPS -> it.kind == "group"
    } && chatTitle(it, meId).contains(query.trim(), ignoreCase = true)
}

/** How to take [change] back, given the chat as it was; null when it can't be (as on the web). */
fun undoOf(change: ChatChange, before: Chat, now: java.time.Instant = java.time.Instant.now()): ChatChange? = when (change) {
    is ChatChange.Pin -> ChatChange.Pin(!change.on)
    // Archiving unpinned it; pinning again also unarchives.
    is ChatChange.Archive -> when {
        !change.on -> ChatChange.Archive(true)
        before.me.pinnedAt != null -> ChatChange.Pin(true)
        else -> ChatChange.Archive(false)
    }
    is ChatChange.Mute -> when {
        change.duration != null -> ChatChange.Mute(null)
        // A timed mute can't be put back exactly; only "always" (years away) can.
        before.me.mutedUntil?.let { java.time.Instant.parse(it) > now.plusSeconds(366L * 86_400) } == true -> ChatChange.Mute("always")
        else -> null
    }
    else -> null
}

private const val PIN_LIMIT = 5

/** Pinning these would pass the limit. Notes to self doesn't count (product-spec.md §1.2). */
fun pinBlocked(all: List<Chat>, picked: List<Chat>): Boolean {
    val adding = picked.count { it.me.pinnedAt == null && it.kind != "self" }
    return adding > 0 && adding + all.count { it.me.pinnedAt != null && it.kind != "self" } > PIN_LIMIT
}

/** A group you're still in has to be left before it can be deleted. */
fun deleteBlocked(picked: List<Chat>) = picked.any { it.kind == "group" && it.me.status == "active" }

/** What to look for: every one of [words] has to be in the message, in any order. [any] is what gets highlighted. */
class SearchQuery(val words: List<Regex>, val any: Regex)

/** Null when there's nothing to look for yet. */
fun searchQuery(term: String): SearchQuery? {
    val words = term.split(Regex("""\s+""")).filter { it.isNotEmpty() }.sortedByDescending { it.length }.map(Regex::escape)
    if (words.isEmpty()) return null
    return SearchQuery(words.map { Regex(it, RegexOption.IGNORE_CASE) }, Regex(words.joinToString("|"), RegexOption.IGNORE_CASE))
}

/** The messages that match, newest first. Looks at what's shown, so without formatting markers. */
fun searchMessages(list: List<Stored>, query: SearchQuery?): List<Message> {
    if (query == null) return emptyList()
    return list.asReversed().mapNotNull { (it as? Stored.Sent)?.message }.filter { message ->
        if (message.kind == "system" || message.deleted) return@filter false
        val text = plainText(message.text ?: return@filter false)
        query.words.all { it.containsMatchIn(text) }
    }
}

/** One line of a message around the first match, for the results list. */
fun snippet(text: String, query: SearchQuery): String {
    val line = plainText(text).replace(Regex("""\s+"""), " ").trim()
    val first = query.any.find(line)?.range?.first ?: 0
    val start = if (first > 40) line.lastIndexOf(' ', first - 20) + 1 else 0
    // A match deep inside one very long word (a link, say) still has to be in view.
    val from = if (first - start > 60) first - 20 else start
    return (if (from > 0) "…" else "") + line.substring(from).take(200)
}

/** A readable name for a device from its browser or app signature. */
fun deviceName(userAgent: String?): String {
    val ua = userAgent.orEmpty()
    if (ua.contains("okhttp", true) || ua.contains("Huginn", true)) return "Huginn for Android"
    val browser = listOf("Edg" to "Edge", "Firefox" to "Firefox", "Chrome" to "Chrome", "Safari" to "Safari")
        .firstOrNull { ua.contains(it.first) }?.second ?: return "Unknown device"
    val system = listOf("Android" to "Android", "iPhone" to "iPhone", "iPad" to "iPad", "Windows" to "Windows", "Mac OS" to "Mac", "Linux" to "Linux")
        .firstOrNull { ua.contains(it.first) }?.second
    return if (system == null) browser else "$browser on $system"
}

/** "Active now" for the last few minutes, else when it was last used. */
fun lastActive(iso: String, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String =
    if (ChronoUnit.MINUTES.between(Instant.parse(iso), now) < 5) "Active now" else "Last active ${lastSeenText(iso, now, zone)}"

enum class CallWay { Out, In, Missed }

data class CallLine(val chatId: Long, val callId: Long, val at: String, val way: CallWay, val seconds: Long)

/** The calls you made and got, read from the history lines the server writes when a call ends. */
fun callHistory(messages: List<Message>, meId: Long): List<CallLine> = messages.mapNotNull { message ->
    val event = message.system?.takeIf { it.type == "call.ended" } ?: return@mapNotNull null
    val callId = event.callId ?: return@mapNotNull null
    val way = when {
        event.callerId == meId -> CallWay.Out
        event.reason == "missed" -> CallWay.Missed
        else -> CallWay.In
    }
    CallLine(message.chatId, callId, message.createdAt, way, event.seconds ?: 0)
}

/** When do not disturb ends (the web's notify-rules.ts). "tomorrow" is 8 in the morning, local time. */
fun dndEnd(choice: String, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String = when (choice) {
    "tomorrow" -> now.atZone(zone).toLocalDate().plusDays(1).atTime(8, 0).atZone(zone).toInstant()
    else -> now.plus(if (choice == "1h") 1 else 8, ChronoUnit.HOURS)
}.toString()

/** Whether do not disturb is on now, by hand or by schedule: nothing may ring or notify. */
fun isQuiet(settings: Privacy?, now: Instant = Instant.now()) =
    settings?.dndUntil?.let { runCatching { Instant.parse(it) }.getOrNull() }?.let { it > now } == true ||
        settings != null && inQuietHours(settings, now)

/** The server's quiet-hours.ts: an end before the start is on the next day. */
private fun inQuietHours(settings: Privacy, now: Instant): Boolean {
    if (!settings.quietHours) return false
    val time = runCatching { now.atZone(ZoneId.of(settings.quietZone)) }.getOrNull() ?: return false
    val clock = "%02d:%02d".format(Locale.ROOT, time.hour, time.minute)
    val (start, end) = settings.quietStart to settings.quietEnd
    return if (start < end) clock >= start && clock < end else clock >= start || clock < end
}

/** "22:00", as the server keeps it, shown the way every other time is: "10:00 PM". */
fun quietTime(clock: String): String =
    runCatching { LocalTime.parse(clock).format(DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH)) }.getOrDefault(clock)

/**
 * "India Standard Time" when quiet hours run on another clock than this phone's, else null. The clocks
 * are compared now and half a year on, since names differ for the same zone (Asia/Calcutta, Asia/Kolkata).
 */
fun quietZoneElsewhere(settings: Privacy, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String? {
    val theirs = settings.quietZone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: return null
    if (listOf(now, now.plus(182, ChronoUnit.DAYS)).all { theirs.rules.getOffset(it) == zone.rules.getOffset(it) }) return null
    return DateTimeFormatter.ofPattern("zzzz", Locale.ENGLISH).format(now.atZone(theirs))
}

/** "Until Fri 8:00 AM", or null when do not disturb is off or over. */
fun dndText(until: String?, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String? {
    val end = until?.let(Instant::parse)?.takeIf { it > now } ?: return null
    return "Until ${end.atZone(zone).format(DateTimeFormatter.ofPattern("EEE", Locale.ENGLISH))} ${clockTime(until, zone)}"
}
