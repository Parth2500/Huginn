package io.github.parth2500.huginn

import android.app.KeyguardManager
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import io.github.parth2500.huginn.core.inviteLink
import io.github.parth2500.huginn.push.EXTRA_CHAT
import io.github.parth2500.huginn.ui.CallOverlay
import io.github.parth2500.huginn.ui.HuginnTheme
import io.github.parth2500.huginn.ui.Navigation
import io.github.parth2500.huginn.ui.SignInScreen
import io.github.parth2500.huginn.ui.SignInViewModel

class MainActivity : ComponentActivity() {
    private val signIn: SignInViewModel by viewModels()

    /** Showing over the lock screen: then only the call is drawn, never the chats behind it. */
    private var locked by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as HuginnApp
        // Not on a rotation, or from the recent apps list: the tap was already handled.
        if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) open(intent)
        // Now, not only from the flow below: Android decides whether to light the screen as this starts.
        showOverLock()
        // A call shows over the lock screen while it lasts, and only then. This follows the call's real
        // state, never an intent extra: this activity is exported, so anything could send one.
        lifecycleScope.launch {
            snapshotFlow { app.engine }
                .flatMapLatest { it?.calls ?: flowOf(null) }
                .combine(app.ringing) { call, ring -> call != null || ring != null }
                .distinctUntilChanged()
                .collect { calling ->
                    // Before showing over the lock screen, so the chats are gone by then. It stays set when the
                    // call ends there, until the phone is unlocked.
                    if (calling || !keyguardLocked()) checkLock()
                    showOverLock()
                }
        }
        setContent {
            HuginnTheme {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    val session = app.session
                    val engine = app.engine
                    val pages = rememberSaveableStateHolder()
                    when {
                        session == null -> SignInScreen(signIn)
                        engine != null -> {
                            if (!locked) pages.SaveableStateProvider("pages") { Navigation(app, session, engine) }
                            // A Surface, so touches stop here instead of reaching the chats behind.
                            app.callController?.let { calls ->
                                if (engine.calls.collectAsState().value != null || app.ringing.collectAsState().value != null) {
                                    Surface(Modifier.fillMaxSize()) { CallOverlay(app, engine, calls, session, locked) }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        checkLock()
    }

    override fun onResume() {
        super.onResume()
        checkLock()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        // Unlocking over a call only moves the focus; a call that ended on the lock screen keeps the chats hidden.
        if (!keyguardLocked()) checkLock()
    }

    private fun keyguardLocked() = getSystemService(KeyguardManager::class.java).isKeyguardLocked

    private fun showOverLock() {
        val calling = (application as HuginnApp).calling
        setShowWhenLocked(calling)
        setTurnScreenOn(calling)
    }

    private fun checkLock() {
        locked = keyguardLocked() && (application as HuginnApp).calling
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }

    private fun open(intent: Intent) {
        val chatId = intent.getLongExtra(EXTRA_CHAT, 0)
        if (chatId > 0) (application as HuginnApp).requestedChat = chatId
        // "Open in the app" on an invite link's page. Any app or website can send this, so it only shows the
        // group's card; joining takes a tap there.
        intent.data?.takeIf { it.isHierarchical && it.host == "join" }?.getQueryParameter("link")?.let(::inviteLink)
            ?.let { (application as HuginnApp).requestedInvite = it }
    }
}
