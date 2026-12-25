package io.github.parth2500.huginn.ui

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.PackageManager
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import io.github.parth2500.huginn.HuginnApp
import io.github.parth2500.huginn.call.CallController
import io.github.parth2500.huginn.call.Link
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.pictureUrl
import kotlinx.coroutines.launch

/**
 * Runs [action] once the microphone is allowed, asking first if it isn't. A refusal says so, because a call
 * with no microphone would only look broken.
 */
@Composable
fun rememberWithMic(): (() -> Unit) -> Unit {
    val context = LocalContext.current
    var waiting by remember { mutableStateOf<(() -> Unit)?>(null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val action = waiting
        waiting = null
        if (granted) action?.invoke() else Toast.makeText(context, MIC_NEEDED, Toast.LENGTH_LONG).show()
    }
    return { action ->
        if (hasMic(context)) action() else {
            waiting = action
            ask.launch(Manifest.permission.RECORD_AUDIO)
        }
    }
}

private tailrec fun Context.findActivity(): Activity? = this as? Activity ?: (this as? ContextWrapper)?.baseContext?.findActivity()

private const val MIC_NEEDED = "Microphone access is needed for calls."

private fun hasMic(context: Context) =
    ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

/**
 * The call screen, over everything, whenever this phone is ringing or on a call. Over the lock screen ([locked])
 * with previews off, it doesn't say who it is.
 */
@Composable
fun CallOverlay(app: HuginnApp, engine: SyncEngine, controller: CallController, session: Session, locked: Boolean) {
    val state by engine.calls.collectAsState()
    val ring by app.ringing.collectAsState()
    // Null while only the push has announced it: the screen is up before the connection is.
    val call = state
    val callId = call?.call?.id ?: ring?.callId ?: return
    val settings by engine.settings.collectAsState()
    val nameless = locked && (callId == app.namelessCall || settings?.notifyPreviews == false)
    val peer = call?.peer?.takeUnless { nameless }
    val name = if (nameless) "Huginn call" else peer?.let(::personName) ?: ring?.name ?: "Someone"
    val link by controller.link.collectAsState()
    val muted by controller.muted.collectAsState()
    val speaker by controller.speaker.collectAsState()
    val connectedAt by controller.connectedAt.collectAsState()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val withMic = rememberWithMic()
    val phase = when {
        call == null -> CallPhase.Incoming
        call.call.state == "ringing" -> if (call.incoming) CallPhase.Incoming else CallPhase.Calling
        link is Link.Failed -> CallPhase.Failed
        link == Link.Connected -> CallPhase.Active
        else -> CallPhase.Connecting
    }
    val end: () -> Unit = {
        scope.launch {
            // A ringing call that is still incoming is turned down; anything else is hung up.
            if (phase == CallPhase.Incoming) app.declineRinging(callId) else engine.endCall()
        }
    }
    CallScreen(
        name, peer?.id ?: 0, peer?.let { pictureUrl(session.server, it.id, it.avatarUrl) }, phase,
        detail = (link as? Link.Failed)?.reason, connectedAt = connectedAt, muted = muted, speaker = speaker,
        onAccept = {
            withMic { app.answerRinging(callId) { Toast.makeText(context, it, Toast.LENGTH_LONG).show() } }
        },
        onEnd = end,
        // Going back leaves the app and keeps ringing or talking; the notification leads back here.
        onBack = { if (phase == CallPhase.Incoming || phase == CallPhase.Active || phase == CallPhase.Connecting) context.findActivity()?.moveTaskToBack(true) else end() },
        onMute = { controller.setMuted(!muted) },
        onSpeaker = { controller.setSpeaker(!speaker) },
    )
}
