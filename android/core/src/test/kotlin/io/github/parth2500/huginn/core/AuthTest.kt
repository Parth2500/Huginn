package io.github.parth2500.huginn.core

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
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
}
