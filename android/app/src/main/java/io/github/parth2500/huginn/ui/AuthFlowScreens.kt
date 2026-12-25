package io.github.parth2500.huginn.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.UsernameCheck
import io.github.parth2500.huginn.core.passwordRules
import io.github.parth2500.huginn.core.serverUrl
import okhttp3.HttpUrl
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R

private val Round = RoundedCornerShape(14.dp)
private val Good = Color(0xFF4ADE80)

/** The screens around signing in (Start, Signup1 to 4, Forgot, Welcome in docs/mockups/pages). Forgot is the only one with nothing behind it. */
@Composable
internal fun StartScreen(model: SignInViewModel) {
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.weight(1f))
        Box(Modifier.size(96.dp).background(IndigoBadge.copy(alpha = 0.18f), CircleShape), contentAlignment = Alignment.Center) {
            Icon(painterResource(R.drawable.ic_chat), null, Modifier.size(44.dp), tint = IndigoBadge)
        }
        Text("Huginn", Modifier.padding(top = 20.dp).semantics { heading() }, style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
        Text(
            "Messages that arrive the moment they are sent. Find people by username, no phone number needed.",
            Modifier.padding(top = 12.dp), textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.weight(1.3f))
        Primary("Create account") { model.show(SignInPage.ACCOUNT) }
        OutlinedButton({ model.show(SignInPage.LOGIN) }, Modifier.padding(top = 12.dp).fillMaxWidth().height(52.dp), shape = Round) { Text("Log in", fontWeight = FontWeight.Bold) }
        Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            HorizontalDivider(Modifier.weight(1f))
            Text("or", Modifier.padding(horizontal = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            HorizontalDivider(Modifier.weight(1f))
        }
        OutlinedButton({ model.show(SignInPage.HEIMDALL) }, Modifier.fillMaxWidth().height(52.dp), shape = Round) { Text("Continue with Heimdall", fontWeight = FontWeight.Bold) }
    }
}

@Composable
private fun Primary(label: String, enabled: Boolean = true, onClick: () -> Unit) = Button(
    onClick, Modifier.fillMaxWidth().height(52.dp), enabled = enabled, shape = Round,
    colors = ButtonDefaults.buttonColors(containerColor = IndigoBadge, contentColor = Color.White),
) { Text(label, style = MaterialTheme.typography.titleMedium) }

