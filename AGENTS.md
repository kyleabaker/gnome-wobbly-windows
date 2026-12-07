# Agent & Contributor Guidelines

Guidelines for working on `gnome-wobbly-windows` (`gnome-wobbly-windows@kyleabaker.github.com`), a GNOME Shell `49`–`51` ESM extension licensed under `GPL-3.0-or-later`. See [ARCHITECTURE.md](ARCHITECTURE.md) for system design, diagrams, schema keys, and module boundaries, and [README.md](README.md) for end-user installation and nested Wayland dev commands.

## Essential Commands

Run all commands from the repository root:

- **Install dependencies:** `npm ci --ignore-scripts`
- **Format / check formatting:** `npm run format` / `npm run format:check`
- **Lint / autofix:** `npm run lint` / `npm run lint:fix`
- **Unit tests (Node.js with GJS mocks):** `npm test`
- **Property tests (Node.js / GJS):** `npm run test:fuzz` / `npm run test:fuzz:gjs`
- **Full integration tests (GJS GI + headless compositor + GTK4 Prefs):** `npm run test:integration`
- **Full local verify & zip package:** `make -f tools/Makefile`
- **Package only (when checks already ran):** `make -f tools/Makefile package`
- **Build and install locally:** `make -f tools/Makefile install`
- **Update dev dependencies:** `./tools/update` (keep dependency updates decoupled from `./tools/build` and always pass `--ignore-scripts` to `npm` installs/updates)

## DRY Methodology & Maintainability

- **Single source of truth for settings:** Define defaults, numeric ranges, rounding digits, and key mappings exclusively in [src/settings/data.js](src/settings/data.js) (`DEFAULT_SETTINGS`, `SETTINGS_RANGES`, `NUMERIC_SETTING_KEYS`, `BOOLEAN_SETTING_KEYS`) and keep them strictly synchronized with [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml](schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml).
- **Single source of truth for Preferences controls:** Register every UI control once in `PREFS_CONTROL_SPECS` ([prefs.js](prefs.js)). Derive rendering, reset targets, external `changed` sync (`CONTROL_SPEC_BY_KEY`), and `close-request` cleanup from it instead of duplicating key arrays.
- **Compose shared effect helpers:** Place shared `Clutter.DeformEffect` lifecycle logic in [src/effects/common.js](src/effects/common.js) (`isActorDestroyed`, `logEffect`, `readEffectSettings`, `startEffectTimeline`, `stopEffectTimeline`, `detachEffectActor`) rather than copy-pasting boilerplate between `WobblyEffect` and `ResizeEffect` or introducing deep inheritance hierarchies.
- **Factor repeated simulation loops:** Keep shared physics operations in private helpers (e.g., `WobblyModel._applyImmobileImpulse()` shared by `maximize()` and `unmaximize()`).
- **Centralize signal tracking:** In [extension.js](extension.js), register signals through `_connectSignal(emitter, signal, callback)` so `disable()` disconnects every subscription from a single list instead of maintaining parallel ID fields and disconnect blocks.
- **Import real modules in tests:** Integration tests must exercise production exports directly (e.g., [tests/integration/prefs-ui.mjs](tests/integration/prefs-ui.mjs) loads `Prefs` from `prefs.js`). Do not copy-paste production UI builders or logic into tests.
- **Avoid duplicate CI execution:** Keep packaging (`make -f tools/Makefile package`) separate from full local verification (`make -f tools/Makefile`) so CI workflows run formatting, linting, and tests exactly once.
- **Name constants clearly:** Replace unexplained magic numbers with descriptive, module-level constants (e.g., `MAXIMIZED_MIN_TILES`, `MAX_SUBSTEPS_PER_FRAME`, `MAX_RESIZE_DELTA`, `VELOCITY_EPSILON`, `FORCE_EPSILON`, `DIVERGENCE_LIMIT`, `MAX_ANCHOR_COORD`).
- **Remove dead scripts:** Delete superseded build/helper scripts rather than maintaining parallel deprecated copies.

## GNOME Shell & EGO Compliance Rules

- **Preserve strict process isolation:**
  - `extension.js` and `src/effects/*` run inside `gnome-shell` and must never import `gi://Gtk` or `gi://Adw`.
  - `prefs.js` runs inside `org.gnome.Extensions` and must never import `gi://Meta`, `gi://Clutter`, or Shell UI resources, and must never access `global` (enforced by [eslint.config.js](eslint.config.js)).
  - Keep `src/models/wobbly.js` and `src/settings/data.js` pure JavaScript with zero `gi://` imports so they remain testable under both Node.js and GJS.
