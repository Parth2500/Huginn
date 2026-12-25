package io.github.parth2500.huginn

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.core.net.toUri
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.challengeOf
import io.github.parth2500.huginn.core.newVerifier
import io.github.parth2500.huginn.core.serverUrl
import okhttp3.HttpUrl

/**
 * Signing in through the phone's browser (architecture.md §2.2). The browser comes back with a one-time code, which
 * is worth nothing without the verifier kept here.
 */
object Heimdall {
    /** What the browser came back with, until the screen that is open takes it. */
    var returned by mutableStateOf<Uri?>(null)

    /** Goes up when Heimdall was linked, so the Account page looks again. */
    var links by mutableIntStateOf(0)

    sealed interface Answer {
        data class Code(val server: HttpUrl, val code: String, val verifier: String) : Answer
        /** `cancelled`, `unavailable` or `failed`. */
        data class Failed(val why: String) : Answer
    }

    /** With [account], adds Heimdall to it instead of signing in. False when the phone has no browser. */
    fun open(context: Context, server: HttpUrl, account: Session?): Boolean {
        val verifier = newVerifier()
        // Saved, because Android may drop the app from memory while the browser is in front.
        prefs(context).edit { putString("server", server.toString()); putString("verifier", verifier); putString("account", key(account)) }
        val page = server.resolve("api/auth/heimdall/start")!!.newBuilder().addQueryParameter("app", challengeOf(verifier)).build()
        return try {
            context.startActivity(
                Intent(Intent.ACTION_VIEW, page.toString().toUri())
                    // This extra, even empty, is what makes it a Custom Tab: over the app, and gone afterwards.
                    .putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) }),
            )
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }

    /**
     * Null when this app wasn't waiting for an answer (anyone can open the link), or was waiting for the other kind:
     * a page left open in the browser must not link itself to whoever has signed in since.
     */
    fun take(context: Context, uri: Uri, account: Session?): Answer? {
        returned = null
        val saved = prefs(context)
        val verifier = saved.getString("verifier", null) ?: return null
        if (saved.getString("account", "") != key(account)) return null
        val server = saved.getString("server", null)?.let(::serverUrl) ?: return null
        uri.getQueryParameter("error")?.let { return Answer.Failed(it) }
        val code = uri.getQueryParameter("code") ?: return null
        saved.edit { clear() }
        return Answer.Code(server, code, verifier)
    }

    private fun key(account: Session?) = account?.let { "${it.userId} ${it.server}" }.orEmpty()

    private fun prefs(context: Context) = context.getSharedPreferences("heimdall", Context.MODE_PRIVATE)
}

/** Where the browser's link lands. It only brings the app back to the front, closing the browser tab over it. */
class HeimdallReturnActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Heimdall.returned = intent.data
        startActivity(
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        )
        finish()
    }
}
