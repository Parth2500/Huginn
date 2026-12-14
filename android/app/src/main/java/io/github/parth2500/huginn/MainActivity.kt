package io.github.parth2500.huginn

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import io.github.parth2500.huginn.ui.HuginnTheme
import io.github.parth2500.huginn.ui.Navigation
import io.github.parth2500.huginn.ui.SignInScreen
import io.github.parth2500.huginn.ui.SignInViewModel

class MainActivity : ComponentActivity() {
    private val signIn: SignInViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as HuginnApp
        setContent {
            HuginnTheme {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    val session = app.session
                    val engine = app.engine
                    when {
                        session == null -> SignInScreen(signIn)
                        engine != null -> Navigation(app, session, engine)
                    }
                }
            }
        }
    }
}
