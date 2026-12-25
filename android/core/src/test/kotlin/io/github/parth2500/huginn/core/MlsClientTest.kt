package io.github.parth2500.huginn.core

import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Real MLS between devices in this process. The "server" is a few variables. */
class MlsClientTest {
    @get:Rule val folder = TemporaryFolder()

    private val ann = DeviceRef(1, 10)
    private val bo = DeviceRef(2, 20)
    private val group = UUID.randomUUID().toString()
    private val opened = mutableListOf<MlsClient>()

    private suspend fun open(ref: DeviceRef) =
        MlsClient.open(folder.root.resolve("${ref.deviceId}.db").path, ByteArray(32) { ref.deviceId.toByte() }, ref)
            .also { opened += it }

    @After fun close() = opened.forEach { runCatching { it.close() } }

    private suspend fun MlsClient.read(ciphertext: ByteArray): Pair<DeviceRef, String> {
        var got: Pair<DeviceRef, String>? = null
        assertTrue(decrypt(group, ciphertext) { from, text -> got = from to text.decodeToString() })
        return got!!
    }

    /** Ann's chat with Bo, and what the server kept of it. */
    private suspend fun chat(): Triple<MlsClient, MlsClient, Handshake> {
        val a = open(ann)
        val b = open(bo)
        lateinit var made: Handshake
        a.create(group, mapOf(bo to b.keyPackages(1).single())) { made = it; true }
        assertTrue(b.join(group, made.welcome!!))
        return Triple(a, b, made)
    }

    @Test fun twoDevicesTalk() = runBlocking {
        val (a, b) = chat()
        assertEquals(setOf(ann, bo), a.members(group))
        assertEquals(1L, a.epoch(group))
        val sent = a.encrypt(group, "hello".encodeToByteArray())
        assertEquals(1L, sent.epoch)
        assertEquals(ann to "hello", b.read(sent.ciphertext))
        assertEquals(bo to "hi", a.read(b.encrypt(group, "hi".encodeToByteArray()).ciphertext))
    }

    @Test fun packagesFitTheServersLimit() = runBlocking {
        val sizes = open(ann).keyPackages(50).map { it.size }
        println("key package bytes: ${sizes.min()}..${sizes.max()}")
        assertTrue(sizes.all { it <= 1401 })
    }

    @Test fun aChatWithYourselfStartsAtTheSameEpoch() = runBlocking {
        val a = open(ann)
        var made: Handshake? = null
        a.create(group, emptyMap()) { made = it; true }
        assertEquals(null, made!!.welcome)
        assertEquals(1L, a.epoch(group))
        a.encrypt(group, "note".encodeToByteArray())
        Unit
    }

    @Test fun someoneElsesKeysAreNeverUsed() = runBlocking {
        val a = open(ann)
        val eve = open(DeviceRef(3, 30))
        var sent = false
        assertThrows(WrongDevices::class.java) {
            runBlocking { a.create(group, mapOf(bo to eve.keyPackages(1).single())) { sent = true; true } }
        }
        assertEquals(false, sent)
        assertEquals(false, a.knows(group))
    }

    @Test fun aRefusedCommitChangesNothing() = runBlocking {
        val (a, b) = chat()
        assertThrows(CommitRefused::class.java) { runBlocking { a.refresh(group) { false } } }
        assertEquals(1L, a.epoch(group))
        lateinit var accepted: Handshake
        b.refresh(group) { accepted = it; true }
        a.apply(group, accepted.commit)
        assertEquals(2L, a.epoch(group))
        assertEquals(bo to "after", a.read(b.encrypt(group, "after".encodeToByteArray()).ciphertext))
    }

    @Test fun aMessageThatWasNotSavedCanBeReadAgain() = runBlocking {
        val (a, b) = chat()
        val sent = a.encrypt(group, "once".encodeToByteArray()).ciphertext
        val full = assertThrows(IllegalStateException::class.java) { runBlocking { b.decrypt(group, sent) { _, _ -> error("disk full") } } }
        assertEquals("disk full", full.message)
        assertEquals(ann to "once", b.read(sent))
        assertEquals(false, b.decrypt(group, sent) { _, _ -> })
    }

    @Test fun aDeviceThatFellBehindJoinsAgain() = runBlocking {
        val (a, b) = chat()
        // The server took this commit, but Bo's phone never heard back and forgot it.
        lateinit var latest: Handshake
        val lost = assertThrows(IllegalStateException::class.java) { runBlocking { b.refresh(group) { latest = it; error("the app was closed") } } }
        assertEquals("the app was closed", lost.message)
        a.apply(group, latest.commit)
        lateinit var again: Handshake
        b.rejoin(group, latest.groupInfo) { again = it; true }
        a.apply(group, again.commit)
        assertEquals(setOf(ann, bo), a.members(group))
        assertEquals(a.epoch(group), b.epoch(group))
        assertEquals(ann to "back", b.read(a.encrypt(group, "back".encodeToByteArray()).ciphertext))
    }

    @Test fun keysSurviveARestart() = runBlocking {
        val (a, b) = chat()
        b.close()
        opened.remove(b)
        val reopened = open(bo)
        assertEquals(ann to "still here", reopened.read(a.encrypt(group, "still here".encodeToByteArray()).ciphertext))
    }
}
