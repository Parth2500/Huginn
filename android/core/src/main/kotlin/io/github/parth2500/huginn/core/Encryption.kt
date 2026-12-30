package io.github.parth2500.huginn.core

import java.io.IOException
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlin.random.Random
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put

private const val FEW_PACKAGES = 20
private const val PACKAGES = 50
private const val TRIES = 3
/** Many may join a big group by themselves at the same time, and only one gets in at once. */
private const val JOIN_TRIES = 8
private const val JOIN_WAIT_MS = 150L
/** Devices let into a group with one commit, which grows with their number. The server caps it. */
private const val ADD_AT_ONCE = 200
/** As the server cuts them in plain chats. */
internal const val EXCERPT_LENGTH = 140

/** This phone as the server knows it, and how many of its key packages are left there. */
@Serializable
data class RegisteredDevice(val id: Long, val keyPackages: Int)

/** One device of someone, with a key package to add it with if it has any left. */
@Serializable
data class ClaimedDevice(val userId: Long, val deviceId: Long, val keyPackage: String? = null)

/** The server's HTTP side of encryption. Everything throws when it fails. */
interface KeyServer {
    suspend fun register(): RegisteredDevice
    suspend fun upload(packages: List<ByteArray>)
    suspend fun claim(userIds: List<Long>): List<ClaimedDevice>
}

/** They have a device, but its key packages are used up until it's online again. */
class NoKeysLeft : Exception("Can't start an encrypted chat with them right now. Try again later.")

/** The chat has moved on from what this phone knows: catch up, then encrypt again. */
class Behind : Exception("This chat changed. Try again.")

/** What is inside an encrypted message. */
@Serializable
private data class Content(val v: Int, val text: String, val replyTo: Quote? = null, val editOf: Long? = null)

@Serializable
private data class Quote(val id: Long, val excerpt: String? = null)

/** A message ready to send. [members], in a group: the version of its people it was encrypted for. */
class Sealed(val ciphertext: String, val epoch: Long, val members: Long? = null)

internal fun hashOf(ciphertext: String): String = base64(MessageDigest.getInstance("SHA-256").digest(ciphertext.encodeToByteArray()))

private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
private fun bytes(base64: String) = Base64.getDecoder().decode(base64)

/**
 * Encrypted chats for [SyncEngine]: keeps this phone in the MLS group of each one, and turns text
 * into ciphertext and back. The engine calls it from one place at a time, in the order of the
 * updates, and never inside a store transaction.
 *
 * Trouble with the network or the disk is thrown, so the engine tries the same update again. What
 * MLS says can't be read stays unreadable, and the updates go on.
 */
