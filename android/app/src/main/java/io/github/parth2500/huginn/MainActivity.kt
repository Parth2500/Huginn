package io.github.parth2500.huginn

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.lifecycleScope
import io.github.parth2500.huginn.call.EXTRA_CALL
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import io.github.parth2500.huginn.push.EXTRA_CHAT
import io.github.parth2500.huginn.ui.CallOverlay
import io.github.parth2500.huginn.ui.HuginnTheme
import io.github.parth2500.huginn.ui.Look
import io.github.parth2500.huginn.ui.Navigation
import io.github.parth2500.huginn.ui.SignInScreen
import io.github.parth2500.huginn.ui.SignInViewModel

class MainActivity : ComponentActivity() {
    private val signIn: SignInViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        Look.load(this)
        val app = application as HuginnApp
        // Not on a rotation, or from the recent apps list: the tap was already handled.
        if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) open(intent)
        // A call shows over the lock screen while it lasts, and only then.
        lifecycleScope.launch {
            snapshotFlow { app.engine }
                .flatMapLatest { it?.calls ?: flowOf(null) }
                .distinctUntilChanged { a, b -> (a == null) == (b == null) }
                .drop(1)
                .collect { setShowWhenLocked(it != null) }
        }
        setContent {
            HuginnTheme {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    val session = app.session
                    val engine = app.engine
                    when {
                        session == null -> SignInScreen(signIn)
                        engine != null -> {
                            Navigation(app, session, engine)
                            app.callController?.let { CallOverlay(engine, it, session) }
                        }
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }

    private fun open(intent: Intent) {
        if (intent.getBooleanExtra(EXTRA_CALL, false)) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        val chatId = intent.getLongExtra(EXTRA_CHAT, 0)
        if (chatId > 0) (application as HuginnApp).requestedChat = chatId
    }
}
