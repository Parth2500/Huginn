package io.github.parth2500.huginn.call

import android.content.Context
import android.media.AudioManager
import android.util.Log
import io.github.parth2500.huginn.core.IceServer
import io.github.parth2500.huginn.core.SyncEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule

private const val TAG = "HUGCALL"
private const val CONNECT_TIMEOUT_MS = 20_000L

/** Whether the voice path between the two phones is up. */
sealed interface Link {
    data object Connecting : Link
    data object Connected : Link
    data class Failed(val reason: String) : Link
}

/**
 * The voice of one call: a WebRTC connection to the other phone, through the server's relay when it
 * has one, else straight, which only works over a path both phones can reach (the Tailscale network).
 * Offers, answers and candidates travel through [engine]; the caller makes the offer.
 */
class CallSession(context: Context, private val engine: SyncEngine, private val scope: CoroutineScope) {
    private val appContext = context.applicationContext
    private val audio = appContext.getSystemService(AudioManager::class.java)
    private val _state = MutableStateFlow<Link>(Link.Connecting)
    val state: StateFlow<Link> = _state

    private var factory: PeerConnectionFactory? = null
    private var module: JavaAudioDeviceModule? = null
    private var connection: PeerConnection? = null
    private var source: AudioSource? = null
    private var track: AudioTrack? = null
    private var listener: Job? = null
    private var timeout: Job? = null
    private var remoteSet = false
    private val waiting = mutableListOf<IceCandidate>()
    private val early = mutableListOf<JsonObject>()

