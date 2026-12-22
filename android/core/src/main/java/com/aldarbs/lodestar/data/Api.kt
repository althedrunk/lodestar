// Talks to the Lodestar server. Every call runs off the main thread and throws ApiError with a
// message fit to show, or SignedOut when the session has ended.
package com.aldarbs.lodestar.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder

open class ApiError(message: String) : Exception(message)
class SignedOut : ApiError("Signed out")

val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

class Api(private val http: OkHttpClient, private val store: Store, private val onSignedOut: () -> Unit) {
    private val jsonType = "application/json".toMediaType()

    // Catalogue ids look like "dz:12345"; keep them as they are in paths.
    private fun seg(id: String) = id.replace(Regex("[^A-Za-z0-9:-]"), "")

    fun url(path: String) = store.server + path
    fun streamUrl(id: String) = url("/api/tracks/${seg(id)}/stream")
    fun previewUrl(id: String) = url("/api/preview/${URLEncoder.encode(id, "UTF-8")}")
    fun apkUrl() = url("/api/app/apk")

    private suspend fun call(path: String, verb: String = "GET", body: JsonObject? = null, signingIn: Boolean = false): String =
        withContext(Dispatchers.IO) {
            val request = Request.Builder().url(url(path)).apply {
                when {
                    body != null -> method(verb, body.toString().toRequestBody(jsonType))
                    verb == "GET" -> get()
                    else -> method(verb, ByteArray(0).toRequestBody(null))
                }
            }.build()
            val response = try {
                http.newCall(request).execute()
            } catch (e: IOException) {
                throw ApiError("Can't reach Lodestar. Check your connection.")
            }
            response.use {
                val text = it.body?.string() ?: ""
                if (it.code == 401 && !signingIn) {
                    onSignedOut()
                    throw SignedOut()
                }
                if (!it.isSuccessful) {
                    val message = runCatching { json.parseToJsonElement(text) as JsonObject }.getOrNull()
                        ?.get("error")?.jsonPrimitive?.content
                    throw ApiError(message ?: "Something went wrong (${it.code})")
                }
                text
            }
        }

    private suspend inline fun <reified T> get(path: String): T = json.decodeFromString(call(path))

    suspend fun session(): User? = json.decodeFromString<SessionReply>(call("/api/session")).user

    suspend fun signIn(username: String, password: String): User {
        val body = buildJsonObject { put("username", username); put("password", password) }
        return json.decodeFromString<SessionReply>(call("/api/session", "POST", body, signingIn = true)).user
            ?: throw ApiError("That username and password don't match")
    }

    suspend fun signOut() { runCatching { call("/api/session", "DELETE") } }

    // A new sign-in for another device (a TV), handed back to give to it. See Pairing.kt.
    suspend fun addDevice(name: String): DeviceLogin =
        json.decodeFromString(call("/api/devices", "POST", buildJsonObject { put("name", name) }))
    suspend fun devices(): List<Device> = get<DevicesReply>("/api/devices").devices
    suspend fun removeDevice(id: String) { call("/api/devices/${seg(id)}", "DELETE") }

    suspend fun home(): Home = get("/api/home")
    suspend fun library(): List<Track> = get<LibraryReply>("/api/library").tracks
    suspend fun discover(): DiscoverReply = get("/api/discover?tz=${URLEncoder.encode(java.util.TimeZone.getDefault().id, "UTF-8")}")
    // Several songs into your stars at once (Discover's Star all), up to 100.
    suspend fun starTracks(ids: List<String>): StarredMany =
        json.decodeFromString(call("/api/tracks/star", "POST", buildJsonObject { putJsonArray("ids") { ids.forEach { add(it) } } }))
    suspend fun search(q: String): SearchResults = get("/api/search?q=${URLEncoder.encode(q, "UTF-8")}")
    suspend fun album(id: String): AlbumDetail = get("/api/albums/${seg(id)}")
    suspend fun artist(id: String): ArtistDetail = get("/api/artists/${seg(id)}")

    suspend fun starTrack(id: String) { call("/api/tracks/${seg(id)}/star", "POST") }
    // Unstarring replies with when it happened, which Undo needs to put the stars back.
    suspend fun unstarTrack(id: String): Long? = json.decodeFromString<Unstarred>(call("/api/tracks/${seg(id)}/star", "DELETE")).removedAt
    suspend fun starAlbum(id: String) { call("/api/albums/${seg(id)}/star", "POST") }
    suspend fun unstarAlbum(id: String): Long? = json.decodeFromString<Unstarred>(call("/api/albums/${seg(id)}/star", "DELETE")).removedAt
    suspend fun restoreStars(trackIds: List<String>, removedAt: Long) {
        call("/api/stars/restore", "POST", buildJsonObject {
            put("removedAt", removedAt)
            putJsonArray("trackIds") { trackIds.forEach { add(it) } }
        })
    }
    suspend fun lookAgain(albumId: String) { call("/api/albums/${seg(albumId)}/look-again", "POST") }
    suspend fun findBetter(trackId: String) { call("/api/tracks/${seg(trackId)}/flac-check/better", "POST") }
    suspend fun keepCopy(trackId: String) { call("/api/tracks/${seg(trackId)}/flac-check/keep", "POST") }

