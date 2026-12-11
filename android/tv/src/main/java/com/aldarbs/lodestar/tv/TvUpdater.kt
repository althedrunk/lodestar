// Updates for the TV app come straight from the newest release on GitHub (the same release
// the phone app comes from, which carries lodestar-tv.apk too). On launch it reads that
// release's latest.json; if it's newer than this app, Home offers Update, which downloads the
// APK and hands it to Android to install over this one.
package com.aldarbs.lodestar.tv

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import com.aldarbs.lodestar.data.AppRelease
import com.aldarbs.lodestar.data.json
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.decodeFromString
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File

class TvUpdater(private val scope: CoroutineScope, private val say: (String) -> Unit) {
    // Not the signed-in connection: GitHub needs no cookies from your server.
    private val http = OkHttpClient()

    private val _available = MutableStateFlow<AppRelease?>(null)
    val available: StateFlow<AppRelease?> = _available.asStateFlow()
    private val _progress = MutableStateFlow<Float?>(null)
    val progress: StateFlow<Float?> = _progress.asStateFlow()

    fun check() {
        scope.launch {
            val latest = runCatching {
                withContext(Dispatchers.IO) {
                    http.newCall(Request.Builder().url("$RELEASES/latest.json").build()).execute().use {
                        if (!it.isSuccessful) null else json.decodeFromString<AppRelease>(it.body?.string() ?: "")
                    }
                }
            }.getOrNull()
            _available.value = latest?.takeIf { it.versionCode > BuildConfig.VERSION_CODE }
        }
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
        http.newCall(Request.Builder().url("$RELEASES/lodestar-tv.apk").build()).execute().use { response ->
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
        const val RELEASES = "https://github.com/althedrunk/lodestar/releases/latest/download"
    }
}
