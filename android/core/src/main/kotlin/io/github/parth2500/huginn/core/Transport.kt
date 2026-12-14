package io.github.parth2500.huginn.core

import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.JsonObject

sealed interface ServerEvent {
    data class Hello(val protocol: Int, val seq: Long) : ServerEvent
    data class Live(val update: Update) : ServerEvent
    /** Someone's name or photo changed; not numbered, so never replayed. */
    data class UserUpdated(val user: User) : ServerEvent
    data object Unauthorized : ServerEvent
    data object Disconnected : ServerEvent
}

interface Transport {
    /** Buffered: nothing is dropped while the collector is busy. */
    val events: Flow<ServerEvent>
    fun connect()
    fun disconnect()

    /** Waits 10 s for the acknowledgement. `{ok:false,error}` is a failure carrying `error`. */
    suspend fun request(event: String, data: JsonObject): Result<JsonObject>
}