- **Namespace every `GObject` class:** Always pass an explicit, unique `{ GTypeName: 'GnomeWobblyWindows...' }` object to `GObject.registerClass` to avoid colliding with other extensions in `gnome-shell`'s global, non-unloadable `GType` table.
- **Keep `enable()` / `disable()` clean and symmetric:**
  - Leave `"session-modes"` omitted in [metadata.json](metadata.json) so the extension stays restricted to `["user"]` and disables cleanly on lock screen (`unlock-dialog`).
  - Only invoke `this.disable()` at the start of `enable()` if already initialized (`if (this._settings)`).
  - In `disable()`, null `_settings`, `settingsData`, `_pendingSourceRects`, and `_grabbedActor`, disconnect all signals in `_signalConnections`, and destroy effects on all active window actors.
- **Do not leak references across lifetimes:**
  - In [prefs.js](prefs.js), disconnect `settings` `'changed'` handlers, call `Gio.Settings.unbind(...)`, and null every widget property attached to `this` inside `window`'s `close-request` handler, because `ExtensionPreferences` instances outlive individual dialog windows.
  - In `Clutter.DeformEffect` subclasses, snapshot sanitized settings via `readEffectSettings()` in `_init()` and never retain `settingsData` or `Gio.Settings` references on effect instances.
- **Manage actor and grab lifecycles defensively:**
  - Always check actor liveness via `isActorDestroyed(actor)` (`!actor || Boolean(actor.is_destroyed?.())`) rather than raw `actor.is_destroyed()`, because plain `Clutter.Actor` lacks `is_destroyed()`.
  - Track `_grabbedActor` across `grab-op-begin` / `grab-op-end` (handling null-window `grab-op-end` and `destroy` events).
  - Guard move-effect recreation on `size-changed` with `!effect.ended`.
  - Verify `Meta.SizeChange` operation type (`pending.op`) and actual geometry changes (`oldFrameRect` vs `targetRect`) before attaching maximize animations.
  - Destroy active effects on `Main.overview` `'showing'`, timeline `'completed'`, `vfunc_set_actor(null)`, and actor destruction.
- **Batch multi-key GSettings writes:** Use `runBatchedSettingsWrite()` ([src/settings/data.js](src/settings/data.js)) for multi-key mutations (`reconcileSettings`, Reset to Defaults). Never call `settings.delay()` directly on a long-lived `Gio.Settings` instance when cloning via `new_full` is possible, because GLib's `g_settings_delay()` is irreversible on that instance.
- **Keep distribution zips clean:** Exclude `*.compiled` (`schemas/gschemas.compiled`) and non-runtime repository files (`README.md`, `assets/`, docs, tests) from `dist/<uuid>.zip`. Never commit `schemas/gschemas.compiled` to Git. Always validate schemas with `glib-compile-schemas --strict`.
- **Use `"version-name"` in `metadata.json`:** Do not add a manual integer `"version"` field (managed by extensions.gnome.org).
- **Minimal runtime footprint:** Never add network requests, direct filesystem I/O, subprocess spawning (`Gio.Subprocess`, `GLib.spawn_*`), `eval()`, `new Function()`, dynamic `import()`, or raw Pango markup to runtime code. Debug logs must never emit window titles, `WM_CLASS`, or clipboard data.

## Numerical Safety & Main-Thread Performance

- **Validate finiteness and bounds:** Check `Number.isFinite(...)` on external coordinates, deltas, timeline progress, timestamps, and settings before performing physics or rendering math.
- **Guard reciprocals and denominators:** Require pixel-scale minimum dimensions (`w >= 1`, `h >= 1`) and finite denominators (`>= 1`) before dividing (`1 / width`, `1 / (h * h * w)`, etc.), and verify `Number.isFinite` on computed coordinates before writing `v.x` / `v.y`.
- **Safe dynamic lookups:** Use `Object.hasOwn(obj, key)` whenever indexing plain configuration objects with dynamic keys (e.g., `sanitizeNumericSetting`). Normalize `-0` to `0` on rounded results.
- **Handle `null` constructor arguments:** Default parameters (`params = {}`) do not catch `null`; use optional chaining (`params?.op`, `params?.settingsData`).
- **Avoid idle compositor churn:** Only call `wobblyModel.step()`, recalculate mesh vertices, and call `this.invalidate()` when `wobblyModel.movement` or `_dirty` is active. Cap per-frame substeps (`MAX_SUBSTEPS_PER_FRAME`), precompute static basis weights in `Float32Array`, and cache repeated per-frame deformation factors.
- **Keep offset state synchronized on divergence reset:** When `WobblyModel` resets to its rest grid (`resetOccurred`), clear corresponding effect translation offsets (`deltaX`, `deltaY`).
- **Bound any recursive traversal:** If adding tree-walking utilities, guard `typeof node === 'object'`, validate type checks (`typeof type === 'function'`), track visited nodes with a `Set`, and enforce a depth cap.

