// Songs kept on this phone, so they play with no signal. You pick them (an album, or one song);
// DownloadWorker fetches them one at a time, in the background, as the original files from
// the server. What's saved and what's still to fetch is kept in downloads/index.json, so it
// survives the app closing. Covers are saved too, for when you're offline.
// The songs themselves go where you choose in Settings: the app's own space on the phone, a
// memory card, or any folder you pick (through Android's folder picker, so other apps can see
// them). Each saved song remembers where it is, as a file path or a content:// address, so
// changing the place just moves them across in the background.
package com.aldarbs.lodestar.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.launch
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import kotlin.concurrent.thread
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

// Where downloaded songs go.
sealed interface Place {
    data object Phone : Place
    data object Card : Place
    data class Folder(val uri: Uri) : Place
}

// Moving saved songs to a new place: how many have gone across so far.
data class Moving(val done: Int, val total: Int)

class Downloads(private val context: Context, private val store: Store, private val say: (String) -> Unit) {
    private val root = File(context.filesDir, "downloads")
    private val songs = File(root, "songs")
    private val parts = File(root, "parts")
    private val covers = File(root, "covers")
    private val indexFile = File(root, "index.json")
    private val lock = Any()
    private val io = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _state = MutableStateFlow(DownloadState())
    val state: StateFlow<DownloadState> = _state.asStateFlow()

    private val _place = MutableStateFlow(readPlace())
    val place: StateFlow<Place> = _place.asStateFlow()
    private val _moving = MutableStateFlow<Moving?>(null)
    val moving: StateFlow<Moving?> = _moving.asStateFlow()
    private val moveLock = Any()
    @Volatile private var movingNow = false

    init {
        songs.mkdirs()
        parts.mkdirs()
        covers.mkdirs()
        // Half-fetched songs used to sit beside the finished ones; those just start again.
        songs.listFiles()?.forEach { if (it.extension == "part") it.delete() }
        val index = runCatching { json.decodeFromString<Index>(indexFile.readText()) }.getOrNull() ?: Index()
        // A file can go missing (cleared storage); forget those so they can be fetched again.
        // A song on a memory card that's been taken out is kept, for when it goes back in.
        val saved = index.saved.filter { here(it.file) != false }
        _state.value = DownloadState(
            saved = saved.associateBy { it.track.id },
            queue = index.queue,
            albums = index.albums.associateBy { it.id },
        )
        loadCovers()
        // Songs in a folder you picked are checked in the background, as that's slower.
        if (saved.any { isDocument(it.file) }) thread(isDaemon = true, name = "downloads-check") { checkFolderSongs() }
        // Carry on with a move that was cut short when the app closed.
        if (saved.any { !isInPlace(it.file) }) io.launch { moveAll() }
    }

    // --- Where songs live -------------------------------------------------------------------

    private fun readPlace(): Place = when (val p = store.downloadPlace) {
        null, "phone" -> Place.Phone
        "card" -> Place.Card
        else -> Place.Folder(Uri.parse(p))
    }

    // The memory card's own space for Lodestar, when a card is in.
    fun cardDir(): File? = context.getExternalFilesDirs(null).drop(1).filterNotNull().firstOrNull {
        runCatching { Environment.isExternalStorageRemovable(it) && Environment.getExternalStorageState(it) == Environment.MEDIA_MOUNTED }
            .getOrDefault(false)
    }?.let { File(it, "songs") }

    fun hasCard(): Boolean = cardDir() != null

    // Free space where downloads go now, when Android can tell.
    fun freeSpace(): Long? = when (_place.value) {
        Place.Phone -> songs.usableSpace
        Place.Card -> cardDir()?.let { it.mkdirs(); it.usableSpace }
        is Place.Folder -> null
    }

    fun folderName(uri: Uri): String? = runCatching { DocumentFile.fromTreeUri(context, uri)?.name }.getOrNull()

    private fun isDocument(location: String) = location.startsWith("content://")

    // Whether a saved song's file is there: true, false, or null when we can't tell yet
    // (a picked folder, or a memory card that's been taken out).
    private fun here(location: String): Boolean? {
        if (isDocument(location)) return null
        val file = File(location)
        if (file.exists()) return true
        return if (file.parentFile?.exists() == true) false else null
    }

    private fun isInPlace(location: String): Boolean = when (val p = _place.value) {
        Place.Phone -> location.startsWith(songs.absolutePath + "/")
        Place.Card -> cardDir()?.let { location.startsWith(it.absolutePath + "/") } ?: true
        is Place.Folder -> location.startsWith(p.uri.toString() + "/document/")
    }

