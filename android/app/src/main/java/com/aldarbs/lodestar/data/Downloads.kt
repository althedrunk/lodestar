// Songs kept on this phone, so they play with no signal. You pick them (an album, or one song);
// DownloadWorker fetches them one at a time, in the background, as the original files from
// the server. What's saved and what's still to fetch is kept in downloads/index.json beside
// the files, so it survives the app closing. Covers are saved too, for when you're offline.
package com.aldarbs.lodestar.data

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import kotlinx.serialization.decodeFromString

@Serializable
data class SavedSong(val track: Track, val file: String, val bytes: Long, val savedAt: Long)

// An album's details, kept so its page still opens offline.
@Serializable
data class SavedAlbum(
    val id: String,
    val title: String,
    val artist: String,
    val artistId: String? = null,
    val type: String? = null,
    val year: Int? = null,
    val cover: String? = null,
    val trackCount: Int? = null,
    val durationS: Int? = null,
)

@Serializable
private data class Index(
    val saved: List<SavedSong> = emptyList(),
    val queue: List<Track> = emptyList(),
    val albums: List<SavedAlbum> = emptyList(),
)

enum class SaveState { None, Some, Waiting, Saving, Saved }

// How far along a group of songs (an album, or one song) is.
data class SaveSummary(val total: Int, val saved: Int, val waiting: Int, val progress: Float, val bytes: Long) {
    val state: SaveState get() = when {
        total == 0 -> SaveState.None
        saved == total -> SaveState.Saved
        waiting > 0 && progress > 0f -> SaveState.Saving
        waiting > 0 -> SaveState.Waiting
        saved > 0 -> SaveState.Some
        else -> SaveState.None
    }
}

data class DownloadState(
    val saved: Map<String, SavedSong> = emptyMap(),
    val queue: List<Track> = emptyList(),
    val albums: Map<String, SavedAlbum> = emptyMap(),
    val current: String? = null,
    val currentDone: Long = 0,
    val currentTotal: Long = 0,
) {
    val bytes: Long get() = saved.values.sumOf { it.bytes }
    private val queued by lazy { queue.map { it.id }.toSet() }

    fun isSaved(id: String) = id in saved
    fun isWaiting(id: String) = id in queued

    fun summary(ids: Collection<String>): SaveSummary {
        var saved = 0
        var waiting = 0
        var bytes = 0L
        var partial = 0f
        for (id in ids) {
            val song = this.saved[id]
            when {
                song != null -> { saved++; bytes += song.bytes }
                id in queued -> {
                    waiting++
                    if (id == current && currentTotal > 0) partial = currentDone.toFloat() / currentTotal
                }
            }
        }
        val total = ids.size
        // Progress shows once something has arrived or the current song is under way.
        val progress = if (total == 0 || waiting == 0) 0f else ((saved + partial) / total).coerceIn(0f, 1f)
        return SaveSummary(total, saved, waiting, if (progress > 0f) progress.coerceAtLeast(0.02f) else 0f, bytes)
    }
}

// The covers kept on the phone, by cover address, so Cover() can show them with no signal.
object OfflineCovers {
    @Volatile var files: Map<String, File> = emptyMap()

    fun key(url: String): String {
        val plain = url.replace(Regex("/\\d+x\\d+-"), "/-")
        return "%08x%x".format(plain.hashCode(), plain.length)
    }

    fun find(url: String?): File? = url?.takeIf { it.isNotBlank() }?.let { files[key(it)] }
}

class Downloads(private val context: Context, private val store: Store) {
    private val root = File(context.filesDir, "downloads")
    private val songs = File(root, "songs")
    private val covers = File(root, "covers")
    private val indexFile = File(root, "index.json")
    private val lock = Any()

    private val _state = MutableStateFlow(DownloadState())
    val state: StateFlow<DownloadState> = _state.asStateFlow()

    init {
        songs.mkdirs()
        covers.mkdirs()
        val index = runCatching { json.decodeFromString<Index>(indexFile.readText()) }.getOrNull() ?: Index()
        // A file can go missing (cleared storage); forget those so they can be fetched again.
        val saved = index.saved.filter { File(it.file).exists() }
        _state.value = DownloadState(
            saved = saved.associateBy { it.track.id },
            queue = index.queue,
            albums = index.albums.associateBy { it.id },
        )
        loadCovers()
    }

    private fun loadCovers() {
        OfflineCovers.files = covers.listFiles()?.filter { it.extension == "jpg" }?.associateBy { it.nameWithoutExtension } ?: emptyMap()
    }

