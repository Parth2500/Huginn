package io.github.parth2500.huginn.ui

import android.app.Application
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import io.github.parth2500.huginn.SessionStore
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.SignInResult
import io.github.parth2500.huginn.core.serverUrl
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient

class SignInViewModel(app: Application) : AndroidViewModel(app) {
    private val store = SessionStore(app)
    private val auth = AuthClient(OkHttpClient())
    private val remembered = app.getSharedPreferences("sign-in", Context.MODE_PRIVATE)

    var session by mutableStateOf(store.load())
        private set
    var server by mutableStateOf(remembered.getString("server", "")!!)
    var email by mutableStateOf(remembered.getString("email", "")!!)
    var password by mutableStateOf("")
    var waiting by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    fun signIn() {
        if (waiting) return
        val url = serverUrl(server)
        if (url == null) {
            error = "Enter the server address, like huginn.example.com. It must use HTTPS."
            return
        }
        error = null
        waiting = true
        remembered.edit().putString("server", server.trim()).putString("email", email.trim()).apply()
        viewModelScope.launch {
            when (val result = auth.signIn(url, email, password)) {
                is SignInResult.Ok -> {
                    store.save(result.session)
                    password = ""
                    session = result.session
                }
                is SignInResult.Refused -> error = result.message
                SignInResult.Unreachable -> error = "Can't reach that server. Check the address" +
                    if (url.host.endsWith(".ts.net")) " and that Tailscale is on." else "."
            }
            waiting = false
        }
    }
}
