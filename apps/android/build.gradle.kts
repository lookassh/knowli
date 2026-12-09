import java.util.Properties

plugins {
    id("com.android.application") version "9.1.1"
}

// Adres serwera Umiem! nie trafia do publicznego repo: podaj go w local.properties
// (umiem.url=https://…) albo jako -Pumiem.url=https://….
val localProps = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
fun prop(name: String): String? = (findProperty(name) as String?) ?: localProps.getProperty(name)

val umiemUrl = prop("umiem.url")
    ?: throw GradleException("Brak umiem.url (https://…) w apps/android/local.properties albo -Pumiem.url")
require(umiemUrl.startsWith("https://")) { "umiem.url musi zaczynać się od https:// (mikrofon w WebView wymaga HTTPS)" }

android {
    namespace = "app.umiem.android"
    compileSdk = 36
    buildFeatures { resValues = true } // AGP 9 wyłącza resValue domyślnie

    defaultConfig {
        applicationId = "app.umiem.android"
        // 29+: WebView to osobny pakiet, więc blokada Chrome w Family Link go nie dotyczy.
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        resValue("string", "umiem_url", umiemUrl.trimEnd('/') + "/")
    }

    val keystore = prop("umiem.keystore")
    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = file(keystore)
                storePassword = prop("umiem.keystorePassword")
                keyAlias = prop("umiem.keyAlias")
                keyPassword = prop("umiem.keyPassword")
            }
        }
    }

    buildTypes {
        release {
            // R8: zaciemnienie i usunięcie nieużywanego kodu; brak refleksji i mostu JS, więc bez własnych reguł.
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            if (keystore != null) signingConfig = signingConfigs.getByName("release")
        }
    }
}
