package io.github.parth2500.huginn.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.core.AccountInfo
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.Device
import io.github.parth2500.huginn.core.Privacy
import io.github.parth2500.huginn.core.deviceName
import io.github.parth2500.huginn.core.lastActive
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.User
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.pictureUrl
import kotlinx.coroutines.launch

private val Who = listOf("everyone" to "Everyone", "contacts" to "Contacts", "nobody" to "Nobody")
private val WhoCanAdd = Who.take(2)
// Not "Everyone": only someone you share a chat with can ring you, so it would mean the same as Contacts.
private val WhoCanCall = Who.drop(1)

/** docs/mockups/pages/Privacy.html. */
@Composable
internal fun PrivacyPage(engine: SyncEngine, onBack: () -> Unit, onBlocked: () -> Unit, onDevices: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    var privacy by remember { mutableStateOf<Privacy?>(null) }
    var blockedCount by remember { mutableStateOf<Int?>(null) }
    var choosing by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        engine.privacy().onSuccess { privacy = it }.onFailure { toast(context, "Couldn't load your privacy settings.") }
        engine.blocked().onSuccess { blockedCount = it.size }
    }
    val now = privacy
    /** Saves one choice; the page shows what the server kept. */
    fun change(key: String, value: String) {
        choosing = null
        scope.launch { engine.setPrivacy(key, value).onSuccess { privacy = it }.onFailure { toast(context, "Couldn't save that. Try again.") } }
    }
    Page("Privacy and security", onBack) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(bottom = 12.dp + LocalTabBarInset.current),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Section("Security") {
                Row2("Devices", null, onDevices)
                Row2("Blocked people", blockedCount?.toString(), onBlocked)
                Row2("App lock", "later") { notYet(context) }
            }
            Section("Who can see") {
                Row2("Last seen and online", now?.let { label(Who, it.lastSeenVisibility) }) { choosing = "lastSeenVisibility" }
                Row2("Profile photo", now?.let { label(Who, it.photoVisibility) }) { choosing = "photoVisibility" }
                Row2("Who can add me to groups", now?.let { label(WhoCanAdd, it.groupAddPolicy) }) { choosing = "groupAddPolicy" }
                Row2("Who can call me", now?.let { label(Who, it.callPolicy) }) { choosing = "callPolicy" }
            }
            Section("Messages") {
                Row(
                    Modifier.fillMaxWidth().toggleable(now?.readReceipts ?: true, enabled = now != null, role = Role.Switch) { on ->
                        scope.launch { engine.setReadReceipts(on).onSuccess { privacy = it }.onFailure { toast(context, "Couldn't save that. Try again.") } }
                    }.padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("Read receipts", fontWeight = FontWeight.SemiBold)
                        Text("Off also hides other people's", color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    }
                    Switch(now?.readReceipts ?: true, null, enabled = now != null)
                }
                Row2("Message requests", "later") { notYet(context) }
            }
            Text(
                "If you hide your last seen from someone, you can't see theirs either.",
                Modifier.padding(horizontal = 16.dp), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
            )
        }
    }
    choosing?.let { key ->
        val options = when (key) {
            "groupAddPolicy" -> WhoCanAdd
            "callPolicy" -> WhoCanCall
            else -> Who
        }
        Tray({ choosing = null }) {
            options.forEach { (value, name) ->
                val current = when (key) {
                    "lastSeenVisibility" -> now?.lastSeenVisibility
                    "photoVisibility" -> now?.photoVisibility
                    "callPolicy" -> now?.callPolicy
                    else -> now?.groupAddPolicy
                }
                Entry(name, null, if (current == value) "✓" else null) { change(key, value) }
            }
        }
    }
}

private fun label(options: List<Pair<String, String>>, value: String) = options.firstOrNull { it.first == value }?.second ?: value

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) {
    Text(
        title, Modifier.padding(start = 16.dp, top = 8.dp).semantics { heading() },
        style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary,
    )
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surface).padding(vertical = 4.dp),
        content = content,
    )
}

@Composable
private fun Row2(label: String, value: String?, onClick: () -> Unit) = Entry(label, null, value, inset = 16.dp, onClick = onClick)

