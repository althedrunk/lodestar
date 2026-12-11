package com.aldarbs.lodestar.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.aldarbs.lodestar.data.Look
import com.aldarbs.lodestar.tv.ui.TvRoot
import com.aldarbs.lodestar.ui.LodestarTheme
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle

class TvActivity : ComponentActivity() {
    private val graph get() = (application as TvApp).graph

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            // Always the night look on the TV, in your accent.
            val look by graph.store.look.collectAsStateWithLifecycle()
            LodestarTheme(Look("night", look.accent)) { TvRoot(graph, this) }
        }
    }
}
