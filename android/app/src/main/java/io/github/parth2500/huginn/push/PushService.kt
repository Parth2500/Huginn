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
        when (message.data["type"]) {
            // An open app rings through its own connection.
            "call" -> if (!app.foreground) app.ring(message.data["name"] ?: "Someone")
            "call.end" -> {
                app.ringOver()
                ringMissed(this)
            }
            else -> notice(message.data)?.let { show(this, it) }
        }
    }

    override fun onNewToken(token: String) = (application as HuginnApp).registerDevice(token)
}
