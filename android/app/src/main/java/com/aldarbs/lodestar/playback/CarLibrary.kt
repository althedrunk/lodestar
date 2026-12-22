// What Android Auto (and other media browsers) see: your stars, your albums and what's
// downloaded, as lists on the car's screen, plus search and "Play ... on Lodestar" by voice.
// Every song id says which list it came from ("albums/dz:1|dz:2"), so pressing a song plays
// the whole list from that song, as in the app. It also adds a shuffle button to the car's
// player (and the phone's media controls), which plain prev/play/next don't include.
package com.aldarbs.lodestar.playback

import android.net.Uri
import android.os.Bundle
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.LibraryResult
import androidx.media3.session.CommandButton
import androidx.media3.session.MediaConstants
import androidx.media3.session.MediaLibraryService.LibraryParams
import androidx.media3.session.MediaLibraryService.MediaLibrarySession
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.aldarbs.lodestar.Auth
import com.aldarbs.lodestar.BuildConfig
import com.aldarbs.lodestar.Graph
import com.aldarbs.lodestar.data.Track
import com.aldarbs.lodestar.ui.coverUrl
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.guava.future

class CarLibrary(private val graph: Graph, private val scope: CoroutineScope) : MediaLibrarySession.Callback {

    // Every controller (Android Auto, the notification, Bluetooth) may send the shuffle command.
    override fun onConnect(session: MediaSession, controller: MediaSession.ControllerInfo): MediaSession.ConnectionResult =
        MediaSession.ConnectionResult.AcceptedResultBuilder(session)
            .setAvailableSessionCommands(
                MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS.buildUpon().add(SHUFFLE).build(),
            )
            .build()

