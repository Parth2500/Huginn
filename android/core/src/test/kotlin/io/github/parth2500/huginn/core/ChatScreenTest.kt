package io.github.parth2500.huginn.core

import java.time.Instant
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChatScreenTest {
    private fun parts(text: String) = richText(text).map { it.text to (it.style ?: it.href?.let { "link" }) }

    @Test fun formattingFollowsTheWeb() {
        assertEquals(listOf("feels " to null, "much" to TextStyle.BOLD, " better" to null), parts("feels *much* better"))
        assertEquals(listOf("snake_case and 2*3*4" to null), parts("snake_case and 2*3*4"))
        assertEquals(listOf("a" to TextStyle.ITALIC, " " to null, "b" to TextStyle.STRIKE, " " to null, "c*d" to TextStyle.CODE), parts("_a_ ~b~ `c*d`"))
        assertEquals(listOf("see " to null, "https://a.dev/x" to "link", "." to null), parts("see https://a.dev/x."))
        assertEquals("feels much better", plainText("feels *much* better"))
    }

    private fun group(role: String = "member", status: String = "active", send: String = "all") = Chat(
        id = 1, kind = "group", members = emptyList(), me = ChatState(role = role, status = status),
        policies = Policies(send), lastActivityAt = "2026-12-14T00:00:00.000Z",
    )

    @Test fun saysWhyYouCannotSend() {
        assertNull(composerNotice(group()))
        assertEquals("You left this group.", composerNotice(group(status = "left")))
        assertEquals("You were removed from this group.", composerNotice(group(status = "removed")))
        assertEquals("Only admins can send messages.", composerNotice(group(send = "admins")))
        assertNull(composerNotice(group(role = "admin", send = "admins")))
    }

    @Test fun someoneWhoDeletedTheirAccountIsNoContact() {
        val gone = User(2, "deleted-2", "Deleted account", deleted = true)
        fun direct(id: Long, other: User) = Chat(id, "direct", members = listOf(User(1, "me"), other), me = ChatState(), lastActivityAt = "")
        val chat = direct(5, gone)
        assertEquals("Deleted account", chatTitle(chat, 1))
        assertEquals("This person deleted their account.", composerNotice(chat))
        assertEquals("", statusLine(chat, 1, setOf(2), emptyList(), "2026-12-14T09:30:00Z"))
        assertNull(handle(gone))
        assertEquals("@maya", handle(User(3, "maya")))
        val maya = direct(6, User(3, "maya"))
        assertNull(composerNotice(maya))
        assertEquals(listOf(maya), contactChats(listOf(chat, maya, group()), 1))
    }

    @Test fun wordsDeletedMessages() {
        fun deleted(by: Long?) = Message(1, 1, sender = User(7, "p"), kind = "text", createdAt = "", deleted = true, deletedById = by)
        assertEquals("You deleted this message", tombstone(deleted(1), meId = 1))
        assertEquals("Deleted by an admin", tombstone(deleted(9), meId = 1))
        assertEquals("This message was deleted", tombstone(deleted(7), meId = 1))
    }

    @Test fun dividesByDay() {
        val now = Instant.parse("2026-12-14T20:00:00Z")
        fun day(iso: String) = dayLabel(iso, now, ZoneOffset.UTC)
        assertEquals("Today", day("2026-12-14T00:01:00.000Z"))
        assertEquals("Yesterday", day("2026-12-13T23:00:00.000Z"))
        assertEquals("1 December", day("2026-12-01T10:00:00.000Z"))
        assertEquals("1 December 2025", day("2025-12-01T10:00:00.000Z"))
        assertEquals("3:05 PM", clockTime("2026-12-14T15:05:00.000Z", ZoneOffset.UTC))
    }
}
