package io.github.parth2500.huginn.core

import com.wire.crypto.CIPHERSUITE_DEFAULT
import com.wire.crypto.ClientId
import com.wire.crypto.CommitBundle
import com.wire.crypto.ConversationId
import com.wire.crypto.CoreCrypto
import com.wire.crypto.CoreCryptoContext
import com.wire.crypto.Credential
import com.wire.crypto.CredentialRef
import com.wire.crypto.Database
import com.wire.crypto.DatabaseKey
import com.wire.crypto.DecryptedMessage
import com.wire.crypto.DeviceId
import com.wire.crypto.GroupInfo
import com.wire.crypto.HistorySecret
import com.wire.crypto.KeyPackage
import com.wire.crypto.MlsTransport
import com.wire.crypto.MlsTransportException
import com.wire.crypto.Uuid
import com.wire.crypto.Welcome
import com.wire.crypto.open
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** One device of one person, as named inside MLS. */
data class DeviceRef(val userId: Long, val deviceId: Long)

/** A change of a group's keys, for the server to accept or refuse. */
class Handshake(val commit: ByteArray, val welcome: ByteArray?, val groupInfo: ByteArray)

class Encrypted(val ciphertext: ByteArray, val epoch: Long)

/** The server refused a commit: someone else's came first. Catch up, then try again. */
class CommitRefused : Exception("The commit was refused")

/** The keys the server handed out aren't those of the devices it named. Never send to them. */
class WrongDevices : Exception("The keys don't belong to the expected devices")

/**
 * This device's MLS state (docs/superpowers/specs/2026-12-15-e2ee-android-design.md), on Wire's
 * core-crypto. Only one may be open per database file. Every call is a transaction of its own.
 */
