// The server's replies, as the website sees them (web/src/api.ts). Fields the app doesn't use
// are left out; unknown ones are ignored, so the server can grow without breaking the app.
package com.aldarbs.lodestar.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray

@Serializable
data class Quality(val format: String? = null, val bitrate: Int? = null, val sampleRate: Int? = null, val bitDepth: Int? = null)

// The FLAC check's verdict, only sent when something looks wrong.
@Serializable
data class FlacFlag(val verdict: String = "")

@Serializable
data class TrackStage(val stage: String, val format: String? = null, val hires: Boolean = false, val progress: Double? = null)

@Serializable
data class Track(
    val id: String,
    val title: String,
    val artist: String,
    val artistId: String? = null,
    val disc: Int = 1,
    val number: Int = 0,
    val durationS: Int? = null,
    val albumId: String = "",
    val album: String? = null,
    val albumTrackCount: Int? = null,
    val cover: String? = null,
    val starred: Boolean = false,
    val starredAt: Long? = null,
    val state: String? = null,
    val quality: Quality? = null,
    val stage: TrackStage? = null,
    // dB to play it at for even volume (the server measures every song).
    val gain: Double? = null,
    // Below the quality chosen in Settings, and whether Lodestar is looking for better:
    // none, looking, none-found or kept.
    val short: Boolean = false,
    val upgrade: String? = null,
    val check: FlacFlag? = null,
) {
    val ready get() = state == "ready"
}

