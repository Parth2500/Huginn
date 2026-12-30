package io.github.parth2500.huginn.core

import java.io.IOException
import java.io.OutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/** The server's address from what was typed: HTTPS only, any path dropped. */
fun serverUrl(input: String): HttpUrl? {
    val typed = input.trim()
    val url = (if ("://" in typed) typed else "https://$typed").toHttpUrlOrNull() ?: return null
    if (!url.isHttps) return null
    return url.newBuilder().encodedPath("/").query(null).fragment(null).build()
}

@Serializable
data class Session(val server: String, val cookie: String, val userId: Long, val name: String, val username: String = "", val avatarUrl: String? = null)

sealed interface SignInResult {
    data class Ok(val session: Session) : SignInResult
    data class Refused(val message: String) : SignInResult
    data object Unreachable : SignInResult
}

sealed interface DeleteResult {
    data object Deleted : DeleteResult
    data class Refused(val message: String) : DeleteResult
    /** No answer came back, so it may have happened or not. */
    data object Unanswered : DeleteResult
}

/** Someone Heimdall knows and this server doesn't yet: [ticket] lets them choose a username, for half an hour. */
sealed interface HeimdallResult {
    data class Done(val result: SignInResult) : HeimdallResult
    data class NewPerson(val server: HttpUrl, val ticket: String, val email: String?) : HeimdallResult
}

@Serializable
data class UsernameCheck(val available: Boolean, val reason: String? = null)

/** The web's rules for a new password; the server doesn't check them. */
fun passwordRules(password: String): List<Pair<String, Boolean>> = listOf(
    "8 to 20 characters" to (password.length in 8..20),
    "Upper and lower case letters" to (password.any { it in 'A'..'Z' } && password.any { it in 'a'..'z' }),
    "A number" to password.any { it in '0'..'9' },
    "A symbol: # ? ! @ $ % ^ & * -" to password.any { it in "#?!@$%^&*-" },
)

