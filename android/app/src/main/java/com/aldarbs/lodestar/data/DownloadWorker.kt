// Fetches the download queue one song at a time, in the background, with a quiet "Saving songs"
// notification. WorkManager starts it when the connection allows (Wi-Fi unless you've said
// otherwise) and tries again later if the connection drops.
package com.aldarbs.lodestar.data

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import com.aldarbs.lodestar.LodestarApp
import com.aldarbs.lodestar.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class DownloadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private val graph get() = (applicationContext as LodestarApp).graph

    override suspend fun doWork(): Result {
        val downloads = graph.downloads
        var failures = 0
        while (true) {
            val track = downloads.next() ?: return Result.success()
            val left = downloads.state.value.queue.size
            // Android may refuse a foreground notice when the app is in the background; the
            // work still runs, only without the notification.
            runCatching { setForeground(notice(track.title, left, 0f)) }
            val result = withContext(Dispatchers.IO) {
                downloads.fetch(track, graph.http, graph.api) { done, total ->
                    if (total > 0) runCatching { setForegroundAsync(notice(track.title, left, done.toFloat() / total)) }
                }
            }
            when (result) {
                Downloads.Fetch.Done -> failures = 0
                Downloads.Fetch.Gone -> {
                    downloads.drop(track.id)
                    graph.say("${track.title} isn't on the server any more, so it wasn't downloaded")
                }
                Downloads.Fetch.SignedOut -> return Result.failure()
                is Downloads.Fetch.Failed -> {
                    // A dropped connection: try again shortly, then leave it to WorkManager.
                    if (++failures >= 3) return Result.retry()
                }
            }
        }
    }

    override suspend fun getForegroundInfo(): ForegroundInfo = notice(null, graph.downloads.state.value.queue.size, 0f)

    private fun notice(title: String?, left: Int, progress: Float): ForegroundInfo {
        val manager = applicationContext.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL) == null) {
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW))
        }
        val notification = NotificationCompat.Builder(applicationContext, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(if (left == 1) "Saving 1 song to this phone" else "Saving $left songs to this phone")
            .setContentText(title ?: "")
            .setProgress(100, (progress * 100).toInt(), progress <= 0f)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
        return if (Build.VERSION.SDK_INT >= 29) ForegroundInfo(NOTICE_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else ForegroundInfo(NOTICE_ID, notification)
    }

    companion object {
        private const val CHANNEL = "downloads"
        private const val NOTICE_ID = 7201
    }
}
