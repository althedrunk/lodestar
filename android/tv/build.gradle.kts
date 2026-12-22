// Lodestar for Android TV: a separate, lighter app for the big screen, sharing :core with the
// phone app. No downloads or Android Auto; everything is built for a remote's D-pad.
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

val appVersionName = (project.findProperty("versionName") as String?) ?: "0.1.0-dev"
val appVersionCode = (project.findProperty("versionCode") as String?)?.toInt() ?: 1

android {
    namespace = "com.aldarbs.lodestar.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.aldarbs.lodestar.tv"
        minSdk = 26
        targetSdk = 35
        versionCode = appVersionCode
        versionName = appVersionName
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

    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("io.coil-kt.coil3:coil-compose:3.0.4")
    implementation("androidx.tvprovider:tvprovider:1.0.0")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.0.4")
    // Draws the sign-in QR code.
    implementation("com.google.zxing:core:3.5.3")
}
