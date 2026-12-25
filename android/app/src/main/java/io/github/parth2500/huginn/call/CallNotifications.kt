package io.github.parth2500.huginn.call

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import io.github.parth2500.huginn.HuginnApp
import io.github.parth2500.huginn.MainActivity
import io.github.parth2500.huginn.R

private const val ACTION_DECLINE = "io.github.parth2500.huginn.DECLINE_CALL"
private const val EXTRA_CALL = "call"
private const val EXTRA_CALLER = "caller"
private const val RINGING = "calls"
private const val ONGOING = "calls-ongoing"
private const val MISSED = "calls-missed"
const val RING_ID = Int.MAX_VALUE
const val ONGOING_ID = Int.MAX_VALUE - 1
private const val MISSED_ID = Int.MAX_VALUE - 2
private const val RING_LIMIT_MS = 60_000L

private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

private fun channels(context: Context) = manager(context).createNotificationChannels(
    listOf(
        NotificationChannel(RINGING, "Calls", NotificationManager.IMPORTANCE_HIGH).apply {
            setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 800, 800)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        },
        NotificationChannel(ONGOING, "Call in progress", NotificationManager.IMPORTANCE_LOW),
        NotificationChannel(MISSED, "Missed calls", NotificationManager.IMPORTANCE_DEFAULT),
    ),
)

private fun appIntent(context: Context) = Intent(context, MainActivity::class.java)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)

private fun openApp(context: Context, ringing: Boolean) = PendingIntent.getActivity(
    context, if (ringing) 1 else 2, appIntent(context),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
)

/**
 * Opens the call screen while the phone is in use, where Android would only show the notification. Needs
 * "Display over other apps". Do Not Disturb wins, as it does for the notification.
 */
fun openCallScreen(context: Context) {
    // Locked or asleep: the notification's full-screen intent opens it.
    if (!context.getSystemService(PowerManager::class.java).isInteractive) return
    if (context.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return
    val quiet = manager(context).currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL
    if (quiet || !manager(context).areNotificationsEnabled() || !Settings.canDrawOverlays(context)) return
    context.startActivity(appIntent(context))
}

/**
 * Rings: sound and vibration from the channel, repeating until the call ends. [fullScreen] opens the call
 * screen over the lock screen; not for a ring whose screen was just left, which would come straight back.
 * [name] is null with previews off.
 */
fun showRinging(context: Context, callId: Long, name: String?, fullScreen: Boolean = true) {
    channels(context)
    val open = openApp(context, ringing = true)
    val decline = PendingIntent.getBroadcast(
        context, 3, Intent(context, CallActionReceiver::class.java).setAction(ACTION_DECLINE).putExtra(EXTRA_CALL, callId),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    // "Open", not "Answer": it leads to the call screen, where answering can ask for the microphone.
    val notification = Notification.Builder(context, RINGING)
        .setSmallIcon(R.drawable.ic_call)
        .setContentTitle(name ?: "Huginn")
        .setContentText("Incoming voice call")
        .addExtras(Bundle().apply { putLong(EXTRA_CALL, callId); putString(EXTRA_CALLER, name) })
        .setCategory(Notification.CATEGORY_CALL)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setOngoing(true)
        .apply { if (fullScreen) setFullScreenIntent(open, true) }
        .setContentIntent(open)
        .addAction(Notification.Action.Builder(Icon.createWithResource(context, R.drawable.ic_close), "Decline", decline).build())
        .addAction(Notification.Action.Builder(Icon.createWithResource(context, R.drawable.ic_call), "Open", open).build())
        // The server's "call ended" push takes this down; this is only for a push that never comes.
        .setTimeoutAfter(RING_LIMIT_MS)
        .build()
    notification.flags = notification.flags or Notification.FLAG_INSISTENT
    manager(context).notify(RING_ID, notification)
}

fun cancelRinging(context: Context) = manager(context).cancel(RING_ID)

/** The ring stopped before anyone answered: if it was showing, leave a note that it was missed. */
fun ringMissed(context: Context, callId: Long) {
    val shown = manager(context).activeNotifications.firstOrNull { it.id == RING_ID } ?: return
    if (shown.notification.extras.getLong(EXTRA_CALL) != callId) return
    val name = shown.notification.extras.getString(EXTRA_CALLER) ?: "Open Huginn to see who called"
    cancelRinging(context)
    channels(context)
    manager(context).notify(
        MISSED_ID,
        Notification.Builder(context, MISSED)
            .setSmallIcon(R.drawable.ic_call_in)
            .setContentTitle("Missed call")
            .setContentText(name)
            .setCategory(Notification.CATEGORY_MISSED_CALL)
            .setAutoCancel(true)
            .setContentIntent(openApp(context, ringing = false))
            .build(),
    )
}

/** What the foreground service shows while a call is on, and where tapping it goes. [name] is null with previews off. */
fun ongoingCall(context: Context, name: String?): Notification {
    channels(context)
    return Notification.Builder(context, ONGOING)
        .setSmallIcon(R.drawable.ic_call)
        .setContentTitle(name?.let { "Call with $it" } ?: "Call in progress")
        .setContentText("Tap to return to the call")
        .setCategory(Notification.CATEGORY_CALL)
        .setOngoing(true)
        .setContentIntent(openApp(context, ringing = false))
        .build()
}

/** Decline from the notification, without opening the app. */
class CallActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_DECLINE) return
        cancelRinging(context)
        (context.applicationContext as HuginnApp).declineRinging(intent.getLongExtra(EXTRA_CALL, 0))
    }
}
