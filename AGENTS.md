# AGENTS.md

This file provides guidance to Codex (claude.ai/code) when working with code in this repository.

## Release Status

The app has no public release, real users, or real user data. Entity and schema changes may recreate test data without a legacy data migration. Khanh will update this status when real users join.

## Visual QA Evidence

Build the current source and install that APK on Android before every UI audit. Capture new screenshots in the same run. Record the source revision, local changes, APK SHA-256, emulator, and capture time.

Use only that run's screenshots to assess the current UI. Keep screenshots outside the repository. If a fresh capture fails, mark the screen unverified.

## Temporary Android Labs

Keep working AVDs separate from evidence in temporary and visualization labs.

- Run at most two emulators at the same time. Count them with `pgrep -f 'qemu-system-aarch64.* -avd'` before you start one. If two are running, wait.
- Reuse a shared AVD from `~/.android/avd` with `emulator -avd <name> -read-only` when the lab does not need its own device state.
- Create a private AVD only for clean-install, upgrade, reboot, and restore labs.
- For a temporary private lab, run `python3 scripts/android_lab.py run --bytes <peak-growth-bytes> -- <lab-command>`. Use the printed lab directory for evidence.
- The command receives `ANDROID_AVD_HOME` for disposable disks and `ANDROID_LAB_DIR` for evidence. Stop your emulator before reporting success.
- The runner reclaims passed disks and retries interrupted cleanup on the next run. Use `python3 scripts/android_lab.py recover` to retry immediately.
- If another test needs this disk for recovery, record the reference in `$ANDROID_LAB_DIR/keep-avd`. Remove the marker after releasing that dependency.
- Visualization labs must use the same capacity and release checks at allocation and verified handback. Keep shared restore sources and failed disks.
- When a lab fails, keep its AVD and write the path in the handoff.
- Do not stop an emulator or delete a directory that a different session created.
- These rules apply to the session that created the lab. Dev sub-agents stay under rule R3 in `.claude/instructions/dev.agent.md`.

## Prerequisites
- **Node.js:** 22 LTS (`node -v`)
- **Java (JDK):** 21 LTS — required for Android build (`java -version`)
  - macOS: `export JAVA_HOME=$(/usr/libexec/java_home -v 21)`
  - AGP 8.13 + Gradle 8.14 support Java 17–24. Java 25+ not supported.
- **Android SDK:** API 36 (compileSdk 36, minSdk 24)

## Build and Test Commands
- **Install dependencies:** `npm install`
- **Development server:** `ionic serve` (Angular dev server with Ionic)
- **Build web:** `ionic build` or `ng build`
- **Build production:** `ionic build --prod`
- **Linting:** `ng lint`
- **Format check:** `npm run format:check`
- **Run all tests:** `ng test`
- **Android development:**
  - `npx cap add android` (first time)
  - `npx cap sync android` (sync web → Android)
  - `npx cap run android` (run on device/emulator)
  - `cd android && ./gradlew assembleRelease` (build APK)

## Code Architecture
### Overview
HealthMate AI is an offline-first Angular 21 + Ionic 8 mobile app built with Capacitor (Android only). It uses a local SQLite database with dual implementations (sql.js WASM for web/tests and @capacitor-community/sqlite for Android native).

**Angular 21 features available:**
- Signal Forms (`@angular/forms/signals`) — stable, planned for adoption (see `docs/5-development/signal-forms-migration-plan.md`).
- Default control-flow syntax (`@if`, `@for`, `@switch`).
- `inject()` everywhere; constructor DI deprecated for new code.

### Core Structure
```
src/app/
├── app.component.ts          # Root: IonApp + IonRouterOutlet
├── app.routes.ts              # Top-level routes (onboarding, settings, tabs)
├── core/                      # Singleton services, stores, guards
│   ├── services/database/     # DatabaseService abstract + WebDatabaseService + schema
│   ├── repositories/          # Data access layer
│   ├── stores/                # Angular Signals state management
│   └── models/                # TypeScript interfaces
├── shared/                    # Reusable components, pipes, directives
├── features/                  # Feature pages (lazy loaded)
│   ├── dashboard/             # Tab 1: Tổng quan
│   ├── calendar/              # Tab 2: Lịch ăn
│   ├── management/            # Tab 3: Quản lý nguyên liệu & món
│   ├── fitness/               # Tab 4: Tập luyện
│   ├── settings/              # Push page (not a tab)
│   └── onboarding/            # First-run wizard
└── tabs/                      # Tab bar wrapper (4 tabs)
```

### Coding Guidelines
- **Language:** TypeScript in strict mode. No `any` allowed.
- **Components:** Standalone Angular components (no NgModule). **All components MUST use external `templateUrl` + `styleUrl` — inline `template:` / `styles:` is forbidden** (project convention PC-1 binary, no exceptions; see `docs/4-architecture/coding-conventions.md` §2.2).
- **Styling:** Ionic CSS custom properties via `src/theme/variables.scss`. **App is light-only** as of v0.2.1 (Story 2.6) — do not introduce dark palette tokens, `prefers-color-scheme`, or theme switching.
- **State Management:** Angular Signals — `signal()`, `computed()`, `effect()`.
- **Routing:** Lazy-loaded feature routes via `loadChildren()` / `loadComponent()`.
- **Database:** All data goes through Repository → DatabaseService abstraction.
- **Icons:** Use `addIcons()` from ionicons in component constructor + `IonIcon` in template.
- **Imports:** Ionic standalone components imported individually (e.g., `IonButton`, `IonContent`).
- **Naming Style:** Project đã migrate xong sang **Style 2025** (Phase C refactor 2026-04-28). KHÔNG dùng suffix `.component.ts`/`.service.ts`/`.pipe.ts`/`.directive.ts`; KHÔNG dùng class suffix `Component`/`Service`/`Pipe`/`Directive`. Mọi file mới MUST tuân thủ. Xem `docs/4-architecture/coding-conventions.md` §1.
- **Selectors:** Always prefix with `app-` (e.g., `app-user-profile`).
- **Folders:** Component used by ≥ 2 features → `shared/components/`. Single-feature components → `features/<x>/components/<name>/`. Do NOT create empty placeholder folders.

