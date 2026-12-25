package io.github.parth2500.huginn.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.Heimdall
import io.github.parth2500.huginn.core.AccountInfo
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.Device
import io.github.parth2500.huginn.core.Profile
import io.github.parth2500.huginn.core.deviceName
import io.github.parth2500.huginn.core.lastActive
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.User
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.pictureUrl
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

private val Who = listOf("everyone" to "Everyone", "contacts" to "Contacts", "nobody" to "Nobody")
private val WhoCanAdd = Who.take(2)
// Not "Everyone": only someone you share a chat with can ring you, so it would mean the same as Contacts.
private val WhoCanCall = Who.drop(1)

internal const val NotSaved = "Couldn't save that. Try again."

/** docs/mockups/pages/Privacy.html. */
@Composable
internal fun PrivacyPage(engine: SyncEngine, onBack: () -> Unit, onBlocked: () -> Unit, onDevices: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    val now by engine.settings.collectAsState()
    var blockedCount by remember { mutableStateOf<Int?>(null) }
    var choosing by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        engine.loadSettings().onFailure { toast(context, "Couldn't load your privacy settings.") }
        engine.blocked().onSuccess { blockedCount = it.size }
    }
    /** Saves one choice; the page shows what the server kept. */
    fun change(key: String, value: String) {
        choosing = null
        scope.launch { engine.changeSetting(key, value).onFailure { toast(context, NotSaved) } }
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
                fun save(key: String, on: Boolean) {
                    scope.launch { engine.changeSetting(key, on).onFailure { toast(context, NotSaved) } }
                }
                SwitchRow("Read receipts", "Off also hides other people's", now?.readReceipts ?: true, now != null) { save("readReceipts", it) }
                // Hidden on a server that doesn't have the switch.
                now?.messageRequests?.let { on ->
                    SwitchRow(
                        "Message requests",
                        "First messages from people you share no chat with wait until you accept them. " +
                            "If you turn this off, they go straight to your chats, and those people become contacts.",
                        on,
                    ) { save("messageRequests", it) }
                }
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

/** docs/mockups/pages/Account.html: how you sign in. Export and delete come later (Phase 5). */
@Composable
internal fun AccountPage(auth: AuthClient, session: Session, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    var info by remember { mutableStateOf<AccountInfo?>(null) }
    var unlinking by remember { mutableStateOf(false) }
    suspend fun load() {
        info = auth.account(session) ?: run { toast(context, "Couldn't load your account."); info }
    }
    LaunchedEffect(Heimdall.links) { load() }
    Page("Account", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val now = info
            Section("Sign in") {
                Row2("Email", now?.let { it.email ?: "None" }) { }
                Row2("Password", now?.let { if (it.hasPassword) "Set" else "Not set" }) { }
                Row2("Heimdall", now?.let { if (it.heimdallLinked) "Linked" else if (it.heimdallAvailable) "Link" else "Not available" }) {
                    when {
                        now == null -> {}
                        now.heimdallLinked && now.hasPassword -> unlinking = true
                        now.heimdallLinked -> toast(context, "Heimdall is your only way to sign in, so it stays linked.")
                        !now.heimdallAvailable -> toast(context, "This server doesn't offer Heimdall in the app.")
                        else -> if (session.server.toHttpUrlOrNull()?.let { Heimdall.open(context, it, session) } != true) toast(context, "There is no browser on this phone to sign in with.")
                    }
                }
            }
            Section("Your data") {
                Row2("Export my data", "Phase 5") { notYet(context) }
                Row2("Delete my account", "Phase 5") { notYet(context) }
            }
        }
    }
    if (unlinking) AlertDialog(
        onDismissRequest = { unlinking = false },
        title = { Text("Unlink Heimdall?") },
        text = { Text("You will sign in with your email and password from now on.") },
        confirmButton = {
            TextButton(onClick = {
                unlinking = false
                scope.launch {
                    toast(context, auth.unlinkHeimdall(session) ?: "Heimdall is unlinked.")
                    load()
                }
            }) { Text("Unlink", color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = { unlinking = false }) { Text("Cancel") } },
    )
}

/** Finishes linking Heimdall when the browser comes back, whichever page is open by then. */
@Composable
internal fun FinishLinking(auth: AuthClient, session: Session) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val uri = Heimdall.returned ?: return
    LaunchedEffect(uri) {
        val answer = Heimdall.take(context, uri, session) ?: return@LaunchedEffect
        // In the outer scope: taking the answer removes this effect.
        scope.launch {
            val message = when (answer) {
                is Heimdall.Answer.Failed -> when (answer.why) {
                    "cancelled" -> "Linking Heimdall was cancelled."
                    "unavailable" -> "Can't reach Heimdall right now. Try again later."
                    else -> "Heimdall couldn't confirm the sign-in. Try again."
                }
                is Heimdall.Answer.Code -> auth.linkHeimdall(session, answer.code, answer.verifier).fold(
                    {
                        when (it) {
                            "linked" -> "Heimdall is linked. You can sign in with it now."
                            "already-linked" -> "That Heimdall account is already linked to you."
                            else -> "That Heimdall account belongs to another Huginn account."
                        }
                    },
                    { it.message ?: "Couldn't link Heimdall. Try again." },
                )
            }
            toast(context, message)
            Heimdall.links++
        }
    }
}

