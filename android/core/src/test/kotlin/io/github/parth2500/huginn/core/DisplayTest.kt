package io.github.parth2500.huginn.core

import org.junit.Assert.assertEquals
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
}
