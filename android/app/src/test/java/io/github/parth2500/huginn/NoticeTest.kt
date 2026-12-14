package io.github.parth2500.huginn

import io.github.parth2500.huginn.push.Notice
import io.github.parth2500.huginn.push.notice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NoticeTest {
    @Test fun readsAPush() {
        val data = mapOf("chatId" to "12", "messageId" to "40", "title" to "Asha", "body" to "see *you*", "sound" to "false")
        assertEquals(Notice(12, "Asha", "see you", false), notice(data))
    }

    @Test fun noPreviewSaysNewMessage() {
        assertEquals(Notice(12, "Huginn", "New message", true), notice(mapOf("chatId" to "12", "sound" to "true")))
    }

    @Test fun junkIsIgnored() {
        assertNull(notice(emptyMap()))
        assertNull(notice(mapOf("chatId" to "twelve", "title" to "x")))
    }
}
