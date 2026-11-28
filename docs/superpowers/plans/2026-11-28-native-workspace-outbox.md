# Freeze outbound workspace requests in Rust

## Call-site and regression map

| Caller                                     | Original behavior                                                                                                                                                            | Required check                                                                                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| MealPlanSyncWorker.doWork                  | A mismatched owner or generation ends the worker. A stopped or offline transfer may retry.                                                                                   | Keep the existing worker and vault identity checks.                                                                                                   |
| SyncEngine.Transfer.upload                 | Under SessionVault.whileCurrent, prepare one durable workspace request. Send it after leaving that lock.                                                                     | No network inside the SQLite transaction. Two concurrent workers must observe one operation ID and one frozen payload.                                |
| WorkspaceStore.prepare                     | Check the singleton revision, change counters and pending bytes. Return an existing pending operation before considering newer changes. A clean workspace returns no upload. | Reopen the file after a lost response and local edits. Verify identical frozen request bytes and pending version.                                     |
| SyncEngine.Transfer.resolveWorkout         | Bind a choice to the previous operation and conflict revision under the same vault lock.                                                                                     | A stale operation ID is a no-op. A matching operation generates a new UUID.                                                                           |
| WorkspaceStore.prepareResolution           | Remove an old resolution. If the frozen version is current, add server revision and explicit choices. Otherwise freeze current local rows without the stale choice.          | Preserve base revision, unrelated request extensions and mergeIndependent. Roll back on encoding or SQL failure.                                      |
| Rust client Store.prepare and Store.choose | Use SQLite IMMEDIATE transactions and the Rust protocol serializer.                                                                                                          | Lift the storage algorithm into the shared store. Keep the existing client's request bytes and error semantics.                                       |
| Workspace snapshots                        | Read only declared workspace tables and columns, ordered by each table's key. Private receipts, capture blobs and credentials are outside the upload.                        | Compare actual historical Java methods from 4ad88029 against the new native preparation. Test two owners, flavors, date fields and scalar JSON types. |
| Authority and failure                      | Android resolves the database from the captured vault session. The caller serializes auth and selection against account changes.                                             | Reject wrong bindings and absent databases without creating them. Preserve busy/retry behavior.                                                       |

## Implemented boundary

The JNI export is `Java_com_healthmate_ai_sync_WorkspaceStore_prepareOutboxNative`. Both the foreground transfer and the WorkManager worker already call `WorkspaceStore.prepare` under `SessionVault.whileCurrent`. The same lock still covers native preparation and conflict selection. Java supplies the directory and database binding from the captured native session. The bridge accepts no WebView arguments. Rust opens an existing account file without the SQLite create flag.

`healthmate_store::workspace_outbox` owns the table projection, singleton read, operation ID generation and pending update. It checks the schema and singleton inside an immediate transaction. The pending string and its local change version are written together. A second caller returns the committed request. A missing schema or locked file retains the native worker's existing retry classification.

The clients keep their wire encoders. Android uses its installed `org.json` formatting for a newly frozen request. The Rust client keeps its protocol serializer. An existing pending string bypasses encoding on both clients. The original Android cursor reads a null `pending_version` as zero. The Rust client keeps its original strict handling. Neither reader repairs that row during replay.

The storage crate adds no transport dependency. WorkManager scheduling, session refresh, HTTP, acknowledgement, remote adoption and status reporting keep their existing entry points. Acknowledgement can still request a current Java snapshot when rebasing edits after an upload.

## Reproducible checks

Run `cargo test --locked --manifest-path crates/healthmate-store/Cargo.toml --test workspace_outbox` for immutable payloads and transactional rollback. Run the same test name against `crates/healthmate-capacitor/Cargo.toml` for account isolation and concurrent workers. Run `cargo test --locked --manifest-path crates/healthmate-client-sync/Cargo.toml --test sync` for the client, including lost responses, reauthentication and account switches.

Run `python3 crates/healthmate-capacitor/tests/workspace_outbox_oracle.py` with JDK, Android SDK, Cargo and the project's cached Android JSON and SQLite JDBC artifacts. The harness compiles the actual preparation, singleton read, snapshot and transaction methods from commit `4ad88029`. A JDBC adapter supplies real SQLite cursors. A second host JVM calls the production JNI against a separate copy of the same schema. Each operation reopens its database. The comparison substitutes only independently generated UUIDs. It compares stored bytes, Java wire bytes, pending versions, change counters and all JSON fields.

The fixtures include Vietnamese text, quotes, slash, newline, nullable fields, fractional and exponential numbers, a revision above JavaScript's exact integer range and a historical pending operation with unknown fields. They exercise clean workspaces, busy queues, local edits after send, valid choices, stale choices and exact replay after a lost response.

`WorkspaceOutboxTest` is the Android instrumentation counterpart. It uses two isolated SQLCipher files and a private SessionVault. It exercises a stale generation and both conflict-choice branches without contacting a server.

## Verification results

The store and Capacitor suites passed four tests in total. All fifteen Rust client sync regressions passed. The historical Java/JNI oracle matched all four generated request bodies byte for byte after UUID substitution. It also verified the untouched pending string after a lost response.

A separate Android 17 device run executed `WorkspaceAcknowledgementTest` and `WorkspaceOutboxTest`. Both passed without skips. The APK SHA-256 was `a5fe5a724e43bef683e834e5ac14fd9421fd85856796a76bee7021ed4b19bcfd`. The instrumentation APK SHA-256 was `b81df7947686d3c638d95ca9380440171b0cec2d12d6558ba3003fadbe2b74de`. This verified SQLCipher and the vault gate on-device. The tests did not exercise a live production server.