/** docs/mockups/pages/BlockedList.html. */
@Composable
internal fun BlockedPage(engine: SyncEngine, session: Session, onBack: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    var people by remember { mutableStateOf<List<User>?>(null) }
    LaunchedEffect(Unit) { engine.blocked().onSuccess { people = it }.onFailure { toast(context, "Couldn't load blocked people.") } }
    Page("Blocked people", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val list = people
            if (list != null && list.isEmpty()) Text("You haven't blocked anyone.", Modifier.padding(16.dp), color = colors.onSurfaceVariant)
            list?.forEach { user ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface).padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Avatar(personName(user), user.id, 44.dp, pictureUrl(session.server, user.id, user.avatarUrl))
                    Column(Modifier.weight(1f)) {
                        Text(personName(user), fontWeight = FontWeight.SemiBold)
                        Text("@${user.username}", color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    }
                    TextButton(onClick = {
                        scope.launch {
                            val why = engine.block(user.id, false)
                            if (why == null) people = people?.filter { it.id != user.id } else toast(context, why)
                        }
                    }) { Text("Unblock") }
                }
            }
            Text(
                "Blocked people can't message you, see when you're online or add you to groups.",
                Modifier.padding(16.dp), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

/** docs/mockups/pages/Devices.html: where you are signed in, with sign out for each. */
@Composable
internal fun DevicesPage(auth: AuthClient, session: Session, onBack: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    var devices by remember { mutableStateOf<List<Device>?>(null) }
    LaunchedEffect(Unit) { devices = auth.devices(session) ?: run { toast(context, "Couldn't load your devices."); emptyList() } }
    Page("Devices", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val list = devices.orEmpty()
            list.forEach { device ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface).padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(deviceName(device.userAgent), fontWeight = FontWeight.SemiBold)
                        Text(
                            if (device.current) "This device · ${lastActive(device.lastUsedAt)}" else lastActive(device.lastUsedAt),
                            color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    if (!device.current) TextButton(onClick = {
                        scope.launch {
                            if (auth.signOutDevice(session, device.id)) devices = devices?.filter { it.id != device.id }
                            else toast(context, "Couldn't sign that device out. Try again.")
                        }
                    }) { Text("Sign out", color = colors.error) }
                }
            }
            if (list.any { !it.current }) TextButton(
                onClick = {
                    scope.launch {
                        if (auth.signOutDevice(session, null)) devices = devices?.filter { it.current }
                        else toast(context, "Couldn't sign the others out. Try again.")
                    }
                },
                Modifier.align(Alignment.CenterHorizontally),
            ) { Text("Sign out all other devices", color = colors.error) }
            Text(
                "Signing out a device ends its session. It has to sign in again to use Huginn.",
                Modifier.padding(16.dp), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

/** docs/mockups/pages/Account.html: how you sign in. Changing it comes later; so do export and delete (Phase 5). */
@Composable
internal fun AccountPage(auth: AuthClient, session: Session, onBack: () -> Unit) {
    val context = LocalContext.current
    BackHandler(onBack = onBack)
    var info by remember { mutableStateOf<AccountInfo?>(null) }
    LaunchedEffect(Unit) { info = auth.account(session) ?: run { toast(context, "Couldn't load your account."); null } }
    Page("Account", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Section("Sign in") {
                Row2("Email", info?.email) { }
                Row2("Password", "later") { notYet(context) }
                Row2("Heimdall", info?.let { if (it.heimdallLinked) "Connected" else if (it.heimdallAvailable) "Not connected" else "Not available" }) { notYet(context) }
            }
            Section("Your data") {
                Row2("Export my data", "Phase 5") { notYet(context) }
                Row2("Delete my account", "Phase 5") { notYet(context) }
            }
        }
    }
}

/** Your name and bio. The photo and username come later. */
@Composable
internal fun EditProfilePage(auth: AuthClient, session: Session, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    var name by remember { mutableStateOf<String?>(null) }
    var bio by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        val profile = auth.profile(session, session.userId)
        name = profile?.displayName.orEmpty()
        bio = profile?.bio.orEmpty()
    }
    Page("Edit profile", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            androidx.compose.material3.OutlinedTextField(
                name.orEmpty(), { name = it.take(40) }, Modifier.fillMaxWidth(), enabled = name != null,
                label = { Text("Display name") }, singleLine = true,
            )
            androidx.compose.material3.OutlinedTextField(
                bio, { bio = it.take(160) }, Modifier.fillMaxWidth(), enabled = name != null,
                label = { Text("Bio") }, maxLines = 4,
            )
            androidx.compose.material3.Button(
                onClick = {
                    saving = true
                    scope.launch {
                        val problem = auth.updateProfile(session, name.orEmpty(), bio)
                        saving = false
                        if (problem == null) onBack() else toast(context, problem)
                    }
                },
                Modifier.fillMaxWidth(), enabled = name != null && !saving,
            ) { Text("Save") }
        }
    }
}
