// Lodestar's row on the TV's home screen (Android TV's "channels"): the album you last played,
// then the albums you starred most recently. Picking one opens Lodestar and plays it. The row is
// filled again whenever your stars change, and the home screen asks for it after Lodestar is
// installed (Initialize, below). Home screens without channels (some Google TV ones) just ignore it.
package com.aldarbs.lodestar.tv

import android.content.BroadcastReceiver
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.core.graphics.drawable.toBitmap
import androidx.tvprovider.media.tv.ChannelLogoUtils
import androidx.tvprovider.media.tv.PreviewProgram
import androidx.tvprovider.media.tv.TvContractCompat
import com.aldarbs.lodestar.data.Home
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.ui.coverUrl

class TvHomeRow(private val context: Context) {
    private val prefs = context.getSharedPreferences("homeRow", Context.MODE_PRIVATE)

    private data class Entry(val albumId: String, val title: String, val artist: String, val cover: String?)

    // Off the main thread: it talks to the TV's channel database.
    fun update(home: Home?, library: List<Track>) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val ready = library.filter { it.ready && it.albumId.isNotEmpty() }
        val entries = buildList {
            home?.jumpBackIn?.let { add(Entry(it.id, it.title, it.artist, it.cover)) }
            ready.groupBy { it.albumId }.forEach { (id, songs) ->
                val t = songs.first()
                add(Entry(id, t.album ?: t.title, t.artist, t.cover))
            }
        }.distinctBy { it.albumId }.take(15)
        val signature = entries.joinToString("|") { it.albumId }
        runCatching {
            val channel = channel() ?: return
            if (signature == prefs.getString("shown", null) && prefs.getLong("shownOn", -1) == channel) return
            val resolver = context.contentResolver
            resolver.delete(TvContractCompat.buildPreviewProgramsUriForChannel(channel), null, null)
            entries.forEachIndexed { i, e ->
                val program = PreviewProgram.Builder()
                    .setChannelId(channel)
                    .setType(TvContractCompat.PreviewPrograms.TYPE_ALBUM)
                    .setTitle(e.title)
                    .setDescription(e.artist)
                    .setAuthor(e.artist)
                    .setPosterArtUri(coverUrl(e.cover, 500)?.let(Uri::parse))
                    .setPosterArtAspectRatio(TvContractCompat.PreviewPrograms.ASPECT_RATIO_1_1)
                    .setIntentUri(albumLink(e.albumId))
                    .setInternalProviderId(e.albumId)
                    .setWeight(entries.size - i)
                    .build()
                resolver.insert(TvContractCompat.PreviewPrograms.CONTENT_URI, program.toContentValues())
            }
            prefs.edit { putString("shown", signature); putLong("shownOn", channel) }
        }
    }

    // Signed out: an empty row rather than someone else's albums.
    fun clear() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        runCatching {
            val channel = prefs.getLong("channel", -1).takeIf { it >= 0 } ?: return
            context.contentResolver.delete(TvContractCompat.buildPreviewProgramsUriForChannel(channel), null, null)
            prefs.edit { remove("shown") }
        }
    }

    // The app's channel, made the first time. It's the app's first, so the home screen shows it.
    private fun channel(): Long? {
        val saved = prefs.getLong("channel", -1)
        if (saved >= 0) {
            val there = context.contentResolver.query(TvContractCompat.buildChannelUri(saved), arrayOf(TvContractCompat.Channels._ID), null, null, null)
                ?.use { it.moveToFirst() } ?: false
            if (there) return saved
        }
        val channel = androidx.tvprovider.media.tv.Channel.Builder()
            .setType(TvContractCompat.Channels.TYPE_PREVIEW)
            .setDisplayName("Lodestar")
            .setAppLinkIntentUri(Uri.parse("lodestar-tv://home"))
            .build()
        val uri = context.contentResolver.insert(TvContractCompat.Channels.CONTENT_URI, channel.toContentValues()) ?: return null
        val id = ContentUris.parseId(uri)
        ContextCompat.getDrawable(context, R.drawable.ic_launcher_mark)?.let { ChannelLogoUtils.storeChannelLogo(context, id, it.toBitmap(160, 160)) }
        runCatching { TvContractCompat.requestChannelBrowsable(context, id) }
        prefs.edit { putLong("channel", id); remove("shown") }
        return id
    }

    companion object {
        fun albumLink(albumId: String): Uri = Uri.Builder().scheme("lodestar-tv").authority("album").appendPath(albumId).build()

        // The album a home screen link asks for, if it's one of ours.
        fun albumFrom(intent: Intent?): String? {
            val data = intent?.data ?: return null
            return if (data.scheme == "lodestar-tv" && data.host == "album") data.lastPathSegment else null
        }
    }

    // Sent by the home screen after Lodestar is installed, so the row shows before it's opened.
    class Initialize : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            (context.applicationContext as? TvApp)?.graph?.backInView()
        }
    }
}
