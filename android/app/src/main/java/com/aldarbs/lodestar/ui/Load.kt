package com.aldarbs.lodestar.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.aldarbs.lodestar.data.ApiError
import com.aldarbs.lodestar.data.SignedOut
import kotlinx.coroutines.CancellationException

class Loaded<T>(val data: T?, val error: String?, val reload: () -> Unit)

// Loads something for a screen, keeping what it had while it loads again.
@Composable
fun <T> rememberLoad(vararg keys: Any?, block: suspend () -> T): Loaded<T> {
    var data by remember { mutableStateOf<T?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(*keys, tick) {
        try {
            data = block()
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: SignedOut) {
            // The app is going back to sign-in.
        } catch (e: ApiError) {
            error = e.message
        } catch (e: Exception) {
            error = "Something went wrong"
        }
    }
    return Loaded(data, error) { tick++ }
}
