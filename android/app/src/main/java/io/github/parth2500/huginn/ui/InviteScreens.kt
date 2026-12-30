package io.github.parth2500.huginn.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.yogesharc.thinkingorbs.Orb
import com.yogesharc.thinkingorbs.OrbState
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.Chat
import io.github.parth2500.huginn.core.GroupInvite
import io.github.parth2500.huginn.core.GroupInvites
import io.github.parth2500.huginn.core.InviteLink
import io.github.parth2500.huginn.core.InvitePreview
import io.github.parth2500.huginn.core.JoinRequest
import io.github.parth2500.huginn.core.Refused
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.groupFallbackUrl
import io.github.parth2500.huginn.core.groupPictureUrl
import io.github.parth2500.huginn.core.inviteStanding
import io.github.parth2500.huginn.core.inviteUrl
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.core.pictureUrl
import kotlinx.coroutines.launch

/** A group's invite links and the people asking to join, for its admins (product-spec.md §4.9). */
@Composable
internal fun InvitesPage(auth: AuthClient, session: Session, chat: Chat, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<GroupInvites?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var loads by remember { mutableIntStateOf(0) }
    var creating by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf<Ask?>(null) }

    // Again when someone asked, was answered or came in, here or on another admin's device.
    LaunchedEffect(loads, chat.joinRequests, chat.members.size) {
        auth.invites(session, chat.id).fold({ list = it; problem = null }, { problem = it.message })
    }

    /** One at a time. [run] returns why not, or null. */
    fun act(done: String, run: suspend () -> String?) {
        if (busy) return
        busy = true
        scope.launch {
            val refused = run()
            if (refused == null) toast(context, done) else report(context, refused)
            busy = false
            // Also after a failure: another admin may have been quicker.
            loads++
        }
    }

    Page("Invite links", onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val shown = list
            if (shown?.requests?.isNotEmpty() == true) {
                Text(
                    "Asking to join (${shown.requests.size})", Modifier.semantics { heading() },
                    style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold,
                )
                shown.requests.forEach { request ->
                    val name = personName(request.user)
                    Asking(request, session, name) { letIn ->
                        act(if (letIn) "$name joined." else "$name was turned down.") { auth.answerJoinRequest(session, chat.id, request.user.id, letIn) }
                    }
                }
            }
            Text(
                "Anyone with an account on this server can join with a link. Only admins see the links here.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            problem?.let {
                Text(it, color = MaterialTheme.colorScheme.error)
                TextButton(onClick = { loads++ }) { Text("Try again") }
            }
            if (shown != null) {
                Button(onClick = { creating = true }, Modifier.fillMaxWidth().heightIn(min = 52.dp)) { Text("Create invite link") }
                shown.invites.forEach { invite ->
                    val url = inviteUrl(session.server, invite.code)
                    LinkCard(
                        invite, url,
                        onCopy = {
                            context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Invite link", url))
                            // Android 13 and later show what was copied themselves.
                            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) toast(context, "Link copied.")
                        },
                        onShare = {
                            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url)
                            context.startActivity(Intent.createChooser(send, "Join ${chat.title.orEmpty()} on Huginn"))
                        },
                        onRevoke = {
                            ask = Ask("Revoke this invite link?", "It stops working at once. People who joined with it stay in the group.", "Revoke link") {
                                act("Invite link revoked.") { auth.revokeInvite(session, chat.id, invite.id) }
                            }
                        },
                    )
                }
            } else if (problem == null) {
                Orb(OrbState.Searching, Modifier.align(Alignment.CenterHorizontally), size = 48.dp, color = MaterialTheme.colorScheme.primary, label = "Loading invite links")
            }
            Spacer(Modifier.size(16.dp))
        }
    }

    if (creating) NewLink({ creating = false }) { expiresIn, approval ->
        creating = false
        act("Invite link created.") { auth.createInvite(session, chat.id, expiresIn, approval).exceptionOrNull()?.message }
    }
    ask?.let { Confirm(it) { ask = null } }
}

