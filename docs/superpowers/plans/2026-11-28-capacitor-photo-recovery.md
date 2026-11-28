# Recover meal photos across Android process recreation

## Evidence and boundaries

The production camera service uses Capacitor Camera 8.1.0 getPhoto with a Vietnamese prompt, base64, quality 85, no editing and dimensions 1024 × 1024. The Dashboard currently creates the capture ID after inference. Its clock snapshot precedes the external activity. Explicit review can change the meal before saving. The existing repository uses the capture ID as dish ID inside a transaction.

The Android 17 evidence is in the shared capacitor-leptos-android17/Ket-qua.md and its Ma-nguon-va-bang-chung.zip archive. The archived source/host/scripts/bridge.js calls Camera.getPhoto for camera and Capawesome FilePicker.pickImages for gallery. It restored both after Home and process reclamation. The test records identified the original owner before external handoff. The lab displayed two synthetic users and stored attachments in IndexedDB. It did not run the production meal repository.

The pinned Camera Android legacy flow opens the stock camera through Capacitor startActivityForResult. Its gallery path instead registers a launcher on demand and closes over a PluginCall. Camera is a final Kotlin class. The Java LegacyCameraFlow exposes its constructor, single-photo openPhotos and result processing. These public implementation APIs can change when upgrading the pinned camera plugin.

## Regression map

| Boundary                | Acceptance                                                                                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Original prompt         | Preserve three Vietnamese actions, no editing, no automatic gallery save, correction of orientation, resize limits and quality.                                                                                                            |
| Correlation             | Persist a random request ID in the real Capacitor call's options before either external handoff. Each callback uses that call's restored options. Never infer a request ID from the current account or most recent capture.                |
| Before login            | Persist the vendor's bytes in the app-private ledger before returning any receipt. Restored JS events contain no image bytes.                                                                                                              |
| Identity                | Capture owner, database flavor, session generation, local date and original meal once. Reject other owners, database flavors and revoked sessions. Relogin by the same owner requires explicit consent before image access.                |
| Replay and cancellation | Duplicate results must not replace an image or reopen a terminal request. A cancelled or failed callback creates no meal. Staged photographs survive review failures or account switches until their owner saves or dismisses them.        |
| Saving                  | Save using the account database selected by the current vault. Commit the dish, completed planning row and local receipt in one SQLite transaction. Retry after process death without creating a second meal.                              |
| Platform                | Use existing Camera normalization and Capacitor's durable Activity call restoration for both sources. The gallery launcher builds the AndroidX system photo-picker intent. Keep the existing manifest permissions and plugin dependencies. |

## Runtime contract

`MealPlanPhoto.capture({ownerId,date,mealType})` allocates a UUID under the current native vault. It persists the owner, database name, session generation, local date and original meal before opening the prompt. A second capture in the same Activity is rejected while the first is outstanding. Another Activity can own a separate request. The adapter checks the vault again immediately before either external handoff.

The adapter uses public JVM methods from Capacitor Camera's `LegacyCameraFlow`. The stock camera receives its original capture intent with a request-specific output URI from the existing FileProvider. The adapter removes the empty vendor file only after verifying its URI and parent directory. For gallery, the override creates the AndroidX single-image picker intent and starts it through Capacitor's activity result API. The same vendor result processor handles orientation, JPEG compression, size and metadata for both. The adapter has no separate image decoder or camera implementation. During an SDK upgrade, recheck the public flow signatures, callback names, permission aliases and result encoding.

