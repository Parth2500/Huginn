package io.github.parth2500.huginn.ui

import android.app.NotificationManager
import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.IconButton
import androidx.compose.material3.Switch
import androidx.compose.foundation.selection.toggleable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.SyncEngine
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.pictureUrl

/** docs/mockups/pages/You.html, with ChatPrefs.html behind "Chats and appearance". */
@Composable
fun YouScreen(
    store: ChatStore, auth: AuthClient, engine: SyncEngine, session: Session, onOpen: (Long) -> Unit, onLogOut: () -> Unit,
    /** True while a settings page is open: it takes the whole screen, without the tab bar. */
    onPage: (Boolean) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val context = LocalContext.current
    var page by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(page) { onPage(page != null) }
    DisposableEffect(Unit) { onDispose { onPage(false) } }
    when (page) {
        "appearance" -> return Appearance(engine) { page = null }
        "privacy" -> return PrivacyPage(engine, onBack = { page = null }, onBlocked = { page = "blocked" }, onDevices = { page = "devices" })
        "devices" -> return DevicesPage(auth, session) { page = null }
        "notifications" -> return NotificationsPage(engine, { page = null }, { openNotificationSettings(context) }, { page = "incoming" })
        "incoming" -> return CallScreen("Noor Rahman", 7, null, CallPhase.Incoming, onAccept = { notYet(context) }, onEnd = { page = "notifications" })
        "storage" -> return StoragePage({ page = null }) { page = "usage" }
        "usage" -> return StorageUsePage(session.server) { page = "storage" }
        "account" -> return AccountPage(auth, session) { page = null }
        "profile" -> return EditProfilePage(auth, session) { page = null }
        "blocked" -> return BlockedPage(engine, session, onBack = { page = "privacy" })
    }
    val chats by remember { store.chats() }.collectAsState(emptyList())
    val bio by produceState<String?>(null, session.userId) { value = auth.profile(session, session.userId)?.bio }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 16.dp)
            .padding(bottom = LocalTabBarInset.current),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Avatar(session.name, session.userId, 68.dp, pictureUrl(session.server, session.userId, session.avatarUrl))
            Column(Modifier.weight(1f)) {
                Text(
                    session.name, Modifier.semantics { heading() },
                    style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
                )
                val line = listOfNotNull(session.username.takeIf { it.isNotEmpty() }?.let { "@$it" }, bio?.takeIf { it.isNotBlank() })
                Text(line.joinToString(" · "), color = colors.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = { page = "profile" }) { Icon(painterResource(R.drawable.ic_edit), "Edit profile") }
        }
        NotificationsOff()
        Card {
            Item("Notifications", R.drawable.ic_bell) { page = "notifications" }
            Item("Privacy and security", R.drawable.ic_lock) { page = "privacy" }
            Item("Chats and appearance", R.drawable.ic_chat) { page = "appearance" }
            Item("Data and storage", R.drawable.ic_file) { page = "storage" }
        }
        Card {
            Item("Devices", R.drawable.ic_devices) { page = "devices" }
            Item("Account", R.drawable.ic_you) { page = "account" }
            Item("Notes to self", R.drawable.ic_bookmark) {
                chats.find { it.kind == "self" }?.let { onOpen(it.id) }
            }
        }
        Card {
            Entry("Log out", R.drawable.ic_back, danger = true, inset = 16.dp, onClick = onLogOut)
        }
    }
}

@Composable
private fun Item(label: String, icon: Int?, trailing: String? = null, onClick: () -> Unit) =
    Entry(label, icon, trailing, inset = 16.dp, onClick = onClick)

@Composable
private fun Card(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surface)
            .padding(vertical = 4.dp),
        content = content,
    )
}

@Composable
private fun Label(text: String) {
    Text(
        text, Modifier.padding(start = 16.dp, top = 8.dp).semantics { heading() },
        style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold,
    )
}

@Composable
private fun DevSwitch(title: String, hint: String, on: Boolean, onChange: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface)
            .toggleable(on, role = Role.Switch, onValueChange = onChange)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title)
            Text(hint, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
        Switch(on, null)
    }
}