class Encryption(
    private val keys: KeyServer,
    private val transport: Transport,
    private val store: ChatStore,
    private val meId: Long,
    /** Opens the key database of this device; a new device id gets a new one. */
    private val open: suspend (DeviceRef) -> MlsClient,
) {
    private var client: MlsClient? = null
    private var deviceId: Long? = null
    private var registered = false
    /** The groups of chats that aren't in the store yet. */
    private val groups = java.util.concurrent.ConcurrentHashMap<Long, String>()
    /** By chat: the version of a group's people that its keys were last brought in line with. */
    private val inLine = java.util.concurrent.ConcurrentHashMap<Long, Long>()

    /** A new connection may be a new sign-in, so the device is registered again when next needed. */
    fun disconnected() {
        registered = false
        inLine.clear()
    }

    fun close() {
        client?.close()
        client = null
        deviceId = null
    }

    /** Registers this device if this connection hasn't yet, and keeps its key packages stocked. */
    suspend fun ready(): MlsClient {
        client?.takeIf { registered }?.let { return it }
        val device = keys.register()
        if (device.id != deviceId) {
            close()
            client = open(DeviceRef(meId, device.id))
            deviceId = device.id
        }
        val client = client!!
        if (device.keyPackages < FEW_PACKAGES) keys.upload(client.keyPackages(PACKAGES))
        registered = true
        return client
    }

    /** What an update needs before it's written. */
    suspend fun prepare(update: Update) {
        fun number(name: String) = update.data.getValue(name).jsonPrimitive.long
        when (update.type) {
            "mls.welcome" -> {
                ready()
                if (update.data.getValue("deviceIds").jsonArray.any { it.jsonPrimitive.long == deviceId }) joinWaiting()
            }
            "mls.commit" -> follow(number("chatId"), number("epoch"), number("deviceId"), update.data.getValue("commit").jsonPrimitive.content)
            "chat.new" -> {
                val chat = HuginnJson.decodeFromJsonElement(Chat.serializer(), update.data.getValue("chat"))
                inLine.remove(chat.id) // its people may have changed
                // Out of this group. If you come back, its new keys come with a welcome.
                if (chat.mls != null && chat.me.status in setOf("left", "removed")) ready().wipe(chat.mls.groupId)
            }
            "message.new", "message.edited" -> {
                val message = HuginnJson.decodeFromJsonElement(Message.serializer(), update.data.getValue("message"))
                if (message.ciphertext != null) read(message, message.ciphertext, edit = update.type == "message.edited")
            }
        }
    }

    /** Joins every group this device was added to while it wasn't looking. */
    suspend fun joinWaiting() {
        val client = ready()
        request("mls.welcomes") { }.getValue("welcomes").jsonArray.forEach { item ->
            val welcome = item as JsonObject
            val chatId = welcome.getValue("chatId").jsonPrimitive.long
            val group = groupOf(chatId) ?: return@forEach
            if (!client.knows(group) && !client.join(group, bytes(welcome.getValue("welcome").jsonPrimitive.content))) rejoin(chatId)
            // If this gets lost, the welcome comes again and is known by then.
            transport.request("mls.joined", buildJsonObject { put("chatId", chatId) })
        }
    }

    /**
     * After catching up to at least the moment these epochs (by chat) were read from the server:
     * whichever group this phone still isn't in, or is behind in, can only be joined again.
     */
    suspend fun settle(epochs: Map<Long, Long>) {
        for ((chatId, epoch) in epochs) {
            val group = groupOf(chatId) ?: continue
            val client = ready()
            val mine = if (client.knows(group)) client.epoch(group) else null
            // Ahead is fine if a commit came since, but not if the server went back to a backup.
            val lost = mine == null || mine < epoch || (mine > epoch && (info(chatId)?.epoch ?: mine) < mine)
            if (lost) rejoin(chatId)
        }
    }

    /** Whether [settle] would have something to do. */
    suspend fun behind(epochs: Map<Long, Long>): Boolean = epochs.any { (chatId, epoch) ->
        val group = groupOf(chatId) ?: return@any false
        val client = ready()
        !client.knows(group) || client.epoch(group) != epoch
    }

    /** The epoch of a chat's group on the server; null if this phone may not know. */
    suspend fun serverEpoch(chatId: Long): Long? = info(chatId)?.epoch

    /** Someone's commit, in its place among the messages. */
    private suspend fun follow(chatId: Long, epoch: Long, from: Long, commit: String) {
        val client = ready()
        val group = joined(chatId) ?: return
        val mine = client.epoch(group)
        // Already applied, or one of this phone's own.
        if (mine > epoch) return
        // Its own commit can be missing if the app died before it heard the answer.
        if (mine < epoch || from == deviceId || !client.apply(group, bytes(commit))) rejoin(chatId)
    }

    private suspend fun read(message: Message, ciphertext: String, edit: Boolean) {
        val hash = hashOf(ciphertext)
        if (store.plain(hash) != null) return
        val client = ready()
        val group = joined(message.chatId) ?: return
        client.decrypt(group, bytes(ciphertext)) { from, bytes ->
            val content = runCatching { HuginnJson.decodeFromString(Content.serializer(), bytes.decodeToString()) }.getOrNull()
            // The server names the sender and the place; the message itself has to agree.
            val right = content != null && content.v == 1 && from.userId == message.sender?.id &&
                content.editOf == if (edit) message.id else null
            if (content != null && right) {
                val excerpt = content.replyTo?.takeIf { it.id == message.replyTo?.id }?.excerpt?.take(EXCERPT_LENGTH)
                store.transaction {
                    // What it said before must not come back.
                    if (edit) store.removePlain(listOf(message.id))
                    store.putPlain(Plain(hash, message.chatId, from.userId, message.id, message.clientMessageId, content.text, excerpt))
                }
            }
        }
    }

    /** A new message of yours, whose text is kept before it goes out: this phone can't decrypt it. */
    suspend fun seal(chat: Chat, pending: Pending): Sealed {
        val quote = pending.replyTo?.let { Quote(it, store.message(it)?.text?.take(EXCERPT_LENGTH)) }
        return seal(chat, Content(1, pending.text, quote), null, pending.clientMessageId)
    }

    /** A new text for a message of yours. */
    suspend fun sealEdit(chat: Chat, message: Message, text: String): Sealed =
        seal(chat, Content(1, text, message.replyTo?.let { Quote(it.id, it.excerpt) }, editOf = message.id), message.id, message.clientMessageId)

    private suspend fun seal(chat: Chat, content: Content, messageId: Long?, clientMessageId: String?): Sealed {
        val client = ready()
        val group = joined(chat.id) ?: throw IOException("This chat's keys aren't available.")
        val version = if (chat.kind == "group") bringInLine(chat, client, group) else null
        val people = chat.members.map { it.id }.toSet() + meId
        if (client.members(group).any { it.userId !in people }) {
            throw IOException("Someone who isn't in this chat could read this, so it wasn't sent.")
        }
        val sent = client.encrypt(group, HuginnJson.encodeToString(Content.serializer(), content).encodeToByteArray())
        val ciphertext = base64(sent.ciphertext)
        store.transaction {
            store.putPlain(Plain(hashOf(ciphertext), chat.id, meId, messageId, clientMessageId, content.text, content.replyTo?.excerpt))
        }
        return Sealed(ciphertext, sent.epoch, version)
    }

    /**
     * Starts an encrypted chat with someone, or with yourself. Returns the chat, which may be one
     * that existed already; null only when they have no device with keys, so the chat must be plain.
     */
    suspend fun create(userId: Long): Chat? {
        val client = ready()
        val devices = if (userId == meId) emptyList() else keys.claim(listOf(userId)).filter { it.userId == userId }
        if (userId != meId && devices.isEmpty()) return null
        val packages = usable(devices)
        // Never a reason for a plain chat: anyone could use up someone's packages.
        if (userId != meId && packages.isEmpty()) throw NoKeysLeft()
        val group = UUID.randomUUID().toString()
        var chat: Chat? = null
        try {
            client.create(group, packages) { made ->
                val reply = insist("mls.create") {
                    put("toUserId", userId)
                    put("groupId", group)
                    put("deviceIds", JsonArray(packages.keys.map { JsonPrimitive(it.deviceId) }))
                    made.welcome?.let { put("welcome", base64(it)) }
                    put("groupInfo", base64(made.groupInfo))
                }
                chat = HuginnJson.decodeFromJsonElement(Chat.serializer(), reply.getValue("chat"))
                reply.getValue("created").jsonPrimitive.boolean
            }
        } catch (_: CommitRefused) {
            // The chat existed: this group is of no use, and is gone again.
        }
        return chat
    }

    /**
     * Creates an encrypted group from what `group.create` takes. Null when someone in it has no
     * device with keys, so that the group must be plain.
     */
    suspend fun createGroup(memberIds: List<Long>, input: JsonObject): Chat? {
        val client = ready()
        val people = (memberIds + meId).distinct()
        val devices = keys.claim(people).filter { it.userId in people }
        if (!memberIds.all { id -> devices.any { it.userId == id } }) return null
        // A device that has run out of packages joins by itself. Whoever writes first lets the rest in.
        val packages = usable(devices).entries.take(ADD_AT_ONCE).associate { it.key to it.value }
        val group = UUID.randomUUID().toString()
        lateinit var chat: Chat
        client.create(group, packages) { made ->
            val reply = insist("mls.createGroup") {
                input.forEach { (name, value) -> put(name, value) }
                put("groupId", group)
                put("deviceIds", JsonArray(packages.keys.map { JsonPrimitive(it.deviceId) }))
                made.welcome?.let { put("welcome", base64(it)) }
                put("groupInfo", base64(made.groupInfo))
            }
            chat = HuginnJson.decodeFromJsonElement(Chat.serializer(), reply.getValue("chat"))
            true
        }
        return chat
    }

    private fun usable(devices: List<ClaimedDevice>): Map<DeviceRef, ByteArray> =
        devices.mapNotNull { d -> d.keyPackage?.let { DeviceRef(d.userId, d.deviceId) to bytes(it) } }.toMap()

    /** The server says that a group's keys or people aren't what this phone thinks. */
    fun outOfLine(chatId: Long) { inLine.remove(chatId) }

    @Serializable
    private data class Members(val version: Long, val memberIds: Set<Long>, val devices: List<Device>)

    @Serializable
    private data class Device(val userId: Long, val deviceId: Long)

    /**
     * Whoever writes in a group first lets in the devices of people who joined, and takes out those
     * of people who left or signed out. Returns the version of the list of people this was done for.
     */
    private suspend fun bringInLine(chat: Chat, client: MlsClient, group: String): Long {
        inLine[chat.id]?.let { return it }
        val now = HuginnJson.decodeFromJsonElement(Members.serializer(), request("mls.members") { put("chatId", chat.id) })
        // Only for the people you can see in the group.
        val people = chat.members.map { it.id }.toSet()
        if (now.memberIds != people) throw Behind()
        val inside = client.members(group)
        val devices = now.devices.map { DeviceRef(it.userId, it.deviceId) }.toSet()
        // Also devices of people who stay, once they have signed out.
        val gone = inside.filter { it.userId !in people || (it !in devices && it.deviceId != deviceId) }
        if (gone.isNotEmpty()) change(chat.id, client, group, emptySet()) { client.remove(group, gone, it) }

        val missing = devices.filter { it.userId in people && it !in inside }
        val claimed = if (missing.isEmpty()) emptyList() else try {
            keys.claim(missing.map { it.userId }.distinct())
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null // asked too often, say: no reason to keep the others waiting
        }
        val packages = usable(claimed.orEmpty()).filterKeys { it in missing }
        for (some in packages.entries.chunked(ADD_AT_ONCE)) {
            val added = some.associate { it.key to it.value }
            try {
                change(chat.id, client, group, added.keys) { client.add(group, added, it) }
            } catch (_: WrongDevices) {
                // Left out: these keys aren't theirs.
            } catch (_: Refused) {
                // A group with more devices than the server takes goes on without the newest.
            }
        }
        if (claimed != null) inLine[chat.id] = now.version
        return now.version
    }

    /** One commit of this phone's, which adds [added]. */
    private suspend fun change(
        chatId: Long,
        client: MlsClient,
        group: String,
        added: Set<DeviceRef>,
        work: suspend (suspend (Handshake) -> Boolean) -> Unit,
    ) {
        val epoch = client.epoch(group)
        val requestId = UUID.randomUUID().toString()
        try {
            work { made ->
                insist("mls.commit") {
                    put("chatId", chatId)
                    put("epoch", epoch)
                    put("requestId", requestId)
                    put("commit", base64(made.commit))
                    put("groupInfo", base64(made.groupInfo))
                    made.welcome?.let {
                        put("welcome", base64(it))
                        put("deviceIds", JsonArray(added.map { device -> JsonPrimitive(device.deviceId) }))
                    }
                }.getValue("accepted").jsonPrimitive.boolean
            }
        } catch (_: CommitRefused) {
            throw Behind()
        }
    }

    /** The group of a chat once this phone is in it. Null if it may not be, or can't. */
    private suspend fun joined(chatId: Long): String? {
        val client = ready()
        val group = groupOf(chatId) ?: return null
        if (!client.knows(group)) joinWaiting()
        if (!client.knows(group)) rejoin(chatId)
        return group.takeIf { client.knows(it) }
    }

    /** Joins without being invited. Messages from before then stay unreadable. */
    private suspend fun rejoin(chatId: Long) {
        val client = ready()
        repeat(JOIN_TRIES) { attempt ->
            if (attempt > 0) delay(Random.nextLong(attempt * JOIN_WAIT_MS))
            val now = info(chatId) ?: return
            try {
                val requestId = UUID.randomUUID().toString()
                client.rejoin(now.groupId, bytes(now.groupInfo)) { made ->
                    insist("mls.commit") {
                        put("chatId", chatId)
                        put("epoch", now.epoch)
                        put("requestId", requestId)
                        put("commit", base64(made.commit))
                        put("groupInfo", base64(made.groupInfo))
                    }.getValue("accepted").jsonPrimitive.boolean
                }
                return
            } catch (_: CommitRefused) {
                // Someone else's commit came first: again, from the new state.
            } catch (_: Refused) {
                return
            } catch (_: UnusableGroup) {
                return
            }
        }
        throw IOException("Couldn't join the chat's group")
    }

    @Serializable
    private data class GroupNow(val groupId: String, val epoch: Long, val groupInfo: String)

    private suspend fun info(chatId: Long): GroupNow? = try {
        HuginnJson.decodeFromJsonElement(GroupNow.serializer(), request("mls.group") { put("chatId", chatId) })
    } catch (_: Refused) {
        null
    }

    /** A chat keeps its group for good. */
    private suspend fun groupOf(chatId: Long): String? =
        store.chat(chatId)?.mls?.groupId ?: groups[chatId] ?: info(chatId)?.groupId?.also { groups[chatId] = it }

    private suspend fun request(event: String, build: JsonObjectBuilder.() -> Unit): JsonObject =
        transport.request(event, buildJsonObject(build)).getOrThrow()

    /** Without an answer it may still have happened, so the very same request goes out again. */
    private suspend fun insist(event: String, build: JsonObjectBuilder.() -> Unit): JsonObject {
        val data = buildJsonObject(build)
        var last: Throwable? = null
        repeat(TRIES) {
            transport.request(event, data).onSuccess { return it }.onFailure {
                if (it is Refused || it is CancellationException) throw it
                last = it
            }
        }
        throw last!!
    }
}
