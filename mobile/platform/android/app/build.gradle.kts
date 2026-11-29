plugins {
    id("dev.daybrite.day.android")
}

android {
    compileSdk = 37
    if (providers.environmentVariable("HEALTHMATE_ACCEPTANCE_BUILD").orNull == "1") {
        sourceSets.getByName("debug") {
            manifest.srcFile("src/lab/AndroidManifest.xml")
            res.srcDir("src/lab/res")
        }
    }
    defaultConfig {
        minSdk = 37
        targetSdk = 37
    }
}
