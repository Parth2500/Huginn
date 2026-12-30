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
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import io.github.parth2500.huginn.core.inviteLink
import io.github.parth2500.huginn.push.cancel

/** Chats and You behind the bottom bar; a chat opens over them. */
@Composable
fun Navigation(app: HuginnApp, session: Session, engine: SyncEngine) {
    var tab by rememberSaveable { mutableStateOf(0) }
    var openChat by rememberSaveable { mutableStateOf<Long?>(null) }
    var newChat by rememberSaveable { mutableStateOf(false) }
    var newGroup by rememberSaveable { mutableStateOf(false) }
    var searching by rememberSaveable { mutableStateOf(false) }
    var requests by rememberSaveable { mutableStateOf(false) }
    var writeTo by remember { mutableStateOf<User?>(null) }
    // Over the open chat: its group's info, and a person's profile above that.
    var info by rememberSaveable { mutableStateOf(false) }
    var review by rememberSaveable { mutableStateOf(false) }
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
    FinishLinking(app.auth, session)
    AskForCallScreen(app)
    LaunchedEffect(app.requestedChat) {
        app.requestedChat?.let {
            show(it)
            newChat = false
            newGroup = false
            app.requestedChat = null
        }
    }

    app.requestedInvite?.let { link ->
        JoinTray(app.auth, session, link, onOpen = { app.requestedInvite = null; app.requestedChat = it }) { app.requestedInvite = null }
    }

    // An invite link to this server opens here, not in the browser.
    val browser = LocalUriHandler.current
    val links = remember(browser, session.server) {
        object : UriHandler {
            override fun openUri(uri: String) {
                val invite = inviteLink(uri)?.takeIf { it.server == session.server }
                if (invite != null) app.requestedInvite = invite else browser.openUri(uri)
            }
        }
    }

    // A chat slides in over the list and back out.
    CompositionLocalProvider(LocalUriHandler provides links) { AnimatedContent(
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
                    onPerson = { person = it }, review = review, onGone = { show(null) }, onBack = { info = false },
                )
            } else {
                BackHandler { openChat = null }
                LaunchedEffect(chatId) { cancel(context, chatId) }
                kept.SaveableStateProvider(chatId) {
                    ChatScreen(
                        app.store, engine, session, chatId,
                        onInfo = { chat ->
                            review = false
                            if (chat.kind == "group") info = true
                            else person = chat.members.find { it.id != session.userId }
                        },
                        onRequests = { review = true; info = true },
                    ) { openChat = null }
                }
            }
        } else if (searching) {
            SearchScreen(
                app.store, engine, app.auth, session, query,
                onWrite = { writeTo = it; searching = false; newChat = true },
                onOpen = { searching = false; openChat = it },
                onBack = { searching = false; query.value = "" },
            )
        } else if (requests) {
            BackHandler { requests = false }
            RequestsScreen(app.store, session, onOpen = { openChat = it }, onBack = { requests = false })
        } else if (newGroup) {
            NewGroupScreen(
                app.store, app.auth, engine, session,
                onCreated = { newGroup = false; openChat = it },
                onBack = { newGroup = false },
            )
        } else if (newChat) {
            NewChatScreen(
                app.store, app.auth, engine, session, onNewGroup = { newChat = false; newGroup = true }, start = writeTo,
                onOpen = { newChat = false; openChat = it },
                onBack = { newChat = false },
            )
        } else {
            // Back from another tab goes to Chats first. Declared before the tabs, so their own back comes first.
            BackHandler(enabled = tab != 0) { tab = 0 }
            // The bar floats over the page, so lists scroll under it instead of ending in a straight line.
            var barHeight by remember { mutableStateOf(0.dp) }
            var barHidden by remember { mutableStateOf(false) }
            val density = LocalDensity.current
            // Frosted glass: the page is also recorded into a layer, and the bar draws a blurred copy of it behind itself.
            val page = rememberGraphicsLayer()
            val frost = rememberGraphicsLayer()
            var pageAt by remember { mutableStateOf(Offset.Zero) }
            var barAt by remember { mutableStateOf(Offset.Zero) }
            val redrawn = remember { mutableLongStateOf(0L) }
            val glass = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)
            val shape = RoundedCornerShape(32.dp)
            Box(Modifier.fillMaxSize().statusBarsPadding()) {
                Box(
                    Modifier.fillMaxSize().onGloballyPositioned { pageAt = it.positionInRoot() }.drawWithContent {
                        page.record { this@drawWithContent.drawContent() }
                        drawLayer(page)
                        redrawn.longValue = System.nanoTime()
                    },
                ) {
                CompositionLocalProvider(LocalTabBarInset provides if (barHidden) 0.dp else barHeight) {
                    if (tab == 1) {
                        CallsScreen(app.store, engine, session, onSearch = { searching = true }, onNew = { tab = 2 })
                    } else if (tab == 2) {
                        PeopleScreen(app.store, session, onOpen = { openChat = it }, onNewGroup = { newGroup = true }, onRequests = { requests = true }, onSearch = { searching = true })
                    } else if (tab == 0) {
                        ChatsScreen(
                            app.store, engine, session, filter, archived,
                            actions,
                            onSearch = { searching = true },
                            onNewGroup = { newGroup = true },
                            onSettings = { tab = 3 },
                            onNewChat = { writeTo = null; newChat = true },
                            onRequests = { requests = true },
                        ) { openChat = it }
                    } else {
                        YouScreen(app.store, app.auth, engine, session, onOpen = { openChat = it }, onLogOut = app::signOut, onPage = { barHidden = it })
                    }
                }
                }
                if (!barHidden) Row(
                    Modifier.align(Alignment.BottomCenter).onSizeChanged { barHeight = with(density) { it.height.toDp() } }
                        .fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp)
                        .onGloballyPositioned { barAt = it.positionInRoot() }
                        .clip(shape)
                        .drawWithContent {
                            redrawn.longValue // draws again whenever the page behind has
                            // shortcut: Android 12 and later blur; older phones get the tint alone.
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                                frost.renderEffect = BlurEffect(48f, 48f, TileMode.Clamp)
                                frost.record { translate(pageAt.x - barAt.x, pageAt.y - barAt.y) { drawLayer(page) } }
                                drawLayer(frost)
                            }
                            drawRect(glass)
                            drawContent()
                        }
                        .border(1.dp, Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.30f), Color.White.copy(alpha = 0.04f))), shape)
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
                                .background(animateColorAsState(if (selected) colors.primaryContainer else Color.Transparent, label = "tab").value)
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
    } }
}

/** How much of the page's bottom the floating tab bar covers. */
internal val LocalTabBarInset = compositionLocalOf { 0.dp }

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

/** Android opens a call screen over another app only if the person allows it in its settings. Asked once. */
@Composable
private fun AskForCallScreen(app: HuginnApp) {
    val context = LocalContext.current
    val asked = remember { context.getSharedPreferences("notifications", Context.MODE_PRIVATE) }
    // Not in the same visit as the notification question.
    var asking by remember {
        mutableStateOf(app.pushAvailable && asked.getBoolean("asked", false) && !asked.getBoolean("askedCalls", false) && !Settings.canDrawOverlays(context))
    }
    if (!asking) return
    val done = {
        asked.edit().putBoolean("askedCalls", true).apply()
        asking = false
    }
    AlertDialog(
        onDismissRequest = done,
        title = { Text("Open calls right away?") },
        text = { Text("To show the call screen while you use other apps, allow Huginn to display over them. Otherwise calls arrive as a notification.") },
        confirmButton = {
            TextButton(onClick = {
                done()
                runCatching { context.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))) }
            }) { Text("Open settings") }
        },
        dismissButton = { TextButton(onClick = done) { Text("Not now") } },
    )
}