@Composable
private fun Asking(request: JoinRequest, session: Session, name: String, onAnswer: (Boolean) -> Unit) {
    val user = request.user
    Column {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Avatar(name, user.id, 44.dp, pictureUrl(session.server, user.id, user.avatarUrl))
            Column(Modifier.weight(1f)) {
                Text(name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text("@${user.username}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        // Below the name, so large text doesn't squeeze it out.
        Row(Modifier.align(Alignment.End), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(onClick = { onAnswer(false) }, Modifier.semantics { contentDescription = "Decline $name" }) { Text("Decline") }
            Button(onClick = { onAnswer(true) }, Modifier.semantics { contentDescription = "Let in $name" }) { Text("Let in") }
        }
    }
}

@Composable
private fun LinkCard(invite: GroupInvite, url: String, onCopy: () -> Unit, onShare: () -> Unit, onRevoke: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface).padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp)) {
        Text(url, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Text(
            listOfNotNull(
                invite.expiresAt?.let { "Works until ${date(it, "d MMM, HH:mm")}" } ?: "No end date",
                "Admins approve".takeIf { invite.needsApproval },
                "${invite.joins} joined",
            ).joinToString(" · "),
            style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton(onClick = onCopy) { Text("Copy") }
            TextButton(onClick = onShare) { Text("Share") }
            TextButton(onClick = onRevoke) { Text("Revoke", color = colors.error) }
        }
    }
}

@Composable
private fun NewLink(onDismiss: () -> Unit, onCreate: (expiresIn: String?, needsApproval: Boolean) -> Unit) {
    var expiresIn by remember { mutableStateOf<String?>("7d") }
    var approval by remember { mutableStateOf(false) }
    Tray(onDismiss, whole = true) {
        Text("Link works for", Modifier.padding(horizontal = 24.dp).semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Column(Modifier.selectableGroup()) {
            listOf("1d" to "1 day", "7d" to "7 days", "30d" to "30 days", null to "No end date").forEach { (value, label) ->
                Row(
                    Modifier.fillMaxWidth().selectable(expiresIn == value, role = Role.RadioButton) { expiresIn = value }
                        .heightIn(min = 48.dp).padding(horizontal = 24.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    RadioButton(expiresIn == value, onClick = null)
                    Text(label)
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().toggleable(approval, role = Role.Switch) { approval = it }.heightIn(min = 56.dp).padding(horizontal = 24.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Admins approve each person", Modifier.weight(1f))
            Switch(approval, onCheckedChange = null)
        }
        Button(onClick = { onCreate(expiresIn, approval) }, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp).heightIn(min = 52.dp)) {
            Text("Create link")
        }
    }
}

/** Where an invite link leads: the group's card, and joining it. */
@Composable
internal fun JoinTray(auth: AuthClient, session: Session, link: InviteLink, onOpen: (Long) -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val here = link.server == session.server
    var group by remember(link) { mutableStateOf<InvitePreview?>(null) }
    var problem by remember(link) { mutableStateOf<Throwable?>(null) }
    var loads by remember(link) { mutableIntStateOf(0) }
    var busy by remember(link) { mutableStateOf(false) }
    // Only ever this account's own server: a link must not choose where the session goes.
    if (here) LaunchedEffect(link, loads) {
        problem = null
        auth.invitePreview(session, link.code).fold({ group = it }, { problem = it })
    }

    Tray(onDismiss, whole = true) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val shown = group
            val quiet = MaterialTheme.colorScheme.onSurfaceVariant
            val wide = Modifier.fillMaxWidth().heightIn(min = 52.dp)
            if (!here) {
                Text("This link is for another server", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text("It leads to ${link.server.removePrefix("https://").removeSuffix("/")}. Open it in your browser, or sign in to that server first.", color = quiet, textAlign = TextAlign.Center)
            } else if (shown != null) {
                val title = shown.title.orEmpty()
                Avatar(title, shown.chatId, 72.dp, groupPictureUrl(session.server, shown.chatId, shown.avatarUrl), groupFallbackUrl(session.server, shown.chatId))
                Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                Text("Group · ${shown.memberCount} ${if (shown.memberCount == 1) "member" else "members"}", color = quiet)
                val standing = inviteStanding(shown.state)
                Text(
                    standing ?: if (shown.needsApproval) "An admin approves each person who asks to join."
                    else "Everyone in the group sees your name and photo, and you see messages sent from now on.",
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite }, textAlign = TextAlign.Center,
                )
                if (shown.state == "member") {
                    Button(onClick = { onOpen(shown.chatId) }, wide) { Text("Open group") }
                } else if (standing == null) {
                    Button(
                        onClick = {
                            busy = true
                            problem = null
                            scope.launch {
                                auth.joinByInvite(session, link.code).fold(
                                    { group = it; if (it.state == "member") onOpen(it.chatId) },
                                    { problem = it },
                                )
                                busy = false
                            }
                        },
                        wide, enabled = !busy,
                    ) { Text(if (shown.needsApproval) "Ask to join" else "Join group") }
                }
            } else if (problem == null) {
                Orb(OrbState.Searching, size = 48.dp, color = MaterialTheme.colorScheme.primary, label = "Loading the group")
            }
            problem?.let {
                Text(it.message.orEmpty(), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = MaterialTheme.colorScheme.error, textAlign = TextAlign.Center)
                if (shown == null && it !is Refused) Button(onClick = { loads++ }, wide) { Text("Try again") }
            }
            TextButton(onClick = onDismiss, wide) { Text(if (here && shown?.state == "open") "Not now" else "Close") }
        }
    }
}