@Composable
private fun Appearance(engine: SyncEngine, onBack: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val context = LocalContext.current
    BackHandler(onBack = onBack)
    val scope = rememberCoroutineScope()
    val settings by engine.settings.collectAsState()
    LaunchedEffect(Unit) { engine.loadSettings() }
    fun save(key: String, on: Boolean) {
        scope.launch { engine.changeSetting(key, on).onFailure { toast(context, NotSaved) } }
    }
    /** Shown at once, and put back if the account couldn't be told. */
    fun choose(theme: ThemeChoice = Look.theme, text: TextSize = Look.text) {
        val (oldTheme, oldText) = Look.theme to Look.text
        Look.set(context, theme, text)
        val (key, value) = if (theme != oldTheme) "theme" to theme.name else if (text != oldText) "textSize" to text.name else return
        // A server that doesn't keep text sizes: the choice is this phone's alone.
        if (key == "textSize" && settings.let { it != null && it.textSize == null }) return
        scope.launch {
            engine.changeSetting(key, value.lowercase()).onFailure {
                Look.set(context, oldTheme, oldText)
                toast(context, NotSaved)
            }
        }
    }
    Page("Chats and appearance", onBack) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(bottom = 12.dp + LocalTabBarInset.current),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // What messages look like with the choices below.
            Column(
                Modifier.fillMaxWidth().border(1.dp, colors.outlineVariant, RoundedCornerShape(16.dp)).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text("Can we start at 4 instead?", Modifier.background(colors.surface, RoundedCornerShape(16.dp)).padding(12.dp))
                Text(
                    "Works for me", Modifier.align(Alignment.End).background(IndigoBadge, RoundedCornerShape(16.dp)).padding(12.dp),
                    color = Color.White,
                )
            }
            Label("Text size")
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface).padding(8.dp).selectableGroup(),
            ) {
                TextSize.entries.forEach { size ->
                    val on = Look.text == size
                    Text(
                        size.name.lowercase().replaceFirstChar { it.uppercase() },
                        Modifier.weight(1f).clip(RoundedCornerShape(12.dp))
                            .background(if (on) colors.primaryContainer else colors.surface)
                            .selectable(on, role = Role.RadioButton) { choose(text = size) }
                            .padding(vertical = 12.dp),
                        color = if (on) colors.onPrimaryContainer else colors.onSurfaceVariant,
                        textAlign = TextAlign.Center, fontWeight = FontWeight.SemiBold,
                    )
                }
            }
            Label("Theme")
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface).padding(12.dp).selectableGroup(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val pale = Color(0xFFEEF1F6)
                val deep = Color(0xFF0B1220)
                ThemeChoice.entries.forEach { choice ->
                    val on = Look.theme == choice
                    val swatch = when (choice) {
                        ThemeChoice.SYSTEM -> listOf(Color.White, deep)
                        ThemeChoice.LIGHT -> listOf(pale, pale)
                        ThemeChoice.DARK -> listOf(deep, deep)
                    }
                    Column(
                        Modifier.weight(1f).clip(RoundedCornerShape(12.dp))
                            .border(2.dp, if (on) IndigoBadge else colors.outlineVariant, RoundedCornerShape(12.dp))
                            .selectable(on, role = Role.RadioButton) { choose(theme = choice) }
                            .padding(8.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Row(Modifier.fillMaxWidth().height(40.dp).clip(RoundedCornerShape(8.dp))) {
                            swatch.forEach { Box(Modifier.weight(1f).fillMaxHeight().background(it)) }
                        }
                        Text(choice.name.lowercase().replaceFirstChar { it.uppercase() }, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            Label("Developer")
            DevSwitch("Search icon in the title bar", "Instead of the search pill on Chats", Look.searchIcon) { Look.setSearchIcon(context, it) }
            DevSwitch("Requests and Archived as tabs", "Instead of in the ⋮ menu on Chats", Look.folderTabs) { Look.setFolderTabs(context, it) }
            Label("Chats")
            DevSwitch("Keep chats archived", "Off brings an archived chat back when someone writes", settings?.keepArchived ?: true) { save("keepArchived", it) }
            DevSwitch("Enter to send", "Off makes Enter start a new line", settings?.enterToSend ?: true) { save("enterToSend", it) }
            Card {
                Item("Swipe a chat", null, "later") { notYet(context) }
                Item("Keyboard shortcuts", null, "later") { notYet(context) }
            }
        }
    }
}

private fun openNotificationSettings(context: Context) = context.startActivity(
    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
)

/** Shown only while Android blocks Huginn's notifications. */
@Composable
private fun NotificationsOff() {
    val context = LocalContext.current
    val manager = context.getSystemService(NotificationManager::class.java)
    var on by remember { mutableStateOf(manager.areNotificationsEnabled()) }
    // Checked again on coming back from the system's settings.
    LifecycleResumeEffect(Unit) {
        on = manager.areNotificationsEnabled()
        onPauseOrDispose {}
    }
    if (on) return
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface)
            .clickable(role = Role.Button) { openNotificationSettings(context) }
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text("Notifications are off", fontWeight = FontWeight.SemiBold)
        Text("Open system settings to turn them on.", color = colors.onSurfaceVariant)
    }
}
