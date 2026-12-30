package io.github.parth2500.huginn.core

import kotlinx.serialization.json.jsonObject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SyncEngineTest {
    private val transport = FakeTransport()
    private val store = FakeStore()

    private fun chat(id: Long, unread: Int = 0) =
        Chat(id = id, kind = "direct", members = emptyList(), unreadCount = unread, me = ChatState(), lastActivityAt = "2026-12-01T00:00:00.000Z")

    private fun message(id: Long, chatId: Long = 1, sender: Long = 7, clientId: String? = null) =
        Message(id, chatId, clientId, User(sender, "u$sender"), "text", "m$id", createdAt = "2026-12-14T00:00:00.000Z")

    private fun newMessage(seq: Long, m: Message) =
        ServerEvent.Live(Update(seq, "message.new", json("message" to m.element())))

    private fun ok(vararg pairs: Pair<String, kotlinx.serialization.json.JsonElement>) = Result.success(json(*pairs))

    private fun syncReply(seq: Long, reset: Boolean = false, hasMore: Boolean = false, updates: List<Update> = emptyList()) =
        ok("updates" to updates.element(), "seq" to JsonPrimitive(seq), "reset" to JsonPrimitive(reset), "hasMore" to JsonPrimitive(hasMore))

    private fun listReply(chats: List<Chat>, next: JsonObject? = null) =
        ok("chats" to chats.element(), "next" to (next ?: JsonNull))

    private fun engineTest(body: suspend TestScope.(SyncEngine) -> Unit) = runTest(UnconfinedTestDispatcher()) {
        val engine = SyncEngine(store, transport, meId = 1, scope = backgroundScope)
        body(engine)
    }

    private suspend fun cached(seq: Long, vararg chats: Chat) {
        store.putChats(chats.toList())
        store.setLastSeq(seq)
    }

    @Test fun firstConnectLoadsEveryPageAndKeepsSeq() = engineTest { engine ->
        transport.reply = { event, data ->
            when {
                event != "chats.list" -> ok()
                "before" !in data -> listReply(listOf(chat(1)), json("id" to JsonPrimitive(1)))
                else -> listReply(listOf(chat(2)))
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        assertEquals(setOf(1L, 2L), store.chatMap.value.keys)
        assertEquals(40L, store.lastSeq())
        assertEquals(Status.ONLINE, engine.status.value)
    }

    @Test fun settingsLoadOnConnectAndFollowOtherDevices() = engineTest { engine ->
        cached(40, chat(1))
        transport.reply = { event, data ->
            when (event) {
                "sync" -> syncReply(40)
                "settings.get" -> ok("settings" to json("theme" to JsonPrimitive("dark"), "somethingNew" to JsonPrimitive(1)))
                "settings.update" -> if ("dndUntil" in data) ok("settings" to json("notifySounds" to JsonPrimitive(false))) else Result.failure(Exception("no"))
                else -> ok()
            }
        }
        engine.start()
        assertNull(engine.settings.value)
        transport.emit(ServerEvent.Hello(1, 40))
        assertEquals("dark", engine.settings.value?.theme)
        // Not in this server's answer: unknown, rather than a default the app would act on.
        assertNull(engine.settings.value?.textSize)
        assertNull(engine.settings.value?.messageRequests)
        transport.emit(ServerEvent.SettingsChanged(Privacy(theme = "light", messageRequests = false)))
        assertEquals(false, engine.settings.value?.messageRequests)
        assertTrue(engine.changeSetting("theme", "dark").isFailure)
        assertEquals("light", engine.settings.value?.theme)
        engine.changeSetting("dndUntil", null)
        assertEquals(json("dndUntil" to JsonNull), transport.sent("settings.update").last())
        assertEquals(false, engine.settings.value?.notifySounds)
    }

    @Test fun reconnectSyncsFromLastSeq() = engineTest { engine ->
        cached(40, chat(1))
        transport.reply = { event, data ->
            if (event != "sync") ok()
            else if (data.getValue("sinceSeq").jsonPrimitive.content == "40") {
                syncReply(43, hasMore = true, updates = listOf(Update(41, "something.new", json())))
            } else {
                syncReply(43)
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 43))
        assertEquals(listOf("40", "41"), transport.sent("sync").map { it.getValue("sinceSeq").jsonPrimitive.content })
        assertEquals(43L, store.lastSeq())
    }

    @Test fun resetDropsTheCacheButKeepsUnsent() = engineTest { engine ->
        cached(40, chat(1), chat(2))
        store.putMessages(listOf(message(5)))
        store.putPending(Pending("p", 1, "unsent", "2026-12-14T00:00:00.000Z", false))
        transport.reply = { event, _ ->
            when (event) {
                "sync" -> syncReply(900, reset = true)
                "chats.list" -> listReply(listOf(chat(1)))
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 900))
        assertEquals(setOf(1L), store.chatMap.value.keys)
        assertTrue(store.messageMap.value.isEmpty())
        assertNotNull(store.pending("p"))
        assertEquals(900L, store.lastSeq())
    }

    @Test fun reactionsReplaceTheOnesStored() = engineTest { engine ->
        cached(40, chat(1))
        store.putMessages(listOf(message(5)))
        transport.reply = { event, _ -> if (event == "sync") syncReply(40) else ok() }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        fun reactions(seq: Long, id: Long, vararg all: Reaction) = ServerEvent.Live(Update(seq, "message.reactions", json(
            "chatId" to JsonPrimitive(1), "messageId" to JsonPrimitive(id), "reactions" to all.toList().element(),
        )))
        transport.emit(reactions(41, 5, Reaction("👍", listOf(7, 1)), Reaction("🎉", listOf(3))))
        assertEquals(listOf(Reaction("👍", listOf(7, 1)), Reaction("🎉", listOf(3))), store.message(5)?.reactions)
        assertEquals("m5", store.message(5)?.text)
        transport.emit(reactions(42, 5))
        assertEquals(emptyList<Reaction>(), store.message(5)?.reactions)
        // One this phone doesn't have stays unknown, and the feed goes on.
        transport.emit(reactions(43, 6, Reaction("👍", listOf(7))))
        assertNull(store.message(6))
        assertEquals(43L, store.lastSeq())
    }

    @Test fun anEditKeepsReactionsAndADeleteDropsThem() = engineTest { engine ->
        // Only this phone's user can see this one, so the copy sent to everyone leaves it out.
        val mine = message(5).copy(reactions = listOf(Reaction("👍", listOf(7))))
        cached(40, chat(1).copy(lastMessage = mine))
        store.putMessages(listOf(mine))
        transport.reply = { event, _ -> if (event == "sync") syncReply(40) else ok() }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        fun changed(seq: Long, type: String, to: Message) = ServerEvent.Live(Update(seq, type, json("message" to to.element())))
        transport.emit(changed(41, "message.edited", message(5).copy(text = "changed")))
        for (kept in listOf(store.message(5), store.chat(1)?.lastMessage)) {
            assertEquals("changed", kept?.text)
            assertEquals(mine.reactions, kept?.reactions)
        }
        transport.emit(changed(42, "message.deleted", message(5).copy(deleted = true)))
        for (gone in listOf(store.message(5), store.chat(1)?.lastMessage)) assertEquals(emptyList<Reaction>(), gone?.reactions)
    }

    @Test fun reactingSendsOneEmojiOrNull() = engineTest { engine ->
        assertNull(engine.react(5, "👍"))
        assertNull(engine.react(5, null))
        assertEquals(
            listOf(JsonPrimitive("👍"), JsonNull),
            transport.sent("message.react").map { it.getValue("emoji") },
        )
        transport.reply = { _, _ -> Result.failure(Refused("You can't react to that message.", null)) }
        assertEquals("You can't react to that message.", engine.react(5, "👍"))
    }

    @Test fun aGapSyncsInsteadOfApplying() = engineTest { engine ->
        cached(41, chat(1))
        transport.reply = { event, _ -> if (event == "sync") syncReply(41) else ok() }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 41))
        transport.requests.clear()
        transport.emit(newMessage(43, message(9)))
        assertEquals(listOf(json("sinceSeq" to JsonPrimitive(41L))), transport.sent("sync"))
        assertNull(store.message(9))
    }

    @Test fun aNewMessageCountsOnlyWhenNotLooking() = engineTest { engine ->
        cached(0, chat(1), chat(2))
        transport.reply = { event, _ ->
            when (event) {
                "sync" -> syncReply(0)
                "chat.open" -> ok("messages" to emptyList<Message>().element(), "hasMore" to JsonPrimitive(false))
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        engine.open(2)
        transport.emit(newMessage(1, message(5, chatId = 1)))
        transport.emit(newMessage(2, message(6, chatId = 2)))
        assertEquals(1, store.chat(1)!!.unreadCount)
        assertEquals(0, store.chat(2)!!.unreadCount)
        assertEquals(listOf(json("chatId" to JsonPrimitive(2L), "upTo" to JsonPrimitive(6L))), transport.sent("chat.read"))
        advanceTimeBy(600)
        runCurrent()
        assertEquals(2, transport.sent("chat.delivered").size)
    }

    private fun online() {
        transport.reply = { event, _ -> if (event == "sync") syncReply(0) else ok() }
    }

    private fun changed(seq: Long, type: String, m: Message) =
        ServerEvent.Live(Update(seq, type, json("message" to m.element())))

    @Test fun yourOwnMessageFromAnotherDeviceReadsTheChat() = engineTest { engine ->
        cached(0, chat(1, unread = 3))
        online()
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        transport.emit(newMessage(1, message(5, sender = 1)))
        assertEquals(0, store.chat(1)!!.unreadCount)
        assertEquals(5L, store.chat(1)!!.me.lastReadMessageId)
    }

    @Test fun groupLinesAndRequestsDontCountAsUnread() = engineTest { engine ->
        cached(0, chat(1), chat(2).copy(me = ChatState(status = "request")))
        online()
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        transport.emit(newMessage(1, message(5).copy(sender = null, kind = "system", text = null)))
        transport.emit(newMessage(2, message(6, chatId = 2)))
        assertEquals(0, store.chat(1)!!.unreadCount)
        assertEquals(0, store.chat(2)!!.unreadCount)
        assertEquals(6L, store.chat(2)!!.lastMessage!!.id)
    }

    @Test fun aMessageDeletedBeforeYouReadItIsNoLongerUnread() = engineTest { engine ->
        cached(0, chat(1).copy(me = ChatState(lastReadMessageId = 4)))
        online()
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        transport.emit(newMessage(1, message(5)))
        transport.emit(newMessage(2, message(6)))
        transport.emit(changed(3, "message.deleted", message(5).copy(text = null, deleted = true)))
        assertEquals(1, store.chat(1)!!.unreadCount)
        assertEquals(6L, store.chat(1)!!.lastMessage!!.id)
        // One you had read already changes nothing.
        transport.emit(changed(4, "message.deleted", message(3).copy(text = null, deleted = true)))
        assertEquals(1, store.chat(1)!!.unreadCount)
    }

    @Test fun quotesFollowTheMessageTheyQuote() = engineTest { engine ->
        cached(0, chat(1))
        store.putMessages(listOf(message(4), message(5).copy(replyTo = Reply(4, 7, "m4")), message(6).copy(replyTo = Reply(3, 7, "m3"))))
        online()
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        transport.emit(changed(1, "message.edited", message(4).copy(text = "x".repeat(200))))
        assertEquals("x".repeat(140), store.message(5)!!.replyTo!!.excerpt)
        transport.emit(changed(2, "message.deleted", message(4).copy(text = null, deleted = true)))
        assertNull(store.message(5)!!.replyTo!!.excerpt)
        assertEquals("m3", store.message(6)!!.replyTo!!.excerpt)
    }

    @Test fun inTheBackgroundTheOpenChatIsNotReadAndMessagesNotify() = engineTest { engine ->
        cached(0, chat(1))
        online()
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        engine.open(1)
        val told = mutableListOf<MessageNotice>()
        backgroundScope.launch { engine.notices.collect { told += it } }
        // In view the message is on screen already.
        transport.emit(newMessage(1, message(5)))
        transport.emit(ServerEvent.Notify(MessageNotice(1, 5, "Asha", "m5")))
        assertTrue(told.isEmpty())
        // During a call the connection stays while another app is in front.
        assertNull(engine.view(false))
        transport.emit(newMessage(2, message(6)))
        transport.emit(ServerEvent.Notify(MessageNotice(1, 6, "Asha", "m6")))
        assertEquals(listOf(6L), told.map { it.messageId })
        assertEquals(1, store.chat(1)!!.unreadCount)
        assertEquals(5L, transport.sent("chat.read").last().getValue("upTo").jsonPrimitive.long)
        assertEquals(1L, engine.view(true))
        assertEquals(0, store.chat(1)!!.unreadCount)
        assertEquals(6L, transport.sent("chat.read").last().getValue("upTo").jsonPrimitive.long)
    }

    @Test fun theSameNewMessageTwiceCountsOnce() = engineTest { engine ->
        cached(0, chat(1))
        transport.reply = { event, _ -> if (event == "sync") syncReply(0) else ok() }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        transport.emit(newMessage(1, message(5)))
        transport.emit(newMessage(2, message(5)))
        assertEquals(1, store.chat(1)!!.unreadCount)
        assertEquals(2L, store.lastSeq())
    }

    @Test fun anUnknownChatIsFetched() = engineTest { engine ->
        cached(0)
        transport.reply = { event, _ ->
            when (event) {
                "sync" -> syncReply(0)
                "chat.get" -> ok("chat" to chat(3, unread = 1).element())
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        transport.emit(newMessage(1, message(5, chatId = 3)))
        assertEquals(1, store.chat(3)!!.unreadCount)
    }

    @Test fun timeoutThenRetryIsOneMessage() = engineTest { engine ->
        cached(0, chat(1))
        transport.reply = { event, _ ->
            when (event) {
                "sync" -> syncReply(0)
                "message.send" -> Result.failure(Exception("timeout"))
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        engine.send(1, "  hi  ")
        engine.send(1, "   ")
        val pending = store.pendingMap.value.values.single()
        assertTrue(pending.failed)
        assertEquals("hi", pending.text)
        engine.retry(pending.clientMessageId)
        val ids = transport.sent("message.send").map { it.getValue("clientMessageId").jsonPrimitive.content }
        assertEquals(listOf(pending.clientMessageId, pending.clientMessageId), ids)
        transport.emit(newMessage(1, message(5, sender = 1, clientId = pending.clientMessageId)))
        assertEquals(1, store.stored(1).size)
        assertEquals(0, store.chat(1)!!.unreadCount)
    }

    @Test fun unauthorizedSignsOut() = engineTest { engine ->
        cached(3, chat(1))
        engine.start()
        transport.emit(ServerEvent.Unauthorized)
        transport.emit(ServerEvent.Disconnected)
        assertEquals(Status.SIGNED_OUT, engine.status.value)
        assertEquals(1, transport.disconnects)
        assertEquals(1, store.chatMap.value.size)
    }

    @Test fun anUnknownProtocolAsksForAnUpdate() = engineTest { engine ->
        engine.start()
        transport.emit(ServerEvent.Hello(2, 1))
        assertEquals(Status.UPDATE_NEEDED, engine.status.value)
        assertTrue(transport.requests.isEmpty())
    }

    @Test fun aFailedLoadReconnectsLater() = engineTest { engine ->
        transport.reply = { _, _ -> Result.failure(Exception("timeout")) }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        assertNull(store.lastSeq())
        assertEquals(Status.CONNECTING, engine.status.value)
        advanceTimeBy(5_100)
        runCurrent()
        assertEquals(2, transport.connects)
    }

    @Test fun olderPagesFromTheOldestStored() = engineTest { engine ->
        cached(0, chat(1))
        store.putMessages(listOf(message(8), message(5)))
        transport.reply = { event, _ ->
            if (event == "messages.page") ok("messages" to listOf(message(4)).element(), "hasMore" to JsonPrimitive(false)) else ok()
        }
        assertEquals(false, engine.older(1))
        assertEquals(listOf(json("chatId" to JsonPrimitive(1L), "before" to JsonPrimitive(5L))), transport.sent("messages.page"))
        assertNotNull(store.message(4))
        assertEquals(false, engine.hasOlder.value)
    }

    @Test fun openingSaysWhetherThereIsMore() = engineTest { engine ->
        cached(0, chat(1))
        transport.reply = { event, _ ->
            when (event) {
                "sync" -> syncReply(0)
                "chat.open" -> ok("messages" to listOf(message(4)).element(), "hasMore" to JsonPrimitive(true))
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 0))
        engine.open(1)
        assertEquals(true, engine.hasOlder.value)
    }

    @Test fun stopDisconnects() = engineTest { engine ->
        engine.start()
        engine.stop()
        assertEquals(1, transport.disconnects)
        assertEquals(Status.OFFLINE, engine.status.value)
    }

    @Test fun startFailsWhatWasStillSending() = engineTest { engine ->
        store.putPending(Pending("p", 1, "hi", "2026-12-14T00:00:00.000Z", false))
        engine.start()
        assertTrue(store.pending("p")!!.failed)
    }

    @Test fun unarchivingAChatThisPhoneNeverHadFetchesIt() = engineTest { engine ->
        cached(40, chat(1))
        transport.reply = { event, _ ->
            when (event) {
                "sync" -> syncReply(40)
                "chat.get" -> ok("chat" to chat(9).element())
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        transport.emit(ServerEvent.Live(Update(41, "chat.state", json("chatId" to JsonPrimitive(9), "me" to ChatState().element(), "unreadCount" to JsonPrimitive(0)))))
        assertNotNull(store.chat(9))
    }

    @Test fun aServerThatWentBackInTimeIsLoadedAgain() = engineTest { engine ->
        cached(900, chat(1), chat(2))
        transport.reply = { event, _ -> if (event == "chats.list") listReply(listOf(chat(1))) else ok() }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        assertEquals(setOf(1L), store.chatMap.value.keys)
        assertEquals(40L, store.lastSeq())
    }

    @Test fun aRenameReachesStoredChatsAndYou() = engineTest { engine ->
        val before = User(7, "old", "Old", role = "admin")
        cached(40, chat(1).copy(members = listOf(before), lastMessage = message(5)))
        transport.reply = { event, _ -> if (event == "sync") syncReply(40) else ok() }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        transport.emit(ServerEvent.UserUpdated(User(7, "new", "New", "/p.png")))
        assertEquals(listOf(User(7, "new", "New", "/p.png", "admin")), store.chat(1)?.members)
        assertEquals("New", store.chat(1)?.lastMessage?.sender?.displayName)
        assertNull(engine.me.value)
        transport.emit(ServerEvent.UserUpdated(User(1, "me", "Me")))
        assertEquals("Me", engine.me.value?.displayName)
    }

    @Test fun connectingRefreshesNamesInTheChatList() = engineTest { engine ->
        cached(40, chat(1).copy(members = listOf(User(1, "me", "Old me"))))
        transport.reply = { event, _ ->
            when (event) {
                "sync" -> syncReply(40)
                "chats.list" -> listReply(listOf(chat(1).copy(members = listOf(User(1, "me", "New me")))))
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        assertEquals("New me", store.chat(1)?.members?.single()?.displayName)
        assertEquals("New me", engine.me.value?.displayName)
        assertEquals(Status.ONLINE, engine.status.value)
    }

    @Test fun aCacheFromAnOlderVersionIsDroppedButKeepsUnsent() = engineTest {
        cached(40, chat(1))
        store.putPending(Pending("p", 1, "unsent", "2026-12-14T00:00:00.000Z", false))
        assertEquals(CACHE_VERSION, upgradeCache(store, CACHE_VERSION))
        assertEquals(40L, store.lastSeq())
        assertEquals(CACHE_VERSION, upgradeCache(store, null))
        assertEquals(40L, store.lastSeq()) // encrypted messages since then are only in the updates
        assertTrue(store.chatMap.value.isEmpty())
        assertNotNull(store.pending("p"))
    }

    @Test fun aReplyCarriesTheQuotedMessageAndKeepsItForRetry() = engineTest { engine ->
        cached(40, chat(1))
        transport.reply = { event, _ -> if (event == "sync") syncReply(40) else Result.failure(Exception("offline")) }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        engine.send(1, "yes", replyTo = 5)
        val pending = store.pendingMap.value.values.single()
        assertEquals(5L, pending.replyTo)
        engine.retry(pending.clientMessageId)
        assertEquals(listOf("5", "5"), transport.sent("message.send").map { it.getValue("replyToMessageId").jsonPrimitive.content })
    }

    @Test fun anEditReplacesTheStoredTextAndARefusalIsReported() = engineTest { engine ->
        cached(40, chat(1).copy(lastMessage = message(5, sender = 1)))
        store.putMessages(listOf(message(5, sender = 1)))
        transport.reply = { event, _ ->
            when (event) {
                "sync" -> syncReply(40)
                "message.edit" -> ok("message" to message(5, sender = 1).copy(text = "fixed").element())
                "message.delete" -> Result.failure(Exception("Too late to delete that."))
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        assertNull(engine.edit(5, " fixed "))
        assertEquals("fixed", store.message(5)?.text)
        assertEquals("fixed", store.chat(1)?.lastMessage?.text)
        assertEquals("fixed", transport.sent("message.edit").single().getValue("text").jsonPrimitive.content)
        assertEquals("Too late to delete that.", engine.delete(listOf(5), forAll = true))
        assertEquals("all", transport.sent("message.delete").single().getValue("scope").jsonPrimitive.content)
    }

    @Test fun aChatClosingLateLeavesTheNewerOneOpen() = engineTest { engine ->
        cached(40, chat(1), chat(2))
        transport.reply = { event, _ -> if (event == "sync") syncReply(40) else ok() }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        engine.open(1)
        engine.open(2)
        engine.close(1)
        transport.emit(newMessage(41, message(9, chatId = 2)))
        assertEquals(0, store.chat(2)?.unreadCount)
        assertTrue(transport.sent("chat.close").isEmpty())
    }

    private suspend fun TestScope.connected(engine: SyncEngine) {
        cached(40, chat(1))
        transport.reply = { event, _ -> if (event == "sync") syncReply(40) else ok() }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
    }

    private fun TestScope.settle() {
        advanceTimeBy(60)
        runCurrent()
    }

    private fun ids(request: JsonObject) = request.getValue("userIds").jsonArray.map { it.jsonPrimitive.long }

    /** 2 is online, 3 was last seen, and 4 shares nothing. */
    private fun presenceReply(asked: List<Long>) = ok("presence" to JsonArray(listOfNotNull(
        json("userId" to JsonPrimitive(2), "online" to JsonPrimitive(true), "lastSeenAt" to JsonNull).takeIf { 2L in asked },
        json("userId" to JsonPrimitive(3), "online" to JsonPrimitive(false), "lastSeenAt" to JsonPrimitive("2026-12-15T00:00:00.000Z"))
            .takeIf { 3L in asked },
    )))

    private suspend fun TestScope.watching(engine: SyncEngine) {
        connected(engine)
        val before = transport.reply
        transport.reply = { event, data -> if (event == "presence.watch") presenceReply(ids(data)) else before(event, data) }
    }

    @Test fun onlyThePeopleOnScreenAreWatched() = engineTest { engine ->
        watching(engine)
        engine.watch(listOf(2, 3))
        engine.watch(listOf(3, 4))
        settle()
        assertEquals(listOf(listOf(2L, 3L, 4L)), transport.sent("presence.watch").map(::ids))
        assertEquals(setOf(2L), engine.online.value)
        assertEquals(mapOf(3L to "2026-12-15T00:00:00.000Z"), engine.lastSeen.value)

        // 3 is still on screen in one place.
        engine.unwatch(listOf(2, 3))
        settle()
        assertEquals(listOf(listOf(2L)), transport.sent("presence.unwatch").map(::ids))
        assertEquals(emptySet<Long>(), engine.online.value)
        assertEquals(setOf(3L), engine.lastSeen.value.keys)
    }

    @Test fun aRowThatOnlyFlashesByIsNeverAskedAbout() = engineTest { engine ->
        watching(engine)
        engine.watch(listOf(2))
        engine.unwatch(listOf(2))
        settle()
        assertTrue(transport.sent("presence.watch").isEmpty())
    }

    @Test fun presenceFollowsTheServerAndEmptiesWhenItDrops() = engineTest { engine ->
        watching(engine)
        engine.watch(listOf(2, 3))
        settle()
        transport.emit(ServerEvent.Presence(2, Presence(false, "2026-12-16T00:00:00.000Z")))
        transport.emit(ServerEvent.Presence(3, Presence(true, null)))
        transport.emit(ServerEvent.Presence(9, Presence(true, null))) // no longer watched
        assertEquals(setOf(3L), engine.online.value)
        assertEquals(mapOf(2L to "2026-12-16T00:00:00.000Z"), engine.lastSeen.value)
        transport.emit(ServerEvent.Disconnected)
        assertEquals(emptySet<Long>(), engine.online.value)
        assertTrue(engine.lastSeen.value.isEmpty())
    }

    @Test fun everyoneOnScreenIsAskedAboutAgainAfterAReconnectOrAChange() = engineTest { engine ->
        watching(engine)
        engine.watch(listOf(2, 3))
        settle()
        transport.emit(ServerEvent.Disconnected)
        transport.emit(ServerEvent.Hello(1, 40))
        assertEquals(setOf(2L), engine.online.value)
        transport.emit(ServerEvent.PresenceChanged)
        assertEquals(List(3) { listOf(2L, 3L) }, transport.sent("presence.watch").map(::ids))
    }

    @Test fun aRefusedWatchIsAskedAgainWithTheNextChange() = engineTest { engine ->
        watching(engine)
        val works = transport.reply
        transport.reply = { event, data -> if (event == "presence.watch") Result.failure(Exception("Timed out")) else works(event, data) }
        engine.watch(listOf(2))
        settle()
        transport.reply = works
        engine.watch(listOf(3))
        settle()
        assertEquals(setOf(2L), engine.online.value)
        assertEquals(setOf(3L), engine.lastSeen.value.keys)
    }

    @Test fun typingShowsForTheOpenChatUntilItGoesQuietOrTheMessageArrives() = engineTest { engine ->
        connected(engine)
        engine.open(1)
        transport.emit(ServerEvent.Typing(2, User(2, "other")))
        assertTrue(engine.typing.value.isEmpty())
        transport.emit(ServerEvent.Typing(1, User(2, "maya")))
        assertEquals(setOf(2L), engine.typing.value.keys)
        advanceTimeBy(3_600)
        runCurrent()
        assertTrue(engine.typing.value.isEmpty())
        transport.emit(ServerEvent.Typing(1, User(2, "maya")))
        transport.emit(newMessage(41, message(9, sender = 2)))
        assertTrue(engine.typing.value.isEmpty())
    }

    @Test fun ourTypingIsSentAtMostEveryTwoSeconds() = engineTest { engine ->
        connected(engine)
        engine.open(1)
        engine.typingNow()
        engine.typingNow()
        assertEquals(1, transport.sent("typing").size)
        advanceTimeBy(2_100)
        runCurrent()
        engine.typingNow()
        assertEquals(2, transport.sent("typing").size)
    }

    @Test fun anUnsentMessageCanBeThrownAway() = engineTest { engine ->
        connected(engine)
        transport.reply = { _, _ -> Result.failure(Exception("offline")) }
        engine.send(1, "lost")
        engine.discard(store.pendingMap.value.keys.single())
        assertTrue(store.pendingMap.value.isEmpty())
    }

    @Test fun messageInfoReadsWhoGotIt() = engineTest { engine ->
        connected(engine)
        transport.reply = { _, _ ->
            Result.success(HuginnJson.parseToJsonElement(
                """{"ok":true,"readCount":1,"entries":[{"user":{"Id":2,"username":"maya"},"delivered":true,"deliveredAt":"2026-12-14T10:00:00.000Z","read":true,"readAt":null}]}""",
            ).jsonObject)
        }
        val info = engine.info(5).getOrThrow()
        assertEquals(1, info.readCount)
        assertEquals("maya", info.entries.single().user.username)
        assertTrue(info.entries.single().read)
    }

    @Test fun openingSomeoneFindsTheirChatAndWhetherTheyAreOnline() = engineTest { engine ->
        connected(engine)
        transport.reply = { _, data ->
            val known = data.getValue("userId").jsonPrimitive.content == "2"
            ok(
                "partner" to json("Id" to JsonPrimitive(2), "username" to JsonPrimitive("maya"), "online" to JsonPrimitive(known)),
                "chat" to if (known) HuginnJson.encodeToJsonElement(Chat.serializer(), chat(7)) else JsonNull,
            )
        }
        assertEquals(7L, engine.openDirect(2).getOrThrow())
        assertTrue(store.chatMap.value.containsKey(7L))
        assertNull(engine.openDirect(3).getOrThrow())
    }

    @Test fun theFirstMessageMakesTheChat() = engineTest { engine ->
        connected(engine)
        transport.reply = { event, _ ->
            if (event == "message.send") ok("chatId" to JsonPrimitive(7), "message" to message(9, chatId = 7).element())
            else ok("chat" to HuginnJson.encodeToJsonElement(Chat.serializer(), chat(7)))
        }
        assertEquals(7L, engine.sendFirst(2, " hi ", "abc").getOrThrow())
        assertTrue(store.chatMap.value.containsKey(7L))
        val sent = transport.sent("message.send").single()
        assertEquals("abc", sent.getValue("clientMessageId").jsonPrimitive.content)
        assertEquals("2" to "hi", sent.getValue("toUserId").jsonPrimitive.content to sent.getValue("text").jsonPrimitive.content)
    }

    @Test fun aNewGroupIsStoredAndItsIdReturned() = engineTest { engine ->
        connected(engine)
        transport.reply = { _, _ -> ok("chat" to HuginnJson.encodeToJsonElement(Chat.serializer(), chat(9))) }
        assertEquals(9L, engine.createGroup(" Trek ", "  ", listOf(2, 3)).getOrThrow())
        assertTrue(store.chatMap.value.containsKey(9L))
        val sent = transport.sent("group.create").single()
        assertEquals("Trek", sent.getValue("title").jsonPrimitive.content)
        assertNull(sent["description"])
        assertEquals("[2,3]", sent.getValue("memberIds").toString())
    }

    @Test fun markingAllReadSendsOnlyUnreadChatsInBatches() = engineTest { engine ->
        connected(engine)
        val unread = (1L..101L).map { chat(it).copy(unreadCount = 1) }
        store.chatMap.value = (unread + chat(200)).associateBy { it.id }
        transport.reply = { _, _ -> ok() }
        assertNull(engine.markAllRead())
        val sent = transport.sent("chat.state")
        assertEquals(listOf(100, 1), sent.map { (it.getValue("chatIds") as kotlinx.serialization.json.JsonArray).size })
        assertEquals("false", sent[0].getValue("unread").toString())
    }

    @Test fun groupPermissionsAreSentAsTheServerWordsThem() = engineTest { engine ->
        connected(engine)
        transport.reply = { _, _ -> ok() }
        assertNull(engine.groupPermissions(9, editInfoAdmins = true, addMemberAdmins = false, sendAdmins = false))
        val sent = transport.sent("group.settings").single()
        assertEquals("9", sent.getValue("chatId").jsonPrimitive.content)
        assertEquals(
            listOf("admins", "all", "all"),
            listOf("editInfo", "addMember", "send").map { sent.getValue(it).jsonPrimitive.content },
        )
    }

    @Test fun groupChangesAreSentAsTheServerWordsThem() = engineTest { engine ->
        connected(engine)
        transport.reply = { _, _ -> ok() }
        listOf(
            GroupChange.Info("Trek ", " "), GroupChange.Add(listOf(2, 3)), GroupChange.Remove(2),
            GroupChange.Role(3, admin = true), GroupChange.Leave(3), GroupChange.Leave(null), GroupChange.Delete,
        ).forEach { assertNull(engine.changeGroup(9, it)) }
        fun sent(event: String) = transport.sent(event).map { it.toString() }
        assertEquals(listOf("""{"chatId":9,"title":"Trek","description":""}"""), sent("group.update"))
        assertEquals(listOf("""{"chatId":9,"userIds":[2,3]}"""), sent("group.add"))
        assertEquals(listOf("""{"chatId":9,"userId":2}"""), sent("group.remove"))
        assertEquals(listOf("""{"chatId":9,"userId":3,"role":"admin"}"""), sent("group.role"))
        assertEquals(listOf("""{"chatId":9,"newOwnerId":3}""", """{"chatId":9}"""), sent("group.leave"))
        assertEquals(listOf("""{"chatId":9}"""), sent("group.delete"))
    }

    @Test fun archivedChatsAreLoadedToo() = engineTest { engine ->
        transport.reply = { event, data ->
            when {
                event != "chats.list" -> ok()
                data["folder"]?.jsonPrimitive?.content == "archived" -> listReply(listOf(chat(2)))
                else -> listReply(listOf(chat(1)))
            }
        }
        engine.start()
        transport.emit(ServerEvent.Hello(1, 40))
        assertEquals(setOf(1L, 2L), store.chatMap.value.keys)
    }

    @Test fun aChangeSendsOneKeyAndAnyRefusalComesBack() = engineTest { engine ->
        connected(engine)
        assertNull(engine.changeState(listOf(1, 2), ChatChange.Mute(null)))
        val sent = transport.sent("chat.state").single()
        assertEquals(setOf("chatIds", "mute"), sent.keys)
        assertEquals(JsonNull, sent["mute"])
        transport.reply = { _, _ -> Result.failure(Exception("You can pin up to 5 chats.")) }
        assertEquals("You can pin up to 5 chats.", engine.changeState(listOf(1), ChatChange.Pin(true)))
        assertEquals("You can pin up to 5 chats.", engine.orderPins(listOf(2, 1)))
    }

    @Test fun acceptingARequestAndBlockingSendTheirOwnEvents() = engineTest { engine ->
        connected(engine)
        assertNull(engine.changeState(listOf(3), ChatChange.Accept))
        assertEquals(setOf("chatIds", "accept"), transport.sent("chat.state").last().keys)
        assertNull(engine.block(9, true))
        assertEquals("9", transport.sent("user.block").single()["userId"]?.jsonPrimitive?.content)
        assertNull(engine.block(9, false))
        assertEquals(1, transport.sent("user.unblock").size)
    }

    private val maya = User(7, "maya", "Maya")
    private fun call(state: String = "ringing", caller: Long = 7, callee: Long = 1) =
        Call(5, 1, caller, callee, state, startedAt = "2026-12-15T00:00:00.000Z")

    @Test fun anIncomingCallRingsUntilItEnds() = engineTest { engine ->
        engine.start()
        transport.emit(ServerEvent.CallIncoming(call(), from = maya))
        assertEquals(CallState(call(), maya, incoming = true), engine.calls.value)
        transport.emit(ServerEvent.CallChanged(call("ended")))
        assertNull(engine.calls.value)
    }

    @Test fun aCallAnsweredOnAnotherPhoneNeverBecomesActiveHere() = engineTest { engine ->
        val states = mutableListOf<String?>()
        backgroundScope.launch { engine.calls.collect { states += it?.call?.state } }
        engine.start()
        transport.emit(ServerEvent.CallIncoming(call(), from = maya))
        transport.emit(ServerEvent.CallChanged(call("active")))
        assertEquals(listOf(null, "ringing", null), states)
    }

    @Test fun losingTheRaceToAnswerNeverBecomesActiveHere() = engineTest { engine ->
        val states = mutableListOf<String?>()
        backgroundScope.launch { engine.calls.collect { states += it?.call?.state } }
        transport.reply = { event, _ ->
            when (event) {
                "call.accept" -> {
                    transport.emit(ServerEvent.CallChanged(call("active")))
                    Result.failure(Exception("This call is no longer ringing."))
                }
                "call.get" -> ok("call" to call("active").element())
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.CallIncoming(call(), from = maya))
        assertEquals("This call is no longer ringing.", engine.acceptCall())
        assertEquals(listOf(null, "ringing", null), states)
    }

    @Test fun aCallThatEndedWhileDisconnectedIsGoneAfterReconnecting() = engineTest { engine ->
        cached(0)
        var state = "ringing"
        transport.reply = { event, _ ->
            when (event) {
                "sync" -> syncReply(0)
                "chats.list" -> listReply(emptyList())
                "call.get" -> ok("call" to call(state).element())
                else -> ok()
            }
        }
        engine.start()
        transport.emit(ServerEvent.CallIncoming(call(), from = maya))
        transport.emit(ServerEvent.Hello(1, 0))
        assertEquals("ringing", engine.calls.value?.call?.state)
        state = "ended"
        transport.emit(ServerEvent.Hello(1, 0))
        assertNull(engine.calls.value)
    }

    @Test fun theVoiceRelayComesFromTheServer() = engineTest { engine ->
        val relay = IceServer(listOf("turn:100.64.0.1:3478?transport=udp"), "123:1", "secret")
        transport.reply = { event, _ -> if (event == "call.ice") ok("servers" to listOf(relay).element()) else ok() }
        engine.start()
        assertEquals(listOf(relay), engine.relays())
    }

    @Test fun aServerWithoutARelayDiffersFromOneThatDidNotAnswer() = engineTest { engine ->
        transport.reply = { event, _ -> if (event == "call.ice") ok("servers" to JsonArray(emptyList())) else ok() }
        engine.start()
        assertEquals(emptyList<IceServer>(), engine.relays())
        transport.reply = { _, _ -> Result.failure(Exception("Timed out")) }
        assertNull(engine.relays())
        transport.reply = { _, _ -> ok("servers" to JsonPrimitive("junk")) }
        assertNull(engine.relays())
    }

    @Test fun startingACallAsksTheServerAndKeepsWhoIsRinging() = engineTest { engine ->
        transport.reply = { event, _ -> if (event == "call.start") ok("call" to call(caller = 1, callee = 7).element()) else ok() }
        engine.start()
        assertNull(engine.startCall(maya))
        assertEquals("7", transport.sent("call.start").single()["userId"]?.jsonPrimitive?.content)
        assertEquals(CallState(call(caller = 1, callee = 7), maya, incoming = false), engine.calls.value)
    }

    @Test fun aRefusedCallSaysWhyAndLeavesNoCall() = engineTest { engine ->
        transport.reply = { _, _ -> Result.failure(Exception("Can't call this person.")) }
        engine.start()
        assertEquals("Can't call this person.", engine.startCall(maya))
        assertNull(engine.calls.value)
    }

    @Test fun hangingUpAlwaysClearsTheCallEvenWhenTheServerCannotBeReached() = engineTest { engine ->
        engine.start()
        transport.emit(ServerEvent.CallIncoming(call(), from = maya))
        transport.reply = { _, _ -> Result.failure(Exception("Not connected")) }
        assertEquals("Not connected", engine.declineCall())
        assertNull(engine.calls.value)
        assertEquals("5", transport.sent("call.decline").single()["callId"]?.jsonPrimitive?.content)
    }

    @Test fun acceptingAnswersTheCallAndSignalsOfOtherCallsAreIgnored() = engineTest { engine ->
        val signals = mutableListOf<JsonObject>()
        backgroundScope.launch { engine.signals.collect { signals += it } }
        transport.reply = { event, _ -> if (event == "call.accept") ok("call" to call("active").element()) else ok() }
        engine.start()
        transport.emit(ServerEvent.CallIncoming(call(), from = maya))
        assertNull(engine.acceptCall())
        assertEquals("active", engine.calls.value?.call?.state)
        assertEquals("5", transport.sent("call.accept").single()["callId"]?.jsonPrimitive?.content)
        transport.emit(ServerEvent.CallSignal(5, json("sdp" to JsonPrimitive("a"))))
        transport.emit(ServerEvent.CallSignal(99, json("sdp" to JsonPrimitive("b"))))
        assertEquals(listOf(json("sdp" to JsonPrimitive("a"))), signals)
    }
}
