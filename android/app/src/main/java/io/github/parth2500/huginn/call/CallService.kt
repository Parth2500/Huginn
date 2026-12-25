package io.github.parth2500.huginn.call

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder

const val EXTRA_NAME = "name"

/**
 * Exists so a call goes on when the app is left: Android only lets an app use the microphone in the
 * background while it runs a foreground service of this kind. The call itself lives in [CallController].
 */
class CallService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(
            ONGOING_ID,
            ongoingCall(this, intent?.getStringExtra(EXTRA_NAME) ?: "Huginn"),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
        )
        return START_NOT_STICKY
    }
}
