package io.github.parth2500.huginn.core

import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Speaks just enough Engine.IO 4 / Socket.IO 4 to prove the client works on our OkHttp. */
class SocketTransportTest {
    private val server = MockWebServer()
    @Volatile private var opening = ""

    @Test fun connectsWithTheCookieAndAnswersRequests() = runBlocking {
        server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send("""0{"sid":"a","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}""")
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (text.startsWith("40")) {
                    opening = text
                    webSocket.send("""40{"sid":"b"}""")
                    webSocket.send("""42["hello",{"protocol":1,"seq":5}]""")
                }
                if (text.startsWith("420[")) webSocket.send("""430[{"ok":true,"seq":7}]""")
                if (text.startsWith("421[")) webSocket.send("""431[{"ok":false,"error":"Nope."}]""")
                // Too fast, then fine; then a wait too long to sit out.
                if (text.startsWith("422[")) webSocket.send("""432[{"ok":false,"error":"Slow down.","retryAfter":1}]""")
                if (text.startsWith("423[")) webSocket.send("""433[{"ok":true,"seq":8}]""")
                if (text.startsWith("424[")) webSocket.send("""434[{"ok":false,"error":"Try again in 3 minutes.","retryAfter":180}]""")
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }
        }))
        server.start()
        val transport = SocketTransport(Session(server.url("/").toString(), "huginn_session=abc", 1, "Asha"))
        assertTrue(transport.request("sync", buildJsonObject {}).isFailure)
        transport.connect()
        assertEquals(ServerEvent.Hello(1, 5), withTimeout(5_000) { transport.events.first() })
        assertEquals("""40{"presence":"watch"}""", opening)
        val reply = transport.request("sync", buildJsonObject { put("sinceSeq", 1) })
        assertEquals("7", reply.getOrThrow().getValue("seq").jsonPrimitive.content)
        assertEquals("Nope.", transport.request("sync", buildJsonObject {}).exceptionOrNull()?.message)
        assertEquals("8", transport.request("message.send", buildJsonObject {}).getOrThrow().getValue("seq").jsonPrimitive.content)
        assertEquals("Try again in 3 minutes.", transport.request("message.send", buildJsonObject {}).exceptionOrNull()?.message)

        val handshake = server.takeRequest(5, TimeUnit.SECONDS)!!
        assertTrue(handshake.path!!.startsWith("/socket.io/?"))
        assertEquals("huginn_session=abc", handshake.getHeader("Cookie"))
        assertNull(handshake.getHeader("Origin"))
        transport.disconnect()
        server.shutdown()
    }
}
