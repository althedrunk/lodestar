// Searching your stars: every word has to be in the song, artist or album name, ignoring
// case and accents, so "beyonce halo" finds Halo by Beyoncé.
package com.aldarbs.lodestar.data

import java.text.Normalizer

private fun plain(text: String) = Normalizer.normalize(text, Normalizer.Form.NFKD).replace(Regex("\\p{M}+"), "").lowercase()

fun searchWords(query: String): List<String> = plain(query).split(Regex("\\s+")).filter { it.isNotEmpty() }

fun Track.matches(words: List<String>): Boolean {
    if (words.isEmpty()) return true
    val hay = plain("$title $artist ${album ?: ""}")
    return words.all { it in hay }
}
