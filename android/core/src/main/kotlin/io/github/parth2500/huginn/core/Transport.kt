package io.github.parth2500.huginn.core

import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.JsonObject

/** The server said no, so asking again won't help. Any other failure leaves open whether it happened. */
class Refused(message: String, val code: String? = null) : Exception(message)

sealed interface ServerEvent {
    /** [encryption]: new chats are encrypted when everyone in them has keys. */
    data class Hello(val protocol: Int, val seq: Long, val encryption: Boolean = false) : ServerEvent
    data class Live(val update: Update) : ServerEvent
    /** Someone's name or photo changed; not numbered, so never replayed. */
    data class UserUpdated(val user: User) : ServerEvent
    /** Someone you watch came or went; never replayed. */
    data class Presence(val userId: Long, val presence: io.github.parth2500.huginn.core.Presence) : ServerEvent
    /** Your settings changed, here or on another device. */
    data class SettingsChanged(val settings: Privacy) : ServerEvent
    /** Whose presence you may see changed (a new contact, a block, a setting): ask again. */
    data object PresenceChanged : ServerEvent
    data class Typing(val chatId: Long, val user: User) : ServerEvent
    /** Someone is ringing you. */
    data class CallIncoming(val call: Call, val from: User) : ServerEvent
    /** A call moved on (answered, or ended). */
    data class CallChanged(val call: Call) : ServerEvent
    /** A WebRTC offer, answer or candidate from the other person. */
    data class CallSignal(val callId: Long, val data: JsonObject) : ServerEvent
    /** The server's word that a new message should notify you; every connected device gets it. */
    data class Notify(val notice: MessageNotice) : ServerEvent
    data object Unauthorized : ServerEvent
    data object Disconnected : ServerEvent
}

interface Transport {
    /** Buffered: nothing is dropped while the collector is busy. */
    val events: Flow<ServerEvent>
    /** [quiet]: only to fetch and decrypt for a notification. Not online, and nothing comes in live. */
    fun connect(quiet: Boolean = false)
    fun disconnect()

    /** Waits 10 s for the acknowledgement. `{ok:false,error}` is a [Refused] carrying `error`. */
    suspend fun request(event: String, data: JsonObject): Result<JsonObject>
}
