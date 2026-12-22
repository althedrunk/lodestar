// Sends a TV its sign-in over your home network, locked with the key from its QR code
// (see Pairing.kt in core). A plain socket, not a web request: the TV listens on its own
// address only while its sign-in screen is open, and the message is locked anyway.
package com.aldarbs.lodestar

import com.aldarbs.lodestar.data.PairCode
import com.aldarbs.lodestar.data.PairGift
import com.aldarbs.lodestar.data.PairLock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.InetSocketAddress
import java.net.Socket

object TvLink {
    // True once the TV says it has it.
    suspend fun send(code: PairCode, gift: PairGift): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            Socket().use { socket ->
                socket.connect(InetSocketAddress(code.host, code.port), 5000)
                socket.soTimeout = 8000
                socket.getOutputStream().write((PairLock.seal(gift, code.key) + "\n").toByteArray())
                socket.getOutputStream().flush()
                socket.getInputStream().bufferedReader().readLine() == "ok"
            }
        }.getOrDefault(false)
    }
}
