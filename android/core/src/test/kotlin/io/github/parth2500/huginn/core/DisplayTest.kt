package io.github.parth2500.huginn.core

import java.time.Instant
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DisplayTest {
    private val me = User(1, "asha", "Asha")
    private val priya = User(7, "priya", "Priya Nair")
    private val members = listOf(me, priya)

    private fun chat(
        id: Long,
        kind: String = "direct",
        title: String? = null,
        people: List<User> = members,
        state: ChatState = ChatState(),
        at: String = "2026-12-10T10:00:00.000Z",
    ) = Chat(id = id, kind = kind, title = title, members = people, me = state, lastActivityAt = at)

    @Test fun findsMessagesByTextNewestFirst() {
        fun sent(id: Long, text: String?, kind: String = "text") = Stored.Sent(Message(id, 1, kind = kind, text = text, createdAt = "2026-12-10T10:00:00Z"))
        val list = listOf(sent(1, "Lunch at noon?"), sent(2, "ok"), sent(3, "lunch is on me", ), sent(4, "LUNCH", "system"), sent(5, null))
        fun ids(term: String) = searchMessages(list, searchQuery(term)).map { it.id }
        assertEquals(listOf(3L, 1L), ids(" Lunch "))
        assertEquals(emptyList<Long>(), ids("  "))
        // Every word, in any order, and only what's shown.
        assertEquals(listOf(1L), ids("noon lunch"))
        assertEquals(emptyList<Long>(), ids("noon dinner"))
        assertEquals(listOf(1L), ids("?"))
    }

    @Test fun searchSkipsFormattingAndDeletedMessages() {
        fun sent(id: Long, text: String, deleted: Boolean = false) =
            Stored.Sent(Message(id, 1, kind = "text", text = text, createdAt = "2026-12-10T10:00:00Z", deleted = deleted))
        val list = listOf(sent(1, "the *big* plan"), sent(2, "big plan", deleted = true))
        assertEquals(listOf(1L), searchMessages(list, searchQuery("big plan")).map { it.id })
        assertEquals(emptyList<Message>(), searchMessages(list, searchQuery("*")))
    }

    @Test fun snippetsKeepTheMatchInView() {
        val query = searchQuery("needle")!!
        assertEquals("a needle here", snippet("a *needle*\n here", query))
        val far = snippet("word ".repeat(30) + "needle", query)
        assertEquals("…", far.take(1))
        assertEquals(true, far.length < 60 && far.endsWith("needle"))
        assertEquals(true, snippet("x".repeat(300) + "needle", query).contains("needle"))
    }

    @Test fun doNotDisturbEndsWhenAsked() {
        val zone = java.time.ZoneId.of("Asia/Kolkata")
        val now = Instant.parse("2026-12-15T20:00:00Z") // 1:30 on the 16th there
        assertEquals("2026-12-15T21:00:00Z", dndEnd("1h", now, zone))
        assertEquals("2026-12-16T04:00:00Z", dndEnd("8h", now, zone))
        assertEquals("2026-12-17T02:30:00Z", dndEnd("tomorrow", now, zone))
        assertEquals("Until Thu 8:00 AM", dndText("2026-12-17T02:30:00.000Z", now, zone))
        assertNull(dndText("2026-12-15T19:00:00.000Z", now, zone))
        assertNull(dndText(null, now, zone))
        assertTrue(isQuiet(Privacy(dndUntil = "2026-12-17T02:30:00.000Z"), now))
        assertFalse(isQuiet(Privacy(dndUntil = "2026-12-15T19:00:00.000Z"), now))
        assertFalse(isQuiet(Privacy(), now))
        assertFalse(isQuiet(null, now))
    }

    @Test fun quietHoursFollowTheirOwnClock() {
        val nights = Privacy(quietHours = true, quietStart = "22:00", quietEnd = "07:00", quietZone = "Asia/Kolkata")
        fun at(settings: Privacy, time: String) = isQuiet(settings, Instant.parse("2026-12-15T${time}Z"))
        assertFalse(at(nights, "16:29:00")) // 21:59 there
        assertTrue(at(nights, "16:30:00"))
        assertTrue(at(nights, "01:29:00"))
        assertFalse(at(nights, "01:30:00"))
        assertFalse(at(nights.copy(quietHours = false), "20:00:00"))
        assertFalse(at(nights.copy(quietZone = null), "20:00:00"))
        assertFalse(at(nights.copy(quietZone = "Mars/Olympus"), "20:00:00"))
        val nap = nights.copy(quietStart = "13:00", quietEnd = "14:00", quietZone = "UTC")
        assertTrue(at(nap, "13:30:00"))
        assertFalse(at(nap, "14:00:00"))
    }

    @Test fun quietHoursSayWhenTheyRunOnAnotherClock() {
        fun zone(id: String) = java.time.ZoneId.of(id)
        val now = Instant.parse("2026-12-15T12:00:00Z")
        val nights = Privacy(quietZone = "Asia/Kolkata")
        assertEquals("10:00 PM", quietTime("22:00"))
        assertEquals("12:05 AM", quietTime("00:05"))
        assertNull(quietZoneElsewhere(nights, now, zone("Asia/Calcutta")))
        assertEquals("India Standard Time", quietZoneElsewhere(nights, now, zone("Europe/London")))
        // The same only in winter.
        assertEquals("Greenwich Mean Time", quietZoneElsewhere(Privacy(quietZone = "Europe/London"), now, zone("Africa/Abidjan")))
        assertNull(quietZoneElsewhere(Privacy(), now, zone("UTC")))
    }

    @Test fun namesDevicesAndWhenTheyWereUsed() {
        assertEquals("Huginn for Android", deviceName("okhttp/4.12.0"))
        assertEquals("Firefox on Linux", deviceName("Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0"))
        assertEquals("Chrome on Android", deviceName("Mozilla/5.0 (Linux; Android 14; Pixel 6a) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36"))
        assertEquals("Unknown device", deviceName(null))
        val now = Instant.parse("2026-12-15T12:00:00Z")
        assertEquals("Active now", lastActive("2026-12-15T11:58:00Z", now, ZoneOffset.UTC))
        assertEquals("Last active today at 9:30 AM", lastActive("2026-12-15T09:30:00Z", now, ZoneOffset.UTC))
    }

    @Test fun wordsWhenSomeoneWasLastSeen() {
        val now = Instant.parse("2026-12-15T12:00:00Z")
        assertEquals("today at 9:30 AM", lastSeenText("2026-12-15T09:30:00Z", now, ZoneOffset.UTC))
        assertEquals("yesterday at 9:30 PM", lastSeenText("2026-12-14T21:30:00Z", now, ZoneOffset.UTC))
        assertEquals("on 3 December", lastSeenText("2026-12-03T09:30:00Z", now, ZoneOffset.UTC))
    }

    @Test fun wordsSystemEventsForTheReader() {
        assertEquals(
            "You created the group “Weekend trek”",
            systemText(SystemEvent("group.created", actorId = 1, title = "Weekend trek"), meId = 1, members = members),
        )
        assertEquals(
            "Priya Nair added you",
            systemText(SystemEvent("group.added", actorId = 7, userIds = listOf(1)), meId = 1, members = members),
        )
        assertEquals(
            "Priya Nair joined with an invite link",
            systemText(SystemEvent("group.joined", actorId = 7), meId = 1, members = members),
        )
        assertEquals(
            "Sam changed who can send messages to Only admins",
            systemText(
                SystemEvent("group.setting", actorId = 9, names = mapOf("9" to "Sam"), setting = "send", value = "admins"),
                meId = 1,
                members = members,
            ),
        )
        assertEquals("Something changed in this chat", systemText(null, meId = 1, members = members))
    }

    @Test fun listOrderAndTitlesMatchTheWeb() {
        val pinned = ChatState(pinnedAt = "2026-12-01T00:00:00.000Z", pinOrder = 0)
        val chats = listOf(
            chat(1, at = "2026-12-12T10:00:00.000Z"),
            chat(2, at = "2026-12-11T10:00:00.000Z"),
            chat(3, state = pinned),
            chat(4, state = ChatState(archivedAt = "2026-12-12T00:00:00.000Z")),
            chat(5, state = ChatState(hiddenAt = "2026-12-12T00:00:00.000Z")),
        )
        assertEquals(listOf(3L, 1L, 2L), visibleChats(chats).map { it.id })
        assertEquals("Notes to self", chatTitle(chat(6, kind = "self", people = listOf(me)), 1))
        assertEquals("Priya Nair", chatTitle(chat(7), 1))
        assertEquals("Trek", chatTitle(chat(8, kind = "group", title = "Trek"), 1))
    }

    @Test fun ticksFollowTheWatermarks() {
        val r = Receipts(deliveredUpTo = 10, readUpTo = 5)
        assertEquals(listOf(Tick.READ, Tick.DELIVERED, Tick.SENT), listOf(5L, 10L, 11L).map { tick(it, r) })
    }

    @Test fun editAndDeleteForEveryoneEndAfterFifteenMinutes() {
        val sent = java.time.Instant.parse("2026-12-14T10:00:00Z")
        val mine = Message(1, 1, sender = User(1, "me"), kind = "text", text = "x", createdAt = sent.toString())
        val theirs = mine.copy(sender = User(2, "them"))
        val direct = Chat(1, "direct", members = emptyList(), me = ChatState(), lastActivityAt = sent.toString())
        val admin = direct.copy(kind = "group", me = ChatState(role = "admin"))
        val soon = sent.plusSeconds(14 * 60)
        val late = sent.plusSeconds(16 * 60)
        assertEquals(listOf(true, false, false), listOf(canEdit(mine, 1, soon), canEdit(mine, 1, late), canEdit(theirs, 1, soon)))
        assertEquals(listOf(true, false, false), listOf(canDeleteForAll(direct, mine, 1, soon), canDeleteForAll(direct, mine, 1, late), canDeleteForAll(direct, theirs, 1, soon)))
        assertEquals(true, canDeleteForAll(admin, theirs, 1, late))
        assertEquals(false, canDeleteForAll(direct.copy(kind = "self"), mine, 1, soon))
        assertEquals(false, canDeleteForAll(admin, mine.copy(deleted = true), 1, soon))
    }

    @Test fun theHeaderSaysWhoIsOnlineAndTyping() {
        val me = User(1, "me")
        val maya = User(2, "maya")
        val sam = User(3, "sam")
        val direct = Chat(1, "direct", members = listOf(me, maya), me = ChatState(), lastActivityAt = "2026-12-14T10:00:00Z")
        val group = direct.copy(kind = "group", members = listOf(me, maya, sam))
        assertEquals("Online", statusLine(direct, 1, setOf(2), emptyList()))
        assertEquals("", statusLine(direct, 1, emptySet(), emptyList()))
        assertEquals(true, statusLine(direct, 1, emptySet(), emptyList(), "2026-12-14T09:30:00Z").startsWith("Last seen "))
        assertEquals("1 of 2 others online", statusLine(group, 1, setOf(3), emptyList()))
        assertEquals("3 members", statusLine(group, 1, emptySet(), emptyList()))
        assertEquals("maya is typing…", statusLine(group, 1, emptySet(), listOf("maya")))
        assertEquals("maya and sam are typing…", statusLine(group, 1, emptySet(), listOf("maya", "sam")))
        assertEquals("3 people are typing…", statusLine(group, 1, emptySet(), listOf("a", "b", "c")))
    }

    @Test fun messagesFromOnePersonWithinFiveMinutesShareARun() {
        val zone = java.time.ZoneOffset.UTC
        fun sent(at: String, sender: Long = 2, kind: String = "text") =
            Stored.Sent(Message(1, 1, sender = User(sender, "u$sender"), kind = kind, text = "x", createdAt = at))
        val first = sent("2026-12-14T10:00:00Z")
        assertEquals(true, sameRun(first, sent("2026-12-14T10:04:59Z"), 1, zone))
        assertEquals(false, sameRun(first, sent("2026-12-14T10:05:00Z"), 1, zone))
        assertEquals(false, sameRun(first, sent("2026-12-14T10:01:00Z", sender = 3), 1, zone))
        assertEquals(false, sameRun(first, sent("2026-12-14T10:01:00Z", kind = "system"), 1, zone))
        assertEquals(false, sameRun(sent("2026-12-14T23:59:00Z"), sent("2026-12-15T00:01:00Z"), 1, zone))
        assertEquals(false, sameRun(null, first, 1, zone))
        val waiting = Stored.Waiting(Pending("a", 1, "x", "2026-12-14T10:01:00Z", failed = false))
        assertEquals(true, sameRun(sent("2026-12-14T10:00:00Z", sender = 1), waiting, 1, zone))
        assertEquals(false, sameRun(first, waiting, 1, zone))
    }

    private fun listed(id: Long, kind: String = "direct", me: ChatState = ChatState(), unread: Int = 0, name: String = "c$id") =
        Chat(id, kind, title = name.takeIf { kind == "group" }, members = listOf(User(1, "me"), User(id + 100, name)), me = me,
            unreadCount = unread, lastActivityAt = "2026-12-14T10:0$id:00Z")

    @Test fun theListHasFoldersFiltersAndSearch() {
        val all = listOf(
            listed(1, unread = 2, name = "maya"),
            listed(2, kind = "group", name = "Launch crew"),
            listed(3, me = ChatState(archivedAt = "2026-12-14T11:00:00Z")),
            listed(4, me = ChatState(markedUnread = true)),
        )
        assertEquals(listOf(4L, 2L, 1L), visibleChats(all).map { it.id })
        assertEquals(listOf(3L), visibleChats(all, archived = true).map { it.id })
        assertEquals(listOf(4L, 1L), filterChats(visibleChats(all), ChatFilter.UNREAD, 1).map { it.id })
        assertEquals(listOf(2L), filterChats(visibleChats(all), ChatFilter.GROUPS, 1).map { it.id })
        assertEquals(listOf(2L), filterChats(visibleChats(all), ChatFilter.ALL, 1, " crew ").map { it.id })
    }

    @Test fun undoPutsThingsBackAsTheWebDoes() {
        val now = java.time.Instant.parse("2026-12-14T10:00:00Z")
        val plain = listed(1)
        val pinned = listed(1, me = ChatState(pinnedAt = now.toString()))
        val timed = listed(1, me = ChatState(mutedUntil = "2026-12-14T18:00:00Z"))
        val forever = listed(1, me = ChatState(mutedUntil = "9999-01-01T00:00:00Z"))
        assertEquals(ChatChange.Archive(false), undoOf(ChatChange.Archive(true), plain, now))
        assertEquals(ChatChange.Pin(true), undoOf(ChatChange.Archive(true), pinned, now))
        assertEquals(ChatChange.Pin(false), undoOf(ChatChange.Pin(true), plain, now))
        assertEquals(ChatChange.Mute(null), undoOf(ChatChange.Mute("8h"), plain, now))
        assertEquals(ChatChange.Mute("always"), undoOf(ChatChange.Mute(null), forever, now))
        assertEquals(null, undoOf(ChatChange.Mute(null), timed, now))
        assertEquals(null, undoOf(ChatChange.Delete, plain, now))
    }

    @Test fun aGroupWithoutAPhotoGetsItsOwnDrawing() {
        assertEquals("https://x.test/api/avatars/group/7.svg?v=2", groupPictureUrl("https://x.test/", 7, null))
        assertEquals("https://x.test/api/uploads/avatars/g.webp", groupPictureUrl("https://x.test/", 7, "/api/uploads/avatars/g.webp"))
    }

    @Test fun groupRulesMatchTheServers() {
        val strict = Policies(send = "admins", editInfo = "admins", addMember = "admins")
        val open = Policies(send = "all", editInfo = "all", addMember = "all")
        val owner = GroupAction.entries.filter { can(it, "owner", strict) }
        assertEquals(GroupAction.entries.toList(), owner)
        assertEquals(
            listOf(GroupAction.SEND, GroupAction.EDIT_INFO, GroupAction.ADD_MEMBER, GroupAction.REMOVE_MEMBER, GroupAction.INVITE),
            GroupAction.entries.filter { can(it, "admin", strict, target = "member") },
        )
        assertEquals(false, can(GroupAction.REMOVE_MEMBER, "admin", strict, target = "admin"))
        assertEquals(emptyList<GroupAction>(), GroupAction.entries.filter { can(it, "member", strict) })
        assertEquals(
            listOf(GroupAction.SEND, GroupAction.EDIT_INFO, GroupAction.ADD_MEMBER),
            GroupAction.entries.filter { can(it, "member", open, target = "member") },
        )
    }

    @Test fun theSelectionRefusesWhatTheServerWould() {
        val pinned = ChatState(pinnedAt = "2026-12-14T09:00:00Z")
        val five = (1L..5L).map { listed(it, me = pinned) }
        val more = listed(6)
        val notes = listed(7, kind = "self")
        assertEquals(true, pinBlocked(five + more, listOf(more)))
        assertEquals(false, pinBlocked(five + notes, listOf(notes)))
        assertEquals(false, pinBlocked(five + more, listOf(five[0])))
        assertEquals(false, pinBlocked(five.drop(1) + more, listOf(more)))
        assertEquals(true, deleteBlocked(listOf(listed(8), listed(9, kind = "group"))))
        assertEquals(false, deleteBlocked(listOf(listed(9, kind = "group", me = ChatState(status = "left")))))
    }

    @Test fun requestsStayOutOfTheListsAndHaveTheirOwn() {
        val all = listOf(
            listed(1, name = "maya"),
            listed(2, me = ChatState(status = "request")),
            listed(3, me = ChatState(status = "request", hiddenAt = "2026-12-14T23:00:00Z")),
            listed(4, me = ChatState(status = "request")),
        )
        assertEquals(listOf(1L), visibleChats(all).map { it.id })
        assertEquals(emptyList<Chat>(), visibleChats(all, archived = true))
        assertEquals(listOf(4L, 2L), requestChats(all).map { it.id })
    }

    @Test fun callLinesReadLikeAPhone() {
        fun line(reason: String, seconds: Long = 0) = systemText(
            SystemEvent("call.ended", actorId = 7, callId = 5, callerId = 7, reason = reason, seconds = seconds), 1, members,
        )
        assertEquals("Missed call", line("missed"))
        assertEquals("Declined call", line("declined"))
        assertEquals("Call · 4:05", line("completed", 245))
        assertEquals("Call dropped", line("failed", 12))
    }

    @Test fun callDurationsCountMinutesAndHours() {
        assertEquals("0:07", callDuration(7))
        assertEquals("1:05", callDuration(65))
        assertEquals("1:02:05", callDuration(3725))
    }

    @Test fun callHistoryIsReadFromTheEndedCallLines() {
        fun line(id: Long, caller: Long, reason: String, seconds: Long = 0, chat: Long = 1) = Message(
            id, chat, kind = "system", createdAt = "2026-12-15T10:00:00.000Z",
            system = SystemEvent("call.ended", actorId = caller, callId = id, callerId = caller, reason = reason, seconds = seconds),
        )
        val chatLine = Message(9, 1, kind = "text", text = "hi", createdAt = "2026-12-15T10:00:00.000Z")
        val calls = callHistory(
            listOf(line(1, 1, "completed", 65), line(2, 7, "missed"), line(3, 7, "completed", 30), line(4, 1, "missed"), line(5, 7, "declined"), chatLine),
            meId = 1,
        )
        assertEquals(listOf(CallWay.Out, CallWay.Missed, CallWay.In, CallWay.Out, CallWay.In), calls.map { it.way })
        assertEquals(listOf(1L, 2L, 3L, 4L, 5L), calls.map { it.callId })
        assertEquals(65L, calls.first().seconds)
    }
}
