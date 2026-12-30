package io.github.parth2500.huginn.core

import java.io.IOException
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private fun n(value: Long) = JsonPrimitive(value)
private fun s(value: String) = JsonPrimitive(value)
private fun JsonObject.long(name: String) = getValue(name).jsonPrimitive.long
private fun JsonObject.text(name: String) = get(name)?.jsonPrimitive?.contentOrNull

/**
 * What the server does for encrypted chats (api/src/chat/mls.service.ts), in memory. It keeps
 * everything it was sent in [seen], to check that no text ever reaches it.
 */
private class Server {
    class Group(val id: String, var epoch: Long, var info: String)

    val seen = mutableListOf<String>()
    val reads = mutableListOf<Long>()
    val phones = mutableMapOf<Long, Phone>()
    val packages = mutableMapOf<Long, MutableList<String>>()
    private val feeds = mutableMapOf<Long, MutableList<Update>>()
    val chats = mutableMapOf<Long, List<Long>>()
    val groups = mutableMapOf<Long, Group>()
    val messages = mutableListOf<Message>()
    private val welcomes = mutableMapOf<Pair<Long, Long>, String>()
    private val requests = mutableMapOf<String, Long>()
    /** Updates up to here are gone, as after 30 days. */
    var forgotten = 0L

    private fun user(id: Long) = User(id, "u$id")
    fun seq(user: Long) = feeds[user]?.size?.toLong() ?: 0

    private fun tell(users: List<Long>, type: String, vararg data: Pair<String, JsonElement>) = users.forEach { id ->
        val feed = feeds.getOrPut(id) { mutableListOf() }
        val update = Update(feed.size + 1L, type, json(*data))
        feed += update
        phones[id]?.push(ServerEvent.Live(update))
    }

    val signedOut = mutableSetOf<Long>()
    /** Takes no more devices into a group: their welcome would be too big. */
    var full = false

    /** Someone deletes their message for everyone. */
    fun delete(id: Long) {
        val index = messages.indexOfFirst { it.id == id }
        messages[index] = messages[index].copy(text = null, ciphertext = null, deleted = true)
        tell(chats.getValue(messages[index].chatId), "message.deleted", "message" to messages[index].element())
    }
    /** Of groups only: goes up whenever someone joins or leaves. */
    val versions = mutableMapOf<Long, Long>()

    /** What an admin does with group.add and group.remove. */
    fun setMembers(id: Long, people: List<Long>) {
        val before = chats.getValue(id)
        chats[id] = people
        versions[id] = versions.getValue(id) + 1
        tell(before - people.toSet(), "chat.new", "chat" to chat(id).copy(me = ChatState(status = "removed")).element())
        tell(people, "chat.new", "chat" to chat(id).element())
    }

    private fun chat(id: Long) = Chat(
        id, if (id in versions) "group" else if (chats.getValue(id).size == 1) "self" else "direct", members = chats.getValue(id).map(::user),
        lastMessage = messages.lastOrNull { it.chatId == id }, me = ChatState(), lastActivityAt = "2026-12-25T00:00:00Z",
        mls = groups[id]?.let { MlsInfo(it.id, it.epoch) },
    )

    private fun ok(vararg data: Pair<String, JsonElement>) = Result.success(json(*data))
    private fun no(why: String, code: String? = null) = Result.failure<JsonObject>(Refused(why, code))

    private fun welcome(chatId: Long, data: JsonObject) {
        val devices = data["deviceIds"]?.jsonArray?.map { it.jsonPrimitive.long }.orEmpty()
        devices.forEach { welcomes[it to chatId] = data.text("welcome")!! }
        val people = phones.values.filter { it.device in devices }.map { it.user }.distinct()
        tell(people, "mls.welcome", "chatId" to n(chatId), "deviceIds" to JsonArray(devices.map(::n)))
    }

