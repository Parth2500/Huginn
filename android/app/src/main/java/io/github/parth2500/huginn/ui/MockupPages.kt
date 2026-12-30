package io.github.parth2500.huginn.ui

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TimeInput
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TimePickerLayoutType
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import io.github.parth2500.huginn.core.handle
import io.github.parth2500.huginn.core.Privacy
import io.github.parth2500.huginn.core.Refused
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.dndEnd
import io.github.parth2500.huginn.core.dndText
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.callDuration
import io.github.parth2500.huginn.core.chatTitle
import io.github.parth2500.huginn.core.groupFallbackUrl
import io.github.parth2500.huginn.core.groupPictureUrl
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.quietTime
import io.github.parth2500.huginn.core.quietZoneElsewhere
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

// Pages built from docs/mockups/pages that have nothing behind them yet: what they show is sample data
// or local-only switches, and anything that would need a server says so with notYet().

@Composable
private fun Heading(text: String) = Text(
    text, Modifier.padding(start = 16.dp, top = 12.dp, bottom = 4.dp).semantics { heading() },
    style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary,
)

@Composable
private fun Panel(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surface).padding(vertical = 4.dp),
    content = content,
)

@Composable
internal fun SwitchRow(title: String, hint: String?, on: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().toggleable(on, enabled = enabled, role = Role.Switch, onValueChange = onChange).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.SemiBold)
            hint?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall) }
        }
        Switch(on, null, enabled = enabled)
    }
}

@Composable
private fun ValueRow(title: String, hint: String? = null, value: String?, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.SemiBold)
            hint?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall) }
        }
        value?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

/** docs/mockups/pages/Media.html. Sample tiles until chats carry attachments (Phase 3). */
@Composable
internal fun MediaPage(onBack: () -> Unit) {
    val context = LocalContext.current
    BackHandler(onBack = onBack)
    var tab by rememberSaveable { mutableStateOf(0) }
    // kind: 0 file, 1 video, 2 image
    val sample = remember {
        listOf(
            0 to "2.1 MB", 1 to "1.8 MB", 2 to "412 kB", 2 to "288 kB", 2 to "2.1 MB", 2 to "240 kB",
            2 to "175 kB", 1 to "164 kB", 2 to "960 kB", 2 to "134 kB", 2 to "128 kB", 0 to "97 kB",
        )
    }
    val tones = remember { listOf(0xFF1E3A8A, 0xFF166534, 0xFF6B21A8, 0xFF92400E, 0xFF9D174D, 0xFF115E59, 0xFF9A3412, 0xFF3730A3, 0xFF4D7C0F, 0xFF155E75, 0xFF6D28D9, 0xFF334155) }
    Page("Media, links and files", onBack, actions = {
        IconButton(onClick = { notYet(context) }) { Icon(painterResource(R.drawable.ic_sort), "Sort by size or date") }
    }) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("Media", "Links", "Files").forEachIndexed { i, label ->
                    FilterChip(tab == i, { tab = i }, { Text(label) })
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("By size, 11.8 MB", Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                Text(
                    "Select all", Modifier.clickable { notYet(context) }, color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold,
                )
            }
            if (tab == 1) {
                Text("No links yet.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            } else {
                val shown = sample.withIndex().filter { (_, s) -> tab == 0 && s.first != 0 || tab == 2 && s.first == 0 }
                LazyVerticalGrid(GridCells.Fixed(3), Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    items(shown, key = { it.index }) { (i, s) ->
                        Box(
                            Modifier.aspectRatio(1f).background(Color(tones[i])).clickable { notYet(context) },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(painterResource(listOf(R.drawable.ic_file, R.drawable.ic_video, R.drawable.ic_image)[s.first]), null, tint = Color.White.copy(alpha = 0.85f))
                            Text(s.second, Modifier.align(Alignment.TopEnd).padding(6.dp), color = Color.White, fontSize = 11.sp)
                        }
                    }
                }
            }
        }
    }
}

