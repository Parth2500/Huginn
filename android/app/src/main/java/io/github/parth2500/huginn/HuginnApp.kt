package io.github.parth2500.huginn

import android.app.Application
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
import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.Session
import io.github.parth2500.huginn.core.SocketTransport
import io.github.parth2500.huginn.core.Status
import io.github.parth2500.huginn.core.SyncEngine
import io.github.parth2500.huginn.core.personName
import io.github.parth2500.huginn.data.HuginnDatabase
import io.github.parth2500.huginn.data.RoomStore
import io.github.parth2500.huginn.push.cancelAll
import io.github.parth2500.huginn.ui.Look
import io.github.parth2500.huginn.ui.TextSize
import io.github.parth2500.huginn.ui.ThemeChoice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient

private const val DECLINE_WAIT_MS = 15_000L

/** Holds what outlives a screen: who is signed in, the database, and the one sync engine. */
class HuginnApp : Application(), SingletonImageLoader.Factory {
    val auth = AuthClient(OkHttpClient())
    lateinit var store: RoomStore
        private set
    private lateinit var sessions: SessionStore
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

    /** A chat a notification asked for; the screens take it from here. */
    var requestedChat by mutableStateOf<Long?>(null)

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
        Look.load(this)
        Drafts.load(this)
        store = RoomStore(Room.databaseBuilder(this, HuginnDatabase::class.java, "huginn.db").build())
        // One small query, and it has to finish before a screen reads the cache.
        runBlocking { store.upgrade() }
        sessions.load()?.let(::begin)
        // Disconnected in the background, so the server sends a push instead.
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                foreground = true
                engine?.start()
            }

            override fun onStop(owner: LifecycleOwner) {
                foreground = false
                // A call needs the connection for its signals; the controller stops it when the call is over.
                if (engine?.calls?.value == null) engine?.stop()
            }
        })
    }

    suspend fun signedIn(session: Session) {
        if (store.userId() != session.userId) {
            store.wipe()
            Drafts.clear()
        }
        store.setUserId(session.userId)
        sessions.save(session)
        begin(session)
    }

    fun signOut() = end(wipe = true)

    /** Declines the call that is ringing, from its notification: connects just long enough to say so. */
    fun declineRinging() {
        val engine = engine ?: return
        engine.start()
        // shortcut: the process may be reclaimed before this finishes; the call then times out as missed.
        scope.launch {
            // The server announces a ringing call to a phone as it connects.
            withTimeoutOrNull(DECLINE_WAIT_MS) { engine.calls.filterNotNull().first() }?.let { engine.declineCall() }
            if (!foreground && engine.calls.value == null) engine.stop()
        }
    }

    private fun begin(session: Session) {
        val running = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val engine = SyncEngine(store, SocketTransport(session), session.userId, running)
        engineScope = running
        this.session = session
        this.engine = engine
        callController = CallController(this, engine, running, { foreground }) { if (!foreground) engine.stop() }
        if (foreground) engine.start()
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
            end(wipe = false)
        }
    }

    private fun end(wipe: Boolean) {
        val old = session ?: return
        val running = engineScope ?: return
        engine?.stop()
        engine = null
        callController = null
        engineScope = null
        // Stops pushes even if the server can't be told now.
        if (pushAvailable) FirebaseMessaging.getInstance().deleteToken()
        requestedChat = null
        cancelAll(this)
        scope.launch {
            // Nothing still in flight may write after the wipe.
            running.coroutineContext.job.cancelAndJoin()
            if (wipe) {
                store.wipe()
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
