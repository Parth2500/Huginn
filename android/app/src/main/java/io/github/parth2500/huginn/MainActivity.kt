package io.github.parth2500.huginn

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.viewModels
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import io.github.parth2500.huginn.ui.HuginnTheme
import io.github.parth2500.huginn.ui.SignInScreen
import io.github.parth2500.huginn.ui.SignInViewModel

class MainActivity : ComponentActivity() {
    private val signIn: SignInViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            HuginnTheme {
                Surface(Modifier.fillMaxSize()) {
                    val session = signIn.session
                    if (session == null) {
                        SignInScreen(signIn)
                    } else {
                        Box(contentAlignment = Alignment.Center) { Text("Signed in as ${session.name}") }
                    }
                }
            }
        }
    }
}
