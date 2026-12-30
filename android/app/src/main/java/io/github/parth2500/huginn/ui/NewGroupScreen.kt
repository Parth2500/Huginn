package io.github.parth2500.huginn.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.graphics.Rect
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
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
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.contactChats
import io.github.parth2500.huginn.core.partnerOf
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.ChatStore
import io.github.parth2500.huginn.core.HuginnJson
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.User
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.pictureUrl
import io.github.parth2500.huginn.core.visibleChats
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer

private enum class Step { PEOPLE, DETAILS, PERMISSIONS }

private val PickedSaver = Saver<List<User>, String>(
    save = { HuginnJson.encodeToString(ListSerializer(User.serializer()), it) },
    restore = { HuginnJson.decodeFromString(ListSerializer(User.serializer()), it) },
)

/** The mockups' two steps: add people, then name the group; its permissions are one tap further. */
@Composable
fun NewGroupScreen(
    store: ChatStore, auth: AuthClient, engine: SyncEngine, session: Session,
    onCreated: (Long) -> Unit, onBack: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var step by rememberSaveable { mutableStateOf(Step.PEOPLE) }
    var picked by rememberSaveable(stateSaver = PickedSaver) { mutableStateOf(emptyList<User>()) }
    var query by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var description by rememberSaveable { mutableStateOf("") }
    var photo by rememberSaveable { mutableStateOf<Uri?>(null) }
    var editByAdmins by rememberSaveable { mutableStateOf(true) }
    var addByAdmins by rememberSaveable { mutableStateOf(true) }
    var sendByAdmins by rememberSaveable { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var leaving by remember { mutableStateOf(false) }
    val choosePhoto = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) {
        if (it != null) photo = it
    }

    fun back() {
        problem = null
        when (step) {
            Step.PERMISSIONS -> step = Step.DETAILS
            Step.DETAILS -> step = Step.PEOPLE
            Step.PEOPLE -> if (picked.isEmpty()) onBack() else leaving = true
        }
    }
    BackHandler { back() }

    fun create() {
        problem = when {
            picked.size < 2 -> "Add at least two people."
            name.isBlank() -> "Give the group a name."
            else -> null
        }
        if (problem != null || busy) return
        busy = true
        scope.launch {
            engine.createGroup(name, description, picked.map { it.id })
                .onSuccess { id ->
                    // The group exists from here on, so what fails after this is only reported.
                    val refused = engine.groupPermissions(id, editByAdmins, addByAdmins, sendByAdmins)
                    val jpeg = photo?.let { smallJpeg(context, it) }
                    val noPhoto = photo != null && (jpeg == null || !auth.uploadGroupPhoto(session, id, jpeg))
                    listOfNotNull(
                        "Couldn't set the permissions.".takeIf { refused != null },
                        "Couldn't upload the photo.".takeIf { noPhoto },
                    ).takeIf { it.isNotEmpty() }?.let {
                        Toast.makeText(context, "Group created. " + it.joinToString(" "), Toast.LENGTH_LONG).show()
                    }
                    onCreated(id)
                }
                .onFailure { problem = it.message ?: "Couldn't create the group." }
            busy = false
        }
    }

    val remove = { user: User -> picked = picked.filter { it.id != user.id } }
    Box(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)
            .statusBarsPadding().navigationBarsPadding().imePadding(),
    ) {
        Column(Modifier.fillMaxSize()) {
            val title = when (step) {
                Step.PEOPLE -> "Add people"
                Step.DETAILS -> "New group"
                Step.PERMISSIONS -> "Group permissions"
            }
            Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = ::back, enabled = !busy) { Icon(painterResource(R.drawable.ic_back), "Back") }
                Text(
                    title, Modifier.weight(1f).padding(start = 8.dp).semantics { heading() },
                    style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold,
                )
                if (step == Step.PEOPLE && picked.isNotEmpty()) {
                    Text("${picked.size} picked", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            when (step) {
                Step.PEOPLE -> People(store, auth, session, query, { query = it }, picked, { picked = it }, remove)
                Step.DETAILS -> Details(
                    name, { name = it }, description, { description = it }, photo,
                    onPhoto = { choosePhoto.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    permissions = if (editByAdmins || addByAdmins || sendByAdmins) "Admins" else "Everyone",
                    onPermissions = { step = Step.PERMISSIONS },
                    picked = picked, session = session, onRemove = remove, problem = problem,
                )
                Step.PERMISSIONS -> Column(Modifier.padding(horizontal = 12.dp)) {
                    Permission("Who can edit group info", null, editByAdmins) { editByAdmins = it }
                    Permission("Who can add members", null, addByAdmins) { addByAdmins = it }
                    Permission("Who can send messages", "Choose Admins for announcements", sendByAdmins) { sendByAdmins = it }
                }
            }
        }
        val next = step == Step.PEOPLE && picked.size >= 2
        if (next || step == Step.DETAILS) {
            FloatingActionButton(
                onClick = {
                    if (next) {
                        step = Step.DETAILS
                        query = ""
                    } else {
                        create()
                    }
                },
                modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
                containerColor = IndigoBadge, contentColor = Color.White,
            ) {
                Icon(
                    painterResource(if (next) R.drawable.ic_forward else R.drawable.ic_check),
                    if (next) "Next" else if (busy) "Creating group" else "Create group",
                )
            }
        }
    }

    if (leaving) {
        AlertDialog(
            onDismissRequest = { leaving = false },
            title = { Text("Discard group?") },
            text = { Text("The people you picked will not be saved.") },
            confirmButton = { TextButton(onClick = onBack) { Text("Discard") } },
            dismissButton = { TextButton(onClick = { leaving = false }) { Text("Cancel") } },
        )
    }
}

/** Those you already chat with, and anyone found by username. */
@Composable
internal fun People(
    store: ChatStore, auth: AuthClient, session: Session, query: String, onQuery: (String) -> Unit,
    picked: List<User>, onPicked: (List<User>) -> Unit, onRemove: (User) -> Unit,
    // Set when adding to a group that already has these: no chips, and they can't be picked.
    taken: Set<Long>? = null,
) {
    val colors = MaterialTheme.colorScheme
    val contacts by remember(store) {
        store.chats().map { all ->
            contactChats(visibleChats(all) + visibleChats(all, archived = true), session.userId)
                .mapNotNull { partnerOf(it, session.userId) }
        }
    }.collectAsState(emptyList())
    var found by remember { mutableStateOf<List<User>?>(emptyList()) }
    val term = query.trim().removePrefix("@")
    LaunchedEffect(term) {
        found = emptyList()
        if (term.isNotEmpty()) {
            delay(250)
            found = auth.searchUsers(session, term)
        }
    }
    val people = if (term.isEmpty()) {
        (contacts + picked).distinctBy { it.id }
    } else {
        val known = contacts.filter { personName(it).contains(term, true) || it.username.contains(term, true) }
        (known + found.orEmpty()).distinctBy { it.id }.filter { it.id != session.userId }
    }

    OutlinedTextField(
        query, { onQuery(it.take(50)) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        placeholder = { Text("Name or @username") },
        leadingIcon = { Icon(painterResource(R.drawable.ic_search), null) },
        singleLine = true, shape = RoundedCornerShape(28.dp),
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
    )
    if (taken == null && picked.isNotEmpty()) {
        Chips(picked, session, onRemove)
        HorizontalDivider()
    }
    val note = when {
        found == null -> "Couldn't search. Check your connection."
        taken == null && picked.size < 2 -> "Pick at least two people."
        else -> null
    }
    note?.let { Text(it, Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant) }
    // Room for the Next button under the last row.
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 88.dp)) {
        items(people, key = { it.id }) { user ->
            val on = picked.any { it.id == user.id }
            val already = taken?.contains(user.id) == true
            Row(
                Modifier.fillMaxWidth()
                    .toggleable(on, enabled = !already, role = Role.Checkbox) { add -> onPicked(if (add) picked + user else picked.filter { it.id != user.id }) }
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(24.dp).background(if (on) IndigoBadge else Color.Transparent, CircleShape)
                        .border(2.dp, if (on) IndigoBadge else colors.outline, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    if (on) Icon(painterResource(R.drawable.ic_check), null, Modifier.size(14.dp), tint = Color.White)
                }
                Avatar(personName(user), user.id, 44.dp, pictureUrl(session.server, user.id, user.avatarUrl))
                Column {
                    Text(personName(user), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(if (already) "Already in this group" else "@${user.username}", style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                }
            }
        }
    }
}

/** The people picked so far; tapping one takes them out. */
@Composable
private fun Chips(picked: List<User>, session: Session, onRemove: (User) -> Unit) {
    val colors = MaterialTheme.colorScheme
    LazyRow(contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
        items(picked, key = { it.id }) { user ->
            Column(
                Modifier.width(72.dp).clickable(onClickLabel = "Remove", role = Role.Button) { onRemove(user) },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box {
                    Avatar(personName(user), user.id, 48.dp, pictureUrl(session.server, user.id, user.avatarUrl))
                    Box(
                        Modifier.align(Alignment.BottomEnd).size(20.dp).background(colors.background, CircleShape)
                            .padding(2.dp).background(colors.surfaceVariant, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(painterResource(R.drawable.ic_close), null, Modifier.size(12.dp))
                    }
                }
                Text(
                    personName(user).substringBefore(' '), style = MaterialTheme.typography.labelMedium,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
                )
            }
        }
    }
}

@Composable
private fun Details(
    name: String, onName: (String) -> Unit, description: String, onDescription: (String) -> Unit,
    photo: Uri?, onPhoto: () -> Unit, permissions: String, onPermissions: () -> Unit,
    picked: List<User>, session: Session, onRemove: (User) -> Unit, problem: String?,
) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 88.dp)) {
        NameAndPhoto(name, onName, description, onDescription, photo, onPhoto)
        Row(
            Modifier.padding(horizontal = 12.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface)
                .clickable(role = Role.Button, onClick = onPermissions).padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Icon(painterResource(R.drawable.ic_gear), null)
            Text("Group permissions", Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
            Text(permissions, color = colors.onSurfaceVariant)
        }
        problem?.let { Text(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp), color = colors.error) }
        Text(
            "Members: ${picked.size}", Modifier.padding(start = 16.dp, top = 24.dp),
            style = MaterialTheme.typography.titleSmall, color = colors.onSurfaceVariant,
        )
        Chips(picked, session, onRemove)
    }
}

