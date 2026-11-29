# HealthMate Android

The Rust Android app uses Day 0.7.14 and the shared HealthMate crates. Build from this directory using Rust 1.100.1, JDK 21, Android SDK 37, Android NDK r30, Gradle 9.7.1, cargo-ndk and the Day CLI. Add the `aarch64-linux-android` Rust target. Run `day build -t android-material` for the standard APK. Workspace dependencies are pinned by `Cargo.lock`.

The standard application ID is `com.healthmate.ai`. The client uses the HTTPS origin defined in healthmate-services. The previous Android application remains the default until the compatibility checks pass.

## Private acceptance build

Set `HEALTHMATE_LAB_PORT=38417` and `HEALTHMATE_ACCEPTANCE_BUILD=1` when invoking `day build -t android-material --flavor lab`. The non-default `lab-loopback` feature only accepts builds with Rust debug assertions. It restricts the lab transport to the emulator's loopback address. The Android debug overlay permits cleartext only for 127.0.0.1. Its separate package `com.healthmate.ai.lab` keeps test sessions and private databases isolated.

For a local test server on port 38417, use `adb -s SERIAL reverse tcp:38417 tcp:38417`. Install the APK printed by Day and launch its exported `dev.daybrite.day.bridge.DayActivity`. Day can reuse the APK output filename across flavors. Inspect the package ID before installing into a device.

The Android launcher images come from the existing Android app. The Inter typeface files are TrueType conversions of the project's four source WOFF2 files. The original license accompanies them in Android assets.
