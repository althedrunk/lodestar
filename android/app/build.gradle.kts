plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Version from the build: CI passes the tag's number (android-v0.1.0 gives 0.1.0) and the run
// number, so every release installs over the last one.
val appVersionName = (project.findProperty("versionName") as String?) ?: "0.1.0-dev"
val appVersionCode = (project.findProperty("versionCode") as String?)?.toInt() ?: 1

android {
    namespace = "com.aldarbs.lodestar"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.aldarbs.lodestar"
        minSdk = 26
        targetSdk = 35
        versionCode = appVersionCode
        versionName = appVersionName
        // No server is built in: you type your own on the sign-in screen.
        buildConfigField("String", "DEFAULT_SERVER", "\"\"")
    }

    signingConfigs {
        create("release") {
            val store = System.getenv("LODESTAR_KEYSTORE")
            if (store != null) {
                storeFile = file(store)
                storePassword = System.getenv("LODESTAR_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("LODESTAR_KEY_ALIAS")
                keyPassword = System.getenv("LODESTAR_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        // Debug builds are only for the emulator screenshots, so they start at the stand-in
        // server (android/tools/shots/server.py) and never touch the real one.
        debug {
            buildConfigField("String", "DEFAULT_SERVER", "\"http://10.0.2.2:8099\"")
        }
        release {
            isMinifyEnabled = false
            signingConfig = if (System.getenv("LODESTAR_KEYSTORE") != null) signingConfigs.getByName("release") else null
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(project(":core"))

    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.animation:animation")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-process:2.8.7")
    implementation("androidx.navigation:navigation-compose:2.8.5")

    val media3 = "1.5.1"
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-session:$media3")
    implementation("androidx.media3:media3-datasource-okhttp:$media3")

    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-guava:1.9.0")
    implementation("io.coil-kt.coil3:coil-compose:3.0.4")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.0.4")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("androidx.documentfile:documentfile:1.0.1")
}