    override fun onCustomCommand(
        session: MediaSession, controller: MediaSession.ControllerInfo, customCommand: SessionCommand, args: Bundle,
    ): ListenableFuture<SessionResult> {
        if (customCommand.customAction != SHUFFLE.customAction) {
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_ERROR_NOT_SUPPORTED))
        }
        graph.player.toggleShuffle()
        return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
    }

    override fun onGetLibraryRoot(
        session: MediaLibrarySession, browser: MediaSession.ControllerInfo, params: LibraryParams?,
    ): ListenableFuture<LibraryResult<MediaItem>> =
        Futures.immediateFuture(LibraryResult.ofItem(folder(ROOT, "Lodestar"), params))

    override fun onGetChildren(
        session: MediaLibrarySession, browser: MediaSession.ControllerInfo, parentId: String,
        page: Int, pageSize: Int, params: LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = scope.future {
        val all = children(parentId)
        val from = (page * pageSize).coerceAtMost(all.size)
        LibraryResult.ofItemList(all.subList(from, (from + pageSize).coerceAtMost(all.size)), params)
    }

    override fun onGetItem(
        session: MediaLibrarySession, browser: MediaSession.ControllerInfo, mediaId: String,
    ): ListenableFuture<LibraryResult<MediaItem>> = scope.future {
        val item = if (mediaId.contains("|")) {
            val parent = mediaId.substringBefore("|")
            tracksIn(parent).firstOrNull { it.id == mediaId.substringAfter("|") }?.let { song(parent, it) }
        } else children(ROOT).firstOrNull { it.mediaId == mediaId }
        if (item != null) LibraryResult.ofItem(item, null) else LibraryResult.ofError<MediaItem>(LibraryResult.RESULT_ERROR_BAD_VALUE)
    }

    // Search from the car's screen.
    override fun onSearch(
        session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String, params: LibraryParams?,
    ): ListenableFuture<LibraryResult<Void>> = scope.future {
        session.notifySearchResultChanged(browser, query, search(query).size, params)
        LibraryResult.ofVoid()
    }

    override fun onGetSearchResult(
        session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String,
        page: Int, pageSize: Int, params: LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = scope.future {
        val all = search(query).map { song("$SEARCH$query", it) }
        val from = (page * pageSize).coerceAtMost(all.size)
        LibraryResult.ofItemList(all.subList(from, (from + pageSize).coerceAtMost(all.size)), params)
    }

    // A song pressed in a list plays that list from the song. A voice request ("Play Get
    // Lucky on Lodestar") arrives as a search; with no words, it shuffles your stars.
    override fun onSetMediaItems(
        mediaSession: MediaSession, controller: MediaSession.ControllerInfo, mediaItems: MutableList<MediaItem>,
        startIndex: Int, startPositionMs: Long,
    ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> = scope.future {
        ensureLoaded()
        val first = mediaItems.firstOrNull()
        val query = first?.requestMetadata?.searchQuery
        var start = startIndex.coerceAtLeast(0)
        var position = startPositionMs
        var shuffle: Boolean? = null
        var title: String? = null
        val tracks: List<Track> = when {
            mediaItems.size == 1 && first!!.mediaId.startsWith(SHUFFLE_ALL) -> {
                val parent = first.mediaId.removePrefix(SHUFFLE_ALL)
                shuffle = true
                position = C.TIME_UNSET
                title = titleOf(parent)
                tracksIn(parent)
            }
            mediaItems.size == 1 && first!!.mediaId.contains("|") -> {
                val parent = first.mediaId.substringBefore("|")
                val list = tracksIn(parent)
                start = list.indexOfFirst { it.id == first.mediaId.substringAfter("|") }.coerceAtLeast(0)
                position = C.TIME_UNSET
                title = titleOf(parent)
                list
            }
            mediaItems.size == 1 && first!!.mediaId.isEmpty() -> {
                start = 0
                position = C.TIME_UNSET
                title = if (query.isNullOrBlank()) "Your stars" else titleOf("$SEARCH$query")
                if (query.isNullOrBlank()) stars().shuffled() else search(query)
            }
            else -> mediaItems.mapNotNull { item -> trackFor(item.mediaId) }
        }
        if (tracks.isEmpty()) throw IllegalStateException("Nothing to play")
        // Named at the top of the car's queue.
        graph.player.exo.playlistMetadata = MediaMetadata.Builder().setTitle(title).build()
        val (items, from) = graph.player.queueFor(tracks, start.coerceIn(0, tracks.size - 1), shuffle)
        MediaSession.MediaItemsWithStartPosition(items, from, position)
    }

    override fun onAddMediaItems(
        mediaSession: MediaSession, controller: MediaSession.ControllerInfo, mediaItems: MutableList<MediaItem>,
    ): ListenableFuture<MutableList<MediaItem>> = scope.future {
        ensureLoaded()
        graph.player.itemsFor(mediaItems.mapNotNull { trackFor(it.mediaId) }).toMutableList()
    }

    private suspend fun ensureLoaded() {
        if (!graph.library.state.value.loaded) runCatching { graph.library.refresh() }
    }

    private suspend fun children(parentId: String): List<MediaItem> {
        if (graph.auth.value is Auth.Out) {
            return if (parentId == ROOT) listOf(note("Open Lodestar on your phone to sign in")) else emptyList()
        }
        ensureLoaded()
        return when {
            parentId == ROOT -> listOf(
                folder(STARS, "Your stars", icon = "ic_car_stars", playableAs = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM),
                folder(ALBUMS, "Albums", icon = "ic_car_albums", browsableAs = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM),
                folder(DOWNLOADED, "Downloaded", icon = "ic_car_downloaded", playableAs = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM),
            )
            parentId == ALBUMS -> albums()
            else -> {
                val songs = tracksIn(parentId)
                // A list of songs starts with "Shuffle all", the easy thing to press while driving.
                (if (songs.size > 1) listOf(shuffleAll(parentId, songs.size)) else emptyList()) +
                    songs.map { song(parentId, it) }.ifEmpty {
                        listOf(note(if (parentId == DOWNLOADED) "Nothing downloaded yet" else "Nothing here yet"))
                    }
            }
        }
    }

    // Your starred songs that are ready, newest star first.
    private fun stars(): List<Track> {
        val lib = graph.library.state.value
        return lib.tracks.filter { it.id in lib.starred && it.ready }.map { it.copy(starred = true) }.sortedByDescending { it.starredAt ?: 0 }
    }

    private fun albums(): List<MediaItem> = stars().groupBy { it.albumId }.filterKeys { it.isNotEmpty() }.map { (id, songs) ->
        val first = songs.first()
        folder(
            "$ALBUM$id", first.album ?: first.title, first.artist, first.cover,
            playableAs = MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
        )
    }

    // What a list is called, for the top of the car's queue.
    private fun titleOf(parent: String): String? = when {
        parent == STARS -> "Your stars"
        parent == DOWNLOADED -> "Downloaded"
        parent.startsWith(ALBUM) -> tracksIn(parent).firstOrNull()?.let { it.album ?: it.title }
        parent.startsWith(SEARCH) -> "“${parent.removePrefix(SEARCH)}”"
        else -> null
    }

    private fun tracksIn(parent: String): List<Track> = when {
        parent == STARS -> stars()
        parent == DOWNLOADED -> graph.downloads.savedTracks()
        parent.startsWith(ALBUM) -> stars().filter { it.albumId == parent.removePrefix(ALBUM) }.sortedWith(compareBy({ it.disc }, { it.number }))
        parent.startsWith(SEARCH) -> search(parent.removePrefix(SEARCH))
        else -> emptyList()
    }

    private fun trackFor(mediaId: String): Track? {
        val id = mediaId.substringAfter("|")
        return stars().firstOrNull { it.id == id } ?: graph.downloads.savedTracks().firstOrNull { it.id == id }
    }

    // Every word must appear in the title, artist or album.
    private fun search(query: String): List<Track> {
        val words = query.lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }
        if (words.isEmpty()) return emptyList()
        val pool = (stars() + graph.downloads.savedTracks()).distinctBy { it.id }
        return pool.filter { t ->
            val text = "${t.title} ${t.artist} ${t.album ?: ""}".lowercase()
            words.all { it in text }
        }
    }

    // icon: a drawable of the app's (the root tabs' icons); otherwise the cover, if any.
    private fun folder(
        id: String, title: String, subtitle: String? = null, cover: String? = null, icon: String? = null,
        browsableAs: Int? = null, playableAs: Int? = null,
    ): MediaItem {
        val extras = Bundle().apply {
            browsableAs?.let { putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE, it) }
            playableAs?.let { putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE, it) }
        }
        return MediaItem.Builder()
            .setMediaId(id)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(title)
                    .setSubtitle(subtitle)
                    .setArtist(subtitle)
                    .setArtworkUri(icon?.let(::drawable) ?: ArtProvider.uriFor(coverUrl(cover, 500)))
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(if (id.startsWith(ALBUM)) MediaMetadata.MEDIA_TYPE_ALBUM else MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
                    .setExtras(extras)
                    .build(),
            )
            .build()
    }

    private fun song(parent: String, t: Track): MediaItem {
        val extras = Bundle().apply {
            // Shows the car's "downloaded" mark beside songs that are on the phone.
            if (graph.downloads.state.value.isSaved(t.id)) putLong(DOWNLOAD_STATUS, 2L)
        }
        return MediaItem.Builder()
            .setMediaId("$parent|${t.id}")
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(t.title)
                    .setArtist(t.artist)
                    .setAlbumTitle(t.album)
                    .setSubtitle(listOfNotNull(t.artist, t.album).joinToString(" · "))
                    .setArtworkUri(ArtProvider.uriFor(coverUrl(t.cover, 500)))
                    .setIsBrowsable(false)
                    .setIsPlayable(true)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
                    .setExtras(extras)
                    .build(),
            )
            .build()
    }

    private fun shuffleAll(parent: String, count: Int): MediaItem = MediaItem.Builder()
        .setMediaId("$SHUFFLE_ALL$parent")
        .setMediaMetadata(
            MediaMetadata.Builder()
                .setTitle("Shuffle all")
                .setSubtitle("$count songs")
                .setArtworkUri(drawable("ic_car_shuffle"))
                .setIsBrowsable(false)
                .setIsPlayable(true)
                .setMediaType(MediaMetadata.MEDIA_TYPE_PLAYLIST)
                .build(),
        )
        .build()

    private fun drawable(name: String): Uri = Uri.parse("android.resource://${BuildConfig.APPLICATION_ID}/drawable/$name")

    // A line of text in a list (signed out, or an empty list).
    private fun note(text: String): MediaItem = MediaItem.Builder()
        .setMediaId("note:$text")
        .setMediaMetadata(MediaMetadata.Builder().setTitle(text).setIsBrowsable(false).setIsPlayable(false).build())
        .build()

    companion object {
        const val ROOT = "root"
        const val STARS = "stars"
        const val ALBUMS = "albums"
        const val DOWNLOADED = "downloaded"
        const val ALBUM = "album:"
        const val SEARCH = "search:"
        const val SHUFFLE_ALL = "shuffle:"
        private const val DOWNLOAD_STATUS = "android.media.extra.DOWNLOAD_STATUS"

        val SHUFFLE = SessionCommand("com.aldarbs.lodestar.SHUFFLE", Bundle.EMPTY)

        // The shuffle button, lit when shuffle is on. PlaybackService swaps it as shuffle changes.
        @OptIn(UnstableApi::class)
        fun shuffleButton(on: Boolean): CommandButton =
            CommandButton.Builder(if (on) CommandButton.ICON_SHUFFLE_ON else CommandButton.ICON_SHUFFLE_OFF)
                .setDisplayName(if (on) "Shuffle on" else "Shuffle off")
                .setSessionCommand(SHUFFLE)
                .build()
    }
}