/** docs/mockups/pages/Storage.html. */
@Composable
internal fun StoragePage(onBack: () -> Unit, onUsage: () -> Unit) {
    val context = LocalContext.current
    BackHandler(onBack = onBack)
    var lessData by rememberSaveable { mutableStateOf(false) }
    Page("Data and storage", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp)) {
            Heading("Storage")
            Panel { ValueRow("Storage used", value = "138 MB", onClick = onUsage) }
            Heading("Download media automatically")
            Panel {
                ValueRow("On mobile data", value = "Photos") { notYet(context) }
                ValueRow("On Wi-Fi", value = "All media") { notYet(context) }
                ValueRow("When roaming", value = "Nothing") { notYet(context) }
            }
            Heading("Calls")
            Panel { SwitchRow("Use less data", "With calls, Phase 6", lessData) { lessData = it } }
            Spacer(Modifier.height(12.dp))
            Panel { ValueRow("Delete all drafts", value = null) { notYet(context) } }
        }
    }
}

/** docs/mockups/pages/StorageUse.html. */
@Composable
internal fun StorageUsePage(server: String, onBack: () -> Unit) {
    val context = LocalContext.current
    BackHandler(onBack = onBack)
    val parts = listOf(Triple("Videos", 67, Color(0xFF6366F1)), Triple("Photos", 46, Color(0xFF14B8A6)), Triple("Files", 25, Color(0xFFF59E0B)))
    Page("Storage used", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp)) {
            Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                Canvas(Modifier.size(150.dp)) {
                    val stroke = 26.dp.toPx()
                    var from = -90f
                    parts.forEach { (_, mb, tone) ->
                        val sweep = 360f * mb / 138f
                        drawArc(tone, from, sweep - 2f, false, Offset(stroke / 2, stroke / 2), Size(size.width - stroke, size.height - stroke), style = Stroke(stroke, cap = StrokeCap.Butt))
                        from += sweep
                    }
                }
                Text("138 MB", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            }
            Panel {
                parts.forEach { (name, mb, tone) ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(10.dp).background(tone, RoundedCornerShape(3.dp)))
                        Text(name, Modifier.weight(1f).padding(start = 12.dp))
                        Text("$mb MB", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            Button(
                onClick = { notYet(context) }, Modifier.fillMaxWidth().padding(vertical = 12.dp).height(52.dp),
                shape = RoundedCornerShape(14.dp), colors = ButtonDefaults.buttonColors(containerColor = IndigoBadge, contentColor = Color.White),
            ) { Text("Clear downloaded media", fontWeight = FontWeight.Bold) }
            Heading("By chat")
            Panel {
                listOf("Launch crew" to "72 MB", "Noor Rahman" to "45 MB", "Notes to self" to "21 MB").forEachIndexed { i, (name, size) ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        when (i) {
                            0 -> Avatar(name, 1, 44.dp, groupPictureUrl(server, 1, null))
                            1 -> Avatar(name, 2, 44.dp)
                            else -> NotesAvatar(44.dp)
                        }
                        Column {
                            Text(name, fontWeight = FontWeight.SemiBold)
                            Text(size, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }
}

/** docs/mockups/pages/Notif.html: the switches are not saved yet; the first row opens the phone's own settings. */
@Composable
internal fun NotificationsPage(engine: SyncEngine, onBack: () -> Unit, onSystem: () -> Unit, onRingtone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    val settings by engine.settings.collectAsState()
    var quiet by remember { mutableStateOf(false) }
    var groups by remember { mutableStateOf(false) }
    /** The quiet hours time being chosen: `quietStart` or `quietEnd`. */
    var choosing by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { engine.loadSettings().onFailure { toast(context, "Couldn't load your notification settings.") } }
    val known = settings != null
    val now = settings ?: Privacy()
    fun save(key: String, on: Boolean) {
        scope.launch { engine.changeSetting(key, on).onFailure { toast(context, NotSaved) } }
    }
    fun save(key: String, value: String?) {
        scope.launch { engine.changeSetting(key, value).onFailure { toast(context, (it as? Refused)?.message ?: NotSaved) } }
    }
    val dnd = dndText(now.dndUntil)
    Page("Notifications", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(bottom = 12.dp)) {
            Heading("This phone")
            Panel {
                ValueRow("Notifications", "Change in your phone's settings", null, onSystem)
                ValueRow("Calls ringtone", "Tap to preview an incoming call", "Default", onRingtone)
            }
            Heading("All your devices")
            Panel {
                ValueRow("Do not disturb", value = if (known) dnd ?: "Off" else null) { if (known) quiet = true }
                SwitchRow("Quiet hours", "Do not disturb at the same time every day.", now.quietHours, known) { on ->
                    scope.launch {
                        // The times are on this phone's clock, which the server has to know first.
                        val zone = if (on) engine.changeSetting("quietZone", ZoneId.systemDefault().id) else Result.success(now)
                        zone.mapCatching { engine.changeSetting("quietHours", on).getOrThrow() }.onFailure { toast(context, NotSaved) }
                    }
                }
                if (now.quietHours) {
                    ValueRow("Quiet from", value = quietTime(now.quietStart)) { choosing = "quietStart" }
                    ValueRow("Quiet until", value = quietTime(now.quietEnd)) { choosing = "quietEnd" }
                    quietZoneElsewhere(now)?.let {
                        ValueRow("Use this phone's time zone", "These times are in $it.", null) { save("quietZone", ZoneId.systemDefault().id) }
                    }
                }
                ValueRow(
                    "Group notifications",
                    value = if (!known) null else if (now.groupNotifyMode == "mentions") "Only replies to you" else "All messages",
                ) { if (known) groups = true }
                SwitchRow("Replies break through mute", null, now.mentionsBreakMute, known) { save("mentionsBreakMute", it) }
                SwitchRow("Show previews", "Sender and text. Off shows “New message”.", now.notifyPreviews, known) { save("notifyPreviews", it) }
                SwitchRow("Sounds", null, now.notifySounds, known) { save("notifySounds", it) }
            }
        }
    }
    if (quiet) Tray({ quiet = false }) {
        if (dnd != null) Entry("Turn off", null) { quiet = false; save("dndUntil", null as String?) }
        listOf("1h" to "For 1 hour", "8h" to "For 8 hours", "tomorrow" to "Until tomorrow").forEach { (choice, label) ->
            Entry(label, null) { quiet = false; save("dndUntil", dndEnd(choice)) }
        }
    }
    choosing?.let { key ->
        val start = key == "quietStart"
        TimeDialog(if (start) "Quiet from" else "Quiet until", if (start) now.quietStart else now.quietEnd, { choosing = null }) {
            choosing = null
            save(key, it)
        }
    }
    if (groups) Tray({ groups = false }) {
        listOf("all" to "All messages", "mentions" to "Only replies to you").forEach { (mode, label) ->
            Entry(label, null, if (now.groupNotifyMode == mode) "✓" else null) { groups = false; save("groupNotifyMode", mode) }
        }
    }
}

/** Chooses a time of day, "HH:MM" in and out. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TimeDialog(title: String, time: String, onDismiss: () -> Unit, onChosen: (String) -> Unit) {
    val shown = runCatching { LocalTime.parse(time) }.getOrDefault(LocalTime.MIDNIGHT)
    val state = rememberTimePickerState(shown.hour, shown.minute, is24Hour = false) // as every time in the app
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        // The clock doesn't fit with the phone on its side, so there you type the time.
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (LocalConfiguration.current.screenHeightDp < 520) TimeInput(state)
                else TimePicker(state, layoutType = TimePickerLayoutType.Vertical)
            }
        },
        confirmButton = {
            TextButton(onClick = { onChosen("%02d:%02d".format(Locale.ROOT, state.hour, state.minute)) }) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** docs/mockups/pages/Attach.html. Nothing is sent yet; photos and files arrive in Phase 3. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AttachTray(onDismiss: () -> Unit) {
    val context = LocalContext.current
    val options = listOf(
        Triple("Photo or video", R.drawable.ic_image, 0xFF7E22CE), Triple("Camera", R.drawable.ic_camera, 0xFFBE185D),
        Triple("File", R.drawable.ic_file, 0xFF0369A1), Triple("Poll", R.drawable.ic_poll, 0xFFB45309),
        Triple("Contact", R.drawable.ic_you, 0xFF0F766E), Triple("Audio", R.drawable.ic_mic, 0xFFC2410C),
    )
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
            options.chunked(3).forEach { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                    row.forEach { (label, icon, tone) ->
                        Column(
                            Modifier.clickable(role = Role.Button) { onDismiss(); notYet(context) }.padding(4.dp),
                            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Box(Modifier.size(58.dp).background(Color(tone), CircleShape), contentAlignment = Alignment.Center) {
                                Icon(painterResource(icon), null, tint = Color.White)
                            }
                            Text(label, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }
}

/** docs/mockups/pages/Forward.html. Picking works; sending needs the server side (a later phase). */
@Composable
internal fun ForwardPage(store: ChatStore, session: Session, count: Int, onBack: () -> Unit) {
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    BackHandler(onBack = onBack)
    val chats by remember { store.chats() }.collectAsState(emptyList())
    var query by rememberSaveable { mutableStateOf("") }
    var picked by remember { mutableStateOf(setOf<Long>()) }
    val shown = chats.filter { it.me.status == "active" && chatTitle(it, session.userId).contains(query.trim(), true) }
    Page("Forward to", onBack, actions = {
        Text(if (count == 1) "1 message" else "$count messages", Modifier.padding(end = 16.dp), color = colors.onSurfaceVariant)
    }) {
        Box(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize()) {
                TextField(
                    query, { query = it.take(50) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                    placeholder = { Text("Search people and chats") }, singleLine = true, shape = RoundedCornerShape(28.dp),
                    leadingIcon = { Icon(painterResource(R.drawable.ic_search), null) },
                    colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent),
                )
                Heading("Recent chats")
                LazyColumn(Modifier.weight(1f)) {
                    items(shown, key = { it.id }) { chat ->
                        val partner = chat.members.find { it.id != session.userId }.takeIf { chat.kind == "direct" }
                        Row(
                            Modifier.fillMaxWidth().clickable { picked = if (chat.id in picked) picked - chat.id else picked + chat.id }.padding(horizontal = 16.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Checkbox(chat.id in picked, null)
                            if (chat.kind == "self") NotesAvatar(44.dp) else Avatar(
                                chatTitle(chat, session.userId), partner?.id ?: chat.id, 44.dp,
                                partner?.let { pictureUrl(session.server, it.id, it.avatarUrl) } ?: groupPictureUrl(session.server, chat.id, chat.avatarUrl),
                                fallback = if (partner == null) groupFallbackUrl(session.server, chat.id) else null,
                            )
                            Column {
                                Text(chatTitle(chat, session.userId), fontWeight = FontWeight.SemiBold)
                                Text(
                                    partner?.let { handle(it).orEmpty() } ?: "${chat.members.size} members".takeIf { chat.kind == "group" } ?: "Notes",
                                    color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                }
            }
            if (picked.isNotEmpty()) {
                FloatingActionButton(
                    onClick = { notYet(context) }, Modifier.align(Alignment.BottomEnd).padding(20.dp),
                    containerColor = IndigoBadge, contentColor = Color.White,
                ) { Icon(painterResource(R.drawable.ic_send), "Send") }
            }
        }
    }
}

/** docs/mockups/pages/DatePick.html: a month to pick a day from; jumping to it comes with the message index (later). */
@Composable
internal fun DatePickDialog(onDismiss: () -> Unit) {
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    val today = remember { LocalDate.now() }
    var chosen by remember { mutableStateOf(today) }
    val month = YearMonth.from(today)
    Dialog(onDismiss) {
        Column(Modifier.clip(RoundedCornerShape(24.dp)).background(colors.surface).padding(20.dp)) {
            Text("${month.month.getDisplayName(TextStyle.FULL, Locale.getDefault())} ${month.year}", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth()) {
                (0..6).forEach {
                    val day = DayOfWeek.SUNDAY.plus(it.toLong())
                    Text(day.getDisplayName(TextStyle.NARROW, Locale.getDefault()), Modifier.weight(1f), textAlign = TextAlign.Center, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                }
            }
            val lead = month.atDay(1).dayOfWeek.value % 7
            val cells = List(lead) { null } + (1..month.lengthOfMonth()).map { month.atDay(it) }
            cells.chunked(7).forEach { week ->
                Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                    (0..6).forEach { i ->
                        val date = week.getOrNull(i)
                        Box(Modifier.weight(1f).aspectRatio(1f), contentAlignment = Alignment.Center) {
                            if (date != null) {
                                Box(
                                    Modifier.size(38.dp).clip(CircleShape).background(if (date == chosen) IndigoBadge else Color.Transparent)
                                        .clickable { chosen = date },
                                    contentAlignment = Alignment.Center,
                                ) { Text("${date.dayOfMonth}", color = if (date == chosen) Color.White else colors.onSurface, fontWeight = FontWeight.SemiBold) }
                            }
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onDismiss) { Text("Cancel") }
                Button({ onDismiss(); notYet(context) }, colors = ButtonDefaults.buttonColors(containerColor = IndigoBadge, contentColor = Color.White)) { Text("Jump") }
            }
        }
    }
}

/** Where a call is, which decides the words and buttons on its screen. */
internal enum class CallPhase { Incoming, Calling, Connecting, Active, Failed }

/** docs/mockups/pages/Incoming.html and InCall.html. */
@Composable
internal fun CallScreen(
    name: String,
    id: Long,
    picture: String?,
    phase: CallPhase,
    detail: String? = null,
    /** [android.os.SystemClock.elapsedRealtime] when the voice came up, for the timer. */
    connectedAt: Long? = null,
    muted: Boolean = false,
    speaker: Boolean = false,
    onAccept: () -> Unit = {},
    onEnd: () -> Unit,
    onBack: () -> Unit = onEnd,
    onMute: () -> Unit = {},
    onSpeaker: () -> Unit = {},
) {
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    val seconds by produceState(0L, connectedAt) {
        while (connectedAt != null) {
            value = (SystemClock.elapsedRealtime() - connectedAt) / 1000
            delay(500)
        }
    }
    BackHandler(onBack = onBack)
    Column(
        Modifier.fillMaxSize().background(colors.background).statusBarsPadding().navigationBarsPadding().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.weight(1f))
        Avatar(name, id, 132.dp, picture)
        Text(name, Modifier.padding(top = 20.dp), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        val line = when (phase) {
            CallPhase.Incoming -> "Incoming voice call"
            CallPhase.Calling -> "Calling…"
            CallPhase.Connecting -> "Connecting…"
            CallPhase.Active -> callDuration(seconds)
            CallPhase.Failed -> detail ?: "The call failed."
        }
        Text(line, Modifier.padding(top = 6.dp), color = colors.onSurfaceVariant)
        Spacer(Modifier.weight(1.4f))
        Row(Modifier.fillMaxWidth().padding(bottom = 24.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
            when (phase) {
                CallPhase.Incoming -> {
                    CallButton("Decline", R.drawable.ic_close, Color(0xFFB91C1C), onEnd)
                    CallButton("Message", R.drawable.ic_chat, colors.surfaceVariant) { notYet(context) }
                    CallButton("Accept", R.drawable.ic_call, Color(0xFF15803D), onAccept)
                }
                CallPhase.Failed -> CallButton("Close", R.drawable.ic_close, Color(0xFFB91C1C), onEnd)
                else -> {
                    CallButton(if (muted) "Unmute" else "Mute", R.drawable.ic_mic, if (muted) colors.primary else colors.surfaceVariant, onMute)
                    CallButton("Speaker", R.drawable.ic_volume, if (speaker) colors.primary else colors.surfaceVariant, onSpeaker)
                    CallButton("End", R.drawable.ic_call, Color(0xFFB91C1C), onEnd)
                }
            }
        }
    }
}

@Composable
private fun CallButton(label: String, icon: Int, tone: Color, onClick: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        IconButton(onClick, Modifier.size(62.dp).background(tone, CircleShape)) { Icon(painterResource(icon), label, tint = Color.White) }
        Text(label, style = MaterialTheme.typography.bodySmall)
    }
}
