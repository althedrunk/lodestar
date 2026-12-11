// Signing a TV in from the phone. The TV shows a QR code holding its address on your home
// network, a one-time key and its name. Your phone's camera opens the phone app with it; once
// you approve, the phone asks your server for a new sign-in for the TV and sends it, with the
// server's address, straight to the TV, locked with the key. Only something that has seen the
// QR code can read it or send the TV a sign-in.
package com.aldarbs.lodestar.data

import android.net.Uri
import android.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.decodeFromString
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

// What the QR code says: lodestar://pair?a=192.168.1.20:47123&k=<key>&n=SHIELD
data class PairCode(val host: String, val port: Int, val key: ByteArray, val name: String) {
    fun toUri(): String = Uri.Builder().scheme("lodestar").authority("pair")
        .appendQueryParameter("a", "$host:$port")
        .appendQueryParameter("k", b64(key))
        .appendQueryParameter("n", name)
        .build().toString()

    companion object {
        fun parse(uri: Uri?): PairCode? {
            if (uri == null || uri.scheme != "lodestar" || uri.host != "pair") return null
            val address = uri.getQueryParameter("a") ?: return null
            val host = address.substringBeforeLast(":", "")
            val port = address.substringAfterLast(":", "").toIntOrNull() ?: return null
            val key = runCatching { unb64(uri.getQueryParameter("k") ?: "") }.getOrNull() ?: return null
            if (host.isBlank() || port !in 1..65535 || key.size != 32) return null
            // Only addresses on your own network: a code can't send your sign-in anywhere else.
            if (!isLocal(host)) return null
            val name = uri.getQueryParameter("n")?.trim()?.take(60).takeUnless { it.isNullOrBlank() } ?: "TV"
            return PairCode(host, port, key, name)
        }

        fun fresh(host: String, port: Int, name: String): PairCode =
            PairCode(host, port, ByteArray(32).also { SecureRandom().nextBytes(it) }, name)

        private fun isLocal(host: String): Boolean {
            val parts = host.split(".").mapNotNull { it.toIntOrNull() }
            if (parts.size != 4 || parts.any { it !in 0..255 }) return false
            return parts[0] == 10 || (parts[0] == 192 && parts[1] == 168) || (parts[0] == 172 && parts[1] in 16..31)
        }
    }
}

// What the phone sends the TV, once unlocked: where your server is and the TV's own sign-in.
@Serializable
data class PairGift(val server: String, val cookie: String, val session: String, val maxAgeDays: Int = 180, val userName: String? = null)

@Serializable
private data class Sealed(val iv: String, val data: String)

object PairLock {
    fun seal(gift: PairGift, key: ByteArray): String {
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        val data = cipher.doFinal(json.encodeToString(gift).toByteArray())
        return json.encodeToString(Sealed(b64(iv), b64(data)))
    }

    // Null when it wasn't locked with this key (or isn't a gift at all).
    fun open(line: String, key: ByteArray): PairGift? = runCatching {
        val sealed = json.decodeFromString<Sealed>(line)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, unb64(sealed.iv)))
        json.decodeFromString<PairGift>(String(cipher.doFinal(unb64(sealed.data))))
    }.getOrNull()
}

private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
private fun unb64(text: String) = Base64.decode(text, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