    private fun persist(state: DownloadState) {
        val index = Index(state.saved.values.toList(), state.queue, state.albums.values.toList())
        val tmp = File(root, "index.json.tmp")
        tmp.writeText(json.encodeToString(index))
        tmp.renameTo(indexFile)
    }

    private fun update(change: (DownloadState) -> DownloadState) {
        synchronized(lock) {
            val next = change(_state.value)
            _state.value = next
            persist(next)
        }
    }

    // Progress only lives in memory; it changes too often to write down.
    private fun progress(id: String?, done: Long, total: Long) = synchronized(lock) {
        _state.value = _state.value.copy(current = id, currentDone = done, currentTotal = total)
    }

    fun file(id: String): File? = _state.value.saved[id]?.let { File(it.file) }?.takeIf { it.exists() }

    fun savedTracks(): List<Track> = _state.value.saved.values.sortedByDescending { it.savedAt }.map { it.track.copy(starred = true) }

    // An album's page from what's on the phone, for when the server can't be reached.
    fun album(id: String): AlbumDetail? {
        val state = _state.value
        val tracks = state.saved.values.map { it.track }.filter { it.albumId == id }.sortedWith(compareBy({ it.disc }, { it.number }))
        if (tracks.isEmpty()) return null
        val meta = state.albums[id]
        val first = tracks.first()
        return AlbumDetail(
            id = id,
            title = meta?.title ?: first.album ?: first.title,
            artist = meta?.artist ?: first.artist,
            artistId = meta?.artistId ?: first.artistId,
            type = meta?.type,
            year = meta?.year,
            cover = meta?.cover ?: first.cover,
            trackCount = meta?.trackCount,
            durationS = meta?.durationS,
            tracks = tracks.map { it.copy(starred = true) },
        )
    }

    // Adds songs to fetch. Returns how many were new.
    fun save(tracks: List<Track>, album: AlbumDetail? = null): Int {
        var added = 0
        update { s ->
            val wanted = tracks.filter { it.ready && it.id !in s.saved && !s.isWaiting(it.id) }
            added = wanted.size
            val albums = if (album == null) s.albums else s.albums + (album.id to SavedAlbum(
                album.id, album.title, album.artist, album.artistId, album.type, album.year, album.cover, album.trackCount, album.durationS,
            ))
            s.copy(queue = s.queue + wanted.map { it.copy(starred = true) }, albums = albums)
        }
        if (added > 0) schedule()
        return added
    }

    // Takes songs off the phone, and out of the queue if they hadn't arrived yet.
    fun remove(ids: Collection<String>) {
        val gone = ids.toSet()
        if (gone.isEmpty()) return
        update { s ->
            for (id in gone) s.saved[id]?.let { File(it.file).delete() }
            val saved = s.saved - gone
            val left = saved.values.map { it.track.albumId }.toSet()
            s.copy(
                saved = saved,
                queue = s.queue.filter { it.id !in gone },
                albums = s.albums.filterKeys { it in left || s.queue.any { t -> t.albumId == it && t.id !in gone } },
            )
        }
        tidyCovers()
    }

    // Songs you've unstarred come off the phone too: downloads are a part of your stars.
    fun keepOnly(starred: Set<String>) {
        val s = _state.value
        val extra = (s.saved.keys + s.queue.map { it.id }).filter { it !in starred }
        if (extra.isNotEmpty()) remove(extra)
    }

    fun removeAll() {
        WorkManager.getInstance(context).cancelUniqueWork(WORK)
        synchronized(lock) {
            root.listFiles()?.forEach { it.deleteRecursively() }
            songs.mkdirs()
            covers.mkdirs()
            _state.value = DownloadState()
            persist(_state.value)
        }
        OfflineCovers.files = emptyMap()
    }

    private fun tidyCovers() {
        val s = _state.value
        val keep = (s.saved.values.mapNotNull { it.track.cover } + s.queue.mapNotNull { it.cover } + s.albums.values.mapNotNull { it.cover })
            .map { OfflineCovers.key(it) }.toSet()
        covers.listFiles()?.forEach { if (it.nameWithoutExtension !in keep) it.delete() }
        loadCovers()
    }

