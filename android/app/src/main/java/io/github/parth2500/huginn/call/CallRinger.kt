package io.github.parth2500.huginn.call

import android.content.Context
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.VibrationEffect
import android.os.Vibrator

/** The ring for a call that comes in while the app is open: ringtone and vibration, as the ringer switch allows. */
class CallRinger(context: Context) {
    private val appContext = context.applicationContext
    private val audio = appContext.getSystemService(AudioManager::class.java)
    private val vibrator = appContext.getSystemService(Vibrator::class.java)
    private var ringtone: Ringtone? = null
    private var ringing = false

    fun start() {
        if (ringing) return
        ringing = true
        if (audio.ringerMode == AudioManager.RINGER_MODE_NORMAL) {
            ringtone = RingtoneManager.getRingtone(appContext, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
                ?.apply { isLooping = true; play() }
        }
        if (audio.ringerMode != AudioManager.RINGER_MODE_SILENT) {
            vibrator.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 800, 800), 0))
        }
    }

    fun stop() {
        if (!ringing) return
        ringing = false
        ringtone?.stop()
        ringtone = null
        vibrator.cancel()
    }
}
