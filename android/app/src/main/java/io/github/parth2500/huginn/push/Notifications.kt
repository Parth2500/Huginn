package io.github.parth2500.huginn.push

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import io.github.parth2500.huginn.MainActivity
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.MessageNotice
import io.github.parth2500.huginn.core.plainText

data class Notice(val chatId: Long, val title: String, val body: String, val sound: Boolean)

/** A push's data. With previews off the server sends no title or body. */
fun notice(data: Map<String, String>): Notice? {
    val chatId = data["chatId"]?.toLongOrNull() ?: return null
    return Notice(
        chatId,
        data["title"] ?: "Huginn",
        data["body"]?.let(::plainText) ?: "New message",
        data["sound"] != "false",
    )
}

/** The same for a message that came over the connection. */
fun notice(message: MessageNotice) =
    Notice(message.chatId, message.title ?: "Huginn", message.body?.let(::plainText) ?: "New message", message.sound)

const val EXTRA_CHAT = "chatId"
private const val MESSAGES = "messages"
private const val SILENT = "messages-silent"

/** One notification per chat: a newer message replaces the older one. */
fun show(context: Context, notice: Notice) {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannels(
        listOf(
            NotificationChannel(MESSAGES, "Messages", NotificationManager.IMPORTANCE_HIGH),
            NotificationChannel(SILENT, "Messages (silent)", NotificationManager.IMPORTANCE_LOW),
        ),
    )
    val open = Intent(context, MainActivity::class.java)
        .putExtra(EXTRA_CHAT, notice.chatId)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    manager.notify(
        notice.chatId.toInt(),
        Notification.Builder(context, if (notice.sound) MESSAGES else SILENT)
            .setSmallIcon(R.drawable.ic_chat)
            .setContentTitle(notice.title)
            .setContentText(notice.body)
            .setStyle(Notification.BigTextStyle().bigText(notice.body))
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            // The request code keeps one chat's tap from being overwritten by another's.
            .setContentIntent(
                PendingIntent.getActivity(
                    context, notice.chatId.toInt(), open,
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                ),
            )
            .build(),
    )
}

fun cancel(context: Context, chatId: Long) =
    context.getSystemService(NotificationManager::class.java).cancel(chatId.toInt())

fun cancelAll(context: Context) = context.getSystemService(NotificationManager::class.java).cancelAll()