Capacitor persists the original options, including the capture ID. The camera output filename belongs exclusively to that request. Android's restored PluginCall therefore identifies its request even if a different task later captures another photo. Native code stores the normalized image in the private ledger before resolving the call. Both live and restored successes return only `captureId`. Cancellation returns `photo_cancelled`. Other external processing failures return `photo_capture_failed`. Neither route publishes the image through a restored event. After a successful camera result the adapter syncs the raw file, marks the UUID confirmed, and moves the source into private no-backup storage. Gallery results stream into a temporary private file and publish only after a successful sync. The normalized 1024-pixel vendor result is staged synchronously before the normalizer returns. If SQLite is unavailable, the confirmed private source remains recoverable. A subsequent owner-authorized read retries normalization. Cancellation removes only the originating request. A confirmed source survives decode failures until successful staging or explicit owner dismissal. A durable cancellation marker permits retry after a ledger failure. The bounded staging limit is 8 MiB of normalized image bytes.

Register `CameraCapture.listenForRestore()` during App initialization, before account restoration. It only increments `restoreVersion` for `MealPlanPhoto.capture`. On entering Dashboard or restoring an account, enumerate `pending(ownerId)` independently. `waiting` identifies an incomplete handoff. `ready` identifies a staged result. Requests have no application deadline. Their owner can explicitly dismiss a waiting or ready request. Never associate an anonymous event with the newest request.

`read(ownerId,captureId,confirmSameOwner)` returns image bytes only for the matching current vault owner and database. A changed generation requires explicit same-owner confirmation. A revoked session cannot view, discard or save. Preview reads do not consume the image. Account or AI failure leaves the review recoverable. `save(ownerId,captureId,mealType,portions,confirmSameOwner)` uses the originally captured date and the user's reviewed meal selection.

The account database commits the existing photo-meal rows and a SHA-256 fingerprint of the confirmed review in one transaction. The fingerprint covers date, meal, ordered portions, names, grams and nutrients. The local receipt table belongs to the account database and lies outside the sync table list. The ledger clears its private image only after the account commits. A committed receipt returns success even if secondary cleanup fails. An identical retry returns success. A changed meal or portion returns a conflict. On restart, the account receipt repairs interrupted cleanup. Repeating a save cannot resurrect a meal the user subsequently deleted.

## Verification

Run `cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test photo_capture` for host SQLite cases. The suite uses separate owner databases, process reopens, out-of-order callbacks, incorrect owners, rotated generations, revocation, source validation, duplicate and cancelled events. It forces a receipt insert failure and a failure after the account commit. The latter proves the next process erases the original private bytes without logging a second meal.

Run `ng test --watch=false --browsers=ChromeHeadless --include='src/app/core/services/camera/camera-capture.spec.ts'` for the Angular port. It covers early listener registration, wrong-owner metadata rejection, explicit read context, web prompt/format/quality and ordinary cancellation. PhotoCaptureReceiptTest verifies that private staging succeeds before a bridge reply contains only captureId. An injected storage error produces no success receipt. The Java adapter compiled against the project's actual vendor classes. The native library compiled for ARM64 with the production SQLCipher provider and 16 KiB alignment.

## Installed-device acceptance

1. Sign in as An, start the photo action, then choose gallery or camera. Record the package, current PID and original date/meal.
2. Leave the external Activity with Home so Android can save its state. Kill only the app's background process and verify PID absence.
3. Return to the originating task and complete the system picker with Done, or capture and confirm the camera photo.
4. Check that the restored event contains only the original opaque capture ID. Check that Bình cannot list, read, dismiss or save An's capture.
5. Sign in as An again. Require explicit consent before reading bytes from the prior login. Confirm the review and inspect one dish, one completed planned dish and one local receipt.
6. Repeat each external flow and press Back. Verify an empty ready list and zero new meal receipts. Repeat a saved result to verify idempotence.

These steps exercise Android background process reclamation. Force-stop, clearing app data and OS failure before Activity state was saved are distinct cases.

A process death before Android reports a result cannot prove that the user confirmed a camera image. The adapter does not expose an unconfirmed camera file. Interruption during the initial gallery copy can leave an incomplete temporary input. Recovery closes that request without exposing partial bytes. The gallery original remains under the provider's control. A completely unwritable filesystem can prevent recording even a failure marker. Restoring available storage and explicitly dismissing the waiting request remains possible.

## Installed Android 17 results

