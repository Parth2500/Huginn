package io.github.parth2500.huginn

import io.github.parth2500.huginn.core.Session
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SessionStoreTest {
    private var blob: String? = null
    private val flip = object : Sealer {
        override fun seal(plain: ByteArray) = plain.reversedArray()
        override fun open(sealed: ByteArray) = sealed.reversedArray()
    }
    private val store = SessionStore({ blob }, { blob = it }, flip)

    @Test fun savesAndClears() {
        val session = Session("https://x.test/", "huginn_session=abc", 1, "Asha")
        store.save(session)
        assertEquals(session, store.load())
        store.clear()
        assertNull(store.load())
    }

    @Test fun unreadableSessionIsSignedOut() {
        blob = "not base64 !!"
        assertNull(store.load())
        blob = "aGVsbG8="
        assertNull(store.load())
    }
}