    fun handle(me: Long, event: String, data: JsonObject): Result<JsonObject> {
        seen += data.toString()
        val chatId = data["chatId"]?.jsonPrimitive?.long
        return when (event) {
            "chats.list" -> ok("chats" to (if (data.text("folder") == "main") chats.filter { me in it.value }.keys.map(::chat) else emptyList()).element(), "next" to JsonNull)
            "chat.get" -> ok("chat" to chat(chatId!!).element())
            "chat.open", "messages.page" -> ok("messages" to messages.filter { it.chatId == chatId }.element(), "hasMore" to JsonPrimitive(false))
            "sync" -> {
                val since = data.long("sinceSeq")
                val reset = since < forgotten
                val news = if (reset) emptyList() else feeds[me].orEmpty().filter { it.seq > since }
                ok("updates" to news.element(), "seq" to n(seq(me)), "reset" to JsonPrimitive(reset), "hasMore" to JsonPrimitive(false))
            }
            "mls.create" -> {
                val other = data.long("toUserId")
                val people = listOf(me, other).distinct()
                val existing = chats.entries.find { it.value.toSet() == people.toSet() }?.key
                if (existing != null) return ok("created" to JsonPrimitive(groups[existing]?.id == data.text("groupId")), "chat" to chat(existing).element())
                val id = chats.size + 1L
                chats[id] = people
                groups[id] = Group(data.text("groupId")!!, 1, data.text("groupInfo")!!)
                tell(listOf(me), "chat.new", "chat" to chat(id).element())
                val devices = data.getValue("deviceIds").jsonArray
                devices.forEach { welcomes[it.jsonPrimitive.long to id] = data.text("welcome")!! }
                if (other != me) tell(listOf(other), "mls.welcome", "chatId" to n(id), "deviceIds" to devices)
                ok("created" to JsonPrimitive(true), "chat" to chat(id).element())
            }
            "mls.createGroup" -> {
                val id = chats.size + 1L
                chats[id] = (data.getValue("memberIds").jsonArray.map { it.jsonPrimitive.long } + me).distinct()
                versions[id] = 0
                groups[id] = Group(data.text("groupId")!!, 1, data.text("groupInfo")!!)
                tell(chats.getValue(id), "chat.new", "chat" to chat(id).element())
                welcome(id, data)
                ok("chat" to chat(id).element())
            }
            "mls.members" -> ok(
                "version" to n(versions.getValue(chatId!!)),
                "memberIds" to JsonArray(chats.getValue(chatId).map(::n)),
                "devices" to JsonArray(chats.getValue(chatId).mapNotNull { phones[it] }.filter { it.device !in signedOut }.map { json("userId" to n(it.user), "deviceId" to n(it.device)) }),
            )
            "mls.welcomes" -> ok("welcomes" to JsonArray(welcomes.filterKeys { it.first == phones[me]!!.device }.map { json("chatId" to n(it.key.second), "welcome" to s(it.value)) }))
            "mls.joined" -> ok().also { welcomes.remove(phones[me]!!.device to chatId!!) }
            "mls.group" -> groups[chatId]?.let { ok("groupId" to s(it.id), "epoch" to n(it.epoch), "groupInfo" to s(it.info)) } ?: no("Not encrypted")
            "mls.commit" -> {
                val group = groups.getValue(chatId!!)
                val request = data.text("requestId")!!
                val mine = requests[request] == me
                if (mine || data.long("epoch") != group.epoch) return ok("accepted" to JsonPrimitive(mine), "epoch" to n(group.epoch))
                if (full && data["welcome"] != null) return no("That welcome can't be used.")
                requests[request] = me
                welcome(chatId, data)
                tell(chats.getValue(chatId), "mls.commit", "chatId" to n(chatId), "epoch" to n(group.epoch), "deviceId" to n(phones[me]!!.device), "requestId" to s(request), "commit" to data.getValue("commit"))
                group.epoch++
                group.info = data.text("groupInfo")!!
                ok("accepted" to JsonPrimitive(true), "epoch" to n(group.epoch))
            }
            "message.send" -> {
                messages.find { it.clientMessageId == data.text("clientMessageId") }?.let { return ok("message" to it.element(), "chatId" to n(it.chatId)) }
                val to = data["toUserId"]?.jsonPrimitive?.long
                val id = chatId ?: (chats.size + 1L).also { chats[it] = listOf(me, to!!) }
                refusal(id, data)?.let { return it }
                val first = messages.none { it.chatId == id }
                val quoted = data["replyToMessageId"]?.jsonPrimitive?.long
                val message = Message(
                    messages.size + 1L, id, data.text("clientMessageId"), user(me), "text", data.text("text"), createdAt = "2026-12-25T00:00:00Z",
                    replyTo = quoted?.let { q -> Reply(q, messages.first { it.id == q }.sender!!.id) }, ciphertext = data.text("ciphertext"),
                )
                messages += message
                if (first) tell(chats.getValue(id) - me, "chat.new", "chat" to chat(id).element())
                tell(chats.getValue(id), "message.new", "message" to message.element())
                ok("message" to message.element(), "chatId" to n(id))
            }
            "message.edit" -> {
                val at = messages.indexOfFirst { it.id == data.long("messageId") }
                refusal(messages[at].chatId, data)?.let { return it }
                messages[at] = messages[at].copy(text = data.text("text"), ciphertext = data.text("ciphertext"), editedAt = "2026-12-25T00:01:00Z")
                tell(chats.getValue(messages[at].chatId), "message.edited", "message" to messages[at].element())
                ok("message" to messages[at].element())
            }
            "chat.read" -> ok().also { reads += data.long("upTo") }
            else -> ok()
        }
    }

