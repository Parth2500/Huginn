package io.github.parth2500.huginn

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import io.github.parth2500.huginn.core.HuginnJson
import io.github.parth2500.huginn.core.Session
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

interface Sealer {
    fun seal(plain: ByteArray): ByteArray
    fun open(sealed: ByteArray): ByteArray
}

/** The signed-in session, encrypted at rest. */
class SessionStore(
    private val read: () -> String?,
    private val write: (String?) -> Unit,
    private val sealer: Sealer,
) {
    constructor(context: Context) : this(
        context.getSharedPreferences("session", Context.MODE_PRIVATE),
    )

    private constructor(prefs: android.content.SharedPreferences) : this(
        { prefs.getString("session", null) },
        { value -> prefs.edit().putString("session", value).apply() },
        KeystoreSealer,
    )

    /** Null when signed out, or when the stored session can't be decrypted. */
    fun load(): Session? = runCatching {
        val plain = sealer.open(Base64.getDecoder().decode(read()!!))
        HuginnJson.decodeFromString<Session>(plain.decodeToString())
    }.getOrNull()

    fun save(session: Session) {
        val plain = HuginnJson.encodeToString(Session.serializer(), session).encodeToByteArray()
        write(Base64.getEncoder().encodeToString(sealer.seal(plain)))
    }

    fun clear() = write(null)
}

/** AES-GCM with a key that never leaves the Android Keystore. Sealed: 12-byte IV, then data. */
internal object KeystoreSealer : Sealer {
    private const val ALIAS = "huginn-session"
    private const val IV = 12

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as SecretKey?)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply { init(spec) }
            .generateKey()
    }

    private fun cipher() = Cipher.getInstance("AES/GCM/NoPadding")

    override fun seal(plain: ByteArray): ByteArray {
        val cipher = cipher().apply { init(Cipher.ENCRYPT_MODE, key()) }
        return cipher.iv + cipher.doFinal(plain)
    }

    override fun open(sealed: ByteArray): ByteArray {
        val spec = GCMParameterSpec(128, sealed, 0, IV)
        return cipher().apply { init(Cipher.DECRYPT_MODE, key(), spec) }.doFinal(sealed, IV, sealed.size - IV)
    }
}
