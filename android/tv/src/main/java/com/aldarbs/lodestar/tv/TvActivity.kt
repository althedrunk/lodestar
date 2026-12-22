package com.aldarbs.lodestar.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.aldarbs.lodestar.data.Look
import com.aldarbs.lodestar.tv.ui.TvRoot
import com.aldarbs.lodestar.ui.LodestarTheme
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density

class TvActivity : ComponentActivity() {
    private val graph get() = (application as TvApp).graph

    // Back from another app or the TV's home screen: catch up on stars added elsewhere meanwhile.
    override fun onRestart() {
        super.onRestart()
        graph.backInView()
    }

    // Guests can only start music while Lodestar is what's showing (see TvRemote).
    override fun onStart() {
        super.onStart()
        graph.remote.onScreen = true
    }

    override fun onStop() {
        graph.remote.onScreen = false
        super.onStop()
    }

    // An album picked from Lodestar's row on the TV's home screen.
    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        TvHomeRow.albumFrom(intent)?.let(graph::playAlbum)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) TvHomeRow.albumFrom(intent)?.let(graph::playAlbum)
        setContent {
            // Always the night look on the TV, in your accent.
            val look by graph.store.look.collectAsStateWithLifecycle()
            // Every screen is laid out on a 1280 x 720 canvas (as in the mockups) and scaled to
            // fill the TV, whatever its resolution or density setting.
            val metrics = resources.displayMetrics
            val scale = maxOf(metrics.widthPixels, metrics.heightPixels) / 1280f
            CompositionLocalProvider(LocalDensity provides Density(scale, 1f)) {
                LodestarTheme(Look("night", look.accent)) { TvRoot(graph, this) }
            }
        }
    }
}