    private fun treeOf(location: String): Uri? = runCatching {
        val uri = Uri.parse(location)
        DocumentsContract.buildTreeDocumentUri(uri.authority, DocumentsContract.getTreeDocumentId(uri))
    }.getOrNull()

    // Forgets songs that were deleted from a picked folder, but only when the folder itself can
    // be reached, so a card that's out or a lost permission doesn't wipe the list.
    private fun checkFolderSongs() {
        val reachable = mutableMapOf<Uri, Boolean>()
        val missing = _state.value.saved.values.filter { song ->
            if (!isDocument(song.file)) return@filter false
            val tree = treeOf(song.file) ?: return@filter false
            val ok = reachable.getOrPut(tree) { runCatching { DocumentFile.fromTreeUri(context, tree)?.canRead() == true }.getOrDefault(false) }
            ok && runCatching { DocumentFile.fromSingleUri(context, Uri.parse(song.file))?.exists() == false }.getOrDefault(false)
        }.map { it.track.id }.toSet()
        if (missing.isNotEmpty()) update { s -> s.copy(saved = s.saved - missing) }
    }

    private fun open(location: String): InputStream =
        if (isDocument(location)) context.contentResolver.openInputStream(Uri.parse(location)) ?: throw IOException("Couldn't open the song")
        else FileInputStream(location)

    private fun delete(location: String) {
        runCatching {
            if (isDocument(location)) DocumentsContract.deleteDocument(context.contentResolver, Uri.parse(location))
            else File(location).delete()
        }
    }

    private fun extensionOf(location: String): String {
        val name = if (isDocument(location)) runCatching { DocumentFile.fromSingleUri(context, Uri.parse(location))?.name }.getOrNull() else File(location).name
        return name?.substringAfterLast('.', "")?.takeIf { it.isNotEmpty() && it.length <= 5 } ?: "audio"
    }

    // A readable name for songs in a folder you picked, as other apps will show it.
    private fun niceName(track: Track): String =
        "${track.artist} - ${track.title}".replace(Regex("""[\\/:*?"<>|\u0000-\u001f]"""), "_").trim().take(120).ifEmpty { "Song" }

    private fun mimeOf(ext: String) = when (ext) {
        "flac" -> "audio/flac"
        "mp3" -> "audio/mpeg"
        "m4a" -> "audio/mp4"
        "ogg" -> "audio/ogg"
        "wav" -> "audio/wav"
        else -> "application/octet-stream"
    }

    // Puts a finished song where downloads go now, and says where it ended up. A file already
    // on the phone (a finished download) is moved rather than copied when it can be.
    private fun put(track: Track, ext: String, from: File?, open: () -> InputStream): String {
        val name = track.id.replace(Regex("[^A-Za-z0-9]"), "_")
        fun intoDir(dir: File): String {
            if (!dir.mkdirs() && !dir.isDirectory) throw IOException("Couldn't reach the place downloads go")
            val file = File(dir, "$name.$ext")
            file.delete()
            if (from != null && from.renameTo(file)) return file.absolutePath
            val tmp = File(dir, "$name.tmp")
            open().use { input -> FileOutputStream(tmp).use { input.copyTo(it, 64 * 1024) } }
            if (!tmp.renameTo(file)) { tmp.delete(); throw IOException("Couldn't save the file") }
            from?.delete()
            return file.absolutePath
        }
        return when (val p = _place.value) {
            Place.Phone -> intoDir(songs)
            Place.Card -> intoDir(cardDir() ?: throw IOException("The memory card isn't in the phone"))
            is Place.Folder -> {
                val tree = runCatching { DocumentFile.fromTreeUri(context, p.uri) }.getOrNull()?.takeIf { it.canWrite() }
                    ?: throw IOException("Lodestar can't reach your downloads folder. Choose it again in Settings.")
                val doc = tree.createFile(mimeOf(ext), "${niceName(track)}.$ext") ?: throw IOException("Couldn't save the song in your folder")
                try {
                    val out = context.contentResolver.openOutputStream(doc.uri) ?: throw IOException("Couldn't save the song in your folder")
                    out.use { o -> open().use { it.copyTo(o, 64 * 1024) } }
                } catch (e: Exception) {
                    doc.delete()
                    throw e as? IOException ?: IOException("Couldn't save the song in your folder")
                }
                from?.delete()
                doc.uri.toString()
            }
        }
    }

