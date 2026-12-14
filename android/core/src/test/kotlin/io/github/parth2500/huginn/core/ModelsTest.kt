package io.github.parth2500.huginn.core

import org.junit.Assert.assertEquals
import org.junit.Test

class ModelsTest {
    @Test fun readsAMessageWithUnknownFields() {
        val m = HuginnJson.decodeFromString<Message>("""{"id":5,"chatId":2,"clientMessageId":"c","sender":{"Id":7,"username":"priya","displayName":"Priya Nair"},"kind":"text","text":"hi","system":null,"createdAt":"2026-12-14T10:00:00.000Z","editedAt":null,"deleted":false,"new":1}""")
        assertEquals(7L, m.sender?.id)
    }

    @Test fun readsASystemMessageAndAnUpdate() {
        val u = HuginnJson.decodeFromString<Update>("""{"seq":9,"type":"message.new","data":{"message":{"id":6,"chatId":2,"clientMessageId":null,"sender":null,"kind":"system","text":null,"system":{"type":"group.role","actorId":7,"userId":1,"role":"admin","names":{"7":"Priya"}},"createdAt":"2026-12-14T10:00:00.000Z","editedAt":null,"deleted":false}}}""")
        assertEquals(9L, u.seq)
        val m = HuginnJson.decodeFromJsonElement(Message.serializer(), u.data.getValue("message"))
        assertEquals("Priya made you an admin", systemText(m.system, meId = 1, members = emptyList()))
    }
}
