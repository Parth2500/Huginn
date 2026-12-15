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
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import io.github.parth2500.huginn.R

private val Round = RoundedCornerShape(14.dp)
private val Good = Color(0xFF4ADE80)

/** The screens around signing in (Start, Signup1 to 4, Forgot, Welcome in docs/mockups/pages). Only Log in does anything yet. */
@Composable
internal fun StartScreen(onCreate: () -> Unit, onLogin: () -> Unit) {
    val context = LocalContext.current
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
        Primary("Create account", onCreate)
        OutlinedButton(onLogin, Modifier.padding(top = 12.dp).fillMaxWidth().height(52.dp), shape = Round) { Text("Log in", fontWeight = FontWeight.Bold) }
        Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            HorizontalDivider(Modifier.weight(1f))
            Text("or", Modifier.padding(horizontal = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            HorizontalDivider(Modifier.weight(1f))
        }
        OutlinedButton({ notYet(context) }, Modifier.fillMaxWidth().height(52.dp), shape = Round) { Text("Continue with Heimdall", fontWeight = FontWeight.Bold) }
    }
}

@Composable
private fun Primary(label: String, onClick: () -> Unit) = Button(
    onClick, Modifier.fillMaxWidth().height(52.dp), shape = Round,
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
                    (1..4).forEach { n ->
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
private fun LabeledField(label: String, value: String, onChange: (String) -> Unit, password: Boolean = false, hint: String? = null, ok: String? = null) {
    var reveal by rememberSaveable { mutableStateOf(false) }
    Text(label, Modifier.padding(top = 12.dp, bottom = 6.dp), fontWeight = FontWeight.SemiBold)
    OutlinedTextField(
        value, onChange, Modifier.fillMaxWidth(), singleLine = true, shape = Round,
        visualTransformation = if (password && !reveal) PasswordVisualTransformation() else VisualTransformation.None,
        trailingIcon = if (password) {
            { IconButton({ reveal = !reveal }) { Icon(painterResource(if (reveal) R.drawable.ic_eye_off else R.drawable.ic_eye), if (reveal) "Hide" else "Show") } }
        } else null,
    )
    ok?.let { Text(it, Modifier.padding(top = 6.dp), color = Good, style = MaterialTheme.typography.bodySmall) }
    hint?.let { Text(it, Modifier.padding(top = 6.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall) }
}

@Composable
private fun Rule(text: String, met: Boolean) = Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Icon(painterResource(R.drawable.ic_check), null, Modifier.size(16.dp), tint = if (met) Good else MaterialTheme.colorScheme.onSurfaceVariant)
    Text(text, color = if (met) Good else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun TextLink(lead: String, link: String, onClick: () -> Unit) = Row(Modifier.padding(top = 14.dp).clickable(onClick = onClick)) {
    Text(lead, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Text(link, fontWeight = FontWeight.Bold)
}

/** Sign-up: nothing is created yet, so the last button says so. */
@Composable
internal fun SignUpFlow(step: Int, onStep: (Int) -> Unit, onLogin: () -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var confirm by rememberSaveable { mutableStateOf("") }
    var username by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var about by rememberSaveable { mutableStateOf("") }
    val back = { if (step == 1) onBack() else onStep(step - 1) }
    when (step) {
        1 -> Step("Create your account", "Your email stays private. It is only for signing in.", back, 1, bottom = {
            Primary("Continue") { onStep(2) }
            TextLink("Have an account? ", "Log in", onLogin)
        }) {
            LabeledField("Email", email, { email = it })
            LabeledField("Password", password, { password = it }, password = true)
            Column(Modifier.padding(top = 10.dp)) {
                Rule("8 to 20 characters", password.length in 8..20)
                Rule("Upper and lower case letters", password.any { it.isUpperCase() } && password.any { it.isLowerCase() })
                Rule("A number", password.any { it.isDigit() })
                Rule("A symbol", password.any { !it.isLetterOrDigit() })
            }
            LabeledField("Confirm password", confirm, { confirm = it }, password = true)
        }
        2 -> Step("Choose a username", "How people find you.", back, 2, bottom = { Primary("Create account") { onStep(3) } }) {
            LabeledField("Username", username, { username = it.take(24) }, hint = "3 to 24 characters. Start with a letter, then letters, numbers, . or _")
        }
        3 -> Step("Add your name and photo", "Your account is ready. You can change these later.", back, 3, bottom = {
            Primary("Continue") { onStep(4) }
            TextLink("", "Skip for now") { onStep(4) }
        }) {
            Box(Modifier.align(Alignment.CenterHorizontally).padding(vertical = 12.dp).size(120.dp).border(1.dp, MaterialTheme.colorScheme.outline, CircleShape).clickable { notYet(context) }, contentAlignment = Alignment.Center) {
                Icon(painterResource(R.drawable.ic_camera), "Add a photo")
            }
            LabeledField("Display name", name, { name = it.take(40) })
            LabeledField("About", about, { about = it.take(160) })
        }
        else -> Step("Turn on notifications", "Know about new messages when Huginn is in the background.", back, 4, bottom = {
            Primary("Turn on") { notYet(context); onBack() }
            TextLink("", "Not now", onBack)
        }) {
            Box(Modifier.align(Alignment.CenterHorizontally).padding(vertical = 24.dp).size(110.dp).background(IndigoBadge.copy(alpha = 0.2f), CircleShape), contentAlignment = Alignment.Center) {
                Icon(painterResource(R.drawable.ic_bell), null, Modifier.size(44.dp), tint = Color.White)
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
internal fun WelcomeScreen(onBack: () -> Unit) {
    val context = LocalContext.current
    var username by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    Step("Choose a username", "You signed in with Heimdall. Pick how people find you here.", onBack, bottom = { Primary("Finish") { notYet(context) } }) {
        LabeledField("Username", username, { username = it.take(24) })
        LabeledField("Display name", name, { name = it.take(40) }, hint = "Your Heimdall email stays private.")
    }
}
