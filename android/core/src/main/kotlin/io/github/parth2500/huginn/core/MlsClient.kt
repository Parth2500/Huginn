package io.github.parth2500.huginn.core

import com.wire.crypto.CIPHERSUITE_DEFAULT
import com.wire.crypto.ClientId
import com.wire.crypto.CommitBundle
import com.wire.crypto.ConversationId
import com.wire.crypto.CoreCrypto
import com.wire.crypto.CoreCryptoContext
import com.wire.crypto.CoreCryptoException
import com.wire.crypto.Credential
import com.wire.crypto.CredentialRef
import com.wire.crypto.Database
import com.wire.crypto.DatabaseKey
import com.wire.crypto.DecryptedMessage
import com.wire.crypto.DeviceId
import com.wire.crypto.GroupInfo
import com.wire.crypto.HistorySecret
import com.wire.crypto.KeyPackage
import com.wire.crypto.MlsException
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

/** The stored group info is broken, or is another group's. The chat can't be read, but the others can. */
class UnusableGroup : Exception("This chat's keys can't be used")

/** The keys the server handed out aren't those of the devices it named. Never send to them. */
class WrongDevices : Exception("Couldn't confirm this person's keys, so nothing was sent.")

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

    /** Adds these devices to [groupId]. As in [create], only if the packages are really theirs. */
    suspend fun add(groupId: String, packages: Map<DeviceRef, ByteArray>, deliver: suspend (Handshake) -> Boolean) {
        verify(packages)
        commit(deliver) { it.addClientsToConversation(conversation(groupId), packages.values.map(::KeyPackage)) }
    }

    /** Takes these devices out of [groupId]: they can't read what comes after. */
    suspend fun remove(groupId: String, devices: Collection<DeviceRef>, deliver: suspend (Handshake) -> Boolean) =
        commit(deliver) { it.removeClientsFromConversation(conversation(groupId), devices.map(::clientId)) }

    /** Forgets [groupId]. Does nothing if this device isn't in it. */
    suspend fun wipe(groupId: String) = transaction { context ->
        val id = conversation(groupId)
        if (context.conversationExists(id)) context.wipeConversation(id)
    }

    /** Joins [groupId] with its welcome. False if the welcome can't be used, or is for another group. */
    suspend fun join(groupId: String, welcome: ByteArray): Boolean {
        val invitation = parsed { Welcome(welcome) } ?: return false
        return readable { context ->
            if (groupIdOf(context.processWelcomeMessage(invitation)) != groupId) throw Undo()
        }
    }

    /** Null for bytes that aren't what they should be. */
    private inline fun <T> parsed(read: () -> T): T? = try {
        read()
    } catch (_: CoreCryptoException) {
        null
    }

    /** Joins, or joins again, without being invited: after falling too far behind. */
    suspend fun rejoin(groupId: String, groupInfo: ByteArray, deliver: suspend (Handshake) -> Boolean) {
        // Another member made the group info, so look at it before the server hears of a commit to it.
        if (groupId !in groupInfo.toString(Charsets.ISO_8859_1)) throw UnusableGroup()
        val info = parsed { GroupInfo(groupInfo) } ?: throw UnusableGroup()
        var unusable = false
        try {
            commit(deliver) { context ->
                val id = conversation(groupId)
                if (context.conversationExists(id)) context.wipeConversation(id)
                val joined = try {
                    groupIdOf(context.joinByExternalCommit(info, credential))
                } catch (e: CoreCryptoException.Mls) {
                    unusable = e.mlsError !is MlsException.MessageRejected
                    throw e
                }
                if (joined != groupId) {
                    unusable = true
                    throw Undo()
                }
            }
        } catch (e: Exception) {
            throw if (unusable) UnusableGroup() else e
        }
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
     * decrypted only once, so [save] runs before MLS moves on: if it fails, its error comes out
     * and this can be repeated. False if this device can't read the message.
     */
    suspend fun decrypt(groupId: String, ciphertext: ByteArray, save: suspend (DeviceRef, ByteArray) -> Unit): Boolean {
        var failure: Throwable? = null
        return try {
            readable { context ->
                val message = context.decryptMessage(conversation(groupId), ciphertext)
                if (message !is DecryptedMessage.ApplicationMessage) throw Undo()
                try {
                    save(message.senderClientId.toRef(), message.plaintext)
                } catch (e: Throwable) {
                    failure = e
                    throw e
                }
            }
        } catch (e: Exception) {
            throw failure ?: e
        }
    }

    /** Applies someone else's commit. False if this device can't follow it, or is taken out by it. */
    suspend fun apply(groupId: String, commit: ByteArray): Boolean = readable { context ->
        val message = context.decryptMessage(conversation(groupId), commit)
        if (message !is DecryptedMessage.Commit || !message.isActive) throw Undo()
    }

    /** False when MLS itself says no. Anything else, like a full disk, is thrown: it may pass. */
    private suspend fun readable(block: suspend (CoreCryptoContext) -> Unit): Boolean {
        var refused = false
        return try {
            transaction { context ->
                try {
                    block(context)
                } catch (e: CoreCryptoException.Mls) {
                    refused = true
                    throw e
                } catch (e: Undo) {
                    refused = true
                    throw e
                }
            }
            true
        } catch (e: Exception) {
            if (!refused) throw e
            false
        }
    }

    /**
     * core-crypto can't read who a package belongs to. So this adds them all to a group that is
     * never sent anywhere, looks who is in it, and undoes everything.
     */
    private suspend fun verify(packages: Map<DeviceRef, ByteArray>) {
        if (packages.isEmpty()) return
        if (packages.values.any { parsed { KeyPackage(it) } == null }) throw WrongDevices()
        var found: Set<DeviceRef>? = null
        lock.withLock {
            deliver = { true }
            try {
                crypto.transaction { context ->
                    val id = conversation("00000000-0000-4000-8000-000000000000")
                    context.createConversation(id, credential)
                    // All at once, as they will be added: one by one is far slower in a big group.
                    context.addClientsToConversation(id, packages.values.map(::KeyPackage))
                    found = context.members(id)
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

    /** An error of [send] comes out as it was, instead of wrapped by the library. */
    private suspend fun commit(send: suspend (Handshake) -> Boolean, block: suspend (CoreCryptoContext) -> Unit) {
        var refused = false
        var failure: Throwable? = null
        lock.withLock {
            deliver = { handshake ->
                try {
                    send(handshake).also { refused = !it }
                } catch (e: Throwable) {
                    failure = e
                    throw e
                }
            }
            try {
                crypto.transaction(block)
            } catch (e: Exception) {
                if (refused) throw CommitRefused()
                throw failure ?: e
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