> Full conventions: `docs/4-architecture/coding-conventions.md`. Current vs Target structure: `docs/4-architecture/architecture.md` §2.

### Form Inputs (MANDATORY)
ALL text/number/select inputs across the app MUST use the canonical floating-label pattern defined in `src/theme/form-field.scss`. See `docs/3-design/design-system.md` §8.6.

Required markup:
```html
<div class="input-wrapper" [class.invalid]="hasError">
  <label class="input-label" [class.invalid]="hasError">Label</label>
  <input class="input-native" type="..." />
</div>
```

For select-like triggers, use `<button class="picker-trigger--floating">` inside the same `.input-wrapper`.

DO NOT:
- Create alternative input patterns (`.field > input`, `ion-item` wrappers, custom `.form-row`, stacked `<label><span/><input/></label>`).
- Inline input styles in component `.ts` files.
- Use `ion-input` standalone without the wrapper.

If a deviation is genuinely needed, update §8.6 first AND get explicit user approval — never silently add a new pattern. The Node guard at `scripts/check-form-input-pattern.mjs` runs on `npm run check:form-pattern` and is wired into `npm run build`.

### Design Tokens (MANDATORY)

ALL `color`, `background`, `background-color`, and `font-size` declarations in `*.scss` / `*.css` MUST use a `var(--*)` token defined in `src/theme/variables.scss`. Raw hex (`#abc`, `#aabbcc`), `rgb(...)`, `rgba(...)`, `hsl(...)`, named colors (`white`, `red`), and `<n>px` font-sizes are forbidden. References: `docs/3-design/design-system.md` §2 (color palette) and §6 (typography scale).

Allowed non-token values: `inherit`, `transparent`, `currentColor`, `unset`, `initial`, `0`, and any value already wrapped in `var(...)` (including fallback chains).

Escape hatch — for genuinely intentional brand/data-viz colors that have no semantic token (e.g. category palette in `list-card.scss`, inverse-sage dark variants in `segment-control.scss`), append a one-line justification comment on the same line, the line above, or inside the multi-line value:

```scss
background: rgba(168, 85, 68, 0.1); // allow-hardcode: data-viz category 1 (DS §2.7)
```

The reason is mandatory. Bare `// allow-hardcode` without explanation is rejected by review.

Verify with `npm run check:design-tokens`. The app is light-only (Story 2.6); historical dual-theme test guidance was removed.

### Architecture Guards (CI-enforced)

Seven Node guards run on every `npm run build`, every `git commit` (via Husky pre-commit), and on GitHub Actions for `push` / `pull_request`:

| Script | Purpose | Reference |
|--------|---------|-----------|
| `scripts/check-form-input-pattern.mjs` | Floating-label form pattern (no stacked `<label class="field">`, no inline `.input-wrapper`, no `.picker-trigger` without `--floating`). | design-system §8.6 |
| `scripts/check-pc1-external-templates.mjs` | PC-1 binary rule — every `@Component` MUST use external `templateUrl` + `styleUrl`; inline `template:` / `styles:` forbidden. | coding-conventions §2.2 |
| `scripts/check-style-2025-naming.mjs` | No `.component.ts` / `.service.ts` / `.directive.ts` / `.pipe.ts` file suffix; no `Component` / `Service` / `Directive` / `Pipe` class suffix. | coding-conventions §1 |
| `scripts/check-design-tokens.mjs` | All `color` / `background` / `background-color` / `font-size` use `var(--*)` tokens; raw literals require `// allow-hardcode: <reason>` escape. | design-system §2 / §6 |
| `scripts/check-macro-naming.mjs` | Full English macro names in UI surface code (`src/**/*.{html,ts,scss}`). Forbids `P:`/`C:`/`F:` abbrevs, singular `Carb`, and Vietnamese `Chất xơ` — must be `Protein` / `Carbs` / `Fat` / `Fiber`. Escape hatch: `// allow-macro-naming: <reason>`. | design-system §2.6.1 |
| `scripts/check-status-ssot.mjs` | Story status SSOT — `sprint-status.yaml` is the single source. Forbids placeholder `<this-story>` / `<TBD>` / `<commit-sha>` and forbids `story-key: status` pairs in non-SSOT docs. | investigation 2026-05-08 §G1 |
| `scripts/check-no-dark-mode.mjs` | Light-only invariant (Story 2.6). Forbids `dark mode`, `prefers-color-scheme`, `[data-theme="dark"]`, `@include dark-root`, `@use dark-mode` in canonical docs/source. Historical record: `docs/6-decisions/superseded-features.md`. | investigation 2026-05-08 §G2 |

Run all guards manually: `npm run check:guards`.

### Key Conventions
- Vietnamese labels in UI (Tổng quan, Lịch ăn, Quản lý, Tập luyện, Cài đặt)
- UUID v4 for all primary keys
- snake_case for DB columns, camelCase for TypeScript
- ISO 8601 strings for timestamps in SQLite
