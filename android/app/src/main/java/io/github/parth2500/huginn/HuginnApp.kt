package io.github.parth2500.huginn

import android.app.Application
import android.net.Uri
import android.provider.DocumentsContract
import android.widget.Toast
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.room.Room
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.svg.SvgDecoder
import io.github.parth2500.huginn.call.CallController
import io.github.parth2500.huginn.call.openCallScreen
import io.github.parth2500.huginn.call.showRinging
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.DeleteResult
import io.github.parth2500.huginn.core.Encryption
import io.github.parth2500.huginn.core.InviteLink
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SocketTransport
import io.github.parth2500.huginn.core.Status
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.data.HuginnDatabase
import io.github.parth2500.huginn.data.RoomStore
import io.github.parth2500.huginn.push.cancel
import io.github.parth2500.huginn.push.cancelAll
import io.github.parth2500.huginn.push.notice
import io.github.parth2500.huginn.push.show
import io.github.parth2500.huginn.ui.Look
import io.github.parth2500.huginn.ui.TextSize
import io.github.parth2500.huginn.ui.ThemeChoice
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient

private const val CALL_WAIT_MS = 15_000L
private const val CANT_SAVE = "Couldn't save the file there. Try another place."
private const val RING_LIMIT_MS = 60_000L

/** A call a push announced; no [name] with previews off. Compared by identity, so an old ring's time limit can't end a newer one. */
class Ring(val callId: Long, val name: String?)

/** Holds what outlives a screen: who is signed in, the database, and the one sync engine. */
class HuginnApp : Application(), SingletonImageLoader.Factory {
    val auth = AuthClient(OkHttpClient())
    lateinit var store: RoomStore
        private set
    private lateinit var sessions: SessionStore
    private lateinit var keys: EncryptionKeys
    private var encryption: Encryption? = null
    private val scope = MainScope()
    private var engineScope: CoroutineScope? = null
    var foreground = false
        private set

    var session by mutableStateOf<Session?>(null)
        private set
    var engine by mutableStateOf<SyncEngine?>(null)
        private set

    /** Turns an active call into voice; there is one per signed-in engine. */
    var callController by mutableStateOf<CallController?>(null)
        private set

    private val _ringing = MutableStateFlow<Ring?>(null)

    /** A ringing call known only from its push, until the connection brings the call itself. */
    val ringing: StateFlow<Ring?> = _ringing
    private var answering: Job? = null

    /** The last call whose push had no name: the lock screen doesn't say who it is either, once the connection knows. */
    var namelessCall by mutableStateOf<Long?>(null)
        private set

    /** Ringing or on a call: the call screen is up, over the lock screen too. */
    val calling get() = _ringing.value != null || engine?.calls?.value != null

    /** A chat a notification asked for; the screens take it from here. */
    var requestedChat by mutableStateOf<Long?>(null)

    /** An invite link that was opened; it waits here through a sign-in. */
    var requestedInvite by mutableStateOf<InviteLink?>(null)

    /** False in a build without google-services.json. */
    val pushAvailable get() = FirebaseApp.getApps(this).isNotEmpty()

    fun registerDevice(token: String) {
        val current = session ?: return
        scope.launch { auth.registerDevice(current, token) }
    }