@Composable
internal fun NameAndPhoto(
    name: String, onName: (String) -> Unit, description: String, onDescription: (String) -> Unit,
    /** A picked picture or the current one's address. */
    photo: Any?, onPhoto: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val sentences = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
    Row(
        Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(64.dp).clip(CircleShape).border(1.dp, colors.outline, CircleShape)
                .clickable(onClickLabel = "Choose", role = Role.Button, onClick = onPhoto),
            contentAlignment = Alignment.Center,
        ) {
            Icon(painterResource(R.drawable.ic_camera), "Group photo")
            if (photo != null) AsyncImage(photo, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        OutlinedTextField(
            name, { onName(it.take(60)) }, Modifier.weight(1f),
            label = { Text("Group name") }, singleLine = true, keyboardOptions = sentences,
        )
    }
    OutlinedTextField(
        // The mockup's 140; a longer one written on the web is left as it is until edited.
        description, { onDescription(it.take(maxOf(140, description.length))) }, Modifier.fillMaxWidth().padding(16.dp),
        label = { Text("Description") }, keyboardOptions = sentences, maxLines = 3,
    )
}

@Composable
internal fun Permission(title: String, hint: String?, adminsOnly: Boolean, onChange: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = hint?.let { { Text(it) } },
        trailingContent = { Text(if (adminsOnly) "Admins" else "Everyone", color = colors.primary) },
        colors = ListItemDefaults.colors(containerColor = colors.surface),
        // Tapping switches between the two.
        modifier = Modifier.toggleable(adminsOnly, role = Role.Switch, onValueChange = onChange),
    )
}