class MlsClient private constructor(
    private val database: Database,
    private val crypto: CoreCrypto,
    private val me: DeviceRef,
) {
    private val lock = Mutex()
    private lateinit var credential: CredentialRef

    /** Hands over the commit of the call that is running. Returns whether the server took it. */
    private var deliver: (suspend (Handshake) -> Boolean)? = null

    private val transport = object : MlsTransport {
        override suspend fun sendCommitBundle(commitBundle: CommitBundle) {
            val send = deliver ?: throw MlsTransportException.MessageRejected("nothing to send")
            val handshake = Handshake(
                commitBundle.commit,
                commitBundle.welcome?.serialize(),
                commitBundle.groupInfo.payload.withoutHeader(),
            )
            if (!send(handshake)) throw MlsTransportException.MessageRejected(REFUSED)
        }

        override suspend fun prepareForTransport(historySecret: HistorySecret): ByteArray =
            throw UnsupportedOperationException("History sharing is off")
    }

    companion object {
        private const val DOMAIN = "huginn"
        private const val REFUSED = "refused"

        /** [key] is 32 random bytes that never leave the device. */
        suspend fun open(path: String, key: ByteArray, me: DeviceRef): MlsClient {
            val database = Database.open(path, DatabaseKey(key))
            val client = MlsClient(database, CoreCrypto(database), me)
            client.start()
            return client
        }

        /** core-crypto wants a UUID for the person, so the number fills its last 12 digits. */
        private fun clientId(ref: DeviceRef) = ClientId(
            Uuid("00000000-0000-4000-8000-%012x".format(ref.userId)),
            DeviceId(ref.deviceId.toULong()),
            DOMAIN,
        )
    }

    private suspend fun start() {
        val saved = crypto.getCredentials().firstOrNull()
        crypto.transaction { context ->
            val id = clientId(me)
            context.mlsInit(id, transport)
            credential = saved ?: context.addCredential(Credential.basic(CIPHERSUITE_DEFAULT, id))
        }
    }

    fun close() {
        crypto.close()
        database.close()
    }

    /** One-time packages for the server. Others use them to add this device to a chat. */
    suspend fun keyPackages(count: Int): List<ByteArray> = transaction { context ->
        List(count) { context.generateKeyPackage(credential).serialize() }
    }

    /**
     * Makes a group with these devices, or with this one alone. [deliver] creates the chat on the
     * server. Nothing leaves the phone if a package belongs to another device than the server says.
     */
    suspend fun create(groupId: String, packages: Map<DeviceRef, ByteArray>, deliver: suspend (Handshake) -> Boolean) {
        verify(packages)
        commit(deliver) { context ->
            val id = conversation(groupId)
            context.createConversation(id, credential)
            // Alone there is nobody to add, but the server still needs a first commit's group info.
            if (packages.isEmpty()) context.updateKeyingMaterial(id)
            else context.addClientsToConversation(id, packages.values.map(::KeyPackage))
        }
    }

    /** Joins the group of a welcome. Returns its id. */
    suspend fun join(welcome: ByteArray): String = transaction { context ->
        groupIdOf(context.processWelcomeMessage(Welcome(welcome)))
    }

    /** Joins, or joins again, without being invited: after falling too far behind. */
    suspend fun rejoin(groupId: String, groupInfo: ByteArray, deliver: suspend (Handshake) -> Boolean) =
        commit(deliver) { context ->
            val id = conversation(groupId)
            if (context.conversationExists(id)) context.wipeConversation(id)
            val joined = groupIdOf(context.joinByExternalCommit(GroupInfo(groupInfo), credential))
            check(joined == groupId) { "The group info is of another group" }
        }

    /** New keys for this device, which also makes old ones useless to whoever got hold of them. */
    suspend fun refresh(groupId: String, deliver: suspend (Handshake) -> Boolean) =
        commit(deliver) { it.updateKeyingMaterial(conversation(groupId)) }

    suspend fun knows(groupId: String): Boolean = transaction { it.conversationExists(conversation(groupId)) }

    suspend fun epoch(groupId: String): Long =
        transaction { it.conversationEpoch(conversation(groupId)).toLong() }

    suspend fun members(groupId: String): Set<DeviceRef> =
        transaction { it.members(conversation(groupId)) }

    suspend fun encrypt(groupId: String, text: ByteArray): Encrypted = transaction { context ->
        val id = conversation(groupId)
        Encrypted(context.encryptMessage(id, text), context.conversationEpoch(id).toLong())
    }

    /**
     * Decrypts a message and gives it to [save] with the device that really sent it. It can be
     * decrypted only once, so [save] runs before MLS moves on: if it fails, this can be repeated.
     */
    suspend fun decrypt(groupId: String, ciphertext: ByteArray, save: suspend (DeviceRef, ByteArray) -> Unit) =
        transaction { context ->
            val message = context.decryptMessage(conversation(groupId), ciphertext)
            check(message is DecryptedMessage.ApplicationMessage) { "Not a message" }
            save(message.senderClientId.toRef(), message.plaintext)
        }

    /** Applies someone else's commit. */
    suspend fun apply(groupId: String, commit: ByteArray) = transaction { context ->
        val message = context.decryptMessage(conversation(groupId), commit)
        check(message is DecryptedMessage.Commit) { "Not a commit" }
    }

    /**
     * core-crypto can't read who a package belongs to. So this adds them all to a group that is
     * never sent anywhere, looks who is in it, and undoes everything.
     */
    private suspend fun verify(packages: Map<DeviceRef, ByteArray>) {
        if (packages.isEmpty()) return
        var found: Set<DeviceRef>? = null
        lock.withLock {
            deliver = { true }
            try {
                crypto.transaction { context ->
                    val id = conversation("00000000-0000-4000-8000-000000000000")
                    context.createConversation(id, credential)
                    // One at a time, so that two devices can't swap places.
                    val seen = mutableSetOf(me)
                    for ((ref, bytes) in packages) {
                        context.addClientsToConversation(id, listOf(KeyPackage(bytes)))
                        if (context.members(id) != seen.apply { add(ref) }) throw Undo()
                    }
                    found = seen
                    throw Undo()
                }
            } catch (e: Exception) {
                if (found == null && !e.causedByUndo()) throw e
            } finally {
                deliver = null
            }
        }
        if (found != packages.keys + me) throw WrongDevices()
    }

    private class Undo : Exception("Undone on purpose")

    private fun Throwable.causedByUndo() = generateSequence(this) { it.cause }.any { it is Undo }

    private suspend fun commit(send: suspend (Handshake) -> Boolean, block: suspend (CoreCryptoContext) -> Unit) {
        var refused = false
        lock.withLock {
            deliver = { handshake -> send(handshake).also { refused = !it } }
            try {
                crypto.transaction(block)
            } catch (e: Exception) {
                if (refused) throw CommitRefused()
                throw e
            } finally {
                deliver = null
            }
        }
    }

    private suspend fun <T> transaction(block: suspend (CoreCryptoContext) -> T): T =
        lock.withLock { crypto.transaction(block) }
}

private fun conversation(groupId: String) = ConversationId(groupId.encodeToByteArray())

private fun groupIdOf(id: ConversationId) = id.copyBytes().decodeToString()

private suspend fun CoreCryptoContext.members(id: ConversationId) = getClientIds(id).map { it.toRef() }.toSet()

private fun ClientId.toRef(): DeviceRef {
    val parts = deserialize()
    return DeviceRef(parts.userId.toString().takeLast(12).toLong(16), parts.deviceId.toU64().toLong())
}

/** core-crypto 11.0.7 gives group info with a 4-byte message header that it doesn't take back. */
private fun ByteArray.withoutHeader() = copyOfRange(4, size)
