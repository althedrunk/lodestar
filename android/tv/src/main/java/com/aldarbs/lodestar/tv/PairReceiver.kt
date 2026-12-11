// Waits on your home network for the phone to send this TV its sign-in (see Pairing.kt in
// core). It listens only while the sign-in screen is open, takes one line, and only accepts
// one locked with the key in the QR code it's showing.
package com.aldarbs.lodestar.tv

import android.provider.Settings
import android.content.Context
import com.aldarbs.lodestar.data.PairCode
import com.aldarbs.lodestar.data.PairGift
import com.aldarbs.lodestar.data.PairLock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.SocketException
import java.net.SocketTimeoutException

class PairReceiver(context: Context) {
    private val socket = ServerSocket().apply { reuseAddress = true; bind(InetSocketAddress(0)) }
    private val name = Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)
        ?.takeIf { it.isNotBlank() } ?: "TV"

    // Null when the TV isn't on a home network (so the phone couldn't reach it).
    val code: PairCode? = localAddress()?.let { PairCode.fresh(it, socket.localPort, name) }

    // Returns once a phone has sent a sign-in that opens with this code's key.
    suspend fun await(): PairGift = withContext(Dispatchers.IO) {
        val key = code?.key ?: throw IllegalStateException("No network")
        socket.soTimeout = 1000
        while (isActive) {
            val client = try {
                socket.accept()
            } catch (e: SocketTimeoutException) {
                continue
            }
            client.use {
                it.soTimeout = 5000
                val line = runCatching { it.getInputStream().bufferedReader().readLine() }.getOrNull()
                val gift = line?.take(16_000)?.let { text -> PairLock.open(text, key) }
                runCatching { it.getOutputStream().write((if (gift != null) "ok\n" else "no\n").toByteArray()) }
                if (gift != null) return@withContext gift
            }
        }
        throw SocketException("Stopped")
    }

    fun close() = runCatching { socket.close() }

    private fun localAddress(): String? = runCatching {
        NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses.toList() }
            .filterIsInstance<Inet4Address>()
            .firstOrNull { it.isSiteLocalAddress }
            ?.hostAddress
    }.getOrNull()
}
