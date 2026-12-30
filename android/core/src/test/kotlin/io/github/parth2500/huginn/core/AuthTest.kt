package io.github.parth2500.huginn.core

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AuthTest {
    private val server = MockWebServer().apply { start() }
    private val auth = AuthClient(OkHttpClient())

    @After fun close() = server.shutdown()

    private fun signIn() = runBlocking { auth.signIn(server.url("/"), "a@b.test", "pw") }

    @Test fun refusesPlainHttp() {
        assertNull(serverUrl("http://x.test"))
        assertNull(serverUrl("  "))
        assertEquals("https://x.test/", serverUrl("x.test/public/login").toString())
        assertEquals("https://x.test:8443/", serverUrl(" HTTPS://x.test:8443/a?b=1 ").toString())
    }

    @Test fun keepsTheCookieFromLogin() {
        server.enqueue(
            MockResponse()
                .addHeader("Set-Cookie", "other=1; Path=/")
                .addHeader("Set-Cookie", "__Host-huginn_session=abc; Path=/; Secure; HttpOnly")
                .setBody("""{"Id":1,"username":"asha","displayName":"Asha","email":"a@b.test"}"""),
        )
        val session = (signIn() as SignInResult.Ok).session
        assertEquals("__Host-huginn_session=abc", session.cookie)
        assertEquals(1L, session.userId)
        assertEquals("Asha", session.name)
        val sent = server.takeRequest()
        assertEquals("/api/auth/login", sent.path)
        assertNull(sent.getHeader("Origin"))
    }

    @Test fun showsTheServersWordsWhenRefused() {
        server.enqueue(MockResponse().setResponseCode(401).setBody("""{"message":"Wrong email or password."}"""))
        assertEquals(SignInResult.Refused("Wrong email or password."), signIn())
        server.enqueue(MockResponse().setResponseCode(400).setBody("""{"message":["email must be an email"]}"""))
        assertEquals(SignInResult.Refused("email must be an email"), signIn())
    }

    private fun session() = Session(server.url("/").toString(), "huginn_session=abc", 1, "Asha")

    @Test fun exportsToTheFileOrSaysWhyNot() {
        val file = java.io.ByteArrayOutputStream()
        fun export() = runBlocking { auth.exportData(session(), file) }
        server.enqueue(MockResponse().setChunkedBody("{\"profile\":{}}", 4))
        assertNull(export())
        assertEquals("{\"profile\":{}}", file.toString())
        val sent = server.takeRequest()
        assertEquals("GET /api/account/export HTTP/1.1", sent.requestLine)
        assertEquals("huginn_session=abc", sent.getHeader("Cookie"))
        server.enqueue(MockResponse().setResponseCode(429).setBody("{}"))
        assertEquals("Your export is already being made. Wait for it to finish.", export())
        // The connection breaks part way: never taken for the whole file.
        server.enqueue(MockResponse().setChunkedBody("x".repeat(100_000), 1000).setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY))
        assertEquals("Couldn't export your data. Check your connection and try again.", export())
    }

    @Test fun deletesTheAccountWithThePasswordOrTheUsername() {
        fun delete(byPassword: Boolean, proof: String) = runBlocking { auth.deleteAccount(session(), byPassword, proof) }
        server.enqueue(MockResponse().setResponseCode(403).setBody("""{"message":"That password isn't right."}"""))
        assertEquals(DeleteResult.Refused("That password isn't right."), delete(true, " pw "))
        val sent = server.takeRequest()
        assertEquals("POST /api/account/delete HTTP/1.1", sent.requestLine)
        assertEquals("""{"password":" pw "}""", sent.body.readUtf8())
        server.enqueue(MockResponse().setBody("""{"deleted":true}"""))
        assertEquals(DeleteResult.Deleted, delete(false, " asha "))
        assertEquals("""{"username":"asha"}""", server.takeRequest().body.readUtf8())
        server.enqueue(MockResponse().setResponseCode(500).setBody("""{"message":"Internal server error"}"""))
        assertEquals(DeleteResult.Refused("Your account couldn't be deleted. Try again."), delete(true, "pw"))
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
        assertEquals(DeleteResult.Unanswered, delete(true, "pw"))
    }

    @Test fun createsAnAccountOrSaysWhyNot() {
        fun register() = runBlocking { auth.register(server.url("/"), " a@b.test ", " asha ", "Passw0rd!") }
        server.enqueue(MockResponse().setResponseCode(201).setBody("{}"))
        assertNull(register())
        val sent = server.takeRequest()
        assertEquals("POST /api/auth/register HTTP/1.1", sent.requestLine)
        assertEquals("""{"email":"a@b.test","username":"asha","password":"Passw0rd!"}""", sent.body.readUtf8())
        server.enqueue(MockResponse().setResponseCode(409).setBody("""{"message":"Email is already in use!"}"""))
        assertEquals("That email already has an account. Log in instead.", register())
        server.enqueue(MockResponse().setResponseCode(409).setBody("""{"message":"That username is taken."}"""))
        assertEquals("That username is taken.", register())
    }

    @Test fun checksUsernamesAndLeavesItToTheServerWhenItCannot() {
        fun check() = runBlocking { auth.usernameCheck(server.url("/"), " as ha ") }
        server.enqueue(MockResponse().setBody("""{"available":false,"reason":"That username is taken."}"""))
        assertEquals(UsernameCheck(false, "That username is taken."), check())
        assertEquals("/api/users/username-available?u=as%20ha", server.takeRequest().path)
        server.enqueue(MockResponse().setResponseCode(500))
        assertNull(check())
    }

    @Test fun passwordRulesAreTheWebs() {
        fun ok(password: String) = passwordRules(password).all { it.second }
        assertEquals(true, ok("Passw0rd!"))
        listOf("Pass0r!", "passw0rd!", "PASSW0RD!", "Password!", "Passw0rds", "Passw0rd_", "Pässw0rdé", "Passw0rd!" + "x".repeat(12))
            .forEach { assertEquals(it, false, ok(it)) }
    }

    @Test fun savesOnlyWhatChangedOnTheProfile() {
        server.enqueue(MockResponse().setBody("{}"))
        assertNull(runBlocking { auth.updateProfile(session(), mapOf("username" to " asha.k ")) })
        val sent = server.takeRequest()
        assertEquals("PATCH /api/users/me HTTP/1.1", sent.requestLine)
        assertEquals("""{"username":"asha.k"}""", sent.body.readUtf8())
        server.enqueue(MockResponse().setResponseCode(409).setBody("""{"message":"That username is taken."}"""))
        assertEquals("That username is taken.", runBlocking { auth.updateProfile(session(), mapOf("username" to "sam")) })
    }

    @Test fun setsAndRemovesYourPhoto() {
        repeat(2) { server.enqueue(MockResponse().setBody("{}")) }
        runBlocking { assertNull(auth.setPhoto(session(), byteArrayOf(1))); assertNull(auth.setPhoto(session(), null)) }
        val sent = server.takeRequest()
        assertEquals("POST /api/users/me/avatar HTTP/1.1", sent.requestLine)
        assertEquals(true, sent.body.readUtf8().contains("name=\"avatar\""))
        assertEquals("DELETE /api/users/me/avatar HTTP/1.1", server.takeRequest().requestLine)
    }

    @Test fun pkceMatchesTheRfcExample() {
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", challengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"))
        assertEquals(43, newVerifier().length)
    }

    @Test fun finishesAHeimdallSignIn() {
        val url = server.url("/")
        fun finish() = runBlocking { auth.finishHeimdall(url, "code", "secret") }
        server.enqueue(MockResponse().addHeader("Set-Cookie", "huginn_session=new; Path=/").setBody("""{"profile":{"Id":4,"username":"ana"}}"""))
        assertEquals(HeimdallResult.Done(SignInResult.Ok(Session(url.toString(), "huginn_session=new", 4, "ana", "ana"))), finish())
        assertEquals("""{"code":"code","verifier":"secret"}""", server.takeRequest().body.readUtf8())

        server.enqueue(MockResponse().addHeader("Set-Cookie", "huginn_signup=t; Path=/").setBody("""{"signup":{"email":null}}"""))
        val person = finish() as HeimdallResult.NewPerson
        assertEquals("huginn_signup=t", person.ticket)
        server.takeRequest()
        server.enqueue(MockResponse().setResponseCode(201).addHeader("Set-Cookie", "huginn_session=s; Path=/").setBody("""{"Id":5,"username":"bo"}"""))
        assertEquals(5L, (runBlocking { auth.completeSignup(person, "bo", " ") } as SignInResult.Ok).session.userId)
        val sent = server.takeRequest()
        assertEquals("huginn_signup=t", sent.getHeader("Cookie"))
        assertEquals("""{"username":"bo"}""", sent.body.readUtf8())

        server.enqueue(MockResponse().setResponseCode(400).setBody("""{"message":"Too late."}"""))
        assertEquals(HeimdallResult.Done(SignInResult.Refused("Too late.")), finish())
    }

    @Test fun linksHeimdallToThisAccount() {
        server.enqueue(MockResponse().setBody("""{"linked":"taken"}"""))
        assertEquals("taken", runBlocking { auth.linkHeimdall(session(), "code", "secret") }.getOrNull())
        val sent = server.takeRequest()
        assertEquals("huginn_session=abc", sent.getHeader("Cookie"))
        assertEquals("""{"code":"code","verifier":"secret","link":true}""", sent.body.readUtf8())
        // A server from before this: no key in its answer.
        server.enqueue(MockResponse().setBody("""{"password":true,"heimdall":true}"""))
        assertEquals(false, runBlocking { auth.offersHeimdall(server.url("/")) })
    }

    @Test fun registersTheDeviceWithTheSession() {
        server.enqueue(MockResponse().setResponseCode(204))
        val session = Session(server.url("/").toString(), "huginn_session=abc", 1, "Asha")
        runBlocking { auth.registerDevice(session, "token-123") }
        val sent = server.takeRequest()
        assertEquals("PUT /api/notifications/device HTTP/1.1", sent.requestLine)
        assertEquals("huginn_session=abc", sent.getHeader("Cookie"))
        assertEquals("""{"token":"token-123"}""", sent.body.readUtf8())
    }

    @Test fun uploadsAGroupPhotoAsTheServerExpects() {
        server.enqueue(MockResponse().setResponseCode(204))
        server.enqueue(MockResponse().setResponseCode(400))
        val session = Session(server.url("/").toString(), "huginn_session=abc", 1, "Asha")
        val jpeg = byteArrayOf(-1, -40, -1)
        assertEquals(true, runBlocking { auth.uploadGroupPhoto(session, 9, jpeg) })
        val sent = server.takeRequest()
        assertEquals("POST /api/chats/9/photo HTTP/1.1", sent.requestLine)
        assertEquals("huginn_session=abc", sent.getHeader("Cookie"))
        assertEquals(true, sent.body.readUtf8().contains("name=\"avatar\""))
        assertEquals(false, runBlocking { auth.uploadGroupPhoto(session, 9, jpeg) })
    }

    @Test fun refusesAServerThatIsNotHuginn() {
        server.enqueue(MockResponse().setBody("<html>"))
        assertEquals(SignInResult.Refused("That doesn't look like a Huginn server."), signIn())
    }

    @Test fun saysUnreachableWhenNothingAnswers() {
        val url = server.url("/")
        server.shutdown()
        assertEquals(SignInResult.Unreachable, runBlocking { auth.signIn(url, "a@b.test", "pw") })
    }

    @Test fun signOutSendsTheCookie() {
        server.enqueue(MockResponse())
        runBlocking { auth.signOut(Session(server.url("/").toString(), "huginn_session=abc", 1, "Asha")) }
        val sent = server.takeRequest()
        assertEquals("/api/auth/logout", sent.path)
        assertEquals("huginn_session=abc", sent.getHeader("Cookie"))
    }

    @Test fun searchesPeopleWithTheSession() {
        server.enqueue(MockResponse().setBody("""{"contacts":[{"Id":2,"username":"maya"}],"groups":[],"people":[{"Id":3,"username":"sam"}],"hasMore":{}}"""))
        val session = Session(server.url("/").toString(), "huginn_session=abc", 1, "Asha")
        val found = runBlocking { auth.searchUsers(session, "ma y") }
        assertEquals(listOf("maya", "sam"), found?.map { it.username })
        val sent = server.takeRequest()
        assertEquals("/api/search?q=ma%20y&limit=10", sent.path)
        assertEquals("huginn_session=abc", sent.getHeader("Cookie"))
        server.enqueue(MockResponse().setResponseCode(500))
        assertNull(runBlocking { auth.searchUsers(session, "m") })
    }

    @Test fun aSearchThatWasTooFastWaitsAndTriesAgain() {
        server.enqueue(MockResponse().setResponseCode(429).setHeader("Retry-After", "1"))
        server.enqueue(MockResponse().setBody("""{"contacts":[],"groups":[],"people":[{"Id":3,"username":"sam"}],"hasMore":{}}"""))
        val session = Session(server.url("/").toString(), "huginn_session=abc", 1, "Asha")
        assertEquals(listOf("sam"), runBlocking { auth.searchUsers(session, "sam") }?.map { it.username })
        assertEquals(2, server.requestCount)
    }
}
