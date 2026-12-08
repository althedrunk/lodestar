// Debug builds only: walks the library the way Android Auto does (root, each list, an album,
// a song pressed, a voice request) and writes what it sees to the log under "LodestarAuto".
// The screenshot run reads that log to prove the car screens have music in them.
package com.aldarbs.lodestar.playback

import android.content.ComponentName
import android.content.Context
import android.util.Log
import androidx.media3.common.MediaItem
import androidx.media3.session.MediaBrowser
import androidx.media3.session.SessionToken
import kotlinx.coroutines.delay
import kotlinx.coroutines.guava.await

object CarCheck {
    private fun say(text: String) { Log.i("LodestarAuto", text) }

    suspend fun run(context: Context) {
        val browser = try {
            MediaBrowser.Builder(context, SessionToken(context, ComponentName(context, PlaybackService::class.java))).buildAsync().await()
        } catch (e: Exception) {
            say("could not connect: ${e.message}")
            return
        }
        try {
            val root = browser.getLibraryRoot(null).await().value ?: return say("no root")
            say("root ${root.mediaId}")
            val tabs = browser.getChildren(root.mediaId, 0, 50, null).await().value.orEmpty()
            say("tabs ${tabs.joinToString { it.mediaMetadata.title.toString() }}")
            var firstSong: MediaItem? = null
            for (tab in tabs) {
                val items = browser.getChildren(tab.mediaId, 0, 500, null).await().value.orEmpty()
                say("list ${tab.mediaMetadata.title}: ${items.size} items, first ${items.firstOrNull()?.mediaMetadata?.title}, art ${items.firstOrNull()?.mediaMetadata?.artworkUri}")
                if (tab.mediaId == CarLibrary.ALBUMS) {
                    items.firstOrNull()?.let { album ->
                        val songs = browser.getChildren(album.mediaId, 0, 500, null).await().value.orEmpty()
                        say("album songs ${album.mediaMetadata.title}: ${songs.size}")
                        firstSong = songs.getOrNull(1) ?: songs.firstOrNull()
                    }
                }
            }
            firstSong?.let { song ->
                browser.setMediaItem(song)
                browser.prepare()
                browser.play()
                delay(4000)
                say("pressed ${song.mediaMetadata.title}: playing ${browser.mediaMetadata.title}, ${browser.mediaItemCount} in queue, isPlaying ${browser.isPlaying}")
            }
            browser.setMediaItem(MediaItem.Builder().setRequestMetadata(MediaItem.RequestMetadata.Builder().setSearchQuery("get lucky").build()).build())
            browser.prepare()
            browser.play()
            delay(4000)
            say("voice playing ${browser.mediaMetadata.title}, isPlaying ${browser.isPlaying}")
        } catch (e: Exception) {
            say("failed: ${e.javaClass.simpleName} ${e.message}")
        } finally {
            browser.release()
        }
    }
}
