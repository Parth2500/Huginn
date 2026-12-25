package io.github.parth2500.huginn

import java.io.File
import java.io.IOException
import javax.crypto.AEADBadTagException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class EncryptionKeysTest {
    @get:Rule val temp = TemporaryFolder()
    private var trouble: Exception? = null
    private val flip = object : Sealer {
        override fun seal(plain: ByteArray) = plain.reversedArray()
        override fun open(sealed: ByteArray) = trouble?.let { throw it } ?: sealed.reversedArray()
    }

    @Test fun onlyLostKeysMakeANewDevice() {
        val folder = File(temp.root, "encryption")
        val keys = EncryptionKeys(folder, flip)
        val first = keys.secret()
        val database = File(folder, "10.db").apply { writeText("groups") }
        assertArrayEquals(first, EncryptionKeys(folder, flip).secret())

        // The Keystore is busy, or the disk is: nothing may be thrown away.
        trouble = IOException("busy")
        assertThrows(IOException::class.java) { keys.secret() }
        trouble = null
        assertArrayEquals(first, keys.secret())
        assertTrue(database.exists())

        trouble = AEADBadTagException()
        assertFalse(first.contentEquals(keys.secret()))
        assertFalse(database.exists())
    }
}