    /**
     * [initiator] is the person who rang: they offer once the other side has answered. [relays] is empty when the
     * server has none, null when it didn't say. Cancel it before [close].
     */
    suspend fun start(initiator: Boolean, relays: suspend () -> List<IceServer>?) {
        // Listen first, so nothing the other phone sends while this one is setting up is missed.
        listener = scope.launch { engine.signals.collect(::onSignal) }
        timeout = scope.launch {
            delay(CONNECT_TIMEOUT_MS)
            if (_state.value == Link.Connecting) fail("Couldn't connect. Are both phones on Tailscale?")
        }
        // Not the same as having none: going straight would show the other person this phone's address.
        val known = relays() ?: return fail("Couldn't reach the server to connect the call.")
        val servers = known.map { PeerConnection.IceServer.builder(it.urls).setUsername(it.username).setPassword(it.credential).createIceServer() }
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(appContext).createInitializationOptions())
        val devices = JavaAudioDeviceModule.builder(appContext).createAudioDeviceModule().also { module = it }
        val made = PeerConnectionFactory.builder()
            // Don't skip VPN interfaces: the Tailscale one is the path.
            .setOptions(PeerConnectionFactory.Options().apply { networkIgnoreMask = 0 })
            .setAudioDeviceModule(devices)
            .createPeerConnectionFactory()
            .also { factory = it }
        val config = PeerConnection.RTCConfiguration(servers).apply {
            // Through the relay only: the phones' own addresses aren't reachable from each other
            // under Tailscale, and this keeps them out of what the other phone is told.
            if (servers.isNotEmpty()) iceTransportsType = PeerConnection.IceTransportsType.RELAY
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        }
        val peer = made.createPeerConnection(config, observer) ?: return fail("Couldn't start the call.")
        connection = peer
        source = made.createAudioSource(MediaConstraints())
        track = made.createAudioTrack("voice", source).also { peer.addTrack(it, listOf("call")) }
        if (initiator) {
            peer.createOffer(created { offer -> peer.setLocalDescription(done { send("offer", offer) }, offer) }, MediaConstraints())
        }
        early.forEach(::onSignal)
        early.clear()
    }

    fun setMuted(on: Boolean) {
        track?.setEnabled(!on)
    }

    fun setSpeaker(on: Boolean) {
        // shortcut: the old switch still works on current Android; use setCommunicationDevice if it stops.
        @Suppress("DEPRECATION")
        audio.isSpeakerphoneOn = on
    }

    fun close() {
        listener?.cancel()
        timeout?.cancel()
        connection?.close()
        connection?.dispose()
        track?.dispose()
        source?.dispose()
        factory?.dispose()
        module?.release()
        connection = null
        track = null
        source = null
        factory = null
        module = null
        @Suppress("DEPRECATION")
        audio.isSpeakerphoneOn = false
        audio.mode = AudioManager.MODE_NORMAL
    }

    private fun fail(reason: String) {
        Log.w(TAG, "failed: $reason")
        _state.value = Link.Failed(reason)
    }

    private fun send(type: String, description: SessionDescription) {
        scope.launch { engine.sendSignal(buildJsonObject { put("type", type); put("sdp", description.description) }) }
    }

    private fun onSignal(signal: JsonObject) {
        val peer = connection ?: run { early += signal; return }
        // Not a string: malformed, and dropped like any other type we do not know.
        when (val type = (signal["type"] as? JsonPrimitive)?.contentOrNull) {
            "offer", "answer" -> {
                val description = runCatching {
                    SessionDescription(SessionDescription.Type.fromCanonicalForm(type), signal.getValue("sdp").jsonPrimitive.content)
                }.getOrNull() ?: return
                peer.setRemoteDescription(done {
                    remoteSet = true
                    waiting.forEach(peer::addIceCandidate)
                    waiting.clear()
                    if (type == "offer") {
                        peer.createAnswer(created { answer -> peer.setLocalDescription(done { send("answer", answer) }, answer) }, MediaConstraints())
                    }
                }, description)
            }
            "candidate" -> {
                // The other phone's input: a malformed candidate is dropped, never a crash.
                val candidate = runCatching {
                    IceCandidate(
                        signal.getValue("sdpMid").jsonPrimitive.content,
                        signal.getValue("sdpMLineIndex").jsonPrimitive.int,
                        signal.getValue("candidate").jsonPrimitive.content,
                    )
                }.getOrNull() ?: return
                // A candidate can overtake its offer; hold it until the remote description is in.
                if (remoteSet) peer.addIceCandidate(candidate) else waiting += candidate
            }
        }
    }

    private val observer = object : PeerConnection.Observer {
        override fun onIceCandidate(candidate: IceCandidate) {
            scope.launch {
                engine.sendSignal(buildJsonObject {
                    put("type", "candidate")
                    put("sdpMid", candidate.sdpMid)
                    put("sdpMLineIndex", candidate.sdpMLineIndex)
                    put("candidate", candidate.sdp)
                })
            }
        }

        override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) {
            when (newState) {
                PeerConnection.PeerConnectionState.CONNECTED -> _state.value = Link.Connected
                PeerConnection.PeerConnectionState.FAILED -> fail("The voice connection failed.")
                else -> Unit
            }
        }

        override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = Unit
        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
        override fun onAddStream(stream: MediaStream) = Unit
        override fun onRemoveStream(stream: MediaStream) = Unit
        override fun onDataChannel(channel: DataChannel) = Unit
        override fun onRenegotiationNeeded() = Unit
    }

    // WebRTC answers on its own thread, maybe after the call was closed: go on from the main one, and only if it is still up.
    private fun next(then: () -> Unit) {
        scope.launch { if (connection != null) then() }
    }

    /** Called when WebRTC has made an offer or answer. */
    private fun created(then: (SessionDescription) -> Unit) = object : SdpObserver {
        override fun onCreateSuccess(description: SessionDescription) = next { then(description) }
        override fun onSetSuccess() = Unit
        override fun onCreateFailure(error: String?) = fail("Couldn't start the call ($error).")
        override fun onSetFailure(error: String?) = fail("Couldn't start the call ($error).")
    }

    /** Called when WebRTC has taken a description we gave it. */
    private fun done(then: () -> Unit) = object : SdpObserver {
        override fun onCreateSuccess(description: SessionDescription) = Unit
        override fun onSetSuccess() = next(then)
        override fun onCreateFailure(error: String?) = fail("Couldn't start the call ($error).")
        override fun onSetFailure(error: String?) = fail("Couldn't start the call ($error).")
    }
}
