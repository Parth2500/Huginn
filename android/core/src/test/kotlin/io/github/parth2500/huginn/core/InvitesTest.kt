package io.github.parth2500.huginn.core

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class InvitesTest {
    private val server = MockWebServer().apply { start() }
    private val auth = AuthClient(OkHttpClient())
    private val session = Session(server.url("/").toString(), "huginn_session=abc", 1, "Asha")

    @After fun close() = server.shutdown()

    private fun answer(body: String, code: Int = 200) = server.enqueue(MockResponse().setResponseCode(code).setBody(body))

    @Test fun readsInviteLinksAndNothingElse() {
        assertEquals(InviteLink("https://x.test/", "a-B_9"), inviteLink(" https://X.test/join/a-B_9?from=chat#top "))
        assertEquals(InviteLink("https://x.test:8443/", "abc"), inviteLink("https://x.test:8443/join/abc"))
        assertEquals(InviteLink("https://x.test/", "abc"), inviteLink(inviteUrl("https://x.test/", "abc")))
        listOf(
            "", "abc", "http://x.test/join/abc", "https://x.test/join", "https://x.test/join/", "https://x.test/join/a/b",
            "https://x.test/other/abc", "https://x.test/join/..%2Fusers", "https://x.test/join/a%20b", "huginn:join",
        ).forEach { assertNull(it, inviteLink(it)) }
    }

    @Test fun listsMakesAndRevokesLinks() = runBlocking {
        answer(
            """{"invites":[{"id":3,"code":"abc","createdAt":"2026-12-30T00:00:00.000Z","expiresAt":null,"needsApproval":true,"joins":2}],
              "requests":[{"user":{"Id":7,"username":"priya"},"createdAt":"2026-12-30T01:00:00.000Z"}]}""",
        )
        val list = auth.invites(session, 9).getOrThrow()
        assertEquals(GroupInvite(3, "abc", "2026-12-30T00:00:00.000Z", null, true, 2), list.invites.single())
        assertEquals(7L, list.requests.single().user.id)
        val asked = server.takeRequest()
        assertEquals("GET /api/chats/9/invites HTTP/1.1", asked.requestLine)
        assertEquals("huginn_session=abc", asked.getHeader("Cookie"))

        answer("""{"id":4,"code":"def","createdAt":"2026-12-30T00:00:00.000Z","expiresAt":null,"needsApproval":false,"joins":0}""", 201)
        assertEquals("def", auth.createInvite(session, 9, null, false).getOrThrow().code)
        // The server tells "no end date" from "not said": it has to be there, as null.
        assertEquals("""{"expiresIn":null,"needsApproval":false}""", server.takeRequest().body.readUtf8())

        answer("", 204)
        assertNull(auth.revokeInvite(session, 9, 4))
        assertEquals("DELETE /api/chats/9/invites/4 HTTP/1.1", server.takeRequest().requestLine)
    }

    @Test fun answersPeopleWhoAsk() = runBlocking {
        answer("", 204)
        assertNull(auth.answerJoinRequest(session, 9, 7, letIn = true))
        assertEquals("POST /api/chats/9/join-requests/7 HTTP/1.1", server.takeRequest().requestLine)
        answer("""{"message":"Another admin has already answered that."}""", 400)
        assertEquals("Another admin has already answered that.", auth.answerJoinRequest(session, 9, 7, letIn = false))
        assertEquals("DELETE /api/chats/9/join-requests/7 HTTP/1.1", server.takeRequest().requestLine)
    }

    @Test fun showsAndJoinsAGroup() = runBlocking {
        fun card(state: String) = """{"chatId":9,"title":"Hikers","avatarUrl":null,"memberCount":4,"needsApproval":false,"state":"$state"}"""
        answer(card("open"))
        assertEquals(InvitePreview(9, "Hikers", null, 4, false, "open"), auth.invitePreview(session, "abc").getOrThrow())
        assertEquals("GET /api/invites/abc HTTP/1.1", server.takeRequest().requestLine)
        answer(card("member"), 201)
        assertEquals("member", auth.joinByInvite(session, "abc").getOrThrow().state)
        assertEquals("POST /api/invites/abc/join HTTP/1.1", server.takeRequest().requestLine)
    }

    @Test fun saysWhyALinkFails() = runBlocking {
        answer("""{"message":"This invite link doesn't work any more."}""", 404)
        val dead = auth.invitePreview(session, "old").exceptionOrNull()
        assertEquals("This invite link doesn't work any more.", (dead as Refused).message)
        answer("", 502)
        assertEquals(false, auth.invitePreview(session, "abc").exceptionOrNull() is Refused)
        answer("not json")
        assertEquals("The server's answer couldn't be read. Try again.", auth.invitePreview(session, "abc").exceptionOrNull()?.message)
        server.shutdown()
        assertEquals("No connection. Try again when you're back.", auth.invitePreview(session, "abc").exceptionOrNull()?.message)
    }

    @Test fun wordsTheBarAndTheCard() {
        assertEquals(listOf(null, null, "1 person wants to join", "3 people want to join"), listOf(null, 0, 1, 3).map(::joinRequestsText))
        assertNull(inviteStanding("open"))
        assertEquals("You're already in this group.", inviteStanding("member"))
        assertEquals("Update Huginn to use this link.", inviteStanding("something new"))
    }
}
