package io.github.parth2500.huginn

import io.github.parth2500.huginn.core.AuthClient
import io.github.parth2500.huginn.core.DeviceRef
import io.github.parth2500.huginn.core.KeyServer
import io.github.parth2500.huginn.core.MlsClient
import io.github.parth2500.huginn.core.Session
import java.io.File
import java.security.SecureRandom
import javax.crypto.AEADBadTagException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val SECRET = 32
private const val DATABASE_KEY = 32

/**
 * What makes this install one device in encrypted chats, in [folder]: the secret it proves itself
 * to the server with, the key of its MLS database (both sealed by the Keystore), and that database.
 * They live and die together: without one of them the phone is a new device.
 */
class EncryptionKeys(private val folder: File, private val sealer: Sealer) {
    private val file = File(folder, "keys")

    @Synchronized
    private fun load(): ByteArray {
        if (file.exists()) {
            val keys = try {
                sealer.open(file.readBytes())
            } catch (_: AEADBadTagException) {
                null // The Keystore lost its key, so these are gone. Any other trouble may pass: it's thrown.
            }
            if (keys?.size == SECRET + DATABASE_KEY) return keys
        }
        forget()
        val fresh = ByteArray(SECRET + DATABASE_KEY).also(SecureRandom()::nextBytes)
        folder.mkdirs()
        // Whole or not at all, or a crash here would make a new device each time.
        val half = File(folder, "keys.new")
        half.writeBytes(sealer.seal(fresh))
        check(half.renameTo(file)) { "Couldn't save the encryption keys" }
        return fresh
    }

    /** What the server knows this install by. */
    fun secret(): ByteArray = load().copyOf(SECRET)

    suspend fun open(ref: DeviceRef): MlsClient = withContext(Dispatchers.IO) {
        MlsClient.open(File(folder, "${ref.deviceId}.db").path, load().copyOfRange(SECRET, SECRET + DATABASE_KEY), ref)
    }

    /** Signed out for good: encrypted messages sent to this install can't be read any more. */
    @Synchronized
    fun forget() { folder.deleteRecursively() }
}

/** The encryption requests of one sign-in. */
class HttpKeyServer(private val auth: AuthClient, private val session: Session, private val keys: EncryptionKeys) : KeyServer {
    override suspend fun register() = auth.registerEncryption(session, withContext(Dispatchers.IO) { keys.secret() })
    override suspend fun upload(packages: List<ByteArray>) = auth.uploadKeyPackages(session, packages)
    override suspend fun claim(userIds: List<Long>) = auth.claimKeyPackages(session, userIds)
}
