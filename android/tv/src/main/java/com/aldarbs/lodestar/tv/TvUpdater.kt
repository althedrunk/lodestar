// Updates for the TV app come straight from GitHub releases, which carry lodestar-tv.apk
// beside the phone app. It looks on launch and from Settings › Updates: the newest release
// with a TV app (test builds too, if you've turned them on), read through its latest.json.
// If that's newer than this app, Update downloads the APK and hands it to Android to install.
package com.aldarbs.lodestar.tv

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.edit
import com.aldarbs.lodestar.data.AppRelease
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
private data class GhRelease(val tag_name: String, val draft: Boolean = false, val prerelease: Boolean = false, val assets: List<GhAsset> = emptyList())

sealed interface UpdateState {
    data object Idle : UpdateState
    data object Checking : UpdateState
    data object UpToDate : UpdateState
    data class Available(val release: AppRelease, val test: Boolean) : UpdateState
    data object Failed : UpdateState
}

class TvUpdater(context: Context, private val scope: CoroutineScope, private val say: (String) -> Unit) {
    // Not the signed-in connection: GitHub needs no cookies from your server.
    private val http = OkHttpClient()
    private val prefs = context.getSharedPreferences("updates", Context.MODE_PRIVATE)

    private val _state = MutableStateFlow<UpdateState>(UpdateState.Idle)
    val state: StateFlow<UpdateState> = _state.asStateFlow()
    // The newer version on offer, for Home's Update button.
    val available: StateFlow<AppRelease?> get() = _available
    private val _available = MutableStateFlow<AppRelease?>(null)
    private val _progress = MutableStateFlow<Float?>(null)
    val progress: StateFlow<Float?> = _progress.asStateFlow()

    // Test builds: pre-releases on GitHub, for trying things before a proper release.
    private val _testBuilds = MutableStateFlow(prefs.getBoolean("testBuilds", false))
    val testBuilds: StateFlow<Boolean> = _testBuilds.asStateFlow()
    fun setTestBuilds(on: Boolean) {
        prefs.edit { putBoolean("testBuilds", on) }
        _testBuilds.value = on
        check()
    }

    private val _checkedAt = MutableStateFlow(0L)
    val checkedAt: StateFlow<Long> = _checkedAt.asStateFlow()
    private var apkUrl: String? = null

    fun check() {
        if (_state.value == UpdateState.Checking) return
        _state.value = UpdateState.Checking
        scope.launch {
            val found = runCatching { withContext(Dispatchers.IO) { newest() } }
            _checkedAt.value = System.currentTimeMillis()
            val pick = found.getOrNull()
            _state.value = when {
                found.isFailure -> UpdateState.Failed
                pick == null || pick.second.versionCode <= BuildConfig.VERSION_CODE -> UpdateState.UpToDate
                else -> UpdateState.Available(pick.second, pick.first.prerelease)
            }
            val available = _state.value as? UpdateState.Available
            _available.value = available?.release
            apkUrl = if (available != null) pick?.first?.assets?.first { it.name == APK }?.browser_download_url else null
        }
    }

    // The newest release with a TV app in it, and its version details.
    private fun newest(): Pair<GhRelease, AppRelease>? {
        val releases = http.newCall(Request.Builder().url(RELEASES).header("Accept", "application/vnd.github+json").build()).execute().use {
            if (!it.isSuccessful) throw IllegalStateException("HTTP ${it.code}")
            json.decodeFromString<List<GhRelease>>(it.body?.string() ?: "[]")
        }
        val release = releases.firstOrNull { r ->
            !r.draft && (_testBuilds.value || !r.prerelease) && r.assets.any { it.name == APK } && r.assets.any { it.name == "latest.json" }
        } ?: return null
        val info = release.assets.first { it.name == "latest.json" }.browser_download_url
        val details = http.newCall(Request.Builder().url(info).build()).execute().use {
            if (!it.isSuccessful) throw IllegalStateException("HTTP ${it.code}")
            json.decodeFromString<AppRelease>(it.body?.string() ?: "")
        }
        return release to details
    }

    fun install(activity: Activity) {
        if (_progress.value != null) return
        if (!activity.packageManager.canRequestPackageInstalls()) {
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
        val target = File(dir, "lodestar-tv.apk")
        val partial = File(dir, "lodestar-tv.apk.part")
        http.newCall(Request.Builder().url(apkUrl ?: throw IllegalStateException("Nothing to download")).build()).execute().use { response ->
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
        const val APK = "lodestar-tv.apk"
    }
}
