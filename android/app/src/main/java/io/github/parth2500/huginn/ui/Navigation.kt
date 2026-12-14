package io.github.parth2500.huginn.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import android.Manifest
import android.content.Context
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.HuginnApp
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.ChatFilter
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.User
import io.github.parth2500.huginn.push.cancel

/** Chats and You behind the bottom bar; a chat opens over them. */
@Composable
fun Navigation(app: HuginnApp, session: Session, engine: SyncEngine) {
    var tab by rememberSaveable { mutableStateOf(0) }
    var openChat by rememberSaveable { mutableStateOf<Long?>(null) }
    var newChat by rememberSaveable { mutableStateOf(false) }
    var newGroup by rememberSaveable { mutableStateOf(false) }
    var writeTo by remember { mutableStateOf<User?>(null) }
    // Over the open chat: its group's info, and a person's profile above that.
    var info by rememberSaveable { mutableStateOf(false) }
    var person by remember { mutableStateOf<User?>(null) }
    // Keeps a chat's draft and scroll while its info is on screen.
    val kept = rememberSaveableStateHolder()
    fun show(chatId: Long?) {
        openChat = chatId
        info = false
        person = null
    }
    // The list leaves the screen while a chat is open, so what it was showing is kept here.
    val filter = rememberSaveable { mutableStateOf(ChatFilter.ALL) }
    val archived = rememberSaveable { mutableStateOf(false) }
    val query = rememberSaveable { mutableStateOf("") }
    val actions = rememberCoroutineScope()

    val context = LocalContext.current
    AskForNotifications(app)
    LaunchedEffect(app.requestedChat) {
        app.requestedChat?.let {
            show(it)
            newChat = false
            newGroup = false
            app.requestedChat = null
        }
    }

    // A chat slides in over the list and back out.
    AnimatedContent(
        openChat,
        transitionSpec = {
            if (targetState != null) slideInHorizontally { it } togetherWith fadeOut()
            else fadeIn() togetherWith slideOutHorizontally { it }
        },
        label = "chat",
    ) { chatId ->
        if (chatId != null) {
            val shown = person
            if (shown != null) {
                ProfileScreen(
                    app.store, app.auth, engine, session, shown,
                    onMessage = { direct ->
                        if (direct != null) {
                            show(direct)
                        } else {
                            show(null)
                            writeTo = shown
                            newChat = true
                        }
                    },
                    onOpenGroup = { show(it) },
                    onBack = { person = null },
                )
            } else if (info) {
                GroupInfoScreen(
                    app.store, app.auth, engine, session, chatId,
                    onPerson = { person = it }, onGone = { show(null) }, onBack = { info = false },
                )
            } else {
                BackHandler { openChat = null }
                LaunchedEffect(chatId) { cancel(context, chatId) }
                kept.SaveableStateProvider(chatId) {
                    ChatScreen(
                        app.store, engine, session, chatId,
                        onInfo = { chat ->
                            if (chat.kind == "group") info = true
                            else person = chat.members.find { it.id != session.userId }
                        },
                    ) { openChat = null }
                }
            }
        } else if (newGroup) {
            NewGroupScreen(
                app.store, app.auth, engine, session,
                onCreated = { newGroup = false; openChat = it },
                onBack = { newGroup = false },
            )
        } else if (newChat) {
            NewChatScreen(
                app.auth, engine, session, start = writeTo,
                onOpen = { newChat = false; openChat = it },
                onBack = { newChat = false },
            )
        } else {
            // Back from another tab goes to Chats first. Declared before the tabs, so their own back comes first.
            BackHandler(enabled = tab != 0) { tab = 0 }
            Column(Modifier.fillMaxSize().statusBarsPadding()) {
                Box(Modifier.weight(1f)) {
                    if (tab == 1) {
                        NotYet("Calls", "Calls aren't part of Huginn yet.")
                    } else if (tab == 2) {
                        NotYet("Contacts", "A contacts list isn't built yet. Use search on Chats to find people.")
                    } else if (tab == 0) {
                        ChatsScreen(
                            app.store, engine, app.auth, session, filter, archived, query,
                            actions,
                            onNewGroup = { newGroup = true },
                            onSettings = { tab = 3 },
                            onNewChat = { writeTo = null; newChat = true },
                            onWrite = { writeTo = it; newChat = true },
                        ) { openChat = it }
                    } else {
                        YouScreen(app.store, app.auth, session, onOpen = { openChat = it }, onLogOut = app::signOut)
                    }
                }
                Row(
                    Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp)
                        .clip(RoundedCornerShape(32.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(32.dp))
                        .padding(4.dp)
                        .semantics { }.selectableGroup(),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    listOf(
                        "Chats" to R.drawable.ic_chat, "Calls" to R.drawable.ic_call,
                        "Contacts" to R.drawable.ic_contacts, "You" to R.drawable.ic_you,
                    ).forEachIndexed { index, (label, icon) ->
                        val selected = tab == index
                        val colors = MaterialTheme.colorScheme
                        Column(
                            Modifier.weight(1f).clip(RoundedCornerShape(26.dp))
                                .background(animateColorAsState(if (selected) colors.primaryContainer else colors.surfaceVariant, label = "tab").value)
                                .selectable(selected, role = Role.Tab) { tab = index }
                                .padding(vertical = 8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            val tint = if (selected) colors.onPrimaryContainer else colors.onSurfaceVariant
                            Icon(painterResource(icon), null, tint = tint)
                            Text(label, color = tint, style = MaterialTheme.typography.labelLarge)
                        }
                    }
                }
            }
        }
    }
}

/** A tab whose feature hasn't been built. */
@Composable
private fun NotYet(title: String, body: String) {
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(body, Modifier.padding(top = 16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** Android 13 and later ask; once, after the first sign-in. */
@Composable
private fun AskForNotifications(app: HuginnApp) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !app.pushAvailable) return
    val context = LocalContext.current
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(Unit) {
        val asked = context.getSharedPreferences("notifications", Context.MODE_PRIVATE)
        if (!asked.getBoolean("asked", false)) {
            asked.edit().putBoolean("asked", true).apply()
            ask.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}
