import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// Release signing for Play uploads. The upload key never goes in git: put its details in
// apps/android/keystore.properties (gitignored, see keystore.properties.example) or in the
// TOKIZORA_UPLOAD_* environment variables. Without them, release builds come out unsigned.
val uploadKey = Properties().apply {
    rootProject.file("keystore.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
    mapOf(
        "storeFile" to "TOKIZORA_UPLOAD_STORE_FILE",
        "storePassword" to "TOKIZORA_UPLOAD_STORE_PASSWORD",
        "keyAlias" to "TOKIZORA_UPLOAD_KEY_ALIAS",
        "keyPassword" to "TOKIZORA_UPLOAD_KEY_PASSWORD",
    ).forEach { (key, env) -> System.getenv(env)?.let { setProperty(key, it) } }
}
val hasUploadKey = listOf("storeFile", "storePassword", "keyAlias", "keyPassword").all { !uploadKey.getProperty(it).isNullOrBlank() }

android {
    namespace = "app.hoshizora.tokizora"
    compileSdk = 37
    ndkVersion = "27.1.12297006"

    defaultConfig {
        applicationId = "com.hoshizora.tokizora.app"
        minSdk = 28 // UniFFI needs Reference.reachabilityFence
        targetSdk = 36
        // Play refuses a second upload with the same number: raise it with -PversionCode=N.
        versionCode = (findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // What scripts/build-android.sh builds; keeps JNA's other platforms out of the app.
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }

    signingConfigs {
        if (hasUploadKey) {
            create("upload") {
                storeFile = rootProject.file(uploadKey.getProperty("storeFile"))
                storePassword = uploadKey.getProperty("storePassword")
                keyAlias = uploadKey.getProperty("keyAlias")
                keyPassword = uploadKey.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            // No shrinking: JNA and the UniFFI bindings find their classes by name.
            isMinifyEnabled = false
            if (hasUploadKey) signingConfig = signingConfigs.getByName("upload")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures { compose = true }

    testOptions {
        // Robolectric draws the real screens (TabletTest, SyncScreenTest).
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            // The engine built for this computer by scripts/build-android.sh.
            it.systemProperty("jna.library.path", rootDir.resolve("../../target/release").canonicalPath)
        }
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)
    implementation(variantOf(libs.jna) { artifactType("aar") })

    testImplementation(libs.junit)
    testImplementation(libs.jna)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.robolectric)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)

    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.junit)
    debugImplementation(libs.compose.ui.test.manifest)
}