    // Playlists, made from your stars (see Playlists.kt).
    suspend fun playlists(): List<Playlist> = get<PlaylistsReply>("/api/playlists").playlists
    suspend fun createPlaylist(name: String, trackIds: List<String>): Playlist =
        json.decodeFromString(call("/api/playlists", "POST", buildJsonObject { put("name", name); putJsonArray("trackIds") { trackIds.forEach { add(it) } } }))
    suspend fun changePlaylist(id: Int, name: String? = null, trackIds: List<String>? = null) {
        call("/api/playlists/$id", "PATCH", buildJsonObject {
            if (name != null) put("name", name)
            if (trackIds != null) putJsonArray("trackIds") { trackIds.forEach { add(it) } }
        })
    }
    suspend fun deletePlaylist(id: Int) { call("/api/playlists/$id", "DELETE") }
    suspend fun restorePlaylist(id: Int) { call("/api/playlists/$id/restore", "POST") }
    // at: before which song (from 0), or the end when it's left out.
    suspend fun addToPlaylist(id: Int, trackIds: List<String>, at: Int? = null) {
        call("/api/playlists/$id/songs", "POST", buildJsonObject {
            putJsonArray("trackIds") { trackIds.forEach { add(it) } }
            if (at != null) put("at", at)
        })
    }
    suspend fun removeFromPlaylist(id: Int, trackId: String) { call("/api/playlists/$id/songs/${seg(trackId)}", "DELETE") }

    suspend fun nowPlaying(id: String) { call("/api/tracks/${seg(id)}/now-playing", "POST") }
    suspend fun played(id: String, startedAt: Long) {
        call("/api/tracks/${seg(id)}/played", "POST", buildJsonObject { put("startedAt", startedAt) })
    }

    // Listening stats for a period: "30d", "year", "all" or a year like "2025".
    suspend fun stats(period: String, tz: String): Stats =
        get("/api/stats?period=${URLEncoder.encode(period, "UTF-8")}&tz=${URLEncoder.encode(tz, "UTF-8")}")

    // Lyrics for a song (time-synced where they exist), or null when there are none.
    suspend fun lyrics(track: Track): Lyrics? {
        val q = listOfNotNull(
            "title" to track.title, "artist" to track.artist, track.album?.let { "album" to it }, track.durationS?.let { "duration" to it.toString() },
        ).joinToString("&") { (k, v) -> "$k=${URLEncoder.encode(v, "UTF-8")}" }
        return get<LyricsReply>("/api/tracks/${seg(track.id)}/lyrics?$q").lyrics
    }

    // Play on: the TVs listening now, and sending one a command (see docs/api.md).
    suspend fun players(): List<RemotePlayer> = get<RemotePlayers>("/api/remote/players").players
    suspend fun command(playerId: String, body: JsonObject) { call("/api/remote/players/${seg(playerId)}", "POST", body) }

    // On a TV: the link guests use to add songs here, as it is or freshly made, and ending it.
    suspend fun openGuests(): GuestLink = json.decodeFromString(call("/api/remote/guests", "POST"))
    suspend fun closeGuests() { call("/api/remote/guests", "DELETE") }

    // The same list, live: onPlayers hears it at once and then each time a TV changes, until the
    // line drops (returns true) or the server is too old to have it (returns false). Blocks, so
    // call it off the main thread; cancelling the coroutine closes the line.
    suspend fun watchPlayers(onPlayers: (List<RemotePlayer>) -> Unit): Boolean = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(url("/api/remote/watch")).header("Accept", "text/event-stream").build()
        val open = stream.newCall(request)
        // Reading blocks, so cancelling has to cut the line itself.
        val cut = launch { try { kotlinx.coroutines.awaitCancellation() } finally { open.cancel() } }
        try {
            open.execute().use { response ->
                if (response.code == 404) return@withContext false
                if (response.code == 401) { onSignedOut(); throw SignedOut() }
                if (!response.isSuccessful) return@withContext true
                val source = response.body?.source() ?: return@withContext true
                var event = ""
                val data = StringBuilder()
                while (true) {
                    val line = source.readUtf8Line() ?: break
                    when {
                        line.startsWith("event:") -> event = line.removePrefix("event:").trim()
                        line.startsWith("data:") -> data.append(line.removePrefix("data:").trim())
                        line.isEmpty() -> {
                            if (event == "players") runCatching { json.decodeFromString<RemotePlayers>(data.toString()) }.getOrNull()?.let { onPlayers(it.players) }
                            event = ""
                            data.clear()
                        }
                    }
                }
            }
            true
        } catch (e: IOException) {
            true
        } finally {
            cut.cancel()
        }
    }
    // Lines that stay open as long as they like; only connecting has a time limit.
    private val stream by lazy { http.newBuilder().readTimeout(0, java.util.concurrent.TimeUnit.MILLISECONDS).build() }

    // Keep the music going: more of your songs that suit the ones just played (most recent first).
    suspend fun radio(seeds: List<String>, leaveOut: List<String>): List<Track> {
        val q = "seeds=" + URLEncoder.encode(seeds.take(10).joinToString(","), "UTF-8") + "&not=" + URLEncoder.encode(leaveOut.take(400).joinToString(","), "UTF-8")
        return get<RadioReply>("/api/radio?$q").tracks
    }

    suspend fun preferences(): Preferences = get("/api/preferences")
    suspend fun setQuality(quality: String): Preferences = setPreference("quality", quality)
    // "next-best" or "wait": what to do when there's no copy of the kind asked for.
    suspend fun setFallback(fallback: String): Preferences = setPreference("fallback", fallback)
    private suspend fun setPreference(key: String, value: String): Preferences =
        json.decodeFromString(call("/api/preferences", "PATCH", buildJsonObject { put(key, value) }))

    suspend fun latestApp(): AppRelease? = try {
        get<AppRelease>("/api/app/latest")
    } catch (e: SignedOut) {
        throw e
    } catch (e: ApiError) {
        null
    }
}
