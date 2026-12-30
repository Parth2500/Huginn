package io.github.parth2500.huginn.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.HuginnApp
import io.github.parth2500.huginn.core.AccountInfo
import java.time.LocalDate
import kotlinx.coroutines.launch

/** Export my data and Delete my account (product-spec.md §7.1). [account] is null until it has loaded. */
@Composable
internal fun YourData(app: HuginnApp, account: AccountInfo?, username: String) {
    var asking by remember { mutableStateOf(false) }
    // The person picks where the file goes; it's written even if they leave this page.
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { if (it != null) app.exportData(it) }
    Section("Your data") {
        Entry("Export my data", null, if (app.exporting) "Preparing…" else null, enabled = !app.exporting, inset = 16.dp) {
            save.launch("huginn-export-${LocalDate.now()}.json")
        }
        Entry("Delete my account", null, danger = true, enabled = account != null, inset = 16.dp) { asking = true }
    }
    Text(
        "The export is one JSON file with your profile, settings, devices, call history and every message you can see. " +
            "Anyone who has the file can read it, so keep it somewhere safe.",
        Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
    )
    if (asking && account != null) DeleteDialog(account, username, app::deleteAccount) { asking = false }
}

/** [delete] returns why not, or null; then the app is signed out and this goes away with it. */
@Composable
internal fun DeleteDialog(account: AccountInfo, username: String, delete: suspend (Boolean, String) -> String?, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val byPassword = account.hasPassword
    var typed by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf<String?>(null) }
    var deleting by remember { mutableStateOf(false) }
    fun confirm() {
        if (deleting) return
        if (typed.isBlank()) {
            problem = if (byPassword) "Enter your password." else "Type your username."
            return
        }
        deleting = true
        problem = null
        scope.launch {
            // Without a problem the session ends and takes this dialog along.
            problem = delete(byPassword, typed)
            deleting = problem == null
        }
    }
    AlertDialog(
        onDismissRequest = { if (!deleting) onDismiss() },
        title = { Text("Delete your account for good?") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    "This can't be undone. Your profile, settings, notes to self and sign-ins are deleted now. Messages you sent " +
                        "stay with the people you sent them to, from “Deleted account”. Groups you own pass to another member." +
                        if (account.heimdallLinked) " Your Heimdall account itself is not deleted." else "",
                )
                OutlinedTextField(
                    typed, { typed = it; problem = null },
                    Modifier.fillMaxWidth().semantics { if (byPassword) contentType = ContentType.Password },
                    label = { Text(if (byPassword) "Your password" else "Type your username, $username") },
                    singleLine = true, readOnly = deleting, isError = problem != null,
                    supportingText = problem?.let { why -> { Text(why, Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) } },
                    visualTransformation = if (byPassword) PasswordVisualTransformation() else VisualTransformation.None,
                    keyboardOptions = KeyboardOptions(
                        autoCorrectEnabled = false, keyboardType = if (byPassword) KeyboardType.Password else KeyboardType.Text, imeAction = ImeAction.Done,
                    ),
                    keyboardActions = KeyboardActions { confirm() },
                )
            }
        },
        confirmButton = {
            TextButton(::confirm, enabled = !deleting) {
                Text(if (deleting) "Deleting…" else "Delete my account", color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = { TextButton(onDismiss, enabled = !deleting) { Text("Cancel") } },
    )
}
