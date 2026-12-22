// Updates come from your own Lodestar server, not a store: the app asks it for the newest
// version, downloads the APK and hands it to Android to install over this one. The server's
// version details carry what's new in each version, shown before installing and once after.
// With Test builds on (Settings › App), it also looks at GitHub's pre-releases (the TV app's
// tv-preview test build carries a phone app too) and offers whichever is newer.
package com.aldarbs.lodestar

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.edit
import com.aldarbs.lodestar.data.Api
import com.aldarbs.lodestar.data.AppChange
import com.aldarbs.lodestar.data.AppRelease
import com.aldarbs.lodestar.data.Store
import com.aldarbs.lodestar.data.changesBetween
import com.aldarbs.lodestar.data.json
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File

@Serializable
private data class GhAsset(val name: String, val browser_download_url: String)

@Serializable
private data class GhRelease(val draft: Boolean = false, val prerelease: Boolean = false, val assets: List<GhAsset> = emptyList())

class Updater(
    private val context: android.content.Context,
    private val api: Api,
    private val http: OkHttpClient,
    private val store: Store,
    private val scope: CoroutineScope,
    private val say: (String) -> Unit,
) {
    private val _available = MutableStateFlow<AppRelease?>(null)
    val available: StateFlow<AppRelease?> = _available.asStateFlow()
    // What's new in the version you've just updated to, until you've seen it.
    private val _justUpdated = MutableStateFlow<List<AppChange>>(emptyList())
    val justUpdated: StateFlow<List<AppChange>> = _justUpdated.asStateFlow()
    private var checkedAt = 0L
    // Where the update on offer downloads from: your server, or GitHub for a test build.
    private var apkFrom: String? = null
    // GitHub needs none of your server's cookies.
    private val github by lazy { OkHttpClient() }
    private val prefs = context.getSharedPreferences("updates", android.content.Context.MODE_PRIVATE)

    // Test builds: pre-releases on GitHub, for trying things before a proper release.
    private val _testBuilds = MutableStateFlow(prefs.getBoolean("testBuilds", false))
    val testBuilds: StateFlow<Boolean> = _testBuilds.asStateFlow()
    fun setTestBuilds(on: Boolean) {
        prefs.edit { putBoolean("testBuilds", on) }
        _testBuilds.value = on
        scope.launch { check() }
    }

    // What's new between the version you have and the one on offer.
    fun changesFor(release: AppRelease): List<AppChange> = release.changesBetween(BuildConfig.VERSION_NAME, release.versionName)

    fun seenWhatsNew() {
        _justUpdated.value = emptyList()
    }

    // Coming back to the app after a while looks again: a music app can stay open for days.
    fun checkIfStale() {
        if (System.currentTimeMillis() - checkedAt > 6 * 3600_000L) scope.launch { check() }
    }
    // How far the download is, from 0 to 1, while one is running.
    private val _progress = MutableStateFlow<Float?>(null)
    val progress: StateFlow<Float?> = _progress.asStateFlow()

    suspend fun check(): AppRelease? {
        val latest = runCatching { api.latestApp() }.getOrNull()
        val test = if (_testBuilds.value) runCatching { withContext(Dispatchers.IO) { newestTest() } }.getOrNull() else null
        if (latest != null || test != null) checkedAt = System.currentTimeMillis()
        val useTest = test != null && test.second.versionCode > (latest?.versionCode ?: 0)
        val best = if (useTest) test!!.second else latest
        apkFrom = if (useTest) test!!.first else null
        _available.value = best?.takeIf { it.versionCode > BuildConfig.VERSION_CODE }
        if (best != null) noteUpdate(best)
        return _available.value
    }

    // The newest GitHub pre-release with a phone app in it: where its APK is, and its details.
    private fun newestTest(): Pair<String, AppRelease>? {
        val releases = github.newCall(Request.Builder().url(RELEASES).header("Accept", "application/vnd.github+json").build()).execute().use {
            if (!it.isSuccessful) throw IllegalStateException("HTTP ${it.code}")
            json.decodeFromString<List<GhRelease>>(it.body?.string() ?: "[]")
        }
        val release = releases.firstOrNull { r -> !r.draft && r.prerelease && r.assets.any { it.name == APK } && r.assets.any { it.name == "latest.json" } }
            ?: return null
        val info = release.assets.first { it.name == "latest.json" }.browser_download_url
        val details = github.newCall(Request.Builder().url(info).build()).execute().use {
            if (!it.isSuccessful) throw IllegalStateException("HTTP ${it.code}")
            json.decodeFromString<AppRelease>(it.body?.string() ?: "")
        }
        return release.assets.first { it.name == APK }.browser_download_url to details
    }

    // Opened for the first time since an update: what's new in the versions in between, once.
    // A fresh install has nothing to show.
    private fun noteUpdate(latest: AppRelease) {
        val now = BuildConfig.VERSION_NAME
        val seen = store.seenVersion
        if (seen == now) return
        val updated = seen != null || runCatching {
            context.packageManager.getPackageInfo(context.packageName, 0).let { it.lastUpdateTime > it.firstInstallTime }
        }.getOrDefault(false)
        // Before this existed nothing was saved: show the newest version's changes.
        val notes = if (seen != null) latest.changesBetween(seen, now) else latest.changes.filter { it.version == now.substringBefore("-") }
        if (updated && notes.isNotEmpty()) _justUpdated.value = notes
        store.seenVersion = now
    }

    fun install(activity: Activity) {
        if (_progress.value != null) return
        val pm = activity.packageManager
        if (!pm.canRequestPackageInstalls()) {
            say("Allow Lodestar to install updates, then press Update again")
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            return
        }
        scope.launch {
            _progress.value = 0f
            try {
                val file = download(File(activity.cacheDir, "updates").apply { mkdirs() })
                val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", file)
                activity.startActivity(
                    Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            } catch (e: Exception) {
                say("Couldn't download the update. Try again in a moment.")
            } finally {
                _progress.value = null
            }
        }
    }

    private suspend fun download(dir: File): File = withContext(Dispatchers.IO) {
        val target = File(dir, "lodestar.apk")
        val partial = File(dir, "lodestar.apk.part")
        val from = apkFrom
        (if (from != null) github else http).newCall(Request.Builder().url(from ?: api.apkUrl()).build()).execute().use { response ->
            if (!response.isSuccessful) throw IllegalStateException("HTTP ${response.code}")
            val body = response.body ?: throw IllegalStateException("No body")
            val total = body.contentLength().takeIf { it > 0 }
            body.byteStream().use { input ->
                partial.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var done = 0L
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        output.write(buffer, 0, n)
                        done += n
                        if (total != null) _progress.value = done.toFloat() / total
                    }
                }
            }
        }
        if (!partial.renameTo(target)) {
            partial.copyTo(target, overwrite = true)
            partial.delete()
        }
        target
    }

    private companion object {
        const val RELEASES = "https://api.github.com/repos/althedrunk/lodestar/releases?per_page=20"
        const val APK = "lodestar.apk"
    }
}