/** The picked picture at most 512 px across, comfortably under the server's 512 KB. Null if unreadable. */
internal suspend fun smallJpeg(context: Context, uri: Uri): ByteArray? = withContext(Dispatchers.IO) {
    runCatching {
        val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            val scale = minOf(1f, 512f / maxOf(info.size.width, info.size.height))
            decoder.setTargetSize(
                (info.size.width * scale).toInt().coerceAtLeast(1), (info.size.height * scale).toInt().coerceAtLeast(1),
            )
            // Software, so it can be compressed.
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
        ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }.getOrNull()
}

/** A profile photo: the middle square of a picture, 320 px across like the web's. Null when it can't be read. */
internal suspend fun squareJpeg(context: Context, uri: Uri): ByteArray? = withContext(Dispatchers.IO) {
    runCatching {
        val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            val scale = minOf(1f, 320f / minOf(info.size.width, info.size.height))
            val width = (info.size.width * scale).toInt().coerceAtLeast(1)
            val height = (info.size.height * scale).toInt().coerceAtLeast(1)
            val side = minOf(width, height)
            decoder.setTargetSize(width, height)
            decoder.crop = Rect((width - side) / 2, (height - side) / 2, (width + side) / 2, (height + side) / 2)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
        ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 88, it) }.toByteArray()
    }.getOrNull()
}