A fresh install ran on emulator 5712, API 37, ARM64 and 16 KiB pages. The APK SHA-256 was `094e923367aa4baf3d759ae0fcd9fbf5e7a90b59d2645445b969e16232502ab1`.

| Device observation                | Recorded result                                                                                                                                                            |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gallery after process reclamation | Android saved the Activity, the original PID disappeared, and the vault switched to Bình before selection. An later confirmed the 256 × 168 JPEG and saved one meal.       |
| Camera staging failure            | A SQLite trigger rejected the update to `ready`. The confirmed 74,654-byte camera source survived another process death. The ledger still held zero image bytes.           |
| Owner and login generation        | Bình's read attempts returned `photo_owner_changed` using either owner ID. An's new login required explicit confirmation. Recovery produced a 768 × 1024 JPEG.             |
| Failure after the meal commit     | Blocking private cleanup still returned save success. The account database contained one completed meal and one receipt.                                                   |
| Save retry                        | Repeating the confirmed review succeeded. Changing the grams or meal returned `photo_conflict`. Releasing the cleanup fault cleared the image without adding another meal. |
| Stock camera cancellation         | Back removed the request's camera files and created no receipt. An unrelated 28-byte control file retained its checksum.                                                   |

The camera used Android's emulated rear camera. Gallery input, accounts and AI replies were fixtures. The system picker, Activity restoration, SQLCipher and Keystore were real. The JVM test verified the receipt-only event shape. The device test verified owner access through the real bridge and Dashboard. It did not capture the raw restored event before the application consumed it. The draft rename check ran in Chrome.

The permanent local archive contains both APKs, input provenance, the checksums, the report and the reproduction harness. The ZIP SHA-256 is `a9b01b29f9e5a5cbcdd51d6838b989b44200e876aca2b43fa9718cb2e20c06f6`. [Device report](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/Ket-qua.md) · [Evidence archive](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/Bang-chung.zip) · [Provenance](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/provenance.json)

## Memory pressure after private capture

The independent read-only review found that Camera 8.1.0 reports an allocation failure with `Out of memory`. The old adapter handled that message as permanent corruption. The device run on APK `094e9233` covered storage failure. It did not induce heap exhaustion.

The revised adapter distinguishes `photo_low_memory` from `photo_invalid`. It keeps the private accepted source through either decode rejection. The normal vendor success path still applies its original settings. An explicit retry after memory pressure first reads the image bounds and subsamples during decoding. It reuses the vendor's orientation and aspect-ratio handling, with a 1024-pixel limit and JPEG quality 85. Each user action makes one decoding attempt.

Explicit owner dismissal releases a matching restored capture slot once the result has returned. A genuinely outstanding system Activity keeps its slot until its callback finishes. A rejected owner operation releases neither files nor the slot. [Original review](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/codex-rescue.log) · [Regression before the fix](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/memory-regression-red.log) · [Regression after the fix](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/memory-and-discard-final.log)

A second independent read-only review found the memory-pressure and restored-slot defects addressed in the revised source. It did not test an actual exhausted system heap or power loss. [Post-fix source review](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/codex-rescue-after-memory-fix.log)

## Android verification of the memory fix

The follow-up APK ran six instrumentation cases on emulator 5714, Android 17, with 16 KiB pages. All six methods executed and passed. The installed APK SHA-256 was `70da3ea149f12aa190177864909930547b1923b2fdb5663f8b278a83579a7bc9`.

The test injected the vendor's memory rejection while a private source existed. The next attempt used Android BitmapFactory, the vendor's EXIF correction and JPEG encoding. A 3200 × 1600 source rotated into a 400 × 800 image with the expected color positions. The restored-slot test used a real Android Bundle and the plugin's discard path. This test did not exhaust the device heap or replay the full system camera interaction. [Android results](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/android-memory-result.json) · [Instrumentation output](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/android-memory-instrumentation.log) · [Memory-fix evidence](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/Sua-bo-nho.zip)
