package io.github.parth2500.huginn.core

import kotlinx.coroutines.flow.update
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject

class FakeTransport : Transport {
    private val channel = Channel<ServerEvent>(Channel.UNLIMITED)
    override val events = channel.receiveAsFlow()
    val requests = mutableListOf<Pair<String, JsonObject>>()
    var connects = 0
    var disconnects = 0
    var reply: (String, JsonObject) -> Result<JsonObject> = { _, _ -> Result.success(JsonObject(emptyMap())) }

    var quiet = false
    override fun connect(quiet: Boolean) { connects++; this.quiet = quiet }
    override fun disconnect() { disconnects++ }
    override suspend fun request(event: String, data: JsonObject): Result<JsonObject> {
        requests += event to data
        return reply(event, data)
    }

    fun emit(event: ServerEvent) { channel.trySend(event) }
    fun sent(event: String) = requests.filter { it.first == event }.map { it.second }
}

class FakeStore : ChatStore {
    private val mutex = Mutex()
    private var seq: Long? = null
    val chatMap = MutableStateFlow(mapOf<Long, Chat>())
    val messageMap = MutableStateFlow(mapOf<Long, Message>())
    val pendingMap = MutableStateFlow(mapOf<String, Pending>())

    val plainMap = MutableStateFlow(mapOf<String, Plain>())

    override suspend fun <T> transaction(block: suspend () -> T): T = mutex.withLock { block() }
    override suspend fun lastSeq() = seq
    override suspend fun setLastSeq(seq: Long) { this.seq = seq }
    override fun chats(): Flow<List<Chat>> = chatMap.map { it.values.toList() }
    override suspend fun chat(id: Long) = chatMap.value[id]
    override suspend fun putChats(chats: List<Chat>) { chatMap.value += chats.associateBy { it.id } }
    override suspend fun removeChat(id: Long) {
        chatMap.value -= id
        plainMap.update { all -> all.filterValues { it.chatId != id } }
        messageMap.value = messageMap.value.filterValues { it.chatId != id }
    }
    override fun messages(chatId: Long): Flow<List<Stored>> = messageMap.map { all -> stored(chatId, all.values) }
    fun stored(chatId: Long, all: Collection<Message> = messageMap.value.values): List<Stored> =
        all.filter { it.chatId == chatId }.sortedBy { it.id }.map { Stored.Sent(it) } +
            pendingMap.value.values.filter { it.chatId == chatId }.map { Stored.Waiting(it) }
    override suspend fun message(id: Long) = messageMap.value[id]
    override fun callLines(): Flow<List<Message>> =
        messageMap.map { all -> all.values.filter { it.system?.type == "call.ended" }.sortedByDescending { it.id } }
    override suspend fun putMessages(messages: List<Message>) {
        messageMap.value += messages.associateBy { it.id }
        pendingMap.value -= messages.mapNotNull { it.clientMessageId }.toSet()
    }
    override suspend fun removeMessages(ids: List<Long>) {
        messageMap.value -= ids.toSet()
        removePlain(ids)
    }
    override suspend fun plain(hash: String) = plainMap.value[hash]
    override suspend fun putPlain(plain: Plain) = plainMap.update { all ->
        all.filterValues { plain.messageId == null || it.messageId != null || it.clientMessageId != plain.clientMessageId } + (plain.hash to plain)
    }
    override suspend fun removePlain(messageIds: List<Long>) = plainMap.update { all -> all.filterValues { it.messageId !in messageIds } }
    override suspend fun clearUpTo(chatId: Long, messageId: Long) {
        messageMap.value = messageMap.value.filterValues { it.chatId != chatId || it.id > messageId }
        plainMap.update { all -> all.filterValues { it.chatId != chatId || (it.messageId ?: Long.MAX_VALUE) > messageId } }
    }
    override suspend fun removePending(clientMessageId: String) { pendingMap.update { it - clientMessageId } }
    override suspend fun putPending(pending: Pending) { pendingMap.value += pending.clientMessageId to pending }
    override suspend fun pending(clientMessageId: String) = pendingMap.value[clientMessageId]
    override suspend fun failSending() { pendingMap.value = pendingMap.value.mapValues { it.value.copy(failed = true) } }
    override suspend fun clearSynced() {
        seq = null
        chatMap.value = emptyMap()
        messageMap.value = emptyMap()
    }
    override suspend fun wipe() {
        clearSynced()
        pendingMap.value = emptyMap()
        plainMap.value = emptyMap()
    }
}

fun json(vararg pairs: Pair<String, JsonElement>) = JsonObject(mapOf(*pairs))
inline fun <reified T> T.element(): JsonElement = HuginnJson.encodeToJsonElement(kotlinx.serialization.serializer<T>(), this)
