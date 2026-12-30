package io.github.parth2500.huginn.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EmojiTest {
    private val message = Message(
        1, 1, null, User(2, "maya"), "text", "hi", createdAt = "2026-12-14T00:00:00.000Z",
        reactions = listOf(Reaction("👍", listOf(2, 9)), Reaction("🎉", listOf(1))),
    )
    private val chat = Chat(1, "group", members = listOf(User(1, "me"), User(2, "maya")), me = ChatState(), lastActivityAt = "2026-12-14T00:00:00Z")

    @Test fun theListsAreWhole() {
        assertEquals(6, QuickReactions.size)
        val all = EmojiGroups.flatMap { it.second }
        assertTrue(all.size > 100)
        assertTrue(all.all { it.char.isNotBlank() && it.name.isNotBlank() && ' ' !in it.char })
        assertEquals(all.size, all.map { it.char }.toSet().size)
        assertTrue(QuickReactions.all { quick -> all.any { it.char == quick.char } })
        assertEquals("OK", emojiName("👌"))
        assertEquals("🦖", emojiName("🦖"))
    }

    @Test fun searchNeedsEveryWord() {
        assertEquals(listOf("❤️"), searchEmoji("RED heart").flatMap { it.second }.map { it.char })
        assertEquals(emptyList<Any>(), searchEmoji("red dinosaur"))
        assertEquals(EmojiGroups, searchEmoji(" "))
    }

    @Test fun whoReactedPutsYouFirst() {
        assertEquals(
            listOf(Reacted(1, "You", "🎉"), Reacted(2, "maya", "👍"), Reacted(9, null, "👍")),
            whoReacted(message, chat.members, meId = 1),
        )
        assertEquals("🎉", myReaction(message, 1))
        assertNull(myReaction(message, 3))
    }

    @Test fun reactingFollowsTheServersRules() {
        assertTrue(canReact(chat, message))
        assertFalse(canReact(chat, message.copy(deleted = true)))
        assertFalse(canReact(chat, message.copy(kind = "system")))
        assertFalse(canReact(chat.copy(me = ChatState(status = "request")), message))
        assertFalse(canReact(chat.copy(me = ChatState(blocked = true)), message))
        assertFalse(canReact(chat.copy(mls = MlsInfo("g", 1)), message))
    }
}
