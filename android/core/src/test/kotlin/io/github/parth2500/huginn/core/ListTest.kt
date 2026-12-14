package io.github.parth2500.huginn.core

import java.time.Instant
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ListTest {
    private val members = listOf(User(1, "asha", "Asha Rao"), User(7, "priya", "Priya Nair"))
    private fun chat(kind: String, sender: User?, text: String?, deleted: Boolean = false, state: ChatState = ChatState()) = Chat(
        id = 1, kind = kind, members = members, me = state, lastActivityAt = "2026-12-14T00:00:00.000Z",
        lastMessage = Message(1, 1, sender = sender, kind = "text", text = text, createdAt = "2026-12-14T00:00:00.000Z", deleted = deleted),
    )

    @Test fun previewsNameTheSenderInGroups() {
        assertEquals("hi", previewText(chat("direct", members[1], "hi"), 1))
        assertEquals("Priya: hi", previewText(chat("group", members[1], "hi"), 1))
        assertEquals("You: hi", previewText(chat("group", members[0], "hi"), 1))
        assertEquals("This message was deleted", previewText(chat("direct", members[1], null, deleted = true), 1))
    }

    @Test fun listTimesShortenWithAge() {
        val now = Instant.parse("2026-12-14T20:00:00Z")
        fun at(iso: String) = listTime(iso, now, ZoneOffset.UTC)
        assertEquals("9:05 am", at("2026-12-14T09:05:00.000Z"))
        assertEquals("12:30 pm", at("2026-12-14T12:30:00.000Z"))
        assertEquals("Yesterday", at("2026-12-13T23:59:00.000Z"))
        assertEquals("Thu", at("2026-12-10T10:00:00.000Z"))
        assertEquals("1 Dec", at("2026-12-01T10:00:00.000Z"))
        assertEquals("1/12/25", at("2025-12-01T10:00:00.000Z"))
    }

    @Test fun mutesRunOut() {
        val now = Instant.parse("2026-12-14T20:00:00Z")
        assertTrue(isMuted(chat("direct", null, "x", state = ChatState(mutedUntil = "9999-01-01T00:00:00.000Z")), now))
        assertFalse(isMuted(chat("direct", null, "x", state = ChatState(mutedUntil = "2026-12-14T19:00:00.000Z")), now))
    }

    @Test fun picturesComeFromTheSignedInServer() {
        assertEquals("https://x.test/api/avatars/7.svg", pictureUrl("https://x.test/", 7, null))
        assertEquals("https://x.test/api/uploads/avatars/7-a.webp", pictureUrl("https://x.test/", 7, "/api/uploads/avatars/7-a.webp"))
    }

    @Test fun initialsAndTonesMatchTheWeb() {
        assertEquals("PN", initials("Priya Nair"))
        assertEquals("IN", initials("incident-0420"))
        assertEquals("?", initials(""))
        assertEquals(1, tone(9))
    }
}
