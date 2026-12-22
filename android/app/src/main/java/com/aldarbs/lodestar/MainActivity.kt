package com.aldarbs.lodestar

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aldarbs.lodestar.ui.LodestarTheme
import com.aldarbs.lodestar.ui.Root

class MainActivity : ComponentActivity() {
    private val graph get() = (application as LodestarApp).graph

    // Debug builds: `am start ... --es shot <command>` from the screenshot script.
    private fun steer(intent: Intent?) {
        // A TV's sign-in code, opened from the camera (lodestar://pair?...).
        com.aldarbs.lodestar.data.PairCode.parse(intent?.data)?.let { graph.tvRequest.value = it }
        if (BuildConfig.DEBUG) intent?.getStringExtra("shot")?.let(graph::shot)
    }

    // Playing on a TV, the volume buttons turn the TV up and down instead of the phone.
    override fun onKeyDown(keyCode: Int, event: android.view.KeyEvent): Boolean {
        val up = keyCode == android.view.KeyEvent.KEYCODE_VOLUME_UP
        if ((up || keyCode == android.view.KeyEvent.KEYCODE_VOLUME_DOWN) && graph.playOn.target.value != null) {
            graph.playOn.stepVolume(up)
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        steer(intent)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        steer(intent)
        // Android 13 and later ask before showing the playing notification.
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        setContent {
            val look by graph.store.look.collectAsStateWithLifecycle()
            SideEffect {
                val bars = WindowCompat.getInsetsController(window, window.decorView)
                bars.isAppearanceLightStatusBars = look.theme == "day"
                bars.isAppearanceLightNavigationBars = look.theme == "day"
            }
            LodestarTheme(look) { Root(graph, this) }
        }
    }
}
