package io.github.parth2500.huginn.core

import kotlinx.serialization.json.jsonObject
import java.time.Instant
import java.util.UUID
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put

enum class Status { CONNECTING, ONLINE, OFFLINE, SIGNED_OUT, UPDATE_NEEDED }

private const val PROTOCOL = 1
private const val RETRY_MS = 5_000L
private const val DELIVERED_BATCH_MS = 500L
private const val SEND_TRIES = 3
/** Rows come and go in bursts (scrolling, opening a chat): watch who is left once it settles. */
private const val WATCH_BATCH_MS = 50L
/** As many people as the server lets one connection watch. */
private const val MAX_WATCHED = 500

/** Raise when a stored model changes shape or gains a field: the cache is then loaded afresh. */
const val CACHE_VERSION = 7L

/**
 * Drops a cache written by another version, keeping unsent messages and the place in the updates:
 * encrypted messages since then can be read nowhere else. Returns the version now stored.
 */
suspend fun upgradeCache(store: ChatStore, stored: Long?): Long {
    if (stored != CACHE_VERSION) store.transaction {
        val seq = store.lastSeq()
        store.clearSynced()
        seq?.let { store.setLastSeq(it) }
    }
    return CACHE_VERSION
}

/**
 * Keeps the store matching the server (architecture.md §4–5, and the web's chat.service.ts).
 * [scope] must run on one thread: the main thread in the app.
 */