    /** Photos and drawn avatars; Coil keeps them on disk, so they show offline too. */
    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context).components { add(SvgDecoder.Factory()) }.build()

    override fun onCreate() {
        super.onCreate()
        sessions = SessionStore(this)
        keys = EncryptionKeys(File(filesDir, "encryption"), KeystoreSealer)
        Look.load(this)
        Drafts.load(this)
        store = RoomStore(Room.databaseBuilder(this, HuginnDatabase::class.java, "huginn.db").build())
        val saved = sessions.load()
        // Small queries, and they have to finish before a screen reads the cache.
        runBlocking {
            store.upgrade()
            // Older versions didn't note the server; without it the next sign-in would wipe everything.
            saved?.let { store.setOwner(it) }
        }
        saved?.let(::begin)
        // Disconnected in the background, so the server sends a push instead.
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                foreground = true
                // Its messages are on screen again, so their notification can go.
                engine?.view(true)?.let { cancel(this@HuginnApp, it) }
                engine?.start()
                callController?.foregroundChanged()
            }

            override fun onStop(owner: LifecycleOwner) {
                foreground = false
                engine?.view(false)
                callController?.foregroundChanged()
                // A call needs the connection for its signals; the controller stops it when the call is over.
                if (engine?.calls?.value == null) engine?.stop()
            }
        })
    }

    suspend fun signedIn(session: Session) {
        if (!store.belongsTo(session)) {
            store.wipe()
            keys.forget()
            Drafts.clear()
        }
        store.setOwner(session)
        sessions.save(session)
        begin(session)
    }

    fun signOut() = end(wipe = true)

    /** True while your data is being written to a file. */
    var exporting by mutableStateOf(false)
        private set

    /** Writes the export to a file the person just made. Here, so it goes on when they leave the page. */
    fun exportData(file: Uri) {
        val current = session ?: return
        if (exporting) return
        exporting = true
        scope.launch {
            val problem = withContext(Dispatchers.IO) {
                val why = try {
                    val out = contentResolver.openOutputStream(file, "wt")
                    if (out == null) CANT_SAVE else out.use { auth.exportData(current, it) }
                } catch (_: Exception) {
                    CANT_SAVE // The storage behind the file can fail in any way it likes.
                }
                // Part of a file must not pass for all of it.
                if (why != null) runCatching { DocumentsContract.deleteDocument(contentResolver, file) }
                why
            }
            exporting = false
            Toast.makeText(this@HuginnApp, problem ?: "Your data is saved.", Toast.LENGTH_LONG).show()
        }
    }

    /** The connection can say "signed out" before the server's answer to this comes. */
    private var deleting = false
    /** The answer got lost. If the session ends after that, nothing of the account may stay here either. */
    private var maybeDeleted = false

    /** Deletes the account for good, and everything of it on this phone. Returns why not, or null. */
    suspend fun deleteAccount(byPassword: Boolean, proof: String): String? {
        val current = session ?: return null
        // Not in the dialog's scope: that ends with the session.
        return scope.async {
            deleting = true
            val result = auth.deleteAccount(current, byPassword, proof)
            // Unless the connection said it first.
            if (result == DeleteResult.Deleted) end(wipe = true)
            deleting = false
            maybeDeleted = result == DeleteResult.Unanswered
            when (result) {
                is DeleteResult.Refused -> result.message
                DeleteResult.Unanswered -> if (engineScope == null) null else "The server didn't answer. Check your connection and try again."
                DeleteResult.Deleted -> null
            }
        }.await()
    }

    /** A push says a call is ringing, and this app isn't open. */
    fun ring(callId: Long, name: String?) {
        if (calling) return
        val ring = Ring(callId, name)
        if (name == null) namelessCall = callId
        // Before the notification: the call screen it opens may only show over the lock screen once this is set.
        _ringing.value = ring
        scope.launch {
            delay(RING_LIMIT_MS)
            if (_ringing.compareAndSet(ring, null)) answering?.cancel()
        }
        showRinging(this, callId, name)
        // The call screen names the caller, so with previews off it waits to be opened.
        if (name != null) openCallScreen(this)
    }

    /** The server ended this call before it was answered. An older call's end leaves a newer ring alone. */
    fun ringEnded(callId: Long) {
        val ring = _ringing.value ?: return
        if (ring.callId != callId) return
        _ringing.value = null
        answering?.cancel()
    }

    /** Answers call [callId], the one on screen, once the connection has brought it; never another that rings meanwhile. */
    fun answerRinging(callId: Long, refused: (String) -> Unit) {
        val engine = engine ?: return
        if (answering?.isActive == true) return
        answering = scope.launch {
            val call = awaitCall(engine, callId)
            val error = if (call == null) "Couldn't answer the call." else engine.acceptCall()
            error?.let(refused)
        }
    }

    private suspend fun awaitCall(engine: SyncEngine, callId: Long) =
        withTimeoutOrNull(CALL_WAIT_MS) { engine.calls.first { it?.call?.id == callId && it.incoming } }
            ?.takeIf { engine.calls.value?.call?.id == callId }

    /** Declines call [callId]: connects just long enough to say so. */
    fun declineRinging(callId: Long) {
        val engine = engine ?: return
        answering?.cancel()
        if (_ringing.value?.callId == callId) _ringing.value = null
        engine.start()
        // shortcut: the process may be reclaimed before this finishes; the call then times out as missed.
        scope.launch {
            // The server announces a ringing call to a phone as it connects.
            awaitCall(engine, callId)?.let { engine.declineCall() }
            if (!foreground && engine.calls.value == null) engine.stop()
        }
    }

    private fun begin(session: Session) {
        val running = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val transport = SocketTransport(session)
        val encryption = Encryption(HttpKeyServer(auth, session, keys), transport, store, session.userId, keys::open)
        this.encryption = encryption
        val engine = SyncEngine(store, transport, session.userId, running, encryption)
        engineScope = running
        this.session = session
        this.engine = engine
        callController = CallController(this, engine, running, { foreground }) { if (!foreground) engine.stop() }
        engine.view(foreground)
        if (foreground) engine.start()
        // A call keeps the connection in the background, so the server sends no push.
        running.launch { engine.notices.collect { show(this@HuginnApp, notice(it)) } }
        running.launch { engine.calls.filterNotNull().collect { _ringing.value = null } }
        if (pushAvailable) FirebaseMessaging.getInstance().token.addOnSuccessListener(::registerDevice)
        running.launch {
            engine.me.filterNotNull().collect { me ->
                val current = this@HuginnApp.session ?: return@collect
                val updated = current.copy(name = personName(me), username = me.username, avatarUrl = me.avatarUrl)
                if (updated != current) {
                    sessions.save(updated)
                    this@HuginnApp.session = updated
                }
            }
        }
        running.launch { engine.settings.filterNotNull().collect { Look.follow(this@HuginnApp, it) } }
        running.launch {
            engine.status.first { it == Status.SIGNED_OUT }
            // Signed out elsewhere: keep the cache for when the same person signs back in.
            end(wipe = deleting || maybeDeleted)
        }
    }

    private fun end(wipe: Boolean) {
        val old = session ?: return
        val running = engineScope ?: return
        if (deleting) Toast.makeText(this, "Your account is deleted.", Toast.LENGTH_LONG).show()
        maybeDeleted = false
        engine?.stop()
        engine = null
        callController = null
        engineScope = null
        // Stops pushes even if the server can't be told now.
        if (pushAvailable) FirebaseMessaging.getInstance().deleteToken()
        requestedChat = null
        requestedInvite = null
        _ringing.value = null
        answering?.cancel()
        cancelAll(this)
        scope.launch {
            // Nothing still in flight may write after the wipe.
            running.coroutineContext.job.cancelAndJoin()
            encryption?.close()
            encryption = null
            if (wipe) {
                store.wipe()
                keys.forget()
                Drafts.clear()
                // The look was this account's; the next person starts from the defaults.
                Look.set(this@HuginnApp, ThemeChoice.SYSTEM, TextSize.DEFAULT)
            }
            sessions.clear()
            session = null
            if (wipe) auth.signOut(old)
        }
    }
}
