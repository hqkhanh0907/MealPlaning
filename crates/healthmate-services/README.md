# Account, device and AI services

## Wiring the Android app

Initialize the standard Day Android host. Its Activity or Worker must initialize Day process services before reading the native keychain. Android reads and writes secrets with an app-specific AES key in Android Keystore after the first device unlock.

Use `production_accounts()` to sign in, register or restore an identity. Store the returned `SessionKey` alongside each scheduled sync request. Use `production_sync()` and that exact key in the Worker. The foreground and Worker constructors share `production_sessions()`. They use the account-specific database path from `healthmate-store`.

Run blocking network and SQLite operations on a worker thread. Pass the platform cancellation check to `SyncEngine::run`. Use `SyncReport::should_retry` for network or database unavailability. After logout, cancel the old session’s scheduled work and reminders. A queued callback carrying an old generation cannot adopt another account’s workspace.

The first native restore can import the previous Capacitor AES-GCM session. It reads the original Android Keystore alias and the encrypted file in the app's no-backup directory. Import preserves the owner, session generation and Groq key revision. A separate signed-out marker prevents the old file from restoring a signed-out account. Android must run the new package with the same application ID and signing identity to retain private storage during upgrade.

## AI proposals

Use `production_groq().status(&key)` before opening the key editor. Use its revision when saving or clearing the secret. Closing the editor leaves the secret as stored. The UI only receives presence and revision.

Call `production_ai().generate(&key, feature, &input, online, cancelled)` for a proposal. For food photos, pass `mealContext` and an `image` object with `mimeType` and raw base64 `data`. For nutrition and training features, use the existing feature input field names. The generator returns a proposal for review. Call `while_current` before applying it. Its callback must complete synchronously and must not re-enter session storage.

Android uses the configured personal Groq credential for text and photos. The server and account UI never receive this credential. Fake providers cover all seven features in tests. The legacy prompt oracle requires the repository's Node dependencies.

## Local Android acceptance

The separate lab application can enable the `lab-loopback` feature in a debug build. Call `lab_accounts(port)` and `lab_sync(port)` with the numeric port forwarded to the test server. These factories connect only to the Android loopback address. Production factories use the trusted HTTPS origin. Release builds reject the lab feature.
