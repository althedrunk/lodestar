// Updates come from your own Lodestar server, not a store: the app asks it for the newest
// version, downloads the APK and hands it to Android to install over this one.
package com.aldarbs.lodestar

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import com.aldarbs.lodestar.data.Api
import com.aldarbs.lodestar.data.AppRelease
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File

class Updater(private val api: Api, private val http: OkHttpClient, private val scope: CoroutineScope, private val say: (String) -> Unit) {
    private val _available = MutableStateFlow<AppRelease?>(null)
    val available: StateFlow<AppRelease?> = _available.asStateFlow()
    // How far the download is, from 0 to 1, while one is running.
    private val _progress = MutableStateFlow<Float?>(null)
    val progress: StateFlow<Float?> = _progress.asStateFlow()

    suspend fun check(): AppRelease? {
        val latest = runCatching { api.latestApp() }.getOrNull()
        _available.value = latest?.takeIf { it.versionCode > BuildConfig.VERSION_CODE }
        return _available.value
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
        http.newCall(Request.Builder().url(api.apkUrl()).build()).execute().use { response ->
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
}
