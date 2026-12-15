package io.github.parth2500.huginn.core

import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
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

class AuthClient(private val http: OkHttpClient) {
    suspend fun signIn(server: HttpUrl, email: String, password: String): SignInResult =
        withContext(Dispatchers.IO) {
            val credentials = buildJsonObject {
                put("email", email.trim())
                put("password", password)
            }
            val request = Request.Builder()
                .url(server.resolve("api/auth/login")!!)
                .post(credentials.toString().toRequestBody("application/json".toMediaType()))
                .build()
            try {
                http.newCall(request).execute().use { response ->
                    val body = response.body.string()
                    if (!response.isSuccessful) {
                        return@use SignInResult.Refused(serverMessage(body) ?: "The server had a problem (${response.code}). Try again.")
                    }
                    val cookie = response.headers("Set-Cookie")
                        .map { it.substringBefore(';') }
                        .find { it.substringBefore('=').endsWith("huginn_session") }
                    val user = runCatching { HuginnJson.decodeFromString<User>(body) }.getOrNull()
                    if (cookie == null || user == null) {
                        SignInResult.Refused("That doesn't look like a Huginn server.")
                    } else {
                        SignInResult.Ok(Session(server.toString(), cookie, user.id, personName(user), user.username, user.avatarUrl))
                    }
                }
            } catch (_: IOException) {
                SignInResult.Unreachable
            }
        }

    /** Puts [jpeg] (under 512 KB, the server's limit) on a group. */
    suspend fun uploadGroupPhoto(session: Session, chatId: Long, jpeg: ByteArray): Boolean = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/chats/$chatId/photo") ?: return@withContext false
        val body = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("avatar", "photo.jpg", jpeg.toRequestBody("image/jpeg".toMediaType()))
            .build()
        val request = Request.Builder().url(url).header("Cookie", session.cookie).post(body).build()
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

    /** Your email and whether Heimdall is linked. Null when it couldn't be loaded. */
    suspend fun account(session: Session): AccountInfo? = withContext(Dispatchers.IO) {
        val me = getObject(session, "api/auth/session") ?: return@withContext null
        val methods = getObject(session, "api/auth/methods") ?: return@withContext null
        val heimdall = methods["heimdall"]?.jsonObject
        AccountInfo(
            me["email"]?.jsonPrimitive?.contentOrNull,
            heimdall?.get("linked")?.jsonPrimitive?.booleanOrNull == true,
            heimdall?.get("available")?.jsonPrimitive?.booleanOrNull == true,
        )
    }

    /** Saves your display name and bio. Returns why not, or null. */
    suspend fun updateProfile(session: Session, displayName: String, bio: String): String? = withContext(Dispatchers.IO) {
        val url = session.server.toHttpUrlOrNull()?.resolve("api/users/me") ?: return@withContext "Couldn't reach the server."
        val body = buildJsonObject {
            put("displayName", displayName.trim())
            put("bio", bio.trim())
        }.toString().toRequestBody("application/json".toMediaType())
        try {
            http.newCall(Request.Builder().url(url).header("Cookie", session.cookie).patch(body).build()).execute().use {
                if (it.isSuccessful) null else "Couldn't save your profile."
            }
        } catch (_: IOException) {
            "No connection. Try again when you're back."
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
            http.newCall(request).execute().use { response ->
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

    /** Nest's `message`: one string, or a list from validation. */
    private fun serverMessage(body: String): String? {
        val message = runCatching { (HuginnJson.parseToJsonElement(body) as JsonObject)["message"] }.getOrNull()
        val first = if (message is JsonArray) message.firstOrNull() else message
        return (first as? JsonPrimitive)?.takeIf { it.isString }?.content
    }
}