    // Changes where downloads go, and moves the songs already saved across to it.
    fun choose(place: Place) {
        if (place is Place.Folder) {
            runCatching {
                context.contentResolver.takePersistableUriPermission(
                    place.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                )
            }
        }
        store.downloadPlace = when (place) {
            Place.Phone -> "phone"
            Place.Card -> "card"
            is Place.Folder -> place.uri.toString()
        }
        _place.value = place
        io.launch { moveAll() }
    }

    // Moves saved songs that aren't where downloads go now, one at a time. A song that can't be
    // moved stays where it was, and still plays from there.
    private suspend fun moveAll() {
        synchronized(moveLock) { if (movingNow) return; movingNow = true }
        try {
            while (true) {
                val todo = _state.value.saved.values.filter { !isInPlace(it.file) }
                if (todo.isEmpty()) break
                val target = _place.value
                var moved = 0
                for (song in todo) {
                    currentCoroutineContext().ensureActive()
                    if (_place.value != target) break // you changed your mind: start again
                    _moving.value = Moving(moved, todo.size)
                    val location = try {
                        put(song.track, extensionOf(song.file), null) { open(song.file) }
                    } catch (e: Exception) {
                        _moving.value = null
                        say("Couldn't move all your downloads. ${e.message ?: ""}".trim())
                        return
                    }
                    var stillWanted = false
                    update { s ->
                        if (s.saved[song.track.id]?.file == song.file) {
                            stillWanted = true
                            s.copy(saved = s.saved + (song.track.id to song.copy(file = location)))
                        } else s
                    }
                    delete(if (stillWanted) song.file else location)
                    moved++
                }
                if (_place.value == target) {
                    if (moved > 0) say(if (moved == 1) "Moved 1 song" else "Moved $moved songs")
                    break
                }
            }
            letGoOfOldFolders()
        } finally {
            _moving.value = null
            movingNow = false
        }
    }

    // Hands back access to folders Lodestar no longer keeps songs in.
    private fun letGoOfOldFolders() {
        val current = (_place.value as? Place.Folder)?.uri
        val used = _state.value.saved.values.mapNotNull { if (isDocument(it.file)) treeOf(it.file) else null }.toSet()
        for (grant in context.contentResolver.persistedUriPermissions) {
            if (grant.uri != current && grant.uri !in used) {
                runCatching {
                    context.contentResolver.releasePersistableUriPermission(
                        grant.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                    )
                }
            }
        }
    }

    // --- The list of songs ------------------------------------------------------------------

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

    // The address the player opens for a saved song, or null to stream it instead.
    fun playable(id: String): String? {
        val location = _state.value.saved[id]?.file ?: return null
        if (isDocument(location)) return location
        return File(location).takeIf { it.exists() }?.let { Uri.fromFile(it).toString() }
    }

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
        val files = mutableListOf<String>()
        update { s ->
            for (id in gone) s.saved[id]?.let { files += it.file }
            val saved = s.saved - gone
            val left = saved.values.map { it.track.albumId }.toSet()
            s.copy(
                saved = saved,
                queue = s.queue.filter { it.id !in gone },
                albums = s.albums.filterKeys { it in left || s.queue.any { t -> t.albumId == it && t.id !in gone } },
            )
        }
        io.launch { files.forEach(::delete) }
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
        val files: List<String>
        synchronized(lock) {
            files = _state.value.saved.values.map { it.file }
            root.listFiles()?.forEach { it.deleteRecursively() }
            songs.mkdirs()
            parts.mkdirs()
            covers.mkdirs()
            _state.value = DownloadState()
            persist(_state.value)
        }
        OfflineCovers.files = emptyMap()
        io.launch {
            files.filter { isDocument(it) || !it.startsWith(root.absolutePath) }.forEach(::delete)
            cardDir()?.listFiles()?.forEach { it.delete() }
            letGoOfOldFolders()
        }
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
        val part = File(parts, "$name.part")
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
                val bytes = part.length()
                val location = try {
                    put(track, ext, part) { FileInputStream(part) }
                } catch (e: Exception) {
                    return Fetch.Failed(e.message ?: "Couldn't save the file")
                }
                saveCover(track.cover, http)
                // The album page's cover can be a different picture address from the songs'.
                _state.value.albums[track.albumId]?.cover?.let { saveCover(it, http) }
                update { s ->
                    if (!s.isWaiting(track.id)) {
                        io.launch { delete(location) }
                        s
                    } else s.copy(
                        saved = s.saved + (track.id to SavedSong(track.copy(starred = true), location, bytes, System.currentTimeMillis())),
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
