// Cover pictures for Android Auto. The car's screen can't fetch web addresses itself, so the
// browse lists point at content://com.aldarbs.lodestar.art/cover?u=<cover address>, and this
// hands over the picture: the downloaded copy if there is one, otherwise fetched once and
// kept in the app's cache.
package com.aldarbs.lodestar.playback

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.aldarbs.lodestar.BuildConfig
import com.aldarbs.lodestar.LodestarApp
import com.aldarbs.lodestar.data.OfflineCovers
import okhttp3.Request
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream

class ArtProvider : ContentProvider() {
    override fun onCreate() = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val url = uri.getQueryParameter("u") ?: throw FileNotFoundException()
        // Only pictures from the web; never anything on the phone by path.
        if (!url.startsWith("https://")) throw FileNotFoundException()
        OfflineCovers.find(url)?.let { return ParcelFileDescriptor.open(it, ParcelFileDescriptor.MODE_READ_ONLY) }
        val context = context ?: throw FileNotFoundException()
        val dir = File(context.cacheDir, "car-art").apply { mkdirs() }
        val file = File(dir, OfflineCovers.key(url) + ".jpg")
        if (!file.exists()) {
            val http = (context.applicationContext as LodestarApp).graph.http
            try {
                http.newCall(Request.Builder().url(url).build()).execute().use { r ->
                    if (!r.isSuccessful) throw FileNotFoundException()
                    val tmp = File(dir, file.name + ".tmp")
                    r.body?.byteStream()?.use { input -> FileOutputStream(tmp).use { input.copyTo(it) } }
                    tmp.renameTo(file)
                }
            } catch (e: java.io.IOException) {
                throw FileNotFoundException()
            }
            // Keep the cache small: the newest 300 pictures.
            dir.listFiles()?.sortedByDescending { it.lastModified() }?.drop(300)?.forEach { it.delete() }
        }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun getType(uri: Uri) = "image/jpeg"
    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0

    companion object {
        fun uriFor(cover: String?): Uri? = cover?.takeIf { it.startsWith("https://") }?.let {
            Uri.parse("content://${BuildConfig.APPLICATION_ID}.art/cover").buildUpon().appendQueryParameter("u", it).build()
        }
    }
}
