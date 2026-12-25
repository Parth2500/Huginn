package io.github.parth2500.huginn.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import io.github.parth2500.huginn.HuginnApp
import io.github.parth2500.huginn.call.ringMissed
import io.github.parth2500.huginn.core.plainText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking

/** Then it says "New message". Short, because a call's push waits for this one. */
private const val FETCH_MS = 5_000L

/** The server pushes only while this phone isn't connected (app closed or in the background). */
class PushService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val app = application as HuginnApp
        // A push that outlived a sign-out shows nothing.
        if (app.session == null) return
        val callId = message.data["callId"]?.toLongOrNull() ?: 0
        when (message.data["type"]) {
            // An open app rings through its own connection. With previews off the server sends no name.
            "call" -> if (!app.foreground) app.ring(callId, message.data["name"])
            "call.end" -> {
                app.ringEnded(callId)
                ringMissed(this, callId)
            }
            else -> {
                val notice = notice(message.data) ?: return
                val id = message.data["messageId"]?.toLongOrNull()
                // This isn't the main thread, and the system lets the app work until this returns.
                val text = if (message.data["encrypted"] == "true" && id != null) {
                    runBlocking(Dispatchers.Main) { app.engine?.fetch(id, FETCH_MS) }
                } else null
                // Signed out meanwhile: nothing.
                if (app.session != null) show(this, if (text == null) notice else notice.copy(body = plainText(text)))
            }
        }
    }

    override fun onNewToken(token: String) = (application as HuginnApp).registerDevice(token)
}