    // Starts (or carries on) fetching. Wi-Fi only unless you've allowed mobile data.
    fun schedule(replace: Boolean = false) {
        if (_state.value.queue.isEmpty()) return
        val request = OneTimeWorkRequestBuilder<DownloadWorker>()
            .setConstraints(
                Constraints.Builder()
                    .setRequiredNetworkType(if (store.downloadOnMobile) NetworkType.CONNECTED else NetworkType.UNMETERED)
                    .setRequiresStorageNotLow(true)
                    .build(),
            )
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            WORK, if (replace) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.APPEND_OR_REPLACE, request,
        )
    }

    fun next(): Track? = _state.value.queue.firstOrNull()

    sealed interface Fetch {
        data object Done : Fetch
        data object Gone : Fetch          // the server no longer has it
        data object SignedOut : Fetch
        data class Failed(val why: String) : Fetch
    }

    // Fetches one song. Picks up where a stopped download left off.
    suspend fun fetch(track: Track, http: OkHttpClient, api: Api, onProgress: (Long, Long) -> Unit = { _, _ -> }): Fetch {
        val name = track.id.replace(Regex("[^A-Za-z0-9]"), "_")
        val part = File(songs, "$name.part")
        var have = if (part.exists()) part.length() else 0L
        val request = Request.Builder().url(api.streamUrl(track.id)).apply {
            if (have > 0) header("Range", "bytes=$have-")
        }.build()
        try {
            http.newCall(request).execute().use { response ->
                when (response.code) {
                    401 -> return Fetch.SignedOut
                    404, 410 -> { part.delete(); return Fetch.Gone }
                    416 -> { part.delete(); return Fetch.Failed("The download restarted") }
                }
                if (!response.isSuccessful) return Fetch.Failed("Server said ${response.code}")
                val body = response.body ?: return Fetch.Failed("Empty reply")
                if (response.code == 200) have = 0L // the server sent the whole file
                val total = response.header("Content-Range")?.substringAfter("/")?.toLongOrNull()
                    ?: (body.contentLength().takeIf { it >= 0 }?.plus(have) ?: -1L)
                val ext = when (body.contentType()?.let { "${it.type}/${it.subtype}" }) {
                    "audio/flac", "audio/x-flac" -> "flac"
                    "audio/mpeg" -> "mp3"
                    "audio/mp4", "audio/x-m4a", "audio/aac" -> "m4a"
                    "audio/ogg", "audio/opus" -> "ogg"
                    "audio/wav", "audio/x-wav", "audio/wave" -> "wav"
                    else -> "audio"
                }
                var done = have
                var lastShown = 0L
                progress(track.id, done, total)
                body.byteStream().use { input ->
                    FileOutputStream(part, have > 0).use { out ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            currentCoroutineContext().ensureActive()
                            // Removed while it was arriving: stop and throw the piece away.
                            if (!_state.value.isWaiting(track.id)) {
                                out.close()
                                part.delete()
                                progress(null, 0, 0)
                                return Fetch.Done
                            }
                            val n = input.read(buffer)
                            if (n < 0) break
                            out.write(buffer, 0, n)
                            done += n
                            if (done - lastShown > 512 * 1024) {
                                lastShown = done
                                progress(track.id, done, total)
                                onProgress(done, total)
                            }
                        }
                    }
                }
                if (total > 0 && part.length() != total) return Fetch.Failed("The download was cut short")
                val file = File(songs, "$name.$ext")
                file.delete()
                if (!part.renameTo(file)) return Fetch.Failed("Couldn't save the file")
                saveCover(track.cover, http)
                // The album page's cover can be a different picture address from the songs'.
                _state.value.albums[track.albumId]?.cover?.let { saveCover(it, http) }
                update { s ->
                    if (!s.isWaiting(track.id)) {
                        file.delete()
                        s
                    } else s.copy(
                        saved = s.saved + (track.id to SavedSong(track.copy(starred = true), file.absolutePath, file.length(), System.currentTimeMillis())),
                        queue = s.queue.filter { it.id != track.id },
                        current = null, currentDone = 0, currentTotal = 0,
                    )
                }
                return Fetch.Done
            }
        } catch (e: IOException) {
            progress(null, 0, 0)
            return Fetch.Failed(e.message ?: "Connection dropped")
        }
    }

    // Gives up on a song the server can't supply, so the rest of the queue carries on.
    fun drop(id: String) = update { s -> s.copy(queue = s.queue.filter { it.id != id }, current = null, currentDone = 0, currentTotal = 0) }

    private fun saveCover(url: String?, http: OkHttpClient) {
        if (url.isNullOrBlank()) return
        val key = OfflineCovers.key(url)
        val file = File(covers, "$key.jpg")
        if (file.exists()) return
        val big = url.replace(Regex("/\\d+x\\d+-"), "/1000x1000-")
        runCatching {
            http.newCall(Request.Builder().url(big).build()).execute().use { r ->
                if (!r.isSuccessful) return
                val tmp = File(covers, "$key.tmp")
                r.body?.byteStream()?.use { input -> FileOutputStream(tmp).use { input.copyTo(it) } }
                tmp.renameTo(file)
            }
        }
        loadCovers()
    }

    companion object {
        const val WORK = "downloads"
    }
}