    private fun refusal(chatId: Long, data: JsonObject): Result<JsonObject>? {
        val group = groups[chatId]
        if ((group != null) != ("ciphertext" in data)) return no("Wrong kind", "encrypt")
        if (group == null) return null
        if (versions[chatId]?.let { it != data["members"]?.jsonPrimitive?.long } == true) return no("Catch up", "members")
        return if (data.long("epoch") != group.epoch) no("Catch up", "epoch") else null
    }
}

/** One install: its store and keys outlive [start] and [stop], as on a real phone. */
private class Phone(private val server: Server, val user: Long, val device: Long, private val folder: java.io.File, private val scope: CoroutineScope) : Transport, KeyServer {
    val store = FakeStore()
    private val channel = Channel<ServerEvent>(Channel.UNLIMITED)
    override val events = channel.receiveAsFlow()
    var connected = false
    /** Answers to these are lost, once each, though the server did what was asked. */
    val lose = mutableListOf<String>()
    var claims: (List<ClaimedDevice>) -> List<ClaimedDevice> = { it }
    var registering = true
    lateinit var engine: SyncEngine
    private var crypto: MlsClient? = null
    private lateinit var encryption: Encryption

    init { server.phones[user] = this }

    /** A new process: only the store and the key database are left of the old one. */
    fun launch() {
        encryption = Encryption(this, this, store, user) { ref ->
            MlsClient.open(folder.resolve("${ref.deviceId}.db").path, ByteArray(32) { 7 }, ref).also { crypto = it }
        }
        engine = SyncEngine(store, this, user, scope, encryption)
    }

    suspend fun online() {
        engine.start()
        withTimeout(10_000) { engine.status.first { it == Status.ONLINE } }
    }

    suspend fun kill() {
        engine.stop()
        delay(50)
        encryption.close()
        launch()
    }

    fun push(event: ServerEvent) { if (connected && (!quiet || event is ServerEvent.Hello)) channel.trySend(event) }
    var quiet = false
    override fun connect(quiet: Boolean) { this.quiet = quiet; connected = true; push(ServerEvent.Hello(1, server.seq(user), encryption = true)) }
    override fun disconnect() { connected = false; while (channel.tryReceive().isSuccess) Unit }
    override suspend fun request(event: String, data: JsonObject): Result<JsonObject> {
        if (!connected) return Result.failure(IOException("Not connected"))
        val reply = server.handle(user, event, data)
        return if (lose.remove(event)) Result.failure(IOException("Timed out")) else reply
    }

    override suspend fun register(): RegisteredDevice {
        if (!registering) throw IOException("Can't register")
        return RegisteredDevice(device, server.packages[device]?.size ?: 0)
    }
    override suspend fun upload(packages: List<ByteArray>) {
        server.packages.getOrPut(device) { mutableListOf() } += packages.map { java.util.Base64.getEncoder().encodeToString(it) }
    }
    override suspend fun claim(userIds: List<Long>): List<ClaimedDevice> = claims(
        // As the server does, never one for the device that asks.
        userIds.mapNotNull { server.phones[it] }.filter { it !== this && it.device in server.packages }
            .map { ClaimedDevice(it.user, it.device, server.packages[it.device]!!.removeFirstOrNull()) },
    )

