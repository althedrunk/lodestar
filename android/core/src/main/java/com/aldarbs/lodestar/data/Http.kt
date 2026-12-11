// One OkHttp client for everything: the API, song streams and cover art all carry the
// sign-in cookie, which is kept on the phone so you stay signed in (180 days, renewed as you use it).
package com.aldarbs.lodestar.data

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

class StoredCookies(private val store: Store) : CookieJar {
    private val lock = Any()
    private var cookies: MutableList<Cookie> = load()

    private fun load(): MutableList<Cookie> {
        val base = store.server.toHttpUrlOrNull() ?: return mutableListOf()
        return store.cookies.mapNotNull { Cookie.parse(base, it) }
            .filter { it.expiresAt > System.currentTimeMillis() }
            .toMutableList()
    }

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) = synchronized(lock) {
        for (cookie in cookies) {
            this.cookies.removeAll { it.name == cookie.name && it.domain == cookie.domain && it.path == cookie.path }
            if (cookie.expiresAt > System.currentTimeMillis()) this.cookies.add(cookie)
        }
        store.cookies = this.cookies.map { it.toString() }.toSet()
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> = synchronized(lock) {
        val now = System.currentTimeMillis()
        cookies.removeAll { it.expiresAt <= now }
        cookies.filter { it.matches(url) }
    }

    fun clear() = synchronized(lock) {
        cookies.clear()
        store.cookies = emptySet()
    }

    // A sign-in given to this device by another (the phone signing in a TV): keep it as if the
    // server had set it. Call after setting the server's address.
    fun adopt(name: String, value: String, maxAgeDays: Int) {
        val base = store.server.toHttpUrlOrNull() ?: return
        val cookie = Cookie.Builder()
            .name(name).value(value)
            .hostOnlyDomain(base.host).path("/")
            .expiresAt(System.currentTimeMillis() + maxAgeDays * 24L * 3600 * 1000)
            .httpOnly()
            .apply { if (base.isHttps) secure() }
            .build()
        synchronized(lock) { cookies = mutableListOf() }
        saveFromResponse(base, listOf(cookie))
    }

    // After the server address changes, cookies for the old one are no use.
    fun reload() = synchronized(lock) { cookies = load() }
}

// userAgent names the app and its version, like "Lodestar-Android/0.5.0".
fun buildHttp(cookies: StoredCookies, userAgent: String): OkHttpClient = OkHttpClient.Builder()
    .cookieJar(cookies)
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(30, TimeUnit.SECONDS)
    .addInterceptor { chain ->
        chain.proceed(chain.request().newBuilder().header("User-Agent", userAgent).build())
    }
    .build()
