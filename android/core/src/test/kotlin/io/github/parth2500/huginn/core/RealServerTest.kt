package io.github.parth2500.huginn.core

import java.security.SecureRandom
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assume.assumeNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * The app's side against a running Huginn server that has `ENCRYPTED_CHATS=true` and a database
 * nobody minds: set `HUGINN_TEST_SERVER` to its address. Skipped without one.
 */
class RealServerTest {
    @get:Rule val folder = TemporaryFolder()
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + thread)
    private val auth = AuthClient(OkHttpClient())

    private inner class Phone(val session: Session) {
        val store = FakeStore()
        private val secret = ByteArray(32).also(SecureRandom()::nextBytes)
        private val keys = object : KeyServer {
            override suspend fun register() = auth.registerEncryption(session, secret)
            override suspend fun upload(packages: List<ByteArray>) = auth.uploadKeyPackages(session, packages)
            override suspend fun claim(userIds: List<Long>) = auth.claimKeyPackages(session, userIds)
        }
        private val transport = SocketTransport(session)
        private val encryption = Encryption(keys, transport, store, session.userId) { ref ->
            MlsClient.open(folder.root.resolve("${ref.deviceId}.db").path, secret, ref)
        }
        val engine = SyncEngine(store, transport, session.userId, scope, encryption)

        suspend fun online() {
            engine.start()
            withTimeout(20_000) { engine.status.first { it == Status.ONLINE } }
        }

        suspend fun reads(chat: Long, vararg texts: String?) {
            val seen = { all: Map<Long, Message> -> all.values.filter { it.chatId == chat && it.kind == "text" }.sortedBy { it.id }.map { it.text } }
            runCatching { withTimeout(10_000) { store.messageMap.first { seen(it) == texts.toList() } } }
            assertEquals(texts.toList(), seen(store.messageMap.value))
        }
    }

    @Test fun someoneTakesTheirDataAndGoes() {
        assumeNotNull(System.getenv("HUGINN_TEST_SERVER"))
        try {
            runBlocking(thread) {
                val ann = someone("ann").also { it.online() }
                val bo = someone("bo").also { it.online() }
                val chat = ann.engine.sendFirst(bo.session.userId, "bye", "33333333-3333-4333-8333-333333333333").getOrThrow()
                bo.reads(chat, "bye")
                assertNull(bo.engine.changeState(listOf(chat), ChatChange.Accept))

                val file = java.io.ByteArrayOutputStream()
                assertNull(auth.exportData(ann.session, file))
                val data = HuginnJson.parseToJsonElement(file.toString()).jsonObject
                assertEquals(ann.session.username, data.getValue("profile").jsonObject.getValue("username").jsonPrimitive.content)

                assertEquals(DeleteResult.Refused("That password isn't right."), auth.deleteAccount(ann.session, true, "Wrong#123"))
                assertEquals(DeleteResult.Deleted, auth.deleteAccount(ann.session, true, "Secret#123"))
                withTimeout(10_000) {
                    ann.engine.status.first { it == Status.SIGNED_OUT }
                    val kept = bo.store.chatMap.first { all -> all[chat]?.members?.any { it.deleted } == true }.getValue(chat)
                    assertEquals("Deleted account", chatTitle(kept, bo.session.userId))
                    assertEquals("This person deleted their account.", composerNotice(kept))
                }
                bo.reads(chat, "bye")
            }
        } finally {
            scope.cancel()
            thread.close()
        }
    }

    private suspend fun someone(name: String): Phone {
        val server = System.getenv("HUGINN_TEST_SERVER").toHttpUrl()
        val unique = name + System.nanoTime().toString(36)
        assertNull(auth.register(server, "$unique@example.test", unique, "Secret#123"))
        return Phone((auth.signIn(server, "$unique@example.test", "Secret#123") as SignInResult.Ok).session)
    }

    @Test fun twoPeopleTalkThroughTheRealServer() {
        assumeNotNull(System.getenv("HUGINN_TEST_SERVER"))
        try {
            runBlocking(thread) {
                val ann = someone("ann").also { it.online() }
                val bo = someone("bo").also { it.online() }
                val chat = ann.engine.sendFirst(bo.session.userId, "one", "11111111-1111-4111-8111-111111111111").getOrThrow()
                ann.reads(chat, "one")
                bo.reads(chat, "one")
                assertNotNull(bo.store.chatMap.value.getValue(chat).mls)
                assertEquals("request", bo.store.chatMap.value.getValue(chat).me.status)
                val first = bo.store.messageMap.value.values.first { it.text == "one" }.id

                bo.engine.send(chat, "two", replyTo = first)
                ann.reads(chat, "one", "two")
                assertEquals("one", ann.store.messageMap.value.values.last { it.text == "two" }.replyTo!!.excerpt)
                assertNull(ann.engine.edit(first, "uno"))
                bo.reads(chat, "uno", "two")

                // Away for a while, then all of it at once.
                bo.engine.stop()
                ann.engine.send(chat, "three")
                ann.reads(chat, "uno", "two", "three")
                ann.engine.send(chat, "four")
                ann.reads(chat, "uno", "two", "three", "four")
                val last = ann.store.messageMap.value.values.last { it.text == "four" }.id
                assertEquals("four", bo.engine.fetch(last, 10_000)) // as a push would
                bo.online()
                bo.reads(chat, "uno", "two", "three", "four")
                bo.engine.older(chat)
                bo.reads(chat, "uno", "two", "three", "four")

                val notes = ann.engine.sendFirst(ann.session.userId, "note", "22222222-2222-4222-8222-222222222222").getOrThrow()
                ann.engine.send(notes, "another")
                ann.reads(notes, "note", "another")

                assertNull(ann.engine.delete(listOf(first), forAll = true))
                bo.reads(chat, null, "two", "three", "four")
            }
        } finally {
            scope.cancel()
            thread.close()
        }
    }

    @Test fun aGroupComesAndGoesThroughTheRealServer() {
        assumeNotNull(System.getenv("HUGINN_TEST_SERVER"))
        try {
            runBlocking(thread) {
                val (ann, bo, cy, dee) = listOf("ann", "bo", "cy", "dee").map { name -> someone(name).also { it.online() } }
                listOf(bo, cy, dee).forEach { it.engine.changeSetting("groupAddPolicy", "everyone").getOrThrow() }
                val group = ann.engine.createGroup("Trek", "", listOf(bo.session.userId, dee.session.userId)).getOrThrow()
                assertNotNull(ann.store.chatMap.value.getValue(group).mls)
                ann.engine.send(group, "one")
                bo.reads(group, "one")

                assertNull(ann.engine.changeGroup(group, GroupChange.Add(listOf(cy.session.userId))))
                withTimeout(10_000) { bo.store.chatMap.first { it.getValue(group).members.size == 4 } }
                bo.engine.send(group, "two")
                cy.reads(group, "two")
                ann.reads(group, "one", "two")

                assertNull(bo.engine.changeGroup(group, GroupChange.Leave(null)))
                cy.engine.send(group, "three")
                ann.reads(group, "one", "two", "three")
                dee.reads(group, "one", "two", "three")
                bo.reads(group, "one", "two")
            }
        } finally {
            scope.cancel()
            thread.close()
        }
    }
}