    fun texts() = store.messageMap.value.values.sortedBy { it.id }.map { it.text }
    fun message(id: Long) = store.messageMap.value.getValue(id)
    suspend fun reads(vararg texts: String?) = try {
        withTimeout(10_000) { store.messageMap.first { all -> all.values.sortedBy { it.id }.map { it.text } == texts.toList() } }
    } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
        assertEquals(texts.toList(), texts())
    }
    suspend fun shows(text: String) = withTimeout(10_000) { store.messageMap.first { all -> all.values.any { it.text == text } } }
    suspend fun people(chat: Long) = crypto!!.members(server.groups.getValue(chat).id).map { it.userId }.toSet()
    suspend fun inGroup(chat: Long) = crypto!!.knows(server.groups.getValue(chat).id)
    suspend fun epoch(chat: Long) = crypto!!.epoch(server.groups.getValue(chat).id)
    suspend fun refresh(chat: Long, commit: suspend (Handshake) -> Boolean) = crypto!!.refresh(server.groups.getValue(chat).id, commit)
}

/** Two engines with real encryption, and a server that can only pass on what it can't read. */
class EncryptedChatsTest {
    @get:Rule val folder = TemporaryFolder()
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + thread)
    private val server = Server()
    private val ann by lazy { Phone(server, 1, 10, folder.root, scope) }
    private val bo by lazy { Phone(server, 2, 20, folder.root, scope) }

    @After fun stop() {
        scope.cancel()
        thread.close()
    }

    private fun test(body: suspend () -> Unit) = runBlocking(thread) {
        ann.launch()
        bo.launch()
        ann.online()
        bo.online()
        body()
        // Whatever happened, no text ever got to the server.
        SECRETS.forEach { secret -> assertFalse(secret, server.seen.any { secret in it }) }
    }

    /** Ann's chat with Bo after "secret one". */
    private suspend fun chat(): Long {
        val id = ann.engine.sendFirst(2, "secret one", "first").getOrThrow()
        bo.reads("secret one")
        ann.reads("secret one")
        return id
    }

    /** New keys from [phone]'s side, as the server hears of them. */
    private suspend fun rekey(phone: Phone, chat: Long) = phone.refresh(chat) { made ->
        val base64 = java.util.Base64.getEncoder()
        server.handle(phone.user, "mls.commit", json(
            "chatId" to n(chat), "epoch" to n(server.groups.getValue(chat).epoch), "requestId" to s(java.util.UUID.randomUUID().toString()),
            "commit" to s(base64.encodeToString(made.commit)), "groupInfo" to s(base64.encodeToString(made.groupInfo)),
        )).isSuccess
    }

    @Test fun twoPhonesTalkReplyAndEdit() = test {
        val chat = chat()
        bo.engine.send(chat, "secret two", replyTo = 1)
        ann.reads("secret one", "secret two")
        assertEquals("secret one", ann.message(2).replyTo!!.excerpt)
        assertNull(ann.engine.edit(1, "secret new"))
        bo.reads("secret new", "secret two")
        assertEquals("secret new", ann.message(1).text)
        assertEquals("secret two", bo.store.chatMap.value.getValue(chat).lastMessage!!.text)
        // Loading the history again brings only ciphertext, which changes nothing.
        ann.engine.older(chat)
        bo.engine.older(chat)
        assertEquals(listOf("secret new", "secret two"), ann.texts())
        assertEquals(listOf("secret new", "secret two"), bo.texts())
        assertEquals("secret one", ann.message(2).replyTo!!.excerpt)
    }

    @Test fun aGroupIsReadOnlyByThoseInIt() = test {
        val cy = Phone(server, 3, 30, folder.root, scope).apply { launch() }
        cy.online()
        val group = ann.engine.createGroup("Trek", "", listOf(2)).getOrThrow()
        ann.engine.send(group, "secret one")
        bo.reads("secret one")

        // Cy joins, and reads what comes after. It's Bo who writes, though Ann made the group.
        server.setMembers(group, listOf(1, 2, 3))
        bo.engine.send(group, "secret two")
        cy.reads("secret two")
        ann.reads("secret one", "secret two")
        cy.engine.send(group, "secret three")
        ann.reads("secret one", "secret two", "secret three")

        // Bo is out: what comes after can't be read there, and the keys are gone.
        server.setMembers(group, listOf(1, 3))
        ann.engine.send(group, "secret new")
        cy.reads("secret two", "secret three", "secret new")
        assertEquals(setOf(1L, 3L), ann.people(group))
        assertFalse(bo.inGroup(group))

        // And back in again.
        server.setMembers(group, listOf(1, 2, 3))
        cy.engine.send(group, "secret five")
        bo.shows("secret five")
        assertEquals(setOf(1L, 2L, 3L), cy.people(group))
    }

    @Test fun aDeviceThatSignedOutLeavesTheGroupsKeysAndCanComeBack() = test {
        val group = ann.engine.createGroup("Trek", "", listOf(2)).getOrThrow()
        ann.engine.send(group, "secret one")
        bo.reads("secret one")
        bo.kill()
        server.signedOut += 20
        server.setMembers(group, listOf(1, 2))
        ann.engine.send(group, "secret two")
        ann.reads("secret one", "secret two")
        assertEquals(setOf(1L), ann.people(group))
        server.signedOut.clear()
        bo.online()
        ann.engine.send(group, "secret new")
        bo.reads("secret one", null, "secret new")
        assertEquals(setOf(1L, 2L), ann.people(group))
        // In a group a notification says who wrote.
        assertEquals("u1: secret new", bo.engine.fetch(3, 5_000))
    }

    @Test fun aGroupWithSomeoneWithoutKeysIsPlain() = test {
        server.packages.remove(20)
        ann.engine.createGroup("Trek", "", listOf(2))
        assertTrue(server.groups.isEmpty())
    }

    @Test fun someoneWithoutPackagesJoinsAGroupByThemselves() = test {
        server.packages.getValue(20).clear()
        val group = ann.engine.createGroup("Trek", "", listOf(2)).getOrThrow()
        bo.engine.send(group, "secret one")
        ann.reads("secret one")
        ann.engine.send(group, "secret two")
        bo.reads("secret one", "secret two")
    }

    @Test fun someoneWhoIsLeftOutJoinsAtTheFirstMessageTheyHear() = test {
        server.packages.getValue(20).clear()
        val group = ann.engine.createGroup("Trek", "", listOf(2)).getOrThrow()
        ann.engine.send(group, "secret one")
        bo.reads(null)
        withTimeout(10_000) { while (!bo.inGroup(group)) delay(20) }
        ann.engine.send(group, "secret two")
        bo.reads(null, "secret two")
    }

    @Test fun aGroupThatIsTooBigForTheServerGoesOn() = test {
        val cy = Phone(server, 3, 30, folder.root, scope).apply { launch() }
        cy.online()
        val group = ann.engine.createGroup("Trek", "", listOf(2)).getOrThrow()
        server.full = true
        server.setMembers(group, listOf(1, 2, 3))
        ann.engine.send(group, "secret one")
        bo.reads("secret one")
        assertEquals(setOf(1L, 2L), ann.people(group))
    }

    @Test fun notesToSelfAreEncryptedToo() = test {
        val chat = ann.engine.sendFirst(1, "secret one", "note").getOrThrow()
        ann.engine.send(chat, "secret two")
        ann.reads("secret one", "secret two")
        assertNotNull(server.messages.last().ciphertext)
    }

    @Test fun anUpdateOfTheAppLosesNothingThatCameMeanwhile() = test {
        val chat = chat()
        bo.kill()
        ann.engine.send(chat, "secret two")
        rekey(ann, chat)
        ann.engine.send(chat, "secret new")
        ann.reads("secret one", "secret two", "secret new")
        upgradeCache(bo.store, CACHE_VERSION - 1)
        assertTrue(bo.store.chatMap.value.isEmpty())
        bo.online()
        assertEquals("secret new", bo.store.chatMap.value.getValue(chat).lastMessage!!.text)
        bo.engine.older(chat)
        bo.reads("secret one", "secret two", "secret new")
        bo.engine.send(chat, "secret back")
        ann.reads("secret one", "secret two", "secret new", "secret back")
    }

    @Test fun anUpdateOfTheAppForgetsWhatWasDeletedMeanwhile() = test {
        val chat = chat()
        bo.kill()
        server.delete(1)
        upgradeCache(bo.store, CACHE_VERSION - 1)
        bo.online()
        withTimeout(10_000) { while (chat !in bo.store.chatMap.value) delay(20) }
        assertTrue(bo.store.plainMap.value.values.none { it.messageId == 1L })
    }

    @Test fun lostAnswersLoseNothing() = test {
        ann.lose += "mls.create"
        val chat = chat()
        ann.lose += "message.send"
        ann.engine.send(chat, "secret two")
        ann.reads("secret one", "secret two")
        ann.lose += "message.edit"
        assertNotNull(ann.engine.edit(2, "secret new"))
        ann.reads("secret one", "secret new")
        bo.reads("secret one", "secret new")
        assertEquals(1, server.chats.size)
    }

    @Test fun aPhoneThatWasOffReadsEverythingInOrder() = test {
        val chat = chat()
        bo.kill()
        ann.engine.send(chat, "secret two")
        ann.reads("secret one", "secret two")
        rekey(ann, chat)
        ann.engine.send(chat, "secret new")
        ann.reads("secret one", "secret two", "secret new")
        bo.online()
        bo.reads("secret one", "secret two", "secret new")
        // Clearing the synced copy (a cache upgrade) keeps what can't be decrypted twice.
        bo.kill()
        bo.store.clearSynced()
        bo.online()
        bo.engine.older(chat)
        assertEquals(listOf("secret one", "secret two", "secret new"), bo.texts())
    }

    @Test fun aPushIsDecryptedQuietly() = test {
        val chat = chat()
        bo.kill()
        ann.engine.send(chat, "secret two")
        ann.engine.send(chat, "secret new")
        ann.reads("secret one", "secret two", "secret new")
        assertEquals("secret new", bo.engine.fetch(3, 5_000))
        assertTrue(bo.quiet)
        assertFalse(bo.connected)
        // Opening the app in the middle of it takes over, and nothing is lost.
        ann.engine.send(chat, "secret back")
        ann.reads("secret one", "secret two", "secret new", "secret back")
        bo.engine.start(quiet = true)
        bo.online()
        assertFalse(bo.quiet)
        bo.reads("secret one", "secret two", "secret new", "secret back")
        // An open app stays connected.
        assertEquals("secret back", bo.engine.fetch(4, 5_000))
        assertTrue(bo.connected)
    }

    @Test fun aPushNeverMarksAnythingRead() = test {
        val chat = chat()
        bo.engine.open(chat)
        delay(200)
        bo.engine.stop() // In the background, with the chat still on screen.
        server.reads.clear()
        ann.engine.send(chat, "secret two")
        ann.reads("secret one", "secret two")
        val unread = bo.store.chatMap.value.getValue(chat).unreadCount
        assertEquals("secret two", bo.engine.fetch(2, 5_000))
        assertTrue(server.reads.isEmpty())
        assertEquals("secret two", bo.engine.fetch(2, 5_000))
        assertFalse(bo.connected)
        bo.online()
        withTimeout(5_000) { while (server.reads.isEmpty()) delay(20) }
        assertEquals(0, unread)
    }

    @Test fun aPageThatComesBeforeItsUpdateIsReadLater() = test {
        val chat = chat()
        bo.connected = false // Hears nothing live, though the page still comes.
        ann.engine.send(chat, "secret two")
        ann.reads("secret one", "secret two")
        bo.connected = true
        bo.engine.older(chat)
        assertNull(bo.message(2).text)
        assertNotNull(bo.message(2).ciphertext)
        ann.engine.send(chat, "secret new")
        bo.reads("secret one", "secret two", "secret new")
    }

    @Test fun keysThatChangeWhileSendingDelayNothing() = test {
        val chat = chat()
        // Ann hears of Bo's new keys only from the refusal.
        ann.connected = false
        rekey(bo, chat)
        ann.connected = true
        ann.engine.send(chat, "secret two")
        bo.reads("secret one", "secret two")
        assertEquals(2L, ann.epoch(chat))
    }

    @Test fun aLostCommitOrALongAbsenceMeansJoiningAgain() = test {
        val chat = chat()
        // The server took Ann's commit, but her phone forgot it.
        runCatching { ann.refresh(chat) { made ->
            val base64 = java.util.Base64.getEncoder()
            server.handle(1, "mls.commit", json(
                "chatId" to n(chat), "epoch" to n(1), "requestId" to s("x"),
                "commit" to s(base64.encodeToString(made.commit)), "groupInfo" to s(base64.encodeToString(made.groupInfo)),
            ))
            throw IOException("the app died")
        } }
        ann.engine.send(chat, "secret two")
        bo.reads("secret one", "secret two")
        // Bo is away until the updates are gone.
        bo.kill()
        ann.engine.send(chat, "secret new")
        ann.reads("secret one", "secret two", "secret new")
        rekey(ann, chat)
        server.forgotten = server.seq(2)
        bo.lose += "mls.commit"
        bo.online()
        bo.engine.older(chat)
        assertEquals(listOf("secret one", "secret two", null), bo.texts())
        bo.engine.send(chat, "secret back")
        ann.reads("secret one", "secret two", "secret new", "secret back")
        ann.engine.send(chat, "secret yes")
        bo.reads("secret one", "secret two", null, "secret back", "secret yes")
    }

    @Test fun aBrokenGroupStopsOnlyItsOwnChat() = test {
        val chat = chat()
        ann.engine.sendFirst(3, "hello", "plain").getOrThrow()
        val note = bo.engine.sendFirst(2, "secret two", "note").getOrThrow()
        var count = 0
        for (info in listOf(server.groups.getValue(note).info, "AAAA", s(server.groups.getValue(chat).id).content.let { java.util.Base64.getEncoder().encodeToString(it.encodeToByteArray()) })) {
            // Bo's phone lost the group, and what it could join with is no good.
            server.groups.getValue(chat).info = info
            server.groups.getValue(chat).epoch += 5
            val before = server.groups.getValue(chat).epoch
            bo.kill()
            bo.online()
            assertEquals(before, server.groups.getValue(chat).epoch)
            bo.engine.send(note, "secret new")
            val sent = ++count
            withTimeout(5_000) { bo.store.messageMap.first { all -> all.values.count { it.chatId == note && it.text == "secret new" } == sent } }
        }
    }

    @Test fun plainOnlyForSomeoneWithoutKeys() = test {
        ann.claims = { claimed -> claimed.map { it.copy(keyPackage = null) } }
        assertTrue(ann.engine.sendFirst(2, "secret one", "a").isFailure)
        ann.claims = { throw IOException("Too many tries") }
        assertTrue(ann.engine.sendFirst(2, "secret one", "a").isFailure)
        ann.claims = { claimed -> claimed.map { it.copy(keyPackage = server.packages.getValue(10).removeFirst()) } }
        assertTrue(ann.engine.sendFirst(2, "secret one", "a").isFailure)
        assertTrue(server.messages.isEmpty() && server.chats.isEmpty())
        ann.claims = { it }
        assertTrue(ann.engine.sendFirst(3, "hello", "b").isSuccess)
        assertEquals("hello", server.messages.single().text)
    }

    @Test fun messagesWaitUntilTheKeysAreThere() = test {
        val chat = chat()
        bo.kill()
        bo.registering = false
        ann.engine.send(chat, "secret two")
        ann.reads("secret one", "secret two")
        bo.engine.start()
        delay(300)
        assertEquals(listOf("secret one"), bo.texts())
        bo.registering = true
        withContext(thread) { bo.reads("secret one", "secret two") }
    }

    @Test fun theServerCannotSwapMessagesAround() = test {
        val chat = chat()
        bo.connected = false
        ann.engine.send(chat, "secret two")
        ann.reads("secret one", "secret two")
        ann.engine.send(chat, "secret new")
        ann.reads("secret one", "secret two", "secret new")
        val (real, next) = server.messages.takeLast(2)
        fake = server.seq(2) - 2
        fun show(type: String, message: Message) = bo.push(ServerEvent.Live(Update(++fake, type, json("message" to message.element()))))
        bo.connected = true
        show("message.new", real)
        // The same words a second time, another message as an edit, and someone else's name on it.
        show("message.new", real.copy(id = 91))
        show("message.edited", real.copy(ciphertext = next.ciphertext))
        show("message.new", next.copy(id = 92, sender = User(7, "u7")))
        // Words of the server's own.
        show("message.new", next.copy(id = 93, text = "forged", ciphertext = null))
        // Its own words beside ciphertext, too.
        show("message.new", next.copy(id = 94, text = "forged", ciphertext = "AAAA", replyTo = Reply(1, 1, "forged")))
        bo.reads("secret one", null, null, null, null, null)
        assertNull(bo.message(94).replyTo!!.excerpt)
        assertEquals("Couldn't decrypt this message", messageText(bo.message(93)))
    }
    private var fake = 0L

    private companion object {
        val SECRETS = listOf("secret one", "secret two", "secret new", "secret back", "secret yes", "secret three", "secret five")
    }
}
