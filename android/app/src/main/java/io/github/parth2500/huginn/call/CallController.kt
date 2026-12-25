package io.github.parth2500.huginn.call

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import io.github.parth2500.huginn.core.CallState
import androidx.core.content.ContextCompat
import io.github.parth2500.huginn.core.IceServer
import io.github.parth2500.huginn.core.isQuiet
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.SyncEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

private const val CLOSE_AFTER_FAILURE_MS = 4_000L
/** The server stops a ring after 45 seconds; this is for a phone that lost its connection and can't hear that. */
private const val RING_LIMIT_MS = 60_000L

/**
 * Turns "the call is active" (from the server) into a voice connection, and keeps what the call
 * screen shows: the link, the mute and speaker switches, and when the voice came up.
 * [idle] runs when no call is left, so the app can stop its connection if it is in the background.
 */
class CallController(
    private val context: Context,
    private val engine: SyncEngine,
    private val scope: CoroutineScope,
    private val foreground: () -> Boolean,
    private val idle: () -> Unit,
) {
    private val _link = MutableStateFlow<Link>(Link.Connecting)
    val link: StateFlow<Link> = _link
    private val _muted = MutableStateFlow(false)
    val muted: StateFlow<Boolean> = _muted
    private val _speaker = MutableStateFlow(false)
    val speaker: StateFlow<Boolean> = _speaker
    private val _connectedAt = MutableStateFlow<Long?>(null)
    /** [SystemClock.elapsedRealtime] when the voice came up; null until then. */
    val connectedAt: StateFlow<Long?> = _connectedAt

    private val ringer = CallRinger(context)
    private var session: CallSession? = null
    private var starting: Job? = null
    private var follow: Job? = null
    private var ringLimit: Job? = null
    // Asked for as soon as a call rings, so it is in hand before the voice has to start.
    private var relays: Deferred<List<IceServer>?>? = null

    init {
        scope.launch { engine.calls.collect(::onCall) }
        // Do not disturb may only be known, or change, once it already rings.
        scope.launch { engine.settings.collect { ringHere(engine.calls.value) } }
    }

    fun setMuted(on: Boolean) {
        _muted.value = on
        session?.setMuted(on)
    }

    fun setSpeaker(on: Boolean) {
        _speaker.value = on
        session?.setSpeaker(on)
    }

    /** Leaving the call screen while it rings hands the ring to a notification; coming back takes it over again. */
    fun foregroundChanged() {
        val call = engine.calls.value ?: return
        ringHere(call)
        if (!foreground() && rings(call) && !isQuiet(engine.settings.value)) {
            showRinging(context, call.call.id, shownName(call), fullScreen = false)
        }
    }

    /** What a notification may call them: null with previews off, or while that isn't known. */
    private fun shownName(call: CallState) = personName(call.peer).takeIf { engine.settings.value?.notifyPreviews == true }

    private fun rings(call: CallState?) = call != null && call.incoming && call.call.state == "ringing"

    /** In the background a notification rings instead; this is for the app being open. Silent in do not disturb. */
    private fun ringHere(call: CallState?) {
        val here = rings(call) && foreground()
        if (here && !isQuiet(engine.settings.value)) ringer.start() else ringer.stop()
        if (here) cancelRinging(context)
    }

    private fun onCall(call: CallState?) {
        if (call != null && relays == null) relays = scope.async { engine.relays() }
        ringHere(call)
        if (call?.call?.state != "ringing") {
            ringLimit?.cancel()
            ringLimit = null
        } else if (ringLimit == null) {
            ringLimit = scope.launch {
                delay(RING_LIMIT_MS)
                // On its own: ending the call cancels this job, and the server still has to be told.
                scope.launch { engine.endCall() }
            }
        }
        if (call == null) {
            relays = null
            close()
            idle()
        } else if (call.call.state == "active" && session == null) {
            open(call)
        }
    }

    private fun open(call: CallState) {
        // Keeps the call, and the microphone, alive when the app is left. Refused if the app
        // isn't visible, which only happens when it was answered from elsewhere; the call still runs.
        runCatching {
            ContextCompat.startForegroundService(
                context,
                Intent(context, CallService::class.java).putExtra(EXTRA_NAME, shownName(call)),
            )
        }
        val voice = CallSession(context, engine, scope).also { session = it }
        follow = scope.launch {
            voice.state.collect { link ->
                _link.value = link
                if (link == Link.Connected && _connectedAt.value == null) _connectedAt.value = SystemClock.elapsedRealtime()
                if (link is Link.Failed) {
                    // Leave the reason on screen for a moment, then hang up properly.
                    delay(CLOSE_AFTER_FAILURE_MS)
                    engine.endCall()
                }
            }
        }
        starting = scope.launch {
            voice.start(initiator = !call.incoming) { relays?.await() ?: engine.relays() }
            // Muted while it was still connecting.
            voice.setMuted(_muted.value)
        }
    }

    private fun close() {
        context.stopService(Intent(context, CallService::class.java))
        starting?.cancel()
        follow?.cancel()
        session?.close()
        session = null
        _link.value = Link.Connecting
        _muted.value = false
        _speaker.value = false
        _connectedAt.value = null
    }
}