/** Your photo, name, username and bio. The photo saves as soon as it is chosen, as on the web. */
@Composable
internal fun EditProfilePage(auth: AuthClient, session: Session, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    var saved by remember { mutableStateOf<Profile?>(null) }
    var name by rememberSaveable { mutableStateOf<String?>(null) }
    var username by rememberSaveable { mutableStateOf("") }
    var bio by rememberSaveable { mutableStateOf("") }
    var usable by remember { mutableStateOf(true) }
    var saving by remember { mutableStateOf(false) }
    suspend fun load() {
        val profile = auth.profile(session, session.userId) ?: return toast(context, "Couldn't load your profile.")
        saved = profile
        // Kept when coming back from choosing a photo.
        if (name == null) {
            name = profile.displayName.orEmpty()
            username = profile.username
            bio = profile.bio.orEmpty()
        }
    }
    LaunchedEffect(Unit) { load() }
    fun setPhoto(uri: Uri?) {
        saving = true
        scope.launch {
            val jpeg = uri?.let { squareJpeg(context, it) }
            val problem = if (uri != null && jpeg == null) "That image couldn't be read. Try another one." else auth.setPhoto(session, jpeg)
            if (problem == null) load() else toast(context, problem)
            saving = false
        }
    }
    val choose = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { if (it != null) setPhoto(it) }
    Page("Edit profile", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val known = saved
            val ready = known != null && !saving
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                Avatar(session.name, session.userId, 96.dp, pictureUrl(session.server, session.userId, if (known == null) session.avatarUrl else known.avatarUrl))
                Row {
                    TextButton({ choose.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, enabled = ready) {
                        Text(if (known?.avatarUrl == null) "Add photo" else "Change photo")
                    }
                    if (known?.avatarUrl != null) TextButton({ setPhoto(null) }, enabled = ready) { Text("Remove photo", color = MaterialTheme.colorScheme.error) }
                }
            }
            OutlinedTextField(
                name.orEmpty(), { name = it.take(40) }, Modifier.fillMaxWidth(), enabled = known != null,
                label = { Text("Display name") }, singleLine = true,
            )
            if (known != null) UsernameField(auth, session.server.toHttpUrlOrNull(), username, { username = it }, current = known.username) { usable = it }
            OutlinedTextField(
                bio, { bio = it.take(160) }, Modifier.fillMaxWidth(), enabled = known != null,
                label = { Text("Bio") }, maxLines = 4,
            )
            Button(
                onClick = {
                    val changes = listOf(
                        Triple("displayName", name.orEmpty(), known?.displayName), Triple("username", username, known?.username), Triple("bio", bio, known?.bio),
                    ).filter { (_, now, before) -> now.trim() != before.orEmpty() }.associate { (key, now, _) -> key to now }
                    if (changes.isEmpty()) return@Button onBack()
                    saving = true
                    scope.launch {
                        val problem = auth.updateProfile(session, changes)
                        saving = false
                        if (problem == null) onBack() else toast(context, problem)
                    }
                },
                Modifier.fillMaxWidth(), enabled = ready && usable,
            ) { Text("Save") }
        }
    }
}
