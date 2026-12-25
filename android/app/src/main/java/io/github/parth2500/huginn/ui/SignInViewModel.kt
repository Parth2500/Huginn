package io.github.parth2500.huginn.ui

import android.app.Application
import android.content.Context
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import io.github.parth2500.huginn.Heimdall
import io.github.parth2500.huginn.HuginnApp
import io.github.parth2500.huginn.core.HeimdallResult
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SignInResult
import io.github.parth2500.huginn.core.serverUrl
import kotlinx.coroutines.launch
import okhttp3.HttpUrl

enum class SignInPage { START, LOGIN, FORGOT, HEIMDALL, ACCOUNT, USERNAME, PROFILE, WELCOME }

/** Everything typed while signing in or up. In memory only, because of the passwords. */
class SignInViewModel(app: Application) : AndroidViewModel(app) {
    private val huginn = app as HuginnApp
    val auth = huginn.auth
    private val remembered = app.getSharedPreferences("sign-in", Context.MODE_PRIVATE)

    var page by mutableStateOf(SignInPage.START)
        private set
    var server by mutableStateOf(remembered.getString("server", "")!!)
    var email by mutableStateOf(remembered.getString("email", "")!!)
    var password by mutableStateOf("")
    var confirm by mutableStateOf("")
    var username by mutableStateOf("")
    var name by mutableStateOf("")
    var about by mutableStateOf("")
    var photo by mutableStateOf<Uri?>(null)
    var waiting by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    /** The new account's session, held back until the name and photo step is done or skipped. */
    private var created: Session? = null
    /** A first Heimdall sign-in, waiting for a username. */
    var newcomer by mutableStateOf<HeimdallResult.NewPerson?>(null)
        private set

    fun show(next: SignInPage) {
        error = null
        page = next
    }

    /** One request at a time; [error] says what went wrong with it. */
    private fun run(block: suspend () -> Unit) {
        if (waiting) return
        error = null
        waiting = true
        viewModelScope.launch {
            try {
                block()
            } finally {
                waiting = false
            }
        }
    }

    /** The typed address, remembered for next time. */
    private fun address(): HttpUrl? {
        val url = serverUrl(server)
        if (url == null) error = "Enter the server address, like huginn.example.com. It must use HTTPS."
        else remembered.edit { putString("server", server.trim()) }
        return url
    }

    private fun unreachable(url: HttpUrl) = "Can't reach that server. Check the address" +
        if (url.host.endsWith(".ts.net")) " and that Tailscale is on." else "."

    /** Null, with [error] set, when it didn't work. */
    private fun session(result: SignInResult, url: HttpUrl): Session? {
        when (result) {
            is SignInResult.Ok -> return result.session
            is SignInResult.Refused -> error = result.message
            SignInResult.Unreachable -> error = unreachable(url)
        }
        return null
    }

    private suspend fun enter(session: Session) {
        password = ""
        confirm = ""
        username = ""
        name = ""
        about = ""
        photo = null
        created = null
        newcomer = null
        huginn.signedIn(session)
        page = SignInPage.START
    }

    fun signIn() = run {
        val url = address() ?: return@run
        remembered.edit { putString("email", email.trim()) }
        session(auth.signIn(url, email, password), url)?.let { enter(it) }
    }

    fun toUsername() {
        error = null
        if (address() != null) page = SignInPage.USERNAME
    }

    fun createAccount() = run {
        val url = address() ?: return@run
        auth.register(url, email, username, password)?.let { error = it; return@run }
        remembered.edit { putString("email", email.trim()) }
        val session = session(auth.signIn(url, email, password), url)
        if (session == null) {
            page = SignInPage.LOGIN
            error = "Your account is ready. Log in to start using it."
        } else {
            created = session
            page = SignInPage.PROFILE
        }
    }

    fun saveProfile() = run {
        val session = created ?: return@run
        val changes = mapOf("displayName" to name, "bio" to about).filterValues { it.isNotBlank() }
        if (changes.isNotEmpty()) auth.updateProfile(session, changes)?.let { error = it; return@run }
        photo?.let { uri ->
            val problem = squareJpeg(huginn, uri)?.let { auth.setPhoto(session, it) ?: "" } ?: "That image couldn't be read. Try another one."
            if (problem.isNotEmpty()) { error = problem; return@run }
        }
        enter(session)
    }

    fun skipProfile() = run { created?.let { enter(it) } }

    fun openHeimdall(context: Context) = run {
        val url = address() ?: return@run
        when (auth.offersHeimdall(url)) {
            null -> error = unreachable(url)
            false -> error = "This server doesn't offer Heimdall sign-in in the app."
            true -> if (!Heimdall.open(context, url, account = null)) error = "There is no browser on this phone to sign in with."
        }
    }

    fun heimdallReturned(uri: Uri) {
        val answer = Heimdall.take(huginn, uri, account = null) ?: return
        page = SignInPage.HEIMDALL
        if (answer is Heimdall.Answer.Failed) {
            error = when (answer.why) {
                "cancelled" -> "Sign-in with Heimdall was cancelled. Try again, or use your password."
                "unavailable" -> "Can't reach Heimdall right now. Try again, or log in with your password."
                else -> "Heimdall couldn't confirm the sign-in. Try again."
            }
            return
        }
        answer as Heimdall.Answer.Code
        run {
            when (val result = auth.finishHeimdall(answer.server, answer.code, answer.verifier)) {
                is HeimdallResult.Done -> session(result.result, answer.server)?.let { enter(it) }
                is HeimdallResult.NewPerson -> {
                    newcomer = result
                    page = SignInPage.WELCOME
                }
            }
        }
    }

    fun finishWelcome() = run {
        val person = newcomer ?: return@run
        session(auth.completeSignup(person, username, name), person.server)?.let { enter(it) }
    }
}