class SyncEngine(
    private val store: ChatStore,
    private val transport: Transport,
    private val meId: Long,
    private val scope: CoroutineScope,
    /** Null where encrypted chats can't be read. */
    private val encryption: Encryption? = null,
) {
    /** Held while updates are worked through or keys change: each update is decrypted once, in order. */
    private val feed = Mutex()
    private val _encryptNew = MutableStateFlow(false)
    /** Whether the server wants new chats encrypted, so a chat that isn't should say so. */
    val encryptNew: StateFlow<Boolean> = _encryptNew

    private val _status = MutableStateFlow(Status.OFFLINE)
    val status: StateFlow<Status> = _status

    private val _hasOlder = MutableStateFlow(false)
    /** Whether the open chat has messages older than the ones stored. */
    val hasOlder: StateFlow<Boolean> = _hasOlder

    private val _me = MutableStateFlow<User?>(null)
    /** Your own name and photo, once the server has said they differ or confirmed them. */
    val me: StateFlow<User?> = _me

    private val _settings = MutableStateFlow<Privacy?>(null)
    /** Your settings, kept up to date with your other devices. Null until the server has sent them. */
    val settings: StateFlow<Privacy?> = _settings

    /** Lives from [start] to [stop]. */
    private var session: CoroutineScope? = null
    private var retry: Job? = null
    private var openChat: Long? = null
    /** False in the background, where a call can keep the connection: nobody is reading the open chat then. */
    private var inView = true
    private val _notices = MutableSharedFlow<MessageNotice>(extraBufferCapacity = 64)
    /** New messages to notify about: those that came over the connection while the app was out of view. */
    val notices: SharedFlow<MessageNotice> = _notices
    private val _online = MutableStateFlow(emptySet<Long>())
    /** Who is online, of the people on screen: see [watch]. */
    val online: StateFlow<Set<Long>> = _online
    private val _lastSeen = MutableStateFlow(emptyMap<Long, String>())
    /** When the others on screen were last here, as far as they (and you) share it. */
    val lastSeen: StateFlow<Map<Long, String>> = _lastSeen
    /** How many places on screen show each person's presence; whoever came last is last. */
    private val onScreen = linkedMapOf<Long, Int>()
    /** The people the server is telling this connection about. */
    private val watched = mutableSetOf<Long>()
    private var watchPause: Job? = null
    /** Goes up when [watched] starts over, so an answer from before then changes nothing. */
    private var watchRound = 0
    /** Who is typing in the open chat, id to name. */
    private val _typing = MutableStateFlow(emptyMap<Long, String>())
    val typing: StateFlow<Map<Long, String>> = _typing
    private val _calls = MutableStateFlow<CallState?>(null)
    /** The call this phone is ringing for or in, if any. Ending clears it; the chat keeps the history line. */
    val calls: StateFlow<CallState?> = _calls
    private var accepting: Long? = null
    private val _signals = MutableSharedFlow<JsonObject>(extraBufferCapacity = 64)
    /** WebRTC offers, answers and candidates from the other person in [calls]. */
    val signals: SharedFlow<JsonObject> = _signals
    private val typingEnds = mutableMapOf<Long, Job>()
    private var typed: Job? = null
    private val delivered = mutableMapOf<Long, Long>()
    private var deliveredJob: Job? = null

    private var quiet = false

    /** [quiet]: see [Transport.connect]. A normal start takes over from a quiet one, never the other way. */
    fun start(quiet: Boolean = false) {
        if (session != null) {
            if (quiet || !this.quiet) return
            stop()
        }
        this.quiet = quiet
        val running = CoroutineScope(scope.coroutineContext + SupervisorJob(scope.coroutineContext.job))
        session = running
        _status.value = Status.CONNECTING
        running.launch {
            store.failSending()
            launch { transport.events.collect { handle(it) } }
            transport.connect(quiet)
        }
    }

    /**
     * What a notification says about a message a push announced, fetched and decrypted, worded like
     * the server's previews. Null if that takes longer than [within].
     */
    suspend fun fetch(messageId: Long, within: Long): String? {
        // An earlier push's fetch may have brought it along.
        notice(messageId)?.let { return it }
        start(quiet = true)
        val text = withTimeoutOrNull(within) {
            _status.first { it == Status.ONLINE }
            notice(messageId)
        }
        if (quiet) stop()
        return text
    }

    private suspend fun notice(messageId: Long): String? {
        val message = store.message(messageId)?.takeIf { !it.deleted } ?: return null
        val text = message.text ?: return null
        val sender = message.sender?.takeIf { store.chat(message.chatId)?.kind == "group" } ?: return text
        return "${personName(sender)}: $text"
    }

    fun stop() {
        val running = session ?: return
        session = null
        running.coroutineContext.job.cancel()
        deliveredJob = null
        delivered.clear()
        transport.disconnect()
        _status.value = Status.OFFLINE
    }

    fun open(chatId: Long) {
        openChat = chatId
        clearTyping()
        _hasOlder.value = false
        // A failure leaves the stored messages on screen; the next connect asks again.
        scope.launch { if (_status.value == Status.ONLINE) runCatching { refreshOpenChat() } }
    }

    /** The app came to the foreground, or left it. Returns the chat that is on screen now, if any. */
    fun view(on: Boolean): Long? {
        val back = on && !inView
        inView = on
        val chatId = openChat?.takeIf { on } ?: return null
        if (back && _status.value == Status.ONLINE) scope.launch { markRead(chatId) }
        return chatId
    }

    /** A screen sliding away closes only its own chat, not one opened since. */
    fun close(chatId: Long) {
        if (openChat != chatId) return
        openChat = null
        clearTyping()
        scope.launch { transport.request("chat.close", JsonObject(emptyMap())) }
    }

    /** Fetches the page before the oldest stored message. True while there may be more. */
    suspend fun older(chatId: Long): Boolean {
        val oldest = store.messages(chatId).first().filterIsInstance<Stored.Sent>().firstOrNull()?.message?.id
        val reply = transport.request("messages.page", data {
            put("chatId", chatId)
            oldest?.let { put("before", it) }
        }).getOrNull() ?: return true
        keepPage(reply)
        val more = reply["hasMore"]?.jsonPrimitive?.boolean == true
        if (openChat == chatId) _hasOlder.value = more
        return more
    }

    private suspend fun keepPage(reply: JsonObject) {
        val messages = reply["messages"]?.let { decode(ListSerializer(Message.serializer()), it) }.orEmpty()
        store.transaction { store.putMessages(messages.map { reveal(it) }) }
    }

    fun send(chatId: Long, text: String, replyTo: Long? = null) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        val pending = Pending(UUID.randomUUID().toString(), chatId, trimmed, Instant.now().toString(), failed = false, replyTo = replyTo)
        scope.launch {
            store.putPending(pending)
            deliver(pending)
        }
    }

    /** Changes the text of your own message. Returns why not, or null when done. */
    suspend fun edit(messageId: Long, text: String): String? {
        val old = store.message(messageId)
        if (old == null && encryption != null) return "That message isn't on this phone any more."
        val reply = transmit("message.edit", old?.let { store.chat(it.chatId) }, text.trim(), { sealEdit(it, old!!, text.trim()) }) {
            put("messageId", messageId)
        }
        val message = reply.getOrElse { return it.message }.getValue("message")
        store.transaction { write("message.edited", data { put("message", message) }) }
        return null
    }

    /** For you only, or for everyone. The change itself arrives as an update. Returns why not, or null. */
    suspend fun delete(messageIds: List<Long>, forAll: Boolean): String? =
        transport.request("message.delete", data {
            put("messageIds", JsonArray(messageIds.map(::JsonPrimitive)))
            put("scope", if (forAll) "all" else "me")
        }).exceptionOrNull()?.message

    /** Your one reaction to a message; null takes it away. It shows when the update comes back. Returns why not, or null. */
    suspend fun react(messageId: Long, emoji: String?): String? =
        transport.request("message.react", data { put("messageId", messageId); put("emoji", emoji) }).exceptionOrNull()?.message

    /** Says you're typing in the open chat, at most every two seconds. */
    fun typingNow() {
        val chatId = openChat ?: return
        if (typed?.isActive == true || _status.value != Status.ONLINE) return
        typed = scope.launch { delay(2_000) }
        scope.launch { transport.request("typing", data { put("chatId", chatId) }) }
    }

    suspend fun info(messageId: Long): Result<MessageInfo> =
        transport.request("message.info", data { put("messageId", messageId) })
            .mapCatching { decode(MessageInfo.serializer(), JsonObject(it - "ok")) }

    /** Your direct chat with someone, or null when the first message is still to be sent. */
    suspend fun openDirect(userId: Long): Result<Long?> =
        transport.request("direct.open", data { put("userId", userId) }).mapCatching { reply ->
            val chat = reply["chat"]?.takeUnless { it is JsonNull }?.let { decode(Chat.serializer(), it) }
            chat?.also { saveChats(listOf(it)) }?.id
        }

    /** Sends the message that creates a direct chat. Returns the new chat's id.
     *  Trying again with the same [clientMessageId] can't send it twice. */
    suspend fun sendFirst(userId: Long, text: String, clientMessageId: String): Result<Long> {
        val chat = attempt { encryptedWith(userId) }.getOrElse { return Result.failure(it) }
        if (chat?.mls != null) {
            // From here it's a message like any other: if it fails, the chat shows it with a retry.
            val pending = Pending(clientMessageId, chat.id, text.trim(), Instant.now().toString(), failed = false)
            store.putPending(pending)
            deliver(pending)
            return Result.success(chat.id)
        }
        return transport.request("message.send", data {
            put("toUserId", userId)
            put("clientMessageId", clientMessageId)
            put("text", text.trim())
        }).mapCatching { reply ->
            val chatId = reply.getValue("chatId").jsonPrimitive.long
            // The message is sent either way; the chat itself also arrives as an update.
            runCatching { fetchChat(chatId) }
            chatId
        }
    }

    /** The chat with someone if it exists, or a new encrypted one. Null: it has to start as a plain chat. */
    private suspend fun encryptedWith(userId: Long): Chat? {
        val encryption = encryption ?: return null
        val known = store.chats().first().find { chat ->
            if (userId == meId) chat.kind == "self" else chat.kind == "direct" && chat.members.any { it.id == userId }
        }
        if (known != null || !_encryptNew.value) return known
        return feed.withLock { encryption.create(userId) }?.also { saveChats(listOf(it)) }
    }

    /** Pin, archive, mute, read, clear or delete. The result arrives as updates. Returns why not, or null. */
    suspend fun changeState(chatIds: List<Long>, change: ChatChange): String? =
        transport.request("chat.state", data {
            put("chatIds", JsonArray(chatIds.map(::JsonPrimitive)))
            when (change) {
                is ChatChange.Pin -> put("pin", change.on)
                is ChatChange.Archive -> put("archive", change.on)
                is ChatChange.Mute -> put("mute", JsonPrimitive(change.duration))
                is ChatChange.Unread -> put("unread", change.on)
                ChatChange.Clear -> put("clear", true)
                ChatChange.Delete -> put("delete", true)
                ChatChange.Accept -> put("accept", true)
            }
        }).exceptionOrNull()?.message

    /** Blocks or unblocks someone. The chat's state follows as an update. Returns why not, or null. */
    suspend fun block(userId: Long, on: Boolean): String? =
        transport.request(if (on) "user.block" else "user.unblock", data { put("userId", userId) }).exceptionOrNull()?.message

    /** Rings [peer]. Returns why not (the server's words), or null once it is ringing. */
    suspend fun startCall(peer: User): String? =
        transport.request("call.start", data { put("userId", peer.id) })
            .mapCatching { decode(Call.serializer(), it.getValue("call")) }
            .fold({ _calls.value = CallState(it, peer, incoming = false); null }, { it.message })

    /** Answers the ringing call. Only the server's yes to this phone makes it active here: see [callChanged]. */
    suspend fun acceptCall(): String? {
        val id = _calls.value?.takeIf { it.incoming }?.call?.id ?: return null
        accepting = id
        val reply = transport.request("call.accept", data { put("callId", id) }).mapCatching { decode(Call.serializer(), it.getValue("call")) }
        accepting = null
        val current = _calls.value?.takeIf { it.call.id == id } ?: return reply.exceptionOrNull()?.message
        reply.onSuccess { _calls.value = if (it.state == "ended") null else current.copy(call = it) }
            // Another phone may have been first, or the call may be over.
            .onFailure { checkCall() }
        return reply.exceptionOrNull()?.message
    }

    suspend fun declineCall(): String? = callRequest("call.decline", clear = true)

    /** Hangs up, or cancels while it rings. The call is gone here even if the server couldn't be told. */
    suspend fun endCall(): String? = callRequest("call.end", clear = true)

    private suspend fun callRequest(event: String, clear: Boolean = false): String? {
        val id = _calls.value?.call?.id ?: return null
        val error = transport.request(event, data { put("callId", id) }).exceptionOrNull()?.message
        if (clear) _calls.value = null
        return error
    }

    /** After a reconnect: a call may have been answered or ended while this phone couldn't hear it. */
    private suspend fun checkCall() {
        val id = _calls.value?.call?.id ?: return
        transport.request("call.get", data { put("callId", id) }).mapCatching { decode(Call.serializer(), it.getValue("call")) }
            .onSuccess(::callChanged)
    }

    private fun callChanged(call: Call) {
        val current = _calls.value?.takeIf { it.call.id == call.id } ?: return
        if (call.state == "active" && current.incoming && current.call.state == "ringing") {
            // Answered. If this phone is asking to, its reply decides; otherwise another of your phones did,
            // and this one must stop ringing and never open its microphone.
            if (accepting != call.id) _calls.value = null
            return
        }
        _calls.value = if (call.state == "ended") null else current.copy(call = call)
    }

    /**
     * The voice relay for the call this phone is in: empty when the server has none, null when it
     * didn't say. Those differ: going straight shows the other person this phone's address.
     */
    suspend fun relays(): List<IceServer>? =
        transport.request("call.ice", data { }).mapCatching { decode(ListSerializer(IceServer.serializer()), it.getValue("servers")) }
            .getOrNull()

    /** Sends a WebRTC offer, answer or candidate to the other person. */
    suspend fun sendSignal(signal: JsonObject): String? {
        val id = _calls.value?.call?.id ?: return "No call"
        return transport.request("call.signal", data { put("callId", id); put("data", signal) }).exceptionOrNull()?.message
    }

    /** Asks for your settings; the answer is also in [settings]. */
    suspend fun loadSettings(): Result<Privacy> = settingsRequest("settings.get") { }

    /** Changes one setting, named as in [Privacy]. Your other devices follow. */
    suspend fun changeSetting(key: String, value: String?): Result<Privacy> = settingsRequest("settings.update") { put(key, value) }

    suspend fun changeSetting(key: String, value: Boolean): Result<Privacy> = settingsRequest("settings.update") { put(key, value) }

    private suspend fun settingsRequest(event: String, build: JsonObjectBuilder.() -> Unit): Result<Privacy> =
        transport.request(event, data(build)).mapCatching { decode(Privacy.serializer(), it.getValue("settings")) }
            .onSuccess { _settings.value = it }

    /** These people's presence is on screen: [online] and [lastSeen] follow them until [unwatch]. */
    fun watch(userIds: List<Long>) {
        userIds.forEach { onScreen[it] = (onScreen[it] ?: 0) + 1 }
        watchSoon()
    }

    /** Undoes one [watch] of the same people. */
    fun unwatch(userIds: List<Long>) {
        userIds.forEach { id ->
            val left = (onScreen[id] ?: return@forEach) - 1
            if (left > 0) onScreen[id] = left else onScreen.remove(id)
        }
        watchSoon()
    }

    private fun watchSoon() {
        if (watchPause?.isActive == true) return
        watchPause = scope.launch {
            delay(WATCH_BATCH_MS)
            // On its own, so a change while the server answers isn't lost.
            scope.launch { syncWatches() }
        }
    }

    /** Tells the server who is on screen now, and learns how the new ones are. */
    private suspend fun syncWatches() {
        if (_status.value != Status.ONLINE) return // connecting does it
        // The newest are what was opened last, so they matter most.
        val wanted = onScreen.keys.toList().takeLast(MAX_WATCHED).toSet()
        val gone = watched - wanted
        val added = wanted - watched
        val round = watchRound
        watched -= gone
        watched += added
        if (gone.isNotEmpty()) {
            // What we knew goes out of date from here on.
            setPresence(gone, emptyMap())
            transport.request("presence.unwatch", userIds(gone))
        }
        if (added.isEmpty() || round != watchRound) return
        val known = transport.request("presence.watch", userIds(added)).mapCatching { reply ->
            reply.getValue("presence").jsonArray.map { it.jsonObject }.associate { it.getValue("userId").jsonPrimitive.long to presence(it) }
        }
        if (round != watchRound) return
        val still = added.filter { it in watched }.toSet()
        // After a failure they are asked about again with the next change.
        known.onSuccess { setPresence(still, it) }.onFailure { watched -= still }
    }

    private fun userIds(ids: Set<Long>) = data { put("userIds", JsonArray(ids.map(::JsonPrimitive))) }

    /** Asks about everyone on screen again: a new connection, or whose presence you may see changed. */
    private suspend fun rewatch() {
        watchRound++
        watched.clear()
        val away = (_online.value + _lastSeen.value.keys) - onScreen.keys
        setPresence(away, emptyMap())
        syncWatches()
    }

    /** What is known about these people now; those missing from [known] don't share it. */
    private fun setPresence(ids: Set<Long>, known: Map<Long, Presence>) {
        _online.value = _online.value - ids + ids.filter { known[it]?.online == true }
        _lastSeen.value = _lastSeen.value - ids +
            ids.mapNotNull { id -> known[id]?.takeIf { !it.online }?.lastSeenAt?.let { id to it } }
    }

    /** Everyone you blocked, newest first. */
    suspend fun blocked(): Result<List<User>> =
        transport.request("blocks.list", data { }).mapCatching { decode(ListSerializer(User.serializer()), it.getValue("blocked")) }

    /** Every pinned chat id, first to last. */
    suspend fun orderPins(chatIds: List<Long>): String? =
        transport.request("chat.pins", data { put("chatIds", JsonArray(chatIds.map(::JsonPrimitive))) }).exceptionOrNull()?.message

    /** You and at least two others (the server's rule). Returns the new group's id. */
    suspend fun createGroup(title: String, description: String, memberIds: List<Long>): Result<Long> = attempt {
        val group = data {
            put("title", title.trim())
            if (description.isNotBlank()) put("description", description.trim())
            put("memberIds", JsonArray(memberIds.map(::JsonPrimitive)))
        }
        // Null: someone in it can't read encrypted chats, so it has to be a plain group, which says so.
        val made = encryption?.takeIf { _encryptNew.value }?.let { feed.withLock { it.createGroup(memberIds, group) } }
        val chat = made ?: decode(Chat.serializer(), transport.request("group.create", group).getOrThrow().getValue("chat"))
        saveChats(listOf(chat))
        chat.id
    }

    /** The changed group arrives as updates. Returns why not, or null. */
    suspend fun changeGroup(chatId: Long, change: GroupChange): String? {
        val (event, fields) = when (change) {
            is GroupChange.Info -> "group.update" to data {
                put("chatId", chatId)
                put("title", change.title.trim())
                put("description", change.description.trim())
            }
            is GroupChange.Add -> "group.add" to data {
                put("chatId", chatId)
                put("userIds", JsonArray(change.userIds.map(::JsonPrimitive)))
            }
            is GroupChange.Remove -> "group.remove" to data {
                put("chatId", chatId)
                put("userId", change.userId)
            }
            is GroupChange.Role -> "group.role" to data {
                put("chatId", chatId)
                put("userId", change.userId)
                put("role", if (change.admin) "admin" else "member")
            }
            is GroupChange.Leave -> "group.leave" to data {
                put("chatId", chatId)
                change.newOwnerId?.let { put("newOwnerId", it) }
            }
            GroupChange.Delete -> "group.delete" to data { put("chatId", chatId) }
        }
        return transport.request(event, fields).exceptionOrNull()?.message
    }

    /** Who may change the group's info, add people and send. Returns why not, or null. */
    suspend fun groupPermissions(chatId: Long, editInfoAdmins: Boolean, addMemberAdmins: Boolean, sendAdmins: Boolean): String? {
        fun who(adminsOnly: Boolean) = if (adminsOnly) "admins" else "all"
        return transport.request("group.settings", data {
            put("chatId", chatId)
            put("editInfo", who(editInfoAdmins))
            put("addMember", who(addMemberAdmins))
            put("send", who(sendAdmins))
        }).exceptionOrNull()?.message
    }

    /** Both folders, in the batches the server takes. Returns why not, or null. */
    suspend fun markAllRead(): String? {
        val all = store.chats().first()
        val unread = (visibleChats(all) + visibleChats(all, archived = true)).filter(::isUnread).map { it.id }
        return unread.chunked(100).firstNotNullOfOrNull { changeState(it, ChatChange.Unread(false)) }
    }

    /** Throws away a message that never got sent. */
    suspend fun discard(clientMessageId: String) = store.transaction { store.removePending(clientMessageId) }

    private fun isTyping(user: User) {
        typingEnds.remove(user.id)?.cancel()
        _typing.value += user.id to personName(user)
        typingEnds[user.id] = scope.launch {
            delay(3_500)
            _typing.value -= user.id
        }
    }

    private fun stoppedTyping(userId: Long) {
        typingEnds.remove(userId)?.cancel()
        _typing.value -= userId
    }

    private fun clearTyping() {
        typingEnds.values.forEach { it.cancel() }
        typingEnds.clear()
        _typing.value = emptyMap()
        typed?.cancel()
    }

    fun retry(clientMessageId: String) {
        scope.launch {
            val pending = store.transaction {
                store.pending(clientMessageId)?.takeIf { it.failed }?.copy(failed = false)?.also { store.putPending(it) }
            }
            if (pending != null) deliver(pending)
        }
    }

    private suspend fun deliver(pending: Pending) {
        // Whether it must be encrypted has to be known first.
        val chat = attempt { store.chat(pending.chatId) ?: encryption?.let { fetchChat(pending.chatId) } }
        val reply = if (chat.isFailure) Result.failure(chat.exceptionOrNull()!!) else {
            transmit("message.send", chat.getOrNull(), pending.text, { seal(it, pending) }) {
                put("chatId", pending.chatId)
                put("clientMessageId", pending.clientMessageId)
                pending.replyTo?.let { put("replyToMessageId", it) }
            }
        }
        val message = reply.getOrNull()?.get("message")?.let { decode<Message>(it) }
        store.transaction {
            if (message != null) {
                add(message)
            } else {
                // It may have arrived as an update while the acknowledgement was lost.
                store.pending(pending.clientMessageId)?.let { store.putPending(it.copy(failed = true)) }
            }
        }
    }

    /** Sends text the way [chat] needs it: encrypted for whoever is in it now, or plain. */
    private suspend fun transmit(
        event: String,
        chat: Chat?,
        text: String,
        seal: suspend Encryption.(Chat) -> Sealed,
        build: JsonObjectBuilder.() -> Unit,
    ): Result<JsonObject> {
        if (chat?.mls == null) return transport.request(event, data { build(); put("text", text) })
        return attempt {
            val encryption = encryption ?: error("This chat is encrypted. Update Huginn to write in it.")
            repeat(SEND_TRIES) {
                val sealed = try {
                    feed.withLock { encryption.seal(store.chat(chat.id) ?: chat) }
                } catch (_: Behind) {
                    null
                }
                if (sealed != null) {
                    val reply = transport.request(event, data {
                        build()
                        put("ciphertext", sealed.ciphertext)
                        put("epoch", sealed.epoch)
                        sealed.members?.let { put("members", it) }
                    })
                    if ((reply.exceptionOrNull() as? Refused)?.code !in setOf("epoch", "members")) return reply
                }
                encryption.outOfLine(chat.id)
                // The keys changed meanwhile: catch up with that, and encrypt again.
                feed.withLock {
                    val now = encryption.serverEpoch(chat.id)
                    catchUp()
                    if (now != null) encryption.settle(mapOf(chat.id to now))
                }
            }
            error("Couldn't encrypt this message. Try again.")
        }
    }

    private inline fun <T> attempt(block: () -> T): Result<T> = try {
        Result.success(block())
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (e: Exception) {
        Result.failure(e)
    }

    private suspend fun handle(event: ServerEvent) {
        if (_status.value == Status.SIGNED_OUT || _status.value == Status.UPDATE_NEEDED) return
        try {
            when (event) {
                is ServerEvent.Hello -> onHello(event)
                is ServerEvent.Live -> onLive(event.update)
                is ServerEvent.UserUpdated -> rename(event.user)
                is ServerEvent.Presence ->
                    if (event.userId in watched) setPresence(setOf(event.userId), mapOf(event.userId to event.presence))
                is ServerEvent.SettingsChanged -> _settings.value = event.settings
                // On its own, so a slow answer holds no messages up.
                ServerEvent.PresenceChanged -> session?.launch { rewatch() }
                is ServerEvent.Typing -> if (event.chatId == openChat) isTyping(event.user)
                is ServerEvent.CallIncoming -> if (_calls.value == null) _calls.value = CallState(event.call, event.from, incoming = true)
                is ServerEvent.CallChanged -> callChanged(event.call)
                is ServerEvent.CallSignal -> if (event.callId == _calls.value?.call?.id) _signals.emit(event.data)
                // It follows the message itself, which is decrypted by now.
                is ServerEvent.Notify -> if (!inView) {
                    val notice = event.notice
                    _notices.emit(if (notice.encrypted) notice.copy(body = store.message(notice.messageId)?.text) else notice)
                }
                ServerEvent.Unauthorized -> end(Status.SIGNED_OUT)
                ServerEvent.Disconnected -> {
                    watchRound++
                    watched.clear()
                    _online.value = emptySet()
                    _lastSeen.value = emptyMap()
                    clearTyping()
                    retry?.cancel()
                    _status.value = Status.OFFLINE
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // A failed request or a reply we can't read: start this connection over.
            reconnectLater()
        }
    }

    private fun end(status: Status) {
        retry?.cancel()
        _status.value = status
        transport.disconnect()
    }

    private fun reconnectLater() {
        _status.value = Status.CONNECTING
        retry?.cancel()
        retry = session?.launch {
            delay(RETRY_MS)
            transport.disconnect()
            transport.connect(quiet)
        }
    }

    private suspend fun onHello(hello: ServerEvent.Hello) {
        retry?.cancel()
        if (hello.protocol != PROTOCOL) return end(Status.UPDATE_NEEDED)
        _status.value = Status.CONNECTING
        feed.withLock {
            encryption?.disconnected()
            _encryptNew.value = hello.encryption
            // Plain chats work without it. An encrypted message asks again, and waits until it works.
            if (hello.encryption) attempt { encryption?.joinWaiting() }
            val last = store.lastSeq()
            // Behind what we have means the server was restored from a backup: start over.
            if (last == null || hello.seq < last) {
                settle(load(hello.seq))
            } else if (store.chats().first().isEmpty()) {
                // The cache was dropped. The server still has everything but what only updates can decrypt.
                settle(load(readMissed(last)))
            } else {
                catchUp()
                settle(refreshChats())
            }
        }
        _status.value = Status.ONLINE
        reportUndelivered()
        if (quiet) return // The server answers nothing else on such a connection.
        // On its own, so a slow answer holds nothing up; without one the last known settings stay.
        session?.launch { loadSettings() }
        // The server starts every connection watching nobody.
        session?.launch { rewatch() }
        checkCall()
        refreshOpenChat()
    }

    private suspend fun onLive(update: Update): Unit = feed.withLock {
        val last = store.lastSeq() ?: return
        when {
            update.seq <= last -> return
            update.seq > last + 1 -> catchUp()
            else -> apply(update)
        }
    }

    /** Joins the groups of encrypted chats this phone isn't in, or lost track of. */
    private suspend fun settle(chats: List<Chat>) {
        val encryption = encryption ?: return
        val epochs = chats.mapNotNull { chat -> chat.mls?.let { chat.id to it.epoch } }.toMap()
        if (epochs.isEmpty() || !encryption.behind(epochs)) return
        // What it misses may just be on its way: joining again would make those messages unreadable.
        catchUp()
        encryption.settle(epochs)
    }

    /** The whole chat list, from sequence [seq] on. Nothing is replaced until it all arrived. */
    private suspend fun load(seq: Long): List<Chat> {
        val chats = allChats()
        store.transaction {
            val revealed = chats.map { reveal(it) }
            store.clearSynced()
            store.putChats(revealed)
            store.setLastSeq(seq)
        }
        noteMe(chats)
        return chats
    }

    private suspend fun allChats(): List<Chat> {
        val chats = mutableListOf<Chat>()
        for (folder in listOf("main", "archived", "requests")) {
            var before: JsonElement? = null
            do {
                val page = request("chats.list") { put("folder", folder); before?.let { put("before", it) } }
                chats += decode(ListSerializer(Chat.serializer()), page.getValue("chats"))
                before = page["next"]?.takeUnless { it is JsonNull }
            } while (before != null)
        }
        return chats
    }

    /** Names and photos that changed while away aren't replayed, so the list is asked for again. */
    private suspend fun refreshChats(): List<Chat> {
        val chats = try {
            allChats()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            return emptyList() // the stored list will do until the next connect
        }
        saveChats(chats)
        noteMe(chats)
        return chats
    }

    private fun noteMe(chats: List<Chat>) {
        chats.firstNotNullOfOrNull { chat -> chat.members.find { it.id == meId } }?.let { _me.value = it }
    }

    private suspend fun rename(user: User) {
        if (user.id == meId) _me.value = user
        fun User.updated() = if (id == user.id) user.copy(role = role) else this
        store.transaction {
            store.putChats(store.chats().first().mapNotNull { chat ->
                val last = chat.lastMessage?.let { it.copy(sender = it.sender?.updated()) }
                chat.copy(members = chat.members.map { it.updated() }, lastMessage = last).takeIf { it != chat }
            })
        }
    }

    private suspend fun catchUp() {
        while (true) {
            val since = store.lastSeq() ?: return
            val reply = request("sync") { put("sinceSeq", since) }
            val seq = reply.getValue("seq").jsonPrimitive.long
            if (reply.getValue("reset").jsonPrimitive.boolean) {
                settle(load(seq))
                refreshOpenChat()
                return
            }
            reply.getValue("updates").jsonArray.forEach {
                val update = decode<Update>(it)
                if (update.seq > (store.lastSeq() ?: 0)) apply(update)
            }
            if (!reply.getValue("hasMore").jsonPrimitive.boolean) {
                if (seq > (store.lastSeq() ?: 0)) store.setLastSeq(seq)
                return
            }
            if (store.lastSeq() == since) error("sync made no progress")
        }
    }

    /** Decrypts what came after [last], without writing the updates. Returns how far it got. */
    private suspend fun readMissed(last: Long): Long {
        var since = last
        while (true) {
            val reply = request("sync") { put("sinceSeq", since) }
            val seq = reply.getValue("seq").jsonPrimitive.long
            if (reply.getValue("reset").jsonPrimitive.boolean) return seq
            val updates = reply.getValue("updates").jsonArray.map { decode<Update>(it) }
            updates.forEach {
                encryption?.prepare(it)
                forget(it)
            }
            if (!reply.getValue("hasMore").jsonPrimitive.boolean) return maxOf(seq, updates.lastOrNull()?.seq ?: since)
            since = updates.lastOrNull()?.seq?.takeIf { it > since } ?: error("sync made no progress")
        }
    }

    /** A deleted message's words go, also those kept because they can't be decrypted twice. */
    private suspend fun forget(update: Update) {
        if (update.type == "message.deleted") store.removePlain(listOf(decode<Message>(update.data.getValue("message")).id))
    }

    /** One update and its `seq`, written together; requests it calls for go out afterwards. */
    private suspend fun apply(update: Update) {
        encryption?.prepare(update)
        val after = store.transaction {
            forget(update)
            val after = write(update.type, update.data)
            store.setLastSeq(update.seq)
            after
        }
        after?.invoke()
    }

    private suspend fun write(type: String, data: JsonObject): (suspend () -> Unit)? {
        fun chatId() = data.getValue("chatId").jsonPrimitive.long
        fun message() = decode<Message>(data.getValue("message"))
        when (type) {
            "chat.new" -> store.putChats(listOf(reveal(decode<Chat>(data.getValue("chat")))))
            "chat.removed" -> store.removeChat(chatId())
            "message.new" -> {
                val message = message()
                val mine = message.sender?.id == meId
                message.sender?.let { stoppedTyping(it.id) }
                // A chat left open in the background isn't being read.
                val looking = !quiet && inView && openChat == message.chatId
                val known = add(message, looking)
                if (!mine) queueDelivered(message.chatId, message.id)
                return {
                    if (!known) fetchChat(message.chatId)
                    if (looking && !mine) markRead(message.chatId)
                }
            }
            "message.edited", "message.deleted" -> {
                // An edit this phone can't read mustn't pass off the old text as the new one.
                val shared = reveal(message(), keepOld = false)
                val chat = store.chat(shared.chatId)
                val held = store.message(shared.id)
                // The copy sent to everyone leaves out reactions only you can see, so the ones here stay.
                val old = held ?: chat?.lastMessage?.takeIf { it.id == shared.id }
                val message = if (shared.deleted || old == null) shared else shared.copy(reactions = old.reactions)
                // Only what's already here: a lone old message would leave a hole in the history.
                if (held != null) store.putMessages(listOf(message))
                // In an encrypted chat the quote is what the replier sent, so an edit leaves it.
                if (message.deleted || chat?.mls == null) requote(message)
                if (chat != null) {
                    // Deleted before you read it: no longer unread.
                    val uncounted = message.deleted && chat.unreadCount > 0 && message.id > chat.me.lastReadMessageId
                    store.putChats(listOf(chat.copy(
                        lastMessage = if (chat.lastMessage?.id == message.id) message else chat.lastMessage,
                        unreadCount = chat.unreadCount - if (uncounted) 1 else 0,
                    )))
                }
            }
            // Always the whole set. A message this phone doesn't have comes with its reactions when it's fetched.
            "message.reactions" -> store.message(data.getValue("messageId").jsonPrimitive.long)?.let {
                store.putMessages(listOf(it.copy(reactions = decode(data.getValue("reactions")))))
            }
            "message.hidden" -> {
                val ids = data.getValue("messageIds").jsonArray.map { it.jsonPrimitive.long }
                val chatId = chatId()
                store.removeMessages(ids)
                if (store.chat(chatId)?.lastMessage?.id in ids) return { fetchChat(chatId) }
            }
            "chat.state" -> {
                val chat = store.chat(chatId())
                if (chat == null) {
                    // Unarchived elsewhere: the list this phone loaded never had it.
                    val id = chatId()
                    val back = decode<ChatState>(data.getValue("me")).archivedAt == null
                    return if (back) ({ fetchChat(id) }) else null
                }
                val me = decode<ChatState>(data.getValue("me"))
                val cleared = chat.lastMessage?.let { it.id <= me.clearedBeforeMessageId } == true
                if (me.clearedBeforeMessageId > chat.me.clearedBeforeMessageId) {
                    store.clearUpTo(chat.id, me.clearedBeforeMessageId)
                }
                store.putChats(listOf(chat.copy(
                    me = me,
                    unreadCount = data.getValue("unreadCount").jsonPrimitive.long.toInt(),
                    lastMessage = if (cleared) null else chat.lastMessage,
                )))
            }
            "receipt" -> store.chat(chatId())?.let {
                store.putChats(listOf(it.copy(receipts = decode<Receipts>(data))))
            }
        }
        return null
    }

    /** Stored replies that quote [changed] show what it says now, or nothing once it is deleted. */
    private suspend fun requote(changed: Message) {
        val excerpt = changed.text?.take(EXCERPT_LENGTH).takeUnless { changed.deleted }
        store.putMessages(store.messages(changed.chatId).first().filterIsInstance<Stored.Sent>().mapNotNull { (message) ->
            message.replyTo?.takeIf { it.id == changed.id && it.excerpt != excerpt }?.let { message.copy(replyTo = it.copy(excerpt = excerpt)) }
        })
    }

    /** Stores a message and moves its chat up. False when the chat isn't known here. */
    private suspend fun add(received: Message, looking: Boolean = false): Boolean {
        val message = reveal(received)
        store.putMessages(listOf(message))
        val chat = store.chat(message.chatId) ?: return false
        if ((chat.lastMessage?.id ?: 0) < message.id) {
            // Your own message, from any device, reads everything before it. As on the server, lines
            // like "Maya added Bob" and message requests don't count.
            val mine = message.sender?.id == meId
            val counts = !mine && !looking && message.sender != null && !isRequest(chat)
            store.putChats(listOf(chat.copy(
                lastMessage = message,
                lastActivityAt = message.createdAt,
                unreadCount = if (mine) 0 else chat.unreadCount + if (counts) 1 else 0,
                me = if (mine) chat.me.copy(lastReadMessageId = maxOf(chat.me.lastReadMessageId, message.id)) else chat.me,
            )))
        }
        return true
    }

    /** Whatever words the server put with it aren't the sender's. */
    private fun unreadable(message: Message) = message.copy(text = null, replyTo = message.replyTo?.copy(excerpt = null))

    private suspend fun fetchChat(chatId: Long): Chat {
        val reply = request("chat.get") { put("chatId", chatId) }
        return decode<Chat>(reply.getValue("chat")).also { saveChats(listOf(it)) }
    }

    private suspend fun saveChats(chats: List<Chat>) = store.transaction { store.putChats(chats.map { reveal(it) }) }

    /** A chat from the server with its last message readable. Once encrypted, it stays encrypted. */
    private suspend fun reveal(chat: Chat): Chat {
        val mls = chat.mls ?: store.chat(chat.id)?.mls
        return chat.copy(lastMessage = chat.lastMessage?.let { reveal(it, encrypted = mls != null) }, mls = mls)
    }

    /**
     * An encrypted message from the server with the text this phone kept of it. Only the updates
     * decrypt, so one that is ahead of them shows what it said before, with [keepOld].
     */
    private suspend fun reveal(message: Message, keepOld: Boolean = true, encrypted: Boolean? = null): Message {
        if (message.ciphertext == null) {
            // Plain words in an encrypted chat are the server's, not the sender's.
            val forged = message.text != null && (encrypted ?: (store.chat(message.chatId)?.mls != null))
            return if (forged) unreadable(message.copy(ciphertext = "")) else message
        }
        val hash = hashOf(message.ciphertext)
        // The same ciphertext under another message, chat or name is a trick of the server's.
        val plain = store.plain(hash)?.takeIf { it.chatId == message.chatId && it.senderId == message.sender?.id }?.takeIf {
            if (it.messageId != null) it.messageId == message.id else it.clientMessageId == message.clientMessageId
        }
        if (plain == null) {
            val old = if (keepOld) store.message(message.id) ?: store.chat(message.chatId)?.lastMessage?.takeIf { it.id == message.id } else null
            return if (old?.text == null) unreadable(message) else message.copy(text = old.text, replyTo = old.replyTo, ciphertext = null)
        }
        if (plain.messageId == null) store.putPlain(plain.copy(messageId = message.id))
        val reply = message.replyTo?.let { quoted ->
            quoted.copy(excerpt = plain.excerpt.takeUnless { store.message(quoted.id)?.deleted == true })
        }
        return message.copy(text = plain.text, replyTo = reply, ciphertext = null)
    }

    /** Asks for the open chat's newest page, which also rejoins it after a reconnect. */
    private suspend fun refreshOpenChat() {
        val chatId = openChat?.takeIf { !quiet } ?: return
        val reply = transport.request("chat.open", data { put("chatId", chatId) }).getOrNull() ?: return
        keepPage(reply)
        if (openChat != chatId) return
        _hasOlder.value = reply["hasMore"]?.jsonPrimitive?.boolean == true
        if (inView) markRead(chatId)
    }

    private suspend fun markRead(chatId: Long) {
        val upTo = store.transaction {
            val chat = store.chat(chatId) ?: return@transaction null
            val stored = store.messages(chatId).first()
            val newest = stored.filterIsInstance<Stored.Sent>().lastOrNull()?.message?.id
                ?: chat.lastMessage?.id
                ?: return@transaction null
            if (chat.unreadCount == 0 && chat.me.lastReadMessageId >= newest && !chat.me.markedUnread) {
                return@transaction null
            }
            store.putChats(listOf(chat.copy(
                unreadCount = 0,
                me = chat.me.copy(lastReadMessageId = maxOf(chat.me.lastReadMessageId, newest), markedUnread = false),
            )))
            newest
        } ?: return
        transport.request("chat.read", data { put("chatId", chatId); put("upTo", upTo) })
    }

    /** One `chat.delivered` per chat for each batch. */
    private fun queueDelivered(chatId: Long, messageId: Long) {
        delivered[chatId] = maxOf(delivered[chatId] ?: 0, messageId)
        if (deliveredJob != null) return
        deliveredJob = session?.launch {
            delay(DELIVERED_BATCH_MS)
            val batch = delivered.toMap()
            delivered.clear()
            deliveredJob = null
            batch.forEach { (id, upTo) ->
                transport.request("chat.delivered", data { put("chatId", id); put("upTo", upTo) })
            }
        }
    }

    /** After catching up: chats whose newest message from others the server hasn't heard about. */
    private suspend fun reportUndelivered() {
        store.chats().first().forEach { chat ->
            val last = chat.lastMessage ?: return@forEach
            if (last.sender?.id != meId && last.id > chat.me.lastDeliveredMessageId) queueDelivered(chat.id, last.id)
        }
    }

    private fun data(build: JsonObjectBuilder.() -> Unit) = buildJsonObject(build)

    private suspend fun request(event: String, build: JsonObjectBuilder.() -> Unit) =
        transport.request(event, data(build)).getOrThrow()

    private inline fun <reified T> decode(element: JsonElement): T = HuginnJson.decodeFromJsonElement<T>(element)

    private fun <T> decode(serializer: kotlinx.serialization.KSerializer<T>, element: JsonElement): T =
        HuginnJson.decodeFromJsonElement(serializer, element)
}