## Preferences UI & Accessibility

- Use Libadwaita rows (`Adw.SwitchRow`, or `Adw.ActionRow` paired with `set_activatable_widget`) so keyboard `Enter`/`Space` and row clicks activate controls.
- Prefer responsive sizing (`hexpand: true`, modest minimum widths such as `240`) over wide rigid widget dimensions.
- Keep open widgets synchronized with external `gsettings` / `dconf` modifications via `Gio.Settings.bind` or `settings.connect('changed', ...)`.
- Use symbolic icon names (`*-symbolic`) when adding icons to GTK4/Libadwaita chrome.

## Code Style, Formatting & Licensing

- Use ES2022 ESM (`"type": "module"`) with `'use strict';`.
- Follow [.prettierrc](.prettierrc) (semicolons, single quotes, ES5 trailing commas, 80-character `printWidth`, 2-space indent, `@prettier/plugin-xml` for `.xml`). Prettier checks `*.{js,mjs,ts,xml,html,json,css,scss,yaml,yml,md}` — run `npm run format:check` after editing code, schemas, workflows, or Markdown.
- Follow [eslint.config.js](eslint.config.js) (`@eslint/js` recommended + `prettier/prettier: error`). Do not declare non-existent runtime globals (such as legacy `_` for gettext).
- Preserve existing copyright attributions and GPL-3.0-or-later license headers with `https://www.gnu.org/licenses/` links (and keep the upstream Novell/MIT header in [src/models/wobbly.js](src/models/wobbly.js)).

## Documentation & Schema Hygiene

- Every GSettings `<key>` must define both `<summary>` and a meaningful, non-empty `<description>`. Document non-obvious type choices (such as `"d"` doubles used for integer tile counts).
- Keep JSDoc annotations accurate to real runtime contracts, including nullable unions (`Clutter.Actor | Meta.WindowActor | null`) and `@returns` tags.
- Document non-obvious GNOME Shell / Mutter behaviors inline or in JSDoc (e.g., why `vfunc_modify_paint_volume` returns `false`, why `runBatchedSettingsWrite` isolates `delay()`).
- Keep documentation Wayland-accurate for GNOME Shell `49`–`51` (do not reintroduce obsolete Xorg `Alt+F2 -> r` instructions).
- Update [ARCHITECTURE.md](ARCHITECTURE.md) when changing modules, signals, GSettings keys, build targets, or test layers.

## Testing, Shell Scripts & CI/CD

- Add or update unit tests in `tests/*.test.js` for behavioral changes and keep [tests/helpers/gjs-mocks.js](tests/helpers/gjs-mocks.js) enums and signatures aligned with real Mutter `49`–`51` typelibs (e.g., `Meta.SizeChange` `0`–`4`).
- Extend [tests/fuzz/property-fuzz.mjs](tests/fuzz/property-fuzz.mjs) when adding settings keys or pure physics invariants; keep PRNG seeding deterministic and compatible with both Node.js and GJS.
- Write Bash scripts with `set -euo pipefail`, double-quoted variables, paths resolved from `BASH_SOURCE[0]` (not `$PWD`), `mktemp -d` for temporary directories, strict regex validation for metadata fields (`uuid`, `version-name`), and script-level `trap cleanup EXIT INT TERM` (avoid relying on function-local `trap ... RETURN` under `set -e`).
- Pin GitHub Actions in `.github/workflows/*.yaml` to full 40-character commit SHAs with version comments, use minimal `permissions`, prefer preinstalled `gh` CLI over unnecessary write-scoped third-party actions, and validate extracted metadata before writing to `$GITHUB_OUTPUT`.
- Before finishing a task, run `npm run format:check`, `npm run lint`, `npm test`, and `npm run test:fuzz` (and `npm run test:integration` when changes affect GI bindings, compositor lifecycle, or preferences UI).
