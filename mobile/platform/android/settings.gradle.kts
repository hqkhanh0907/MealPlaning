pluginManagement {
    if (!file("../../build/day/android/gradle-plugin").isDirectory) {
        throw GradleException(
            "day: build/day/android/gradle-plugin is missing. Run `day prepare` or " +
            "`day build -t android-material` in the project root first."
        )
    }
    includeBuild("../../build/day/android/gradle-plugin")
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
plugins {
    id("dev.daybrite.day.settings")
}
rootProject.name = "dayapp"
include(":app")