/** Back arrow, optional progress dashes, title, line, fields, and the buttons pinned to the bottom. */
@Composable
private fun Step(
    title: String, line: String, onBack: () -> Unit, progress: Int? = null,
    bottom: @Composable ColumnScope.() -> Unit, content: @Composable ColumnScope.() -> Unit,
) {
    BackHandler(onBack = onBack)
    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(horizontal = 16.dp)) {
        Box(Modifier.fillMaxWidth().height(56.dp), contentAlignment = Alignment.CenterStart) {
            IconButton(onBack) { Icon(painterResource(R.drawable.ic_back), "Back") }
            progress?.let {
                Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    (1..3).forEach { n ->
                        Box(Modifier.height(6.dp).width(if (n == it) 24.dp else 6.dp).background(if (n <= it) IndigoBadge else MaterialTheme.colorScheme.surfaceVariant, CircleShape))
                    }
                }
            }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            Text(title, Modifier.padding(top = 8.dp).semantics { heading() }, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text(line, Modifier.padding(top = 8.dp, bottom = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            content()
        }
        Column(Modifier.padding(vertical = 16.dp), horizontalAlignment = Alignment.CenterHorizontally, content = bottom)
    }
}

@Composable
private fun LabeledField(label: String, value: String, onChange: (String) -> Unit, password: Boolean = false, hint: String? = null, ok: String? = null, problem: String? = null, type: KeyboardType = KeyboardType.Text) {
    var reveal by rememberSaveable { mutableStateOf(false) }
    Text(label, Modifier.padding(top = 12.dp, bottom = 6.dp), fontWeight = FontWeight.SemiBold)
    OutlinedTextField(
        value, onChange, Modifier.fillMaxWidth().semantics { contentDescription = label }, singleLine = true, shape = Round, isError = problem != null,
        keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else type, autoCorrectEnabled = type == KeyboardType.Text && !password),
        visualTransformation = if (password && !reveal) PasswordVisualTransformation() else VisualTransformation.None,
        trailingIcon = if (password) {
            { IconButton({ reveal = !reveal }) { Icon(painterResource(if (reveal) R.drawable.ic_eye_off else R.drawable.ic_eye), if (reveal) "Hide" else "Show") } }
        } else null,
    )
    problem?.let { Text(it, Modifier.padding(top = 6.dp).semantics { liveRegion = LiveRegionMode.Polite }, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
    ok?.let { Text(it, Modifier.padding(top = 6.dp), color = Good, style = MaterialTheme.typography.bodySmall) }
    hint?.takeIf { ok == null && problem == null }?.let { Text(it, Modifier.padding(top = 6.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall) }
}

@Composable
private fun Rule(text: String, met: Boolean) = Row(Modifier.padding(top = 4.dp).semantics(mergeDescendants = true) { stateDescription = if (met) "Met" else "Not met" }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Icon(painterResource(R.drawable.ic_check), null, Modifier.size(16.dp), tint = if (met) Good else MaterialTheme.colorScheme.onSurfaceVariant)
    Text(text, color = if (met) Good else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun TextLink(lead: String, link: String, onClick: () -> Unit) = Row(Modifier.padding(top = 14.dp).clickable(onClick = onClick)) {
    Text(lead, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Text(link, fontWeight = FontWeight.Bold)
}

/** Asks the server about a username after a pause in typing. Null while it asks, or when it couldn't. */
@Composable
private fun usernameCheck(auth: AuthClient, server: HttpUrl?, username: String, current: String?): UsernameCheck? {
    val check by produceState<UsernameCheck?>(null, server, username, current) {
        value = null
        // Your own name would come back as taken.
        if (server == null || username.isBlank() || username.trim().equals(current, ignoreCase = true)) return@produceState
        delay(350)
        value = auth.usernameCheck(server, username)
    }
    return check
}

/** [onUsable] is false once the server has said no. */
@Composable
internal fun UsernameField(
    auth: AuthClient, server: HttpUrl?, username: String, onChange: (String) -> Unit, current: String? = null, onUsable: (Boolean) -> Unit,
) {
    val check = usernameCheck(auth, server, username, current)
    val usable = username.isNotBlank() && check?.available != false
    LaunchedEffect(usable) { onUsable(usable) }
    LabeledField(
        "Username", username, { onChange(it.take(24)) }, type = KeyboardType.Ascii,
        hint = "3 to 24 characters. Start with a letter, then letters, numbers, . or _",
        ok = if (check?.available == true) "@${username.trim()} is available." else null,
        problem = check?.takeIf { !it.available }?.let { it.reason ?: "That username is taken." },
    )
}

@Composable
private fun ServerField(model: SignInViewModel) =
    LabeledField("Server address", model.server, { model.server = it }, type = KeyboardType.Uri, hint = "Where your Huginn runs, like huginn.example.com")

@Composable
internal fun HeimdallStep(model: SignInViewModel) {
    val context = LocalContext.current
    Step("Continue with Heimdall", "Your browser opens to sign you in, then brings you back here.", { model.show(SignInPage.START) }, bottom = {
        Primary(if (model.waiting) "One moment…" else "Continue", !model.waiting && model.server.isNotBlank()) { model.openHeimdall(context) }
    }) {
        Problem(model.error)
        ServerField(model)
    }
}

/** Sign-up: the account exists after the second step; the third only adds to it. */
@Composable
internal fun SignUpFlow(model: SignInViewModel) {
    when (model.page) {
        SignInPage.ACCOUNT -> {
            val rules = passwordRules(model.password)
            val ready = model.server.isNotBlank() && "@" in model.email && rules.all { it.second } && model.confirm == model.password
            Step("Create your account", "Your email stays private. It is only for signing in.", { model.show(SignInPage.START) }, 1, bottom = {
                Primary("Continue", ready) { model.toUsername() }
                TextLink("Have an account? ", "Log in") { model.show(SignInPage.LOGIN) }
            }) {
                Problem(model.error)
                ServerField(model)
                LabeledField("Email", model.email, { model.email = it }, type = KeyboardType.Email)
                LabeledField("Password", model.password, { model.password = it }, password = true)
                Column(Modifier.padding(top = 10.dp)) { rules.forEach { (text, met) -> Rule(text, met) } }
                LabeledField(
                    "Confirm password", model.confirm, { model.confirm = it }, password = true,
                    problem = if (model.confirm.isNotEmpty() && !model.password.startsWith(model.confirm)) "The passwords don't match." else null,
                )
            }
        }
        SignInPage.USERNAME -> {
            var usable by remember { mutableStateOf(false) }
            Step("Choose a username", "How people find you.", { model.show(SignInPage.ACCOUNT) }, 2, bottom = {
                Primary(if (model.waiting) "Creating your account…" else "Create account", usable && !model.waiting) { model.createAccount() }
            }) {
                Problem(model.error)
                UsernameField(model.auth, serverUrl(model.server), model.username, { model.username = it }) { usable = it }
            }
        }
        else -> {
            val choose = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { if (it != null) model.photo = it }
            // The account is made, so back means the same as skipping.
            Step("Add your name and photo", "Your account is ready. You can change these later.", { model.skipProfile() }, 3, bottom = {
                Primary(if (model.waiting) "Saving…" else "Continue", !model.waiting) { model.saveProfile() }
                TextLink("", "Skip for now") { model.skipProfile() }
            }) {
                Problem(model.error)
                Box(
                    Modifier.align(Alignment.CenterHorizontally).padding(vertical = 12.dp).size(120.dp).clip(CircleShape)
                        .border(1.dp, MaterialTheme.colorScheme.outline, CircleShape)
                        .clickable { choose.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(painterResource(R.drawable.ic_camera), "Add a photo")
                    model.photo?.let { AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                }
                LabeledField("Display name", model.name, { model.name = it.take(40) })
                LabeledField("About", model.about, { model.about = it.take(160) })
            }
        }
    }
}

@Composable
internal fun ForgotScreen(onBack: () -> Unit) {
    val context = LocalContext.current
    var email by rememberSaveable { mutableStateOf("") }
    Step("Reset your password", "Enter your email and we will send a link to set a new password.", onBack, bottom = { Primary("Send link") { notYet(context) } }) {
        LabeledField("Email", email, { email = it })
    }
}

/** The page after a first Heimdall sign-in: pick a username. */
@Composable
internal fun WelcomeScreen(model: SignInViewModel) {
    var usable by remember { mutableStateOf(false) }
    Step("Choose a username", "You signed in with Heimdall. Pick how people find you here.", { model.show(SignInPage.START) }, bottom = {
        Primary(if (model.waiting) "Creating your account…" else "Finish", usable && !model.waiting) { model.finishWelcome() }
    }) {
        Problem(model.error)
        UsernameField(model.auth, model.newcomer?.server, model.username, { model.username = it }) { usable = it }
        LabeledField(
            "Display name", model.name, { model.name = it.take(40) },
            hint = model.newcomer?.email?.let { "Your Heimdall email, $it, stays private." } ?: "Your Heimdall email stays private.",
        )
    }
}