@Serializable
data class Album(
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
data class Waiting(val note: String? = null, val retryAt: Long = 0)

@Serializable
data class AlbumDetail(
    val id: String,
    val title: String,
    val artist: String,
    val artistId: String? = null,
    val type: String? = null,
    val year: Int? = null,
    val cover: String? = null,
    val trackCount: Int? = null,
    val durationS: Int? = null,
    val tracks: List<Track> = emptyList(),
    val waiting: Waiting? = null,
)

@Serializable
data class JumpBackIn(
    val id: String,
    val title: String,
    val artist: String,
    val year: Int? = null,
    val cover: String? = null,
    val trackCount: Int? = null,
    val starred: List<Track> = emptyList(),
)

// One entry of "Recently starred": a whole album, some of its songs, or a single song.
@Serializable
data class StarredItem(
    val kind: String,
    val id: String,
    val title: String,
    val artist: String,
    val cover: String? = null,
    val albumId: String? = null,
    val songs: Int? = null,
)

@Serializable
data class Home(val jumpBackIn: JumpBackIn? = null, val recentlyStarred: List<StarredItem> = emptyList(), val onRepeat: List<Track> = emptyList())

@Serializable
data class AlbumRef(val id: String, val title: String, val cover: String? = null)

@Serializable
data class SearchTrack(val id: String, val title: String, val artist: String, val durationS: Int? = null, val starred: Boolean = false, val album: AlbumRef? = null)

@Serializable
data class SearchAlbum(val id: String, val title: String, val artist: String, val type: String? = null, val cover: String? = null, val trackCount: Int? = null)

@Serializable
data class SearchArtist(val id: String, val name: String, val picture: String? = null)

@Serializable
data class SearchResults(val tracks: List<SearchTrack> = emptyList(), val albums: List<SearchAlbum> = emptyList(), val artists: List<SearchArtist> = emptyList())

@Serializable
data class ArtistTop(val id: String, val title: String, val durationS: Int? = null, val album: AlbumRef? = null)

@Serializable
data class ArtistAlbum(val id: String, val title: String, val type: String? = null, val year: Int? = null, val cover: String? = null)

@Serializable
data class ArtistDetail(
    val id: String, val name: String, val picture: String? = null, val top: List<ArtistTop> = emptyList(), val albums: List<ArtistAlbum> = emptyList(),
    // You and this artist, from your listening history (none when you've never played them).
    val history: ArtistHistory? = null,
)

@Serializable
data class HeardSong(val title: String, val at: Long, val listens: Int = 0)

@Serializable
data class ArtistMilestone(val n: Int, val title: String, val at: Long)

@Serializable
data class ArtistHistory(
    val listens: Int = 0, val minutes: Int = 0, val first: HeardSong, val last: HeardSong, val top: HeardTop,
    val milestones: List<ArtistMilestone> = emptyList(),
)

@Serializable
data class HeardTop(val title: String, val listens: Int = 0)

@Serializable
data class LibraryReply(val tracks: List<Track> = emptyList())

@Serializable
data class User(val name: String, val username: String)

@Serializable
data class SessionReply(val user: User? = null)

@Serializable
data class DiscoverLayoutItem(val id: String, val on: Boolean)

@Serializable
data class Preferences(val quality: String = "lossless", val fallback: String = "next-best", val discover: List<DiscoverLayoutItem> = emptyList())

// What the "If there's no copy of that kind" choice means for the quality picked, in words
// (the same wording as the website's Settings).
fun fallbackDetail(quality: String, fallback: String): String = when {
    fallback != "wait" -> "Lodestar takes the best copy it can find instead, even an MP3."
    quality == "hires" -> "Hi-Res FLAC first, then CD quality FLAC. If there's neither, Lodestar takes nothing and looks again every 12 hours."
    quality == "compact" -> "Only an MP3 will do. If there isn't one, Lodestar takes nothing and looks again every 12 hours."
    else -> "Only FLAC will do. If there isn't one, Lodestar takes nothing and looks again every 12 hours."
}

@Serializable
data class DiscoverSectionRaw(val id: String, val items: JsonArray = JsonArray(emptyList()), val title: String? = null)

@Serializable
data class DiscoverReply(val day: String = "", val sections: List<DiscoverSectionRaw> = emptyList())

@Serializable
data class DiscoverRelease(val id: String, val title: String, val type: String? = null, val cover: String? = null, val released: String = "", val artist: String, val artistId: String = "")

@Serializable
data class DiscoverSong(val id: String, val title: String, val artist: String, val artistId: String = "", val durationS: Int? = null, val album: AlbumRef? = null, val because: String = "")

// A song from your listening history in Discover: why it's there ("Played 40 times"), and
// whether it's in your stars already.
@Serializable
data class HistorySong(
    val id: String, val title: String, val artist: String, val artistId: String = "", val durationS: Int? = null, val album: AlbumRef? = null,
    val because: String = "", val listens: Int = 0, val lastPlayed: Long = 0, val starred: Boolean = false,
) {
    fun loose() = LooseSong(id, title, artist, durationS, album?.cover, album?.id, album?.title)
}

@Serializable
data class StarredMany(val starred: List<String> = emptyList())

@Serializable
data class DiscoverArtist(val id: String, val name: String, val picture: String? = null, val because: String = "")

@Serializable
data class ChartAlbum(val position: Int, val id: String, val title: String, val artist: String, val artistId: String = "", val cover: String? = null)

@Serializable
data class Unstarred(val removedAt: Long? = null)

@Serializable
data class AppRelease(
    val versionCode: Int,
    val versionName: String,
    val size: Long = 0,
    val at: Long = 0,
    // What's new in each version, newest first (android/whats-new.md).
    val changes: List<AppChange> = emptyList(),
)

@Serializable
data class AppChange(val version: String, val items: List<String> = emptyList())

// Version names like "0.2.0" (or a test build, "0.2.0-build.41") as numbers to compare.
private fun versionParts(name: String): List<Int>? =
    Regex("""^v?(\d+)\.(\d+)\.(\d+)""").find(name)?.groupValues?.drop(1)?.map { it.toInt() }

fun versionNewer(a: String, b: String): Boolean {
    val x = versionParts(a) ?: return false
    val y = versionParts(b) ?: return true
    for (i in 0..2) if (x[i] != y[i]) return x[i] > y[i]
    return false
}

// The changes between two versions: newer than `from`, up to and including `to`.
fun AppRelease.changesBetween(from: String, to: String): List<AppChange> =
    changes.filter { versionNewer(it.version, from) && !versionNewer(it.version, to) && it.items.isNotEmpty() }

// A song that may not be in your stars: search results, an artist's popular songs, Discover.
@Serializable
data class LooseSong(
    val id: String,
    val title: String,
    val artist: String,
    val durationS: Int?,
    val cover: String?,
    val albumId: String?,
    val albumTitle: String?,
)

@Serializable
data class DeviceLogin(val cookie: String, val session: String, val maxAgeDays: Int = 180, val user: User? = null)

@Serializable
data class Device(val id: String, val name: String, val createdAt: Long = 0, val lastSeen: Long = 0)

@Serializable
data class DevicesReply(val devices: List<Device> = emptyList())

// /api/stats, the parts the TV shows.
@Serializable
data class StatsTotals(val listens: Int = 0, val minutes: Int = 0, val artists: Int = 0, val songs: Int = 0, val albums: Int = 0)

@Serializable
data class StatsArtist(val name: String, val listens: Int = 0, val minutes: Int = 0, val id: String? = null, val picture: String? = null)

@Serializable
data class StatsSong(val title: String, val artist: String, val listens: Int = 0, val albumId: String? = null, val cover: String? = null)

@Serializable
data class StatsAlbum(val title: String, val artist: String, val listens: Int = 0, val id: String? = null, val cover: String? = null)

@Serializable
data class StatsStreak(val days: Int = 0, val from: String = "", val to: String = "")

@Serializable
data class StatsDay(val day: String = "", val listens: Int = 0)

// A round number reached: your Nth listen ("all"), an artist's Nth ("artist"), or the first
// time you heard an artist ("first").
@Serializable
data class Milestone(val kind: String, val n: Int = 0, val artist: String? = null, val title: String = "", val at: Long = 0)

@Serializable
data class StatsFacts(
    val daysListened: Int = 0, val perDay: Double = 0.0, val streak: StatsStreak = StatsStreak(),
    val busiestDay: StatsDay? = null, val topHour: Int? = null, val newArtists: Int? = null, val milestones: List<Milestone> = emptyList(),
)

@Serializable
data class Stats(
    val period: String = "",
    val years: List<Int> = emptyList(),
    val totals: StatsTotals = StatsTotals(),
    val artists: List<StatsArtist> = emptyList(),
    val songs: List<StatsSong> = emptyList(),
    val albums: List<StatsAlbum> = emptyList(),
    val facts: StatsFacts = StatsFacts(),
    val week: List<List<Int>> = emptyList(),
)

@Serializable
data class LyricLine(val at: Long, val text: String)

@Serializable
data class Lyrics(val synced: List<LyricLine>? = null, val plain: String? = null, val instrumental: Boolean = false)

@Serializable
data class LyricsReply(val lyrics: Lyrics? = null)

// Play on: a TV that's listening for your phone, and what it's playing.
@Serializable
data class RemoteTrack(val id: String, val title: String, val artist: String, val cover: String? = null, val durationS: Int? = null, val albumId: String? = null, val album: String? = null) {
    fun asTrack() = Track(id = id, title = title, artist = artist, durationS = durationS, albumId = albumId.orEmpty(), album = album, cover = cover)
}

@Serializable
data class RemoteState(
    val playing: Boolean = false, val track: RemoteTrack? = null, val positionMs: Long = 0, val at: Long = 0,
    val shuffle: Boolean = false, val repeat: String = "off", val preview: Boolean = false, val upNext: List<RemoteTrack> = emptyList(),
    val volume: RemoteVolume? = null,
    val sleep: RemoteSleep? = null,
)

// The TV's sleep timer: mode is minutes (endsInMs from when the TV said so), song or album.
@Serializable
data class RemoteSleep(val mode: String, val endsInMs: Long? = null)

// The TV's volume in its own steps. fixed: it can only be stepped up or down (the sound goes
// to a TV or amplifier that keeps the level), so there's no level to show.
@Serializable
data class RemoteVolume(val level: Int = 0, val max: Int = 15, val fixed: Boolean = false)

@Serializable
data class RemotePlayer(val id: String, val name: String, val state: RemoteState? = null, val ageMs: Long? = null)

@Serializable
data class RemotePlayers(val players: List<RemotePlayer> = emptyList())

@Serializable
data class RadioReply(val tracks: List<Track> = emptyList())

// The link behind the code guests scan on the TV: the page's path on your server, and when it ends.
@Serializable
data class GuestLink(val path: String, val expiresAt: Long)
