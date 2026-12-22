// Cover pictures come from the catalogue at any size: ask for the one the screen needs.
package com.aldarbs.lodestar.ui

fun coverUrl(url: String?, size: Int): String? {
    if (url.isNullOrBlank()) return null
    return url.replace(Regex("/\\d+x\\d+-"), "/${size}x$size-")
}
