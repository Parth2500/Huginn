package io.github.parth2500.huginn.ui

import com.yogesharc.thinkingorbs.Orb
import com.yogesharc.thinkingorbs.OrbState
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.background
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.VisualTransformation
import io.github.parth2500.huginn.Heimdall
import io.github.parth2500.huginn.R
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp

/** Start, then Log in (docs/mockups/pages/Login.html), Heimdall, or the sign-up pages. */
@Composable
fun SignInScreen(model: SignInViewModel) {
    Heimdall.returned?.let { uri -> LaunchedEffect(uri) { model.heimdallReturned(uri) } }
    when (model.page) {
        SignInPage.START -> StartScreen(model)
        SignInPage.FORGOT -> ForgotScreen { model.show(SignInPage.LOGIN) }
        SignInPage.HEIMDALL -> HeimdallStep(model)
        SignInPage.ACCOUNT, SignInPage.USERNAME, SignInPage.PROFILE -> SignUpFlow(model)
        SignInPage.WELCOME -> WelcomeScreen(model)
        SignInPage.LOGIN -> {
            BackHandler { model.show(SignInPage.START) }
            LoginForm(model, onForgot = { model.show(SignInPage.FORGOT) }, onCreate = { model.show(SignInPage.ACCOUNT) })
        }
    }
}

/** docs/mockups/pages/Login.html, plus the server address a self-hosted app needs. */
@Composable
private fun LoginForm(model: SignInViewModel, onForgot: () -> Unit, onCreate: () -> Unit) {
    var reveal by rememberSaveable { mutableStateOf(false) }
    val ready = !model.waiting && model.server.isNotBlank() && model.email.isNotBlank() && model.password.isNotEmpty()

    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(horizontal = 16.dp)) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            Text(
                "Welcome back",
                Modifier.padding(top = 48.dp, bottom = 8.dp).semantics { heading() },
                style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold,
            )
            Text("Log in with your email.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            Problem(model.error)
            Field(
                "Server address", model.server, { model.server = it },
                KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next, autoCorrectEnabled = false),
            )
            Field(
                "Email", model.email, { model.email = it },
                KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next, autoCorrectEnabled = false),
                Modifier.semantics { contentType = ContentType.EmailAddress },
            )
            Field(
                "Password", model.password, { model.password = it },
                KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
                Modifier.semantics { contentType = ContentType.Password },
                transformation = if (reveal) VisualTransformation.None else PasswordVisualTransformation(),
                onGo = { model.signIn() },
                trailing = {
                    IconButton(onClick = { reveal = !reveal }) {
                        Icon(
                            painterResource(if (reveal) R.drawable.ic_eye_off else R.drawable.ic_eye),
                            if (reveal) "Hide password" else "Show password",
                        )
                    }
                },
            )
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("Forgot password?", Modifier.clickable(onClick = onForgot).padding(vertical = 8.dp), fontWeight = FontWeight.Bold)
            Text("Create account", Modifier.clickable(onClick = onCreate).padding(vertical = 8.dp), fontWeight = FontWeight.Bold)
        }
        Button(
            onClick = model::signIn,
            enabled = ready,
            modifier = Modifier.padding(vertical = 16.dp).fillMaxWidth().height(52.dp),
            shape = Shape,
            colors = ButtonDefaults.buttonColors(containerColor = IndigoBadge, contentColor = Color.White),
        ) {
            if (model.waiting) {
                Orb(OrbState.Working, size = 24.dp, color = MaterialTheme.colorScheme.onSurface)
                Spacer(Modifier.width(8.dp))
            }
            Text(if (model.waiting) "Logging in…" else "Log in", style = MaterialTheme.typography.titleMedium)
        }
    }
}

private val Shape = RoundedCornerShape(14.dp)

@Composable
internal fun Problem(text: String?) {
    if (text == null) return
    Text(
        text,
        Modifier.padding(top = 16.dp).fillMaxWidth()
            .background(MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.12f), Shape)
            .padding(12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        color = MaterialTheme.colorScheme.error,
    )
}

/** A label above a filled field. */
@Composable
private fun Field(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    keyboard: KeyboardOptions,
    modifier: Modifier = Modifier,
    transformation: VisualTransformation = VisualTransformation.None,
    onGo: () -> Unit = {},
    trailing: (@Composable () -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    Text(label, Modifier.padding(top = 20.dp, bottom = 8.dp), style = MaterialTheme.typography.titleSmall)
    OutlinedTextField(
        value, onChange,
        modifier.fillMaxWidth().semantics { contentDescription = label },
        singleLine = true,
        shape = Shape,
        colors = OutlinedTextFieldDefaults.colors(
            focusedContainerColor = colors.surface,
            unfocusedContainerColor = colors.surface,
            unfocusedBorderColor = colors.outlineVariant,
        ),
        keyboardOptions = keyboard,
        keyboardActions = KeyboardActions(onGo = { onGo() }),
        visualTransformation = transformation,
        trailingIcon = trailing,
    )
}
