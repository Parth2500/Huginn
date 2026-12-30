package io.github.parth2500.huginn.core

import io.socket.client.Ack
import io.socket.client.IO
import io.socket.client.Socket
import io.socket.engineio.client.transports.Polling
import io.socket.engineio.client.transports.WebSocket
import kotlin.coroutines.resume
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import org.json.JSONObject

private const val ACK_TIMEOUT_MS = 10_000L
/** Told to slow down for at most this many seconds, a request waits and tries again by itself. */
private const val MAX_WAIT_S = 5L
private const val MAX_TRIES = 5

/** The app sends the session cookie and no Origin, which the server accepts from non-browsers. */
private fun socketOptions(session: Session, quiet: Boolean) = IO.Options().apply {
    path = "/socket.io"
    transports = arrayOf(WebSocket.NAME, Polling.NAME)
    extraHeaders = mapOf("Cookie" to listOf(session.cookie))
    // Hear only about the people on screen (`presence.watch`), not about every contact.
    auth = if (quiet) mapOf("mode" to "quiet") else mapOf("presence" to "watch")
    forceNew = true
}

class SocketTransport(private val session: Session) : Transport {
    private val channel = Channel<ServerEvent>(Channel.UNLIMITED)
    override val events: Flow<ServerEvent> = channel.receiveAsFlow()
    private var socket: Socket? = null

    override fun connect(quiet: Boolean) {
        disconnect()
        socket = IO.socket(session.server, socketOptions(session, quiet)).apply {
            on("hello") { args ->
                read(args)?.let {
                    emitEvent(ServerEvent.Hello(
                        it.getValue("protocol").jsonPrimitive.long.toInt(),
                        it.getValue("seq").jsonPrimitive.long,
                        it["encryption"]?.jsonPrimitive?.booleanOrNull == true,
                    ))
                }
            }
            on("update") { args ->
                read(args)?.let { data ->
                    runCatching { HuginnJson.decodeFromJsonElement(Update.serializer(), data) }
                        .onSuccess { emitEvent(ServerEvent.Live(it)) }
                }
            }
            on("userUpdated") { args ->
                read(args)?.let { data ->
                    runCatching { HuginnJson.decodeFromJsonElement(User.serializer(), data) }
                        .onSuccess { emitEvent(ServerEvent.UserUpdated(it)) }
                }
            }
            on("presence") { args ->
                read(args)?.let { data ->
                    runCatching { ServerEvent.Presence(data.getValue("userId").jsonPrimitive.long, presence(data)) }.onSuccess(::emitEvent)
                }
            }
            on("presence.changed") { emitEvent(ServerEvent.PresenceChanged) }
            on("settings") { args ->
                read(args)?.let { data ->
                    runCatching { HuginnJson.decodeFromJsonElement(Privacy.serializer(), data) }
                        .onSuccess { emitEvent(ServerEvent.SettingsChanged(it)) }
                }
            }
            on("notify") { args ->
                read(args)?.let { data ->
                    runCatching { HuginnJson.decodeFromJsonElement(MessageNotice.serializer(), data) }
                        .onSuccess { emitEvent(ServerEvent.Notify(it)) }
                }
            }
            on("typing") { args ->
                read(args)?.let { data ->
                    runCatching {
                        ServerEvent.Typing(
                            data.getValue("chatId").jsonPrimitive.long,
                            HuginnJson.decodeFromJsonElement(User.serializer(), data.getValue("user")),
                        )
                    }.onSuccess(::emitEvent)
                }
            }
            on("call.incoming") { args ->
                read(args)?.let { data ->
                    runCatching {
                        ServerEvent.CallIncoming(
                            HuginnJson.decodeFromJsonElement(Call.serializer(), data.getValue("call")),
                            // The server sends just id and name; they stand in for a User until a chat knows more.
                            data.getValue("from").jsonObject.let { User(it.getValue("id").jsonPrimitive.long, it.getValue("name").jsonPrimitive.content) },
                        )
                    }.onSuccess(::emitEvent)
                }
            }
            on("call.state") { args ->
                read(args)?.let { data ->
                    runCatching { HuginnJson.decodeFromJsonElement(Call.serializer(), data.getValue("call")) }
                        .onSuccess { emitEvent(ServerEvent.CallChanged(it)) }
                }
            }
            on("call.signal") { args ->
                read(args)?.let { data ->
                    runCatching { ServerEvent.CallSignal(data.getValue("callId").jsonPrimitive.long, data.getValue("data").jsonObject) }
                        .onSuccess(::emitEvent)
                }
            }
            on("unauthorized") { emitEvent(ServerEvent.Unauthorized) }
            on(Socket.EVENT_DISCONNECT) { emitEvent(ServerEvent.Disconnected) }
            on(Socket.EVENT_CONNECT_ERROR) { emitEvent(ServerEvent.Disconnected) }
            connect()
        }
    }

    /** Also drops what hasn't been read, so nothing from the old connection is handled later. */
    override fun disconnect() {
        socket?.off()
        socket?.disconnect()
        socket = null
        while (channel.tryReceive().isSuccess) Unit
    }

    /** Going too fast for the server only delays a request, unless the wait is long or keeps coming back. */
    override suspend fun request(event: String, data: JsonObject): Result<JsonObject> {
        repeat(MAX_TRIES - 1) {
            val reply = requestOnce(event, data)
            val wait = (reply.exceptionOrNull() as? TooFast)?.retryAfter ?: return reply
            delay(wait * 1_000)
        }
        return requestOnce(event, data)
    }

    private suspend fun requestOnce(event: String, data: JsonObject): Result<JsonObject> {
        // Refused rather than buffered: Socket.IO would send it on reconnect, after we gave up.
        val live = socket?.takeIf { it.connected() } ?: return failure("Not connected")
        return withTimeoutOrNull(ACK_TIMEOUT_MS) {
            suspendCancellableCoroutine { waiting ->
                live.emit(event, arrayOf<Any>(JSONObject(data.toString())), Ack { args ->
                    val reply = read(args)
                    waiting.resume(
                        when {
                            reply == null -> failure("Bad reply")
                            reply["ok"]?.jsonPrimitive?.boolean == true -> Result.success(reply)
                            tooFast(reply) != null -> Result.failure(tooFast(reply)!!)
                            reply["code"]?.jsonPrimitive?.contentOrNull == "failed" -> failure(reply["error"]?.jsonPrimitive?.content ?: "Failed")
                            else -> Result.failure(Refused(reply["error"]?.jsonPrimitive?.content ?: "Refused", reply["code"]?.jsonPrimitive?.contentOrNull))
                        },
                    )
                })
            }
        } ?: failure("Timed out")
    }

    private fun emitEvent(event: ServerEvent) {
        channel.trySend(event)
    }

    /** The server wants a pause of [retryAfter] seconds first. Not a [Refused]: asking again may work. */
    private class TooFast(message: String, val retryAfter: Long) : Exception(message)

    /** Null for a pause too long to sit out, which counts as an ordinary refusal. */
    private fun tooFast(reply: JsonObject): TooFast? =
        reply["retryAfter"]?.jsonPrimitive?.longOrNull?.takeIf { it <= MAX_WAIT_S }
            ?.let { TooFast(reply["error"]?.jsonPrimitive?.content ?: "Too fast", it) }

    private fun failure(message: String) = Result.failure<JsonObject>(Exception(message))

    private fun read(args: Array<out Any?>): JsonObject? =
        runCatching { HuginnJson.parseToJsonElement(args[0].toString()).jsonObject }.getOrNull()
}
