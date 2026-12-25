package io.github.parth2500.huginn.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import io.github.parth2500.huginn.HuginnApp
import io.github.parth2500.huginn.call.ringMissed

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
            else -> notice(message.data)?.let { show(this, it) }
        }
    }

    override fun onNewToken(token: String) = (application as HuginnApp).registerDevice(token)
}