/** PKCE (RFC 7636): a secret kept by the app, and the hash of it that may pass through the browser. */
fun newVerifier(): String = base64Url(ByteArray(32).also(SecureRandom()::nextBytes))
fun challengeOf(verifier: String): String = base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
private fun base64Url(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

private const val OFFLINE = "No connection. Try again when you're back."

class AuthClient(private val http: OkHttpClient) {
    /** For work the server may take a while over. */
    private val patient = http.newBuilder().readTimeout(60, TimeUnit.SECONDS).build()

    private class Answer(val code: Int, val body: String, private val cookies: List<String>) {
        val ok get() = code in 200..299

        /** `name=value` of the cookie whose name ends in [name] (it has a prefix over HTTPS). */
        fun cookie(name: String) = cookies.map { it.substringBefore(';') }.find { it.substringBefore('=').endsWith(name) }
    }

    /** Null when the server can't be reached. */
    private suspend fun ask(url: HttpUrl?, cookie: String? = null, client: OkHttpClient = http, build: Request.Builder.() -> Unit = {}): Answer? = withContext(Dispatchers.IO) {
        if (url == null) return@withContext null
        val request = Request.Builder().url(url).apply { cookie?.let { header("Cookie", it) } }.apply(build).build()
        try {
            client.newCall(request).execute().use { Answer(it.code, it.body.string(), it.headers("Set-Cookie")) }
        } catch (_: IOException) {
            null
        }
    }

    private fun json(build: JsonObjectBuilder.() -> Unit) =
        buildJsonObject(build).toString().toRequestBody("application/json".toMediaType())

    private fun refusal(answer: Answer) = serverMessage(answer.body) ?: "The server had a problem (${answer.code}). Try again."

    /** Reads an answer that starts a session. */
    private fun signedIn(server: HttpUrl, answer: Answer?, profile: (JsonObject) -> JsonElement? = { it }): SignInResult {
        if (answer == null) return SignInResult.Unreachable
        if (!answer.ok) return SignInResult.Refused(refusal(answer))
        val cookie = answer.cookie("huginn_session")
        val user = runCatching {
            HuginnJson.decodeFromJsonElement(User.serializer(), profile(HuginnJson.parseToJsonElement(answer.body).jsonObject)!!)
        }.getOrNull()
        if (cookie == null || user == null) return SignInResult.Refused("That doesn't look like a Huginn server.")
        return SignInResult.Ok(Session(server.toString(), cookie, user.id, personName(user), user.username, user.avatarUrl))
    }

    suspend fun signIn(server: HttpUrl, email: String, password: String): SignInResult =
        signedIn(server, ask(server.resolve("api/auth/login")) {
            post(json { put("email", email.trim()); put("password", password) })
        })

    /** Creates an account; signing in is a separate step. Returns why not, or null. */
    suspend fun register(server: HttpUrl, email: String, username: String, password: String): String? {
        val answer = ask(server.resolve("api/auth/register")) {
            post(json { put("email", email.trim()); put("username", username.trim()); put("password", password) })
        } ?: return "Can't reach that server. Check your connection and try again."
        if (answer.ok) return null
        val why = refusal(answer)
        return if (why == "Email is already in use!") "That email already has an account. Log in instead." else why
    }

    /** Whether [username] can be taken, and why not. Null when the check itself failed: the server decides later. */
    suspend fun usernameCheck(server: HttpUrl, username: String): UsernameCheck? {
        val url = server.resolve("api/users/username-available")?.newBuilder()?.addQueryParameter("u", username.trim())?.build()
        val answer = ask(url)?.takeIf { it.ok } ?: return null
        return runCatching { HuginnJson.decodeFromString(UsernameCheck.serializer(), answer.body) }.getOrNull()
    }

    /** Whether the server can sign this app in through Heimdall. Null when it can't be reached. */
    suspend fun offersHeimdall(server: HttpUrl): Boolean? {
        val answer = ask(server.resolve("api/auth/providers")) ?: return null
        return runCatching { HuginnJson.parseToJsonElement(answer.body).jsonObject["heimdallApp"]?.jsonPrimitive?.booleanOrNull }.getOrNull() == true
    }

    /** Trades the code the browser came back with. A stranger to this server gets a [HeimdallResult.NewPerson] to finish. */
    suspend fun finishHeimdall(server: HttpUrl, code: String, verifier: String): HeimdallResult {
        val answer = ask(server.resolve("api/auth/heimdall/app")) { post(json { put("code", code); put("verifier", verifier) }) }
        val signup = answer?.takeIf { it.ok }?.let { runCatching { HuginnJson.parseToJsonElement(it.body).jsonObject["signup"]?.jsonObject }.getOrNull() }
        val ticket = answer?.cookie("huginn_signup")
        if (signup != null && ticket != null) return HeimdallResult.NewPerson(server, ticket, signup["email"]?.jsonPrimitive?.contentOrNull)
        return HeimdallResult.Done(signedIn(server, answer) { it["profile"] })
    }

    /** The first Heimdall sign-in: creates the account and signs it in. */
    suspend fun completeSignup(person: HeimdallResult.NewPerson, username: String, displayName: String): SignInResult =
        signedIn(person.server, ask(person.server.resolve("api/auth/signup"), person.ticket) {
            post(json { put("username", username.trim()); if (displayName.isNotBlank()) put("displayName", displayName.trim()) })
        })

    /** Adds the Heimdall account that just signed in to this one: `linked`, `already-linked` or `taken`; or why it failed. */
    suspend fun linkHeimdall(session: Session, code: String, verifier: String): Result<String> {
        val answer = ask(url(session, "api/auth/heimdall/app"), session.cookie) {
            post(json { put("code", code); put("verifier", verifier); put("link", true) })
        } ?: return Result.failure(Exception(OFFLINE))
        if (!answer.ok) return Result.failure(Exception(refusal(answer)))
        return runCatching { HuginnJson.parseToJsonElement(answer.body).jsonObject.getValue("linked").jsonPrimitive.content }
    }

    /** Returns why not, or null. */
    suspend fun unlinkHeimdall(session: Session): String? = change(session, "api/auth/heimdall/link") { delete() }

    private fun url(session: Session, path: String) = session.server.toHttpUrlOrNull()?.resolve(path)

    /** One change to your account. Returns why not, or null. */
    private suspend fun change(session: Session, path: String, build: Request.Builder.() -> Unit): String? {
        val answer = ask(url(session, path), session.cookie, build = build) ?: return OFFLINE
        return if (answer.ok) null else refusal(answer)
    }

    /** Your profile photo: a square [jpeg] under 512 KB, or null to remove it. Returns why not, or null. */
    suspend fun setPhoto(session: Session, jpeg: ByteArray?): String? = change(session, "api/users/me/avatar") {
        if (jpeg == null) delete() else post(photoBody(jpeg))
    }

    private fun photoBody(jpeg: ByteArray) = MultipartBody.Builder().setType(MultipartBody.FORM)
        .addFormDataPart("avatar", "photo.jpg", jpeg.toRequestBody("image/jpeg".toMediaType()))
        .build()

    /** Puts [jpeg] (under 512 KB, the server's limit) on a group. */
    suspend fun uploadGroupPhoto(session: Session, chatId: Long, jpeg: ByteArray): Boolean = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/chats/$chatId/photo") ?: return@withContext false
        val request = Request.Builder().url(url).header("Cookie", session.cookie).post(photoBody(jpeg)).build()
        try {
            http.newCall(request).execute().use { it.isSuccessful }
        } catch (_: IOException) {
            false
        }
    }

    suspend fun removeGroupPhoto(session: Session, chatId: Long): Boolean = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/chats/$chatId/photo") ?: return@withContext false
        try {
            http.newCall(Request.Builder().url(url).header("Cookie", session.cookie).delete().build()).execute().use { it.isSuccessful }
        } catch (_: IOException) {
            false
        }
    }

    private fun getObject(session: Session, path: String): JsonObject? {
        val url = session.server.toHttpUrlOrNull()?.resolve(path) ?: return null
        return try {
            http.newCall(Request.Builder().url(url).header("Cookie", session.cookie).build()).execute().use { response ->
                if (!response.isSuccessful) return@use null
                runCatching { HuginnJson.parseToJsonElement(response.body.string()).jsonObject }.getOrNull()
            }
        } catch (_: IOException) {
            null
        }
    }

    /** How you sign in. Null when it couldn't be loaded. */
    suspend fun account(session: Session): AccountInfo? = withContext(Dispatchers.IO) {
        val me = getObject(session, "api/auth/session") ?: return@withContext null
        val methods = getObject(session, "api/auth/methods") ?: return@withContext null
        val heimdall = methods["heimdall"]?.jsonObject
        AccountInfo(
            me["email"]?.jsonPrimitive?.contentOrNull,
            methods["password"]?.jsonPrimitive?.booleanOrNull == true,
            heimdall?.get("linked")?.jsonPrimitive?.booleanOrNull == true,
            session.server.toHttpUrlOrNull()?.let { offersHeimdall(it) } == true,
        )
    }

    /** Saves [changes] to your `username`, `displayName` or `bio`. Returns why not, or null. */
    suspend fun updateProfile(session: Session, changes: Map<String, String>): String? =
        change(session, "api/users/me") { patch(json { changes.forEach { (key, value) -> put(key, value.trim()) } }) }

    /** Writes everything Huginn has about you to [out], as one JSON file. Returns why not, or null; then [out] is not whole. */
    suspend fun exportData(session: Session, out: OutputStream): String? = withContext(Dispatchers.IO) {
        val url = url(session, "api/account/export") ?: return@withContext OFFLINE
        try {
            patient.newCall(Request.Builder().url(url).header("Cookie", session.cookie).build()).execute().use {
                when {
                    // A file cut short ends in an IOException, never as a shorter file.
                    it.isSuccessful -> { it.body.byteStream().copyTo(out); null }
                    it.code == 429 -> "Your export is already being made. Wait for it to finish."
                    else -> "Couldn't export your data. Try again."
                }
            }
        } catch (_: IOException) {
            "Couldn't export your data. Check your connection and try again."
        }
    }

    /** Deletes your account for good. [proof] is your password, or without one ([byPassword] false) your username. */
    suspend fun deleteAccount(session: Session, byPassword: Boolean, proof: String): DeleteResult {
        val answer = ask(url(session, "api/account/delete"), session.cookie, patient) {
            post(json { if (byPassword) put("password", proof) else put("username", proof.trim()) })
        } ?: return DeleteResult.Unanswered
        return when {
            answer.ok -> DeleteResult.Deleted
            answer.code in 400..499 -> DeleteResult.Refused(refusal(answer))
            else -> DeleteResult.Refused("Your account couldn't be deleted. Try again.")
        }
    }

    /** Your signed-in devices, most recent first. Null when they couldn't be loaded. */
    suspend fun devices(session: Session): List<Device>? = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/auth/sessions") ?: return@withContext null
        try {
            http.newCall(Request.Builder().url(url).header("Cookie", session.cookie).build()).execute().use { response ->
                if (!response.isSuccessful) return@use null
                runCatching { HuginnJson.decodeFromString(ListSerializer(Device.serializer()), response.body.string()) }.getOrNull()
            }
        } catch (_: IOException) {
            null
        }
    }

    /** Signs out one device, or with a null [id] every other one. */
    suspend fun signOutDevice(session: Session, id: String?): Boolean = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/auth/sessions/${id ?: "others"}") ?: return@withContext false
        try {
            http.newCall(Request.Builder().url(url).header("Cookie", session.cookie).delete().build()).execute().use { it.isSuccessful }
        } catch (_: IOException) {
            false
        }
    }

    /** A group's working links and the people asking to join; for its admins. */
    suspend fun invites(session: Session, chatId: Long): Result<GroupInvites> = read(session, "api/chats/$chatId/invites")

    /** [expiresIn] is `1d`, `7d`, `30d`, or null for no end date. */
    suspend fun createInvite(session: Session, chatId: Long, expiresIn: String?, needsApproval: Boolean): Result<GroupInvite> =
        read(session, "api/chats/$chatId/invites") { post(json { put("expiresIn", expiresIn); put("needsApproval", needsApproval) }) }

    /** Returns why not, or null. */
    suspend fun revokeInvite(session: Session, chatId: Long, inviteId: Long): String? =
        change(session, "api/chats/$chatId/invites/$inviteId") { delete() }

    /** Lets in someone who asked to join, or turns them down. Returns why not, or null. */
    suspend fun answerJoinRequest(session: Session, chatId: Long, userId: Long, letIn: Boolean): String? =
        change(session, "api/chats/$chatId/join-requests/$userId") { if (letIn) post("".toRequestBody()) else delete() }

    /** What an invite link leads to. */
    suspend fun invitePreview(session: Session, code: String): Result<InvitePreview> = read(session, "api/invites/$code")

    /** Joins, or asks to when an admin has to approve. */
    suspend fun joinByInvite(session: Session, code: String): Result<InvitePreview> =
        read(session, "api/invites/$code/join") { post("".toRequestBody()) }

    /** One answer read as [T], or a failure whose message can be shown: [Refused] when asking again won't help. */
    private suspend inline fun <reified T> read(session: Session, path: String, noinline build: Request.Builder.() -> Unit = {}): Result<T> {
        val answer = ask(url(session, path), session.cookie, build = build) ?: return Result.failure(Exception(OFFLINE))
        if (!answer.ok) return Result.failure(if (answer.code < 500) Refused(refusal(answer)) else Exception(refusal(answer)))
        return runCatching { HuginnJson.decodeFromString<T>(answer.body) }
            .recoverCatching { throw Exception("The server's answer couldn't be read. Try again.") }
    }

    /** Null when it couldn't be loaded. */
    suspend fun profile(session: Session, userId: Long): Profile? = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/users/$userId/profile") ?: return@withContext null
        try {
            http.newCall(Request.Builder().url(url).header("Cookie", session.cookie).build()).execute().use { response ->
                if (!response.isSuccessful) return@use null
                runCatching { HuginnJson.decodeFromString<Profile>(response.body.string()) }.getOrNull()
            }
        } catch (_: IOException) {
            null
        }
    }

    /**
     * People matching [query]: contacts first, then new people, with photos as their privacy allows.
     * Null when the search couldn't be made.
     */
    suspend fun searchUsers(session: Session, query: String): List<User>? = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/search")
            ?.newBuilder()?.addQueryParameter("q", query)?.addQueryParameter("limit", "10")?.build() ?: return@withContext null
        val request = Request.Builder().url(url).header("Cookie", session.cookie).build()
        try {
            var response = http.newCall(request).execute()
            // Searched too fast: wait as long as the server asks, then try again.
            var tries = 1
            while (response.code == 429 && tries++ < 4) {
                val wait = response.header("Retry-After")?.toLongOrNull() ?: 1
                response.close()
                delay(wait * 1_000)
                response = http.newCall(request).execute()
            }
            response.use {
                if (!response.isSuccessful) return@use null
                runCatching {
                    val body = HuginnJson.parseToJsonElement(response.body.string()).jsonObject
                    listOf("contacts", "people").flatMap { HuginnJson.decodeFromJsonElement(ListSerializer(User.serializer()), body.getValue(it)) }
                }.getOrNull()
            }
        } catch (_: IOException) {
            null
        }
    }

    /** Ends the session on the server. Offline, it just expires there later. */
    suspend fun signOut(session: Session): Unit = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/auth/logout") ?: return@withContext
        val request = Request.Builder().url(url).header("Cookie", session.cookie).post("".toRequestBody()).build()
        try {
            http.newCall(request).execute().close()
        } catch (_: IOException) {
        }
    }

    /** Tells the server where to push for this session. Failing is fine: the next start retries. */
    suspend fun registerDevice(session: Session, token: String): Unit = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/notifications/device") ?: return@withContext
        val body = buildJsonObject { put("token", token) }.toString().toRequestBody("application/json".toMediaType())
        val request = Request.Builder().url(url).header("Cookie", session.cookie).put(body).build()
        try {
            http.newCall(request).execute().close()
        } catch (_: IOException) {
        }
    }

    /** This install's place among the devices of encrypted chats. This and the next two throw when they fail. */
    suspend fun registerEncryption(session: Session, secret: ByteArray): RegisteredDevice =
        encryption(session, "device") { put(json { put("secret", base64Url(secret)) }) }

    suspend fun uploadKeyPackages(session: Session, packages: List<ByteArray>) {
        val list = JsonArray(packages.map { JsonPrimitive(Base64.getEncoder().encodeToString(it)) })
        encryption<JsonElement>(session, "key-packages") { post(json { put("packages", list) }) }
    }

    /** One key package of each device of someone. */
    suspend fun claimKeyPackages(session: Session, userIds: List<Long>): List<ClaimedDevice> =
        encryption<JsonObject>(session, "key-packages/claim") { post(json { put("userIds", JsonArray(userIds.map(::JsonPrimitive))) }) }
            .getValue("devices").jsonArray.map { HuginnJson.decodeFromJsonElement(ClaimedDevice.serializer(), it) }

    private suspend inline fun <reified T> encryption(session: Session, path: String, noinline build: Request.Builder.() -> Unit): T {
        val answer = ask(url(session, "api/encryption/$path"), session.cookie, build = build) ?: throw IOException(OFFLINE)
        if (!answer.ok) throw Refused(refusal(answer))
        return HuginnJson.decodeFromString(answer.body)
    }

    /** Nest's `message`: one string, or a list from validation. */
    private fun serverMessage(body: String): String? {
        val message = runCatching { (HuginnJson.parseToJsonElement(body) as JsonObject)["message"] }.getOrNull()
        val first = if (message is JsonArray) message.firstOrNull() else message
        return (first as? JsonPrimitive)?.takeIf { it.isString }?.content
    }
}
