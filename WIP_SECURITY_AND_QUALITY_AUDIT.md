# Security, EGO Compliance & Architecture Audit: `gnome-wobbly-windows`

> [!NOTE]
> **Target Scope:** Full repository audit of `gnome-wobbly-windows` (`gnome-wobbly-windows@kyleabaker.github.com`), targeting GNOME Shell `49`, `50`, and `51` ([metadata.json:7](file:///home/kylebaker/dev/git/gnome-wobbly-windows/metadata.json#L7)). Verified against all repository files and GNOME Shell 51.0 / GJS 1.90.0 GI typelibs.

---

## 1. Executive Threat Model & Attack Surface Map

### 1.1 Trust Boundaries

```mermaid
flowchart LR
  subgraph Untrusted["Lower-Privilege / External Inputs"]
    Client["Wayland / Xwayland Client Windows\n(Geometry, Maximize/Resize/Fullscreen Events)"]
    Pointer["Input Pointer Coordinates\n(global.get_pointer)"]
    Dconf["User Session dconf / GSettings\n(9 schema keys)"]
    Supply["GitHub Releases / npm / Metadata\n(Build, CI/CD & Install Scripts)"]
  end

  subgraph PrefsProc["Preferences Process (GTK4 / Libadwaita)"]
    Prefs["prefs.js (ExtensionPreferences)"]
  end

  subgraph ShellProc["Privileged Compositor Process (gnome-shell)"]
    Ext["extension.js (Extension)"]
    Effects["WobblyEffect & ResizeEffect\n(Clutter.DeformEffect / Cogl Mesh)"]
    Model["WobblyModel (Spring-Mass Integrator)"]
  end

  Client -->|"Shell.WM & Meta.Display signals"| Ext
  Pointer -->|"x, y coordinates"| Effects
  Dconf <-->|"Gio.Settings IPC"| Prefs
  Dconf <-->|"Gio.Settings read + reconcile writes"| Ext
  Ext -->|"Actor attachment & lifecycle"| Effects
  Effects <-->|"Step & vertex grid"| Model
  Supply -->|"make / tools/build / curl install"| ShellProc
```

1. **Client Window & Input Boundary -> Privileged Compositor (`gnome-shell`):** Untrusted Xwayland and Wayland client windows influence `Meta.Window` geometry (`get_frame_rect()`), maximize flags (`maximized_horizontally`, `maximized_vertically`), monitor assignments (`get_monitor()`), actor dimensions (`actor.get_size()`, `actor.get_position()`), and high-frequency `size-change` / `size-changed` / `notify::allocation` signals handled directly inside the single-process `gnome-shell` compositor ([extension.js:75-237](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L75-L237), [src/effects/wobbly.js:128-255](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L128-L255), [src/effects/resize.js:135-178](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L135-L178)). Any unhandled JS exception, infinite loop, vertex `NaN` corruption, or leaked per-frame repaint degrades or crashes the user's entire desktop session.
2. **Local `GSettings` / `dconf` Boundary -> `gnome-shell` & `org.gnome.Extensions`:** Any process running under the user UID can write to `/org/gnome/shell/extensions/com/github/kyleabaker/gnome-wobbly-windows/` in `dconf`. Those values cross into both the unprivileged GTK4 preferences host ([prefs.js:57-59](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L57-L59)) and `gnome-shell` ([extension.js:64-66](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L64-L66), [src/settings/data.js:109-166](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L109-L166)).
3. **Supply-Chain, CI/CD & Developer Build Boundary -> Developer Host / User Compositor:** Build scripts ([tools/Makefile:52-54](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L52-L54), [tools/build:4](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build#L4), [tools/update:8-15](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/update#L8-L15)), GitHub Actions workflows ([.github/workflows/ci.yaml:17-50](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/ci.yaml#L17-L50), [.github/workflows/release.yaml:9-64](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L9-L64)), and the `curl | jq | xargs curl` installer ([README.md:30-35](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L30-L35)) bridge external network/repository inputs directly into local shell execution and `gnome-extensions install --force`.

### 1.2 Complete Entry Point Inventory

| Surface Category                                                       | Runtime Extension (`extension.js`, `prefs.js`, `src/**`)                                                                                                                                                                                                                                                                                                                                                                          | Repo Tooling / Tests (`tools/**`, `tests/**`, `.github/**`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| :--------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D-Bus Interfaces / Signals**                                         | None exported or proxied directly. Indirect `dconf` writes via `Gio.Settings` ([src/settings/data.js:123](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L123), [src/settings/data.js:147](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L147), [src/settings/data.js:159](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L159)).                  | `gdbus call` & `dbus-daemon --fork` in [tests/integration/compositor-test.sh:54-58](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/compositor-test.sh#L54-L58), [tests/integration/compositor-test.sh:92-116](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/compositor-test.sh#L92-L116), [tests/integration/compositor-test.sh:206-235](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/compositor-test.sh#L206-L235).                                                                                                                                                                         |
| **`GSettings` Keys**                                                   | 6 doubles (`friction`, `spring-k`, `speedup-factor-divider`, `mass`, `x-tiles`, `y-tiles`) + 3 booleans (`maximize-effect`, `resize-effect`, `enable-logging`) defined in [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml:7-65](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml#L7-L65). | Exercised in [tests/integration/gjs-gi.mjs:35-141](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/gjs-gi.mjs#L35-L141) and [tests/integration/compositor-test.sh:70-80](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/compositor-test.sh#L70-L80).                                                                                                                                                                                                                                                                                                                                                                    |
| **Compositor & Clutter Hooks**                                         | `global.display` (`grab-op-begin`, `grab-op-end`), `global.window_manager` (`size-change`, `size-changed`, `destroy`), `actor` (`notify::allocation`), `Main.overview` (`showing`), `Clutter.Timeline` (`new-frame`, `completed`), `Clutter.DeformEffect` (`vfunc_set_actor`, `vfunc_modify_paint_volume`, `vfunc_deform_vertex`).                                                                                                | Mocked in [tests/helpers/gjs-mocks.js:6-216](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/helpers/gjs-mocks.js#L6-L216).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Filesystem Reads / Writes**                                          | **None.**                                                                                                                                                                                                                                                                                                                                                                                                                         | `rm -rf`, `cp -r`, `zip`, `ln -sfn` in [tools/Makefile:73-121](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L73-L121), [tools/build-deprecated:47-71](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L47-L71), [tools/setup-dev-symlink:5-6](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/setup-dev-symlink#L5-L6); `GLib.file_set_contents` in [tests/integration/gjs-gi.mjs:82](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/gjs-gi.mjs#L82), [tests/integration/prefs-ui.mjs:42](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L42). |
| **Subprocess / Shell Spawning**                                        | **None** (`Gio.Subprocess` and `GLib.spawn_*` are never imported or called).                                                                                                                                                                                                                                                                                                                                                      | Bash recipes in `tools/*`, `.github/workflows/*.yaml`, and `tests/integration/compositor-test.sh`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Network (`Soup`), Env, Clipboard, Titles/`WM_CLASS`, Notifications** | **None.** Debug logging ([src/effects/common.js:34-38](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/common.js#L34-L38)) outputs only internal numeric dimensions, tile counts, and grab enum/string types — never window titles, `WM_CLASS`, or clipboard data.                                                                                                                                                | `curl` in [README.md:31-33](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L31-L33); `npm` / `npx ncu` in [tools/update:8-15](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/update#L8-L15).                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **`prefs.js` IPC**                                                     | Shared `Gio.Settings` schema only ([prefs.js:57-59](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L57-L59) <-> [extension.js:64-66](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L64-L66)).                                                                                                                                                                                                    | UI integration script in [tests/integration/prefs-ui.mjs:54-56](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L54-L56).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

### 1.3 Session Mode Exposure (`unlock-dialog`)

[metadata.json:1-9](file:///home/kylebaker/dev/git/gnome-wobbly-windows/metadata.json#L1-L9) omits `"session-modes"`, so GNOME Shell defaults strictly to `["user"]`. `"unlock-dialog"` is **not** requested:

- When the screen locks, GNOME Shell transitions from `"user"` to `"unlock-dialog"` and calls `GnomeWobblyWindowsExtension.disable()` ([extension.js:243-271](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L243-L271)), disconnecting the 5 display/window-manager signal handlers and destroying active effects across `global.get_window_actors?.()`.
- No extension code runs while the lock screen is active, **provided** `disable()` completes without throwing (note `[MED-04]` below regarding `actor.is_destroyed()`). Because every lock/unlock cycle invokes `disable()` followed by `enable()`, any residual leak or synchronous `dconf` write in `enable()` (`[MED-03]`) executes repeatedly throughout a normal desktop session.

---

## 2. Adversarial Security Audit (Attacker's Perspective)

### 2.1 Injection & Command Execution

- **Runtime Extension Code (`extension.js`, `prefs.js`, `src/**`):** Free of `GLib.spawn_command_line_*`, `Gio.Subprocess`, `eval()`, `new Function()`, dynamic `import()`, Pango `set_markup()`, CSS injection, or SQL/regex evaluation.
- **Build & Developer Tooling (`[CRIT-01]`):**
  - [tools/Makefile:52-54](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L52-L54) extracts `UUID = $(shell $(JQ) -r .uuid $(METADATA))` without validating character syntax and interpolates `"$(ZIPNAME)"` and `"$(UUID)"` inside double-quoted `.ONESHELL:` `/bin/bash` commands ([tools/Makefile:9-10](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L9-L10), [tools/Makefile:120](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L120), [tools/Makefile:127-129](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L127-L129)), and identically in [tools/build-deprecated:31-32](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L31-L32), [tools/build-deprecated:70](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L70), [tools/build-deprecated:78-81](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L78-L81). Auditing an untrusted PR/fork with a crafted `.uuid` containing `$(...)`, backticks, or `"` executes arbitrary commands during `make -f tools/Makefile` or `install`.
  - [tools/build:4](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build#L4) invokes `./tools/update`, which runs `npx ncu -u` followed by `npm install` ([tools/update:12-15](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/update#L12-L15)) without `--ignore-scripts`, discarding `package-lock.json` pinning and executing arbitrary `preinstall`/`postinstall` scripts from newly published upstream npm releases on a routine local build.
  - [.github/workflows/release.yaml:47-50](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L47-L50) writes unescaped `jq -r` values directly to `$GITHUB_OUTPUT` (`echo "uuid=$UUID" >> "$GITHUB_OUTPUT"`), permitting GitHub Actions output key injection if multiline strings ever appear in `metadata.json`.

### 2.2 Auth, Privilege & Boundary Bypasses

- **Supply-Chain Release-to-Compositor Execution (`[CRIT-02]`):** [.github/workflows/release.yaml:9](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L9) grants `permissions: contents: write` while invoking a mutable third-party tag `uses: softprops/action-gh-release@v3` ([.github/workflows/release.yaml:54](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L54)), alongside mutable major tags in both workflows ([.github/workflows/ci.yaml:17](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/ci.yaml#L17), [.github/workflows/ci.yaml:20](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/ci.yaml#L20), [.github/workflows/ci.yaml:46](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/ci.yaml#L46), [.github/workflows/release.yaml:17](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L17), [.github/workflows/release.yaml:20](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L20)). Meanwhile, [README.md:30-35](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L30-L35) instructs users to download `.browser_download_url` into `./extension.zip` in the current working directory without `-f`, `--proto '=https'`, `mktemp`, or digest verification, and immediately load it into `gnome-shell` via `gnome-extensions install --force`.

### 2.3 Malformed & Hostile Inputs

- **IEEE-754 Subnormal Division Overflow -> `0 * Infinity = NaN` GPU Vertex Corruption (`[HIGH-03]`):**
  - In [src/effects/resize.js:327-331](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L327-L331), `h > 0 && w > 0 ? 1 / (h * h * w) : 0` underflows `h * h * w` to `+0` when `0 < w, h < 1e-108` (e.g. animated/degenerate actor bounds), producing `invH2W = Infinity`. When `this.xDelta === 0`, `this._dxFactor = 0 * Infinity = NaN`, poisoning `v.x` and `v.y` with `NaN` inside `vfunc_deform_vertex`.
  - In [src/effects/wobbly.js:158-159](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L158-L159), `this.width > 0 ? 1 / this.width : 0` similarly overflows to `Infinity` for subnormal `rawW`, bypassing `this.invWidth <= 0` ([src/effects/wobbly.js:430](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L430)) and computing `w * Infinity` / `0 * Infinity = NaN` at [src/effects/wobbly.js:451-452](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L451-L452).
  - `WobblyModel.move` ([src/models/wobbly.js:360-370](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L360-L370)) and `WobblyEffect.on_move_event` ([src/effects/wobbly.js:333-338](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L333-L338)) do not check whether `immobileObject.x + deltaX` or `this.deltaX - deltaX` overflows to `±Infinity`, nor does `WobblyEffect.vfunc_deform_vertex` check `Number.isFinite(this.deltaX)`, `Number.isFinite(this.deltaY)`, `Number.isFinite(v.tx)`, or `Number.isFinite(v.ty)`. Furthermore, when `WobblyModel.step` resets diverged objects via `this._initializeObjectPositions()` ([src/models/wobbly.js:338-348](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L338-L348)), `WobblyEffect.deltaX` is never reset, displacing vertices billions of pixels off-screen.
- **Stack Overflow DoS in `Prefs.findWidgetByType` (`[HIGH-04]`):** [prefs.js:300-312](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L300-L312) checks `typeof parent[Symbol.iterator] === 'function'` without verifying `typeof parent === 'object'` or guarding against cycles. Passing any non-empty string (e.g. `"a"`, where `[..."a"]` yields `["a"]`) recurses infinitely until `RangeError: Maximum call stack size exceeded`.
- **`Object.prototype` Key Confusion in `sanitizeNumericSetting` (`[MED-05]`):** [src/settings/data.js:83-100](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L83-L100) looks up `DEFAULT_SETTINGS[prop]` and `SETTINGS_RANGES[prop]` without `Object.hasOwn`. Inherited property names (`'toString'`, `'valueOf'`, `'constructor'`, `'__proto__'`) resolve to `Object.prototype` methods, returning a `Function` when `value` is `NaN` or `NaN` when `value` is finite.

### 2.4 Race Conditions & Async Lifecycle Flaws

- **Post-Grab `size-changed` Resurrects Un-Ended 1,000-Second `WobblyEffect` (`[HIGH-01]`):** After `grab-op-end` marks `effect.ended = true` ([extension.js:130](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L130), [src/effects/wobbly.js:301](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L301)), `effect.operationType` remains `'move'` until spring motion settles. If `size-changed` fires during that settling window on an unmaximized window, [extension.js:221-226](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L221-L226) checks `'move' === effect.operationType` **without checking `!effect.ended`**, replacing the ending effect with a new `WobblyEffect({ op: 'move' })` whose `ended` is `false` — after the grab has already ended. Similarly, if `grab-op-end` fires with `window === null` ([extension.js:119-121](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L119-L121)), `on_end_event` is never called. The orphaned `Clutter.Timeline` runs for `1,000,000 ms` (16.67 minutes) and repaints the window mesh every frame.
- **Process-Wide `GType` Registration Collision (`[HIGH-02]`):** Bare `GObject.registerClass(this)` in [src/effects/wobbly.js:53](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L53) and [src/effects/resize.js:52](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L52) registers global `Gjs_WobblyEffect` and `Gjs_ResizeEffect` types, colliding with `compiz-windows-effect` or any co-installed fork in the same `gnome-shell` session.
- **Test Harness `dbus-daemon` Orphan Leak (`[MED-08]`):** `trap cleanup RETURN` inside `run_compositor_pass` ([tests/integration/compositor-test.sh:41](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/compositor-test.sh#L41)) does not fire when `set -e` aborts the script on failure or `SIGINT`/`SIGTERM`, stranding the forked `dbus-daemon` and `/tmp/tmp.*` directory.

### 2.5 Vulnerability Chaining Analysis

#### Chain A: Third-Party Action Compromise / Output Injection -> Unverified Release Asset -> Compositor Code Execution

1. **Hop 1 ([.github/workflows/release.yaml:9](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L9), [.github/workflows/release.yaml:47-50](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L47-L50), [.github/workflows/release.yaml:54](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L54)):** Workflow executes mutable tag `softprops/action-gh-release@v3` with `permissions: contents: write` (and unescaped `>> "$GITHUB_OUTPUT"`). Upstream tag compromise allows replacement of the release `.zip` asset.
2. **Hop 2 ([README.md:30-35](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L30-L35)):** User runs the documented Quick Install pipeline, downloading `.browser_download_url` without signature/hash verification into `./extension.zip` and running `gnome-extensions install --force extension.zip`.
3. **Hop 3 ([extension.js:57-61](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L57-L61)):** On next login/restart, `gnome-shell` loads `extension.js` in-process with full compositor privileges (keystrokes, windows, clipboard, session D-Bus).

#### Chain B: Post-Release Client Configure Race -> Orphaned Active Move Effect -> 16.7-Minute Per-Frame Compositor DoS

1. **Hop 1 ([extension.js:118-132](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L118-L132) & [src/effects/wobbly.js:300-303](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L300-L303)):** User releases a dragged window; `grab-op-end` sets `effect.ended = true` while `effect.operationType === 'move'` remains attached during spring decay.
2. **Hop 2 ([extension.js:220-227](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L220-L227)):** A Wayland/Xwayland client triggers a `size-change`/`size-changed` commit within ~500ms after release; `size-changed` checks `'move' === effect.operationType` without `!effect.ended` and spawns a brand-new `WobblyEffect({ op: 'move' })` with `ended = false` while no grab is active.
3. **Hop 3 ([src/effects/wobbly.js:50](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L50), [src/effects/wobbly.js:359-362](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L359-L362), [src/effects/wobbly.js:384-415](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L384-L415)):** Because `this.ended` never becomes `true` and `on_new_frame_event` sets `this._dirty = true` + calls `this.invalidate()` whenever `numSteps > 0` even at zero movement (`[MED-06]`), every affected window forces full bicubic Bezier evaluation and GPU mesh recomposition every frame for `1,000,000 ms`.

#### Chain C: Degenerate Sub-Pixel Actor Geometry -> IEEE-754 Reciprocal Overflow -> `NaN` Cogl Vertex Injection

1. **Hop 1 ([src/effects/resize.js:327-331](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L327-L331) or [src/effects/wobbly.js:158-159](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L158-L159)):** Sub-pixel positive `w`/`h` (`> 0` and `< 1e-108` for `h * h * w`, or `< 1e-308` for `1 / width`) overflows reciprocal division to `Infinity`.
2. **Hop 2 ([src/effects/resize.js:330](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L330) or [src/effects/wobbly.js:451-452](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L451-L452)):** Zero delta/coordinate multiplied by `Infinity` evaluates to `NaN` (`0 * Infinity === NaN`).
3. **Hop 3 ([src/effects/resize.js:342-375](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L342-L375) / [src/effects/wobbly.js:451-452](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L451-L452)):** `v.x` and `v.y` on `Clutter.Vertex` are overwritten with `NaN` inside Mutter's render pass.

---

## 3. Fuzzing & Edge-Case Input Analysis

### 3.1 High-Risk Fuzz Targets & Adversarial Input Classes

| Target Function & Location                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Why It Is Fuzz-Worthy                                                                                                                                       | Concrete Malformed Input Classes                                                                                                                                                                                                                                                    |
| :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sanitizeNumericSetting(prop, value)` ([src/settings/data.js:83](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L83)) & `reconcileSettings(settings)` ([src/settings/data.js:109](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L109))                                                                                                                                                                                                 | Gatekeeper between untrusted `dconf` floats/keys and physics/mesh array sizing (`Float32Array((X_TILES+1)*(Y_TILES+1)*16)`).                                | `Object.prototype` keys (`'__proto__'`, `'constructor'`, `'toString'`, `'valueOf'`); `-0`, `NaN`, `±Infinity`, `Number.MIN_VALUE` (`5e-324`), `Number.MAX_VALUE` (`1.7976931348623157e+308`); boxed `new Number(5)`; read-only/throwing `Gio.Settings` backends.                    |
| `WobblyModel` (`constructor` [src/models/wobbly.js:49](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L49), `grab` [src/models/wobbly.js:212](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L212), `move` [src/models/wobbly.js:360](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L360), `step` [src/models/wobbly.js:278](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L278)) | Explicit Euler spring-mass integrator (`24` springs, `16` objects) prone to numerical blowup, cumulative `immobileObject` overflow, and post-dispose calls. | `mass` near `99`/`100`, `friction` near `0`/`Number.MIN_VALUE`, `springK = 1000`; back-to-back `move(1e308, 1e308)` overflowing `immobileObject.x` to `Infinity`; `sizeX`/`sizeY` at `0`, `5e-324`, `1e9`; rapid `grab` -> `maximize` -> `unmaximize` -> `step(1e9)` interleavings. |
| `WobblyEffect.prototype.vfunc_deform_vertex(w, h, v)` ([src/effects/wobbly.js:425](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L425)) & `on_new_frame_event(timer, msec)` ([src/effects/wobbly.js:350](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L350))                                                                                                                                                                       | Runs per-vertex in Cogl paint loop; out-of-bounds typed-array index or `NaN` coordinate corrupts rendering.                                                 | Subnormal `rawW`/`rawH` (`1e-310`); `v.tx`/`v.ty` outside `[0, 1]` (`-1e9`, `1e9`, `NaN`, `Infinity`); non-monotonic `msec` (`1000` -> `50` -> `Number.MAX_SAFE_INTEGER`); `deltaX = -Infinity` from extreme `actor.get_position()` jumps.                                          |
| `ResizeEffect.prototype.vfunc_deform_vertex(w, h, v)` ([src/effects/resize.js:305](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L305)) & `on_move_event(actor)` ([src/effects/resize.js:283](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L283))                                                                                                                                                                                  | Cubic reciprocal `1 / (h * h * w)` and quadratic `pow2(v.y - yPickedUp)` amplify small dimension / large delta edge cases.                                  | `w = 1e-120, h = 1e-120` with `xDelta = 0` (`0 * Infinity = NaN`); `xPointer` oscillating `±1e308`; `yPickedUp` far outside `[0, h]` after window shrinks; unknown `Meta.GrabOp` bitmasks; `timer.get_progress()` returning `-0.5`, `1.5`, `NaN`, `Infinity`.                       |
| `Prefs.prototype.findWidgetByType(parent, type)` ([prefs.js:300](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L300))                                                                                                                                                                                                                                                                                                                                                        | Recursive tree walker over arbitrary `[Symbol.iterator]` values.                                                                                            | Primitive string `parent` (`"x"` -> infinite self-yield); cyclic child graphs (`a.add(b); b.add(a)`); `10,000`-deep linear widget chains; non-callable `type` (`null`, `{}`).                                                                                                       |

### 3.2 Defensive Standalone GJS Property-Testing Harness (`gjs -m`)

Save as `tests/fuzz/property-fuzz.mjs` and run locally or in CI via `gjs -m tests/fuzz/property-fuzz.mjs` (requires zero GNOME Shell session):

```js
// Defensive CI/QA property-testing harness for pure settings & physics modules.
'use strict';

import {
  DEFAULT_SETTINGS,
  SETTINGS_RANGES,
  sanitizeNumericSetting,
} from '../../src/settings/data.js';
import { WobblyModel } from '../../src/models/wobbly.js';

// Deterministic Mulberry32 PRNG for reproducible CI failures
function createRng(seed = 0x5eedc0de) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ADVERSARIAL_NUMS = [
  0,
  -0,
  1,
  -1,
  Number.MIN_VALUE,
  -Number.MIN_VALUE,
  1e-160,
  1e160,
  Number.MAX_SAFE_INTEGER,
  Number.MAX_VALUE,
  -Number.MAX_VALUE,
  NaN,
  Infinity,
  -Infinity,
  null,
  undefined,
  '6.5',
  {},
];

const ADVERSARIAL_KEYS = [
  ...Object.keys(SETTINGS_RANGES),
  'UNKNOWN_KEY',
  '__proto__',
  'constructor',
  'toString',
  'valueOf',
];

function fuzzSettingsInvariants(rng, iterations = 2000) {
  for (const key of ADVERSARIAL_KEYS) {
    for (const val of ADVERSARIAL_NUMS) {
      const out = sanitizeNumericSetting(key, val);
      if (Object.hasOwn(SETTINGS_RANGES, key)) {
        const { min, max, digits } = SETTINGS_RANGES[key];
        if (typeof out !== 'number' || !Number.isFinite(out)) {
          throw new Error(`Non-finite output for (${key}, ${String(val)})`);
        }
        if (out < min || out > max) {
          throw new Error(`Out-of-range ${out} for ${key} [${min}, ${max}]`);
        }
        if (digits === 0 && !Number.isInteger(out)) {
          throw new Error(`Non-integer ${out} for 0-digit setting ${key}`);
        }
      } else if (out !== undefined && typeof out === 'function') {
        throw new Error(`Prototype confusion for key=${key}: got function`);
      }
    }
  }

  for (let i = 0; i < iterations; i++) {
    const keys = Object.keys(SETTINGS_RANGES);
    const key = keys[Math.floor(rng() * keys.length)];
    const raw = (rng() - 0.5) * 1e6;
    const out = sanitizeNumericSetting(key, raw);
    const { min, max } = SETTINGS_RANGES[key];
    if (!Number.isFinite(out) || out < min || out > max) {
      throw new Error(`Random fuzz failure: ${key}(${raw}) -> ${out}`);
    }
  }
}

function fuzzWobblyModelInvariants(rng, episodes = 250) {
  const pickNum = () =>
    rng() < 0.25
      ? ADVERSARIAL_NUMS[Math.floor(rng() * ADVERSARIAL_NUMS.length)]
      : (rng() - 0.5) * 5000;

  for (let ep = 0; ep < episodes; ep++) {
    const model = new WobblyModel({
      friction: pickNum(),
      springK: pickNum(),
      mass: pickNum(),
      sizeX: pickNum(),
      sizeY: pickNum(),
    });

    for (let op = 0; op < 60; op++) {
      const action = Math.floor(rng() * 5);
      if (action === 0) model.grab(pickNum(), pickNum());
      else if (action === 1) model.move(pickNum(), pickNum());
      else if (action === 2) model.maximize();
      else if (action === 3) model.unmaximize();
      else model.step(pickNum());

      for (const obj of model.objects) {
        if (
          !Number.isFinite(obj.x) ||
          !Number.isFinite(obj.y) ||
          !Number.isFinite(obj.velocityX) ||
          !Number.isFinite(obj.velocityY) ||
          !Number.isFinite(obj.forceX) ||
          !Number.isFinite(obj.forceY)
        ) {
          throw new Error(
            `Episode ${ep} op ${op}: non-finite physics state ${JSON.stringify(obj)}`
          );
        }
      }
    }
    model.dispose();
  }
}

const rng = createRng(0x20261129);
fuzzSettingsInvariants(rng);
fuzzWobblyModelInvariants(rng);
print('[property-fuzz] All settings and WobblyModel invariants held.');
```

---

## 4. Consolidated Findings by Severity

### CRITICAL

---

- **ID & Title:** `[CRIT-01] Unsanitized metadata.json UUID Shell Command Injection in Build Targets & Unpinned npm Lifecycle Execution in tools/build`
- **Location:** [tools/Makefile:9-10](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L9-L10), [tools/Makefile:52-54](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L52-L54), [tools/Makefile:120](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L120), [tools/Makefile:127-129](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L127-L129), [tools/build-deprecated:31-32](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L31-L32), [tools/build-deprecated:70](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L70), [tools/build-deprecated:78-81](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L78-L81), [tools/build:4](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build#L4), [tools/update:8-15](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/update#L8-L15)
- **Verbatim Evidence:**

```makefile
# tools/Makefile:9-10, 52-54, 120, 127-129
SHELL := /bin/bash
.ONESHELL:
...
UUID = $(shell $(JQ) -r .uuid $(METADATA))
ZIPNAME = $(UUID).zip
ZIP_PATH = $(DIST_DIR)/$(ZIPNAME)
...
	(cd "$(DIST_DIR)" && $(ZIP) -r "$(ZIPNAME)" . >/dev/null)
...
	$(GNOME_EXTENSIONS) install "$(ZIP_PATH)" --force
	@$(call log_info,Enabling GNOME extension...)
	$(GNOME_EXTENSIONS) enable "$(UUID)"
```

```bash
# tools/build-deprecated:31-32, 70, 78-81
UUID=$(jq -r .uuid metadata.json)
ZIPNAME="$UUID.zip"
...
    zip -r "$ZIPNAME" . >/dev/null
...
gnome-extensions install "$DIST_DIR/$ZIPNAME" --force
...
gnome-extensions enable "$UUID"
```

```bash
# tools/build:4 & tools/update:12-15
./tools/update && make -f tools/Makefile && make -f tools/Makefile install

npx ncu -u
npm install
```

- **Mechanism & Impact:**
  1. In [tools/Makefile:52-54](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L52-L54), Make expands `$(UUID)` directly into double-quoted `/bin/bash` recipe lines (`"$(ZIPNAME)"`, `"$(UUID)"`) without validating UUID syntax or passing it via environment variables. If a contributor/reviewer checks out an untrusted PR or fork where `metadata.json` `.uuid` contains `$(...)`, backticks, `"`, or `../`, running `make -f tools/Makefile` executes arbitrary shell commands or writes outside `dist/`. `tools/build-deprecated` also lacks `UUID` validation (allowing option injection if `.uuid` begins with `-` or path traversal via `/`).
  2. Running `./tools/build` automatically runs `./tools/update`, which rewrites `package.json` via `npx ncu -u` to the latest unpinned versions on the npm registry and executes `npm install` without `--ignore-scripts`, running arbitrary third-party `preinstall`/`postinstall` scripts on the developer machine.
- **Remediation:** Validate `UUID` strictly against `^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$`, decouple dependency upgrading from `./tools/build`, remove `tools/build-deprecated`, and add `--ignore-scripts` to `tools/update`:

```diff
--- a/tools/Makefile
+++ b/tools/Makefile
@@ -65,6 +65,10 @@ check:
 	@for cmd in $(NPM) $(JQ) $(GLIB_COMPILE_SCHEMAS) $(ZIP); do \
 		command -v $$cmd >/dev/null 2>&1 || { $(call log_error,$$cmd is required but not installed.); exit 1; }; \
 	done
+	@uuid_raw="$$($(JQ) -r '.uuid // empty' "$(METADATA)")"; \
+	if [[ ! "$$uuid_raw" =~ ^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$$ ]]; then \
+		$(call log_error,Invalid extension UUID in $(METADATA)); exit 1; \
+	fi
```

```diff
--- a/tools/build
+++ b/tools/build
@@ -1,4 +1,4 @@
 #!/bin/bash
 set -euo pipefail

-./tools/update && make -f tools/Makefile && make -f tools/Makefile install
+npm ci --ignore-scripts && make -f tools/Makefile && make -f tools/Makefile install
```

```diff
--- a/tools/update
+++ b/tools/update
@@ -5,13 +5,13 @@ set -euo pipefail
 set -x

 # Update npm packages
-npm update
-npm audit fix
+npm update --ignore-scripts
+npm audit fix --ignore-scripts

 # Upgrade package.json version constraints via local npm-check-updates
 npx ncu -u

 # Install updated dependencies
-npm install
+npm install --ignore-scripts
```

---

- **ID & Title:** `[CRIT-02] Mutable Third-Party Action Tag with contents: write & Unescaped GITHUB_OUTPUT Chained into Unverified Compositor Install`
- **Location:** [.github/workflows/release.yaml:9](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L9), [.github/workflows/release.yaml:17](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L17), [.github/workflows/release.yaml:20](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L20), [.github/workflows/release.yaml:47-50](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L47-L50), [.github/workflows/release.yaml:54](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L54), [.github/workflows/ci.yaml:17](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/ci.yaml#L17), [.github/workflows/ci.yaml:20](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/ci.yaml#L20), [.github/workflows/ci.yaml:46](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/ci.yaml#L46), [README.md:30-35](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L30-L35)
- **Verbatim Evidence:**

```yaml
# .github/workflows/release.yaml:8-9, 47-55
permissions:
  contents: write
...
          UUID=$(jq -r .uuid metadata.json)
          VERSION=$(jq -r .version metadata.json)
          echo "uuid=$UUID" >> "$GITHUB_OUTPUT"
          echo "version=$VERSION" >> "$GITHUB_OUTPUT"

      - name: Create GitHub Release
        id: create_release
        uses: softprops/action-gh-release@v3
```

```bash
# README.md:30-35
curl -s https://api.github.com/repos/kyleabaker/gnome-wobbly-windows/releases/latest \
| jq -r '.assets[] | select(.name | endswith(".zip")) | .browser_download_url' \
| xargs curl -L -o extension.zip \
&& gnome-extensions install --force extension.zip \
&& rm extension.zip
```

- **Mechanism & Impact:** `release.yaml` grants `contents: write` to a mutable third-party action tag (`softprops/action-gh-release@v3`) rather than pinning all actions to full 40-character commit SHAs (or using GitHub CLI `gh release create` preinstalled on runners with zero third-party action dependency), and appends unvalidated `jq` strings directly to `$GITHUB_OUTPUT` without heredoc delimiters or regex checks. That release asset feeds directly into [README.md:30-35](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L30-L35), which downloads into `$PWD/extension.zip` (vulnerable to symlink clobbering in shared directories, missing `-f`/`--proto '=https'`, and breaking if multiple `.zip` assets exist) and installs straight into the privileged `gnome-shell` compositor without checksum/attestation verification.
- **Remediation:** Replace `softprops/action-gh-release@v3` with native `gh release create` (eliminating third-party `contents: write` exposure), pin `actions/*` to immutable commit SHAs, validate `UUID`/`VERSION` before writing to `$GITHUB_OUTPUT`, and harden the `README.md` install snippet using `mktemp -d`, `curl -fsSL --proto '=https' --tlsv1.2`, and `head -n 1`:

```diff
--- a/.github/workflows/release.yaml
+++ b/.github/workflows/release.yaml
@@ -45,19 +45,20 @@ jobs:
         id: meta
         run: |
           UUID=$(jq -r .uuid metadata.json)
-          VERSION=$(jq -r .version metadata.json)
+          VERSION=$(jq -r '."version-name" // .version' metadata.json)
+          [[ "$UUID" =~ ^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$ ]]
+          [[ "$VERSION" =~ ^[0-9]+(\.[0-9]+)*$ ]]
           echo "uuid=$UUID" >> "$GITHUB_OUTPUT"
           echo "version=$VERSION" >> "$GITHUB_OUTPUT"

       - name: Create GitHub Release
-        id: create_release
-        uses: softprops/action-gh-release@v3
-        with:
-          files: dist/${{ steps.meta.outputs.uuid }}.zip
-          name: Release ${{ github.ref_name }} (v${{ steps.meta.outputs.version }})
-          body: |
-            Automated build for version ${{ steps.meta.outputs.version }}.
-
-            Install via:
-            `gnome-extensions install ${{ steps.meta.outputs.uuid }}.zip`
-          draft: false
-          prerelease: false
+        env:
+          GH_TOKEN: ${{ github.token }}
+          TAG_NAME: ${{ github.ref_name }}
+          UUID: ${{ steps.meta.outputs.uuid }}
+          VERSION: ${{ steps.meta.outputs.version }}
+        run: |
+          sha256sum "dist/${UUID}.zip" > "dist/${UUID}.zip.sha256"
+          gh release create "$TAG_NAME" "dist/${UUID}.zip" "dist/${UUID}.zip.sha256" \
+            --title "Release ${TAG_NAME}" \
+            --notes "Automated build for version ${VERSION}."
```

```bash
# Hardened README.md Quick Install snippet:
tmpdir="$(mktemp -d)" && trap 'rm -rf "$tmpdir"' EXIT \
&& url="$(curl -fsSL --proto '=https' --tlsv1.2 https://api.github.com/repos/kyleabaker/gnome-wobbly-windows/releases/latest \
  | jq -r '[.assets[] | select(.name | endswith(".zip")) | .browser_download_url][0] // empty')" \
&& [[ -n "$url" ]] \
&& curl -fsSL --proto '=https' --tlsv1.2 -o "$tmpdir/extension.zip" "$url" \
&& gnome-extensions install --force "$tmpdir/extension.zip"
```

---

### HIGH

---

- **ID & Title:** `[HIGH-01] Orphaned 1,000-Second WobblyEffect Timeline & Continuous Repaint DoS on Post-Grab size-changed or Null-Window grab-op-end`
- **Location:** [extension.js:115-133](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L115-L133), [extension.js:218-228](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L218-L228), [src/effects/wobbly.js:50](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L50), [src/effects/wobbly.js:300-303](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L300-L303), [src/effects/wobbly.js:359-362](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L359-L362), [src/effects/wobbly.js:384-416](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L384-L416)
- **Verbatim Evidence:**

```js
// extension.js:118-132
(_display, window, _op) => {
  if (!window) {
    return;
  }

  const actor = window.get_compositor_private();
  if (!actor || actor.is_destroyed()) {
    return;
  }

  const effect = actor.get_effect(EFFECT_NAME);
  if (effect) {
    effect.on_end_event(actor);
  }
};
```

```js
// extension.js:218-228
        } else {
          // check if the window is moved
          const effect = actor.get_effect(EFFECT_NAME);
          if (effect && 'move' === effect.operationType) {
            this.destroyActorEffect(actor);
            actor.add_effect_with_name(
              EFFECT_NAME,
              new WobblyEffect({ settingsData: this.settingsData, op: 'move' })
            );
          }
        }
```

```js
// src/effects/wobbly.js:50, 359-362
  static CLUTTER_TIMELINE_DURATION = 1000 * 1000;
...
    if (this.ended && !this.wobblyModel.movement) {
      this.destroy();
      return;
    }
```

- **Mechanism & Impact:**
  1. When `grab-op-end` fires, `effect.on_end_event(actor)` sets `effect.ended = true`, leaving `effect.operationType === 'move'` while the mesh settles. If `size-changed` arrives during that decay interval on an unmaximized window (e.g. async Wayland client configure commit, fullscreen exit, monitor move, or unmaximize with `MAXIMIZE_EFFECT === false`), [extension.js:221](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L221) omits `!effect.ended` and attaches a new `WobblyEffect({ op: 'move' })` with `ended = false` **after the grab has already ended**.
  2. Independently, if Mutter emits `grab-op-end` with `window === null` (e.g. cancelled compositor grab), [extension.js:119-121](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L119-L121) returns without ending the previously grabbed actor's effect (`ResizeEffect` stays permanently warped; `WobblyEffect` never sets `ended = true`).
  3. Because `CLUTTER_TIMELINE_DURATION` is `1,000,000 ms` (16.67 minutes) and `on_new_frame_event` sets `this._dirty = true` + calls `this.invalidate()` whenever `numSteps > 0`, every orphaned window forces continuous physics evaluation and full-surface GPU mesh recomposition on the GNOME Shell main thread for 16.67 minutes.
- **Remediation:** Track `this._grabbedActor` across `grab-op-begin` / `grab-op-end` (clearing it in `disable()` and `destroy`), and guard [extension.js:221](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L221) with `!effect.ended`:

```diff
--- a/extension.js
+++ b/extension.js
@@ -66,6 +66,7 @@ export default class GnomeWobblyWindowsExtension extends Extension {
     this.settingsData = createSettingsData(settings);

     this._pendingSourceRects = new WeakMap();
+    this._grabbedActor = null;
     this.grabOpBeginId = null;
     this.grabOpEndId = null;
     this.startResizeOpId = null;
@@ -93,7 +94,12 @@ export default class GnomeWobblyWindowsExtension extends Extension {
           return;
         }

+        if (this._grabbedActor && this._grabbedActor !== actor) {
+          this.destroyActorEffect(this._grabbedActor);
+        }
+
         this.destroyActorEffect(actor);
+        this._grabbedActor = actor;

         if (
           Meta.GrabOp.MOVING === op ||
@@ -116,12 +122,10 @@ export default class GnomeWobblyWindowsExtension extends Extension {
       'grab-op-end',
       // eslint-disable-next-line no-unused-vars
       (_display, window, _op) => {
-        if (!window) {
-          return;
-        }
-
-        const actor = window.get_compositor_private();
-        if (!actor || actor.is_destroyed()) {
+        const actor =
+          window?.get_compositor_private?.() ?? this._grabbedActor;
+        this._grabbedActor = null;
+        if (!actor || actor.is_destroyed?.()) {
           return;
         }

@@ -218,7 +222,7 @@ export default class GnomeWobblyWindowsExtension extends Extension {
         } else {
           // check if the window is moved
           const effect = actor.get_effect(EFFECT_NAME);
-          if (effect && 'move' === effect.operationType) {
+          if (effect && 'move' === effect.operationType && !effect.ended) {
             this.destroyActorEffect(actor);
             actor.add_effect_with_name(
               EFFECT_NAME,
@@ -232,6 +236,9 @@ export default class GnomeWobblyWindowsExtension extends Extension {
     this.destroyId = global.window_manager.connect('destroy', (wm, actor) => {
       if (actor) {
         this._pendingSourceRects?.delete(actor);
+        if (this._grabbedActor === actor) {
+          this._grabbedActor = null;
+        }
       }
       this.destroyActorEffect(actor);
     });
@@ -243,6 +250,7 @@ export default class GnomeWobblyWindowsExtension extends Extension {
   disable() {
     this.settingsData = null;
     this._pendingSourceRects = null;
+    this._grabbedActor = null;
```

---

- **ID & Title:** `[HIGH-02] Process-Wide GLib GType Name Collision Crashes Extension Load (Gjs_WobblyEffect & Gjs_ResizeEffect)`
- **Location:** [src/effects/wobbly.js:52-54](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L52-L54), [src/effects/resize.js:51-53](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L51-L53)
- **Verbatim Evidence:**

```js
// src/effects/wobbly.js:52-54
  static {
    GObject.registerClass(this);
  }
```

```js
// src/effects/resize.js:51-53
  static {
    GObject.registerClass(this);
  }
```

- **Mechanism & Impact:** Calling `GObject.registerClass(this)` without a `GTypeName` metadata object registers `Gjs_WobblyEffect` and `Gjs_ResizeEffect` in the global, non-unloadable C `GType` table of `gnome-shell`. Confirmed empirically on GJS 1.90.0 / GNOME Shell 51.0: registering a second class with the same default name throws `Error: Type name Gjs_WobblyEffect is already registered`. Because `gnome-wobbly-windows` is forked from `compiz-windows-effect` ([extension.js:4-5](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L4-L5)), which registers the exact same `WobblyEffect` and `ResizeEffect` class names, enabling `gnome-wobbly-windows` in any session where `compiz-windows-effect` (or another fork) was previously loaded — even after disabling it — aborts ESM module loading and leaves the extension in `ERROR` state until a full session logout.
- **Remediation:** Provide explicit extension-namespaced `GTypeName` values in both classes:

```diff
--- a/src/effects/wobbly.js
+++ b/src/effects/wobbly.js
@@ -50,7 +50,9 @@ export class WobblyEffect extends Clutter.DeformEffect {
   static CLUTTER_TIMELINE_DURATION = 1000 * 1000;

   static {
-    GObject.registerClass(this);
+    GObject.registerClass(
+      { GTypeName: 'GnomeWobblyWindowsWobblyEffect' },
+      this
+    );
   }
```

```diff
--- a/src/effects/resize.js
+++ b/src/effects/resize.js
@@ -49,7 +49,9 @@ const pow2 = (x) => x * x;
  */
 export class ResizeEffect extends Clutter.DeformEffect {
   static {
-    GObject.registerClass(this);
+    GObject.registerClass(
+      { GTypeName: 'GnomeWobblyWindowsResizeEffect' },
+      this
+    );
   }
```

---

- **ID & Title:** `[HIGH-03] Sub-Pixel Reciprocal Overflow (0 * Infinity = NaN), Unbounded Delta Accumulation, and Divergence Desync Corrupt Clutter.Vertex Coordinates`
- **Location:** [src/effects/resize.js:291-292](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L291-L292), [src/effects/resize.js:327-335](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L327-L335), [src/effects/wobbly.js:150-159](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L150-L159), [src/effects/wobbly.js:333-342](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L333-L342), [src/effects/wobbly.js:425-453](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L425-L453), [src/models/wobbly.js:338-348](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L338-L348), [src/models/wobbly.js:360-371](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L360-L371)
- **Verbatim Evidence:**

```js
// src/effects/resize.js:291-292 & 327-331
    this.xDelta += (this.xOld - xPointer) * this.X_MULTIPLIER;
    this.yDelta += (this.yOld - yPointer) * this.Y_MULTIPLIER;
...
      const invH2W = h > 0 && w > 0 ? 1 / (h * h * w) : 0;
      const invW2H = w > 0 && h > 0 ? 1 / (w * w * h) : 0;

      this._dxFactor = this.xDelta * invH2W;
      this._dyFactor = this.yDelta * invW2H;
```

```js
// src/effects/wobbly.js:158-159 & 425-452
      this.invWidth = this.width > 0 ? 1 / this.width : 0;
      this.invHeight = this.height > 0 ? 1 / this.height : 0;
...
  vfunc_deform_vertex(w, h, v) {
    if (
      !this.deformedX ||
      !this.deformedY ||
      !v ||
      this.invWidth <= 0 ||
      this.invHeight <= 0 ||
      !Number.isFinite(w) ||
      !Number.isFinite(h)
    ) {
      return;
    }
...
    v.x = (x + this.deltaX) * (w * this.invWidth);
    v.y = (y + this.deltaY) * (h * this.invHeight);
  }
```

```js
// src/models/wobbly.js:338-348 & 360-370
      if (diverged) {
        for (const object of this.objects) {
          object.velocityX = 0;
          object.velocityY = 0;
          object.forceX = 0;
          object.forceY = 0;
        }
        this._initializeObjectPositions();
        this.movement = false;
        return;
      }
...
  move(deltaX, deltaY) {
    if (
      this.immobileObject &&
      Number.isFinite(deltaX) &&
      Number.isFinite(deltaY) &&
      (deltaX !== 0 || deltaY !== 0)
    ) {
      this.immobileObject.x += deltaX;
      this.immobileObject.y += deltaY;
      this.movement = true;
    }
  }
```

- **Mechanism & Impact:**
  1. **IEEE-754 underflow -> `Infinity` -> `NaN`:** In [src/effects/resize.js:327-331](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L327-L331), when `0 < w, h < 1e-108`, `h * h * w` underflows to `+0`, making `invH2W = Infinity`, and `0 * Infinity = NaN` writes `NaN` into `v.x` / `v.y`. In [src/effects/wobbly.js:158-159](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L158-L159), `0 < this.width < 1e-308` yields `this.invWidth = Infinity`, passing `this.invWidth <= 0` and producing `NaN` in `vfunc_deform_vertex`.
  2. **Cumulative `Infinity` overflow & missing `vfunc_deform_vertex` guards:** `WobblyModel.move` ([src/models/wobbly.js:367-368](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L367-L368)) can overflow `this.immobileObject.x` to `±Infinity` on repeated large finite deltas (`1e308 + 1e308`), and `WobblyEffect.vfunc_deform_vertex` ([src/effects/wobbly.js:426-434](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L426-L434)) never checks `Number.isFinite(this.deltaX)`, `Number.isFinite(this.deltaY)`, `Number.isFinite(v.tx)`, or `Number.isFinite(v.ty)`.
  3. **Divergence recovery coordinate desync:** When `WobblyModel.step` recovers from divergence via `this._initializeObjectPositions()` ([src/models/wobbly.js:345](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L345)), `objects` snap back to `[0..width]`, while `WobblyEffect.deltaX`/`deltaY` retains the negated cumulative window translation, throwing vertices far off-screen.
  4. **Unclamped resize deformation:** `ResizeEffect.on_move_event` ([src/effects/resize.js:291-292](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L291-L292)) accumulates `xDelta`/`yDelta` across long drags without bounds or clamping `xPickedUp`/`yPickedUp` to `[0, w]`/`[0, h]`, allowing severe mesh inversion and `Infinity * 0 = NaN` in `on_stop_effect_event` ([src/effects/resize.js:272-273](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L272-L273)).
- **Remediation:** Require pixel-scale minimum dimensions (`>= 1`), clamp resize deltas and pickup anchors, check post-addition finiteness in `move()`, reset `WobblyModel` around `offset = (-deltaX, -deltaY)` or expose a `diverged` flag so `WobblyEffect` zeroes `deltaX`/`deltaY`, and verify output finiteness before writing `v.x`/`v.y`:

```diff
--- a/src/effects/resize.js
+++ b/src/effects/resize.js
@@ -290,8 +290,14 @@ export class ResizeEffect extends Clutter.DeformEffect {

-    this.xDelta += (this.xOld - xPointer) * this.X_MULTIPLIER;
-    this.yDelta += (this.yOld - yPointer) * this.Y_MULTIPLIER;
+    const MAX_DELTA = 1000;
+    const nextX = this.xDelta + (this.xOld - xPointer) * this.X_MULTIPLIER;
+    const nextY = this.yDelta + (this.yOld - yPointer) * this.Y_MULTIPLIER;
+    this.xDelta = Number.isFinite(nextX)
+      ? Math.min(Math.max(nextX, -MAX_DELTA), MAX_DELTA)
+      : 0;
+    this.yDelta = Number.isFinite(nextY)
+      ? Math.min(Math.max(nextY, -MAX_DELTA), MAX_DELTA)
+      : 0;

     this.xOld = xPointer;
     this.yOld = yPointer;
+    this.invalidate();
   }
@@ -308,8 +314,12 @@ export class ResizeEffect extends Clutter.DeformEffect {
       !v ||
       !Number.isFinite(w) ||
       !Number.isFinite(h) ||
+      w < 1 ||
+      h < 1 ||
+      !Number.isFinite(v.x) ||
+      !Number.isFinite(v.y) ||
       !Number.isFinite(this.xDelta) ||
       !Number.isFinite(this.yDelta)
     ) {
       return;
     }
@@ -324,8 +334,9 @@ export class ResizeEffect extends Clutter.DeformEffect {
       this._lastXDelta = this.xDelta;
       this._lastYDelta = this.yDelta;

-      const invH2W = h > 0 && w > 0 ? 1 / (h * h * w) : 0;
-      const invW2H = w > 0 && h > 0 ? 1 / (w * w * h) : 0;
+      const denomHW = h * h * w;
+      const denomWH = w * w * h;
+      const invH2W = Number.isFinite(denomHW) && denomHW >= 1 ? 1 / denomHW : 0;
+      const invW2H = Number.isFinite(denomWH) && denomWH >= 1 ? 1 / denomWH : 0;
```

```diff
--- a/src/effects/wobbly.js
+++ b/src/effects/wobbly.js
@@ -147,12 +147,12 @@ export class WobblyEffect extends Clutter.DeformEffect {
       const [rawX = 0, rawY = 0] = actor.get_position() ?? [];
       const [rawMouseX = 0, rawMouseY = 0] = global.get_pointer() ?? [];

-      this.width = Number.isFinite(rawW) && rawW > 0 ? rawW : 0;
-      this.height = Number.isFinite(rawH) && rawH > 0 ? rawH : 0;
+      this.width = Number.isFinite(rawW) && rawW >= 1 ? rawW : 0;
+      this.height = Number.isFinite(rawH) && rawH >= 1 ? rawH : 0;
       this.newX = Number.isFinite(rawX) ? rawX : 0;
       this.newY = Number.isFinite(rawY) ? rawY : 0;
       this.oldX = this.newX;
       this.oldY = this.newY;
       this.mouseX = Number.isFinite(rawMouseX) ? rawMouseX : 0;
       this.mouseY = Number.isFinite(rawMouseY) ? rawMouseY : 0;
-      this.invWidth = this.width > 0 ? 1 / this.width : 0;
-      this.invHeight = this.height > 0 ? 1 / this.height : 0;
+      this.invWidth = this.width >= 1 ? 1 / this.width : 0;
+      this.invHeight = this.height >= 1 ? 1 / this.height : 0;
@@ -332,7 +332,12 @@ export class WobblyEffect extends Clutter.DeformEffect {

     const deltaX = this.newX - this.oldX;
     const deltaY = this.newY - this.oldY;
-    if (deltaX === 0 && deltaY === 0) return;
+    if (
+      (deltaX === 0 && deltaY === 0) ||
+      !Number.isFinite(this.deltaX - deltaX) ||
+      !Number.isFinite(this.deltaY - deltaY)
+    ) {
+      return;
+    }

     this.deltaX -= deltaX;
     this.deltaY -= deltaY;
@@ -383,6 +388,10 @@ export class WobblyEffect extends Clutter.DeformEffect {

     if (numSteps > 0) {
       this.wobblyModel.step(numSteps);
+      if (this.wobblyModel.resetOccurred) {
+        this.deltaX = 0;
+        this.deltaY = 0;
+        this.wobblyModel.resetOccurred = false;
+      }
       this._dirty = true;
     }
@@ -427,10 +436,16 @@ export class WobblyEffect extends Clutter.DeformEffect {
       !this.deformedX ||
       !this.deformedY ||
       !v ||
-      this.invWidth <= 0 ||
-      this.invHeight <= 0 ||
+      !Number.isFinite(this.invWidth) ||
+      !Number.isFinite(this.invHeight) ||
+      this.invWidth <= 0 ||
+      this.invHeight <= 0 ||
       !Number.isFinite(w) ||
-      !Number.isFinite(h)
+      !Number.isFinite(h) ||
+      !Number.isFinite(v.tx) ||
+      !Number.isFinite(v.ty) ||
+      !Number.isFinite(this.deltaX) ||
+      !Number.isFinite(this.deltaY)
     ) {
       return;
     }
@@ -448,6 +463,10 @@ export class WobblyEffect extends Clutter.DeformEffect {
     const x = this.deformedX[idx];
     const y = this.deformedY[idx];

-    v.x = (x + this.deltaX) * (w * this.invWidth);
-    v.y = (y + this.deltaY) * (h * this.invHeight);
+    const nextX = (x + this.deltaX) * (w * this.invWidth);
+    const nextY = (y + this.deltaY) * (h * this.invHeight);
+    if (Number.isFinite(nextX) && Number.isFinite(nextY)) {
+      v.x = nextX;
+      v.y = nextY;
+    }
   }
```

```diff
--- a/src/models/wobbly.js
+++ b/src/models/wobbly.js
@@ -58,6 +58,7 @@ export class WobblyModel {
     this.springs = [];
     this.movement = false;
+    this.resetOccurred = false;
     this.immobileObject = null;
@@ -344,6 +345,7 @@ export class WobblyModel {
         this._initializeObjectPositions();
         this.movement = false;
+        this.resetOccurred = true;
         return;
       }
@@ -364,8 +366,12 @@ export class WobblyModel {
       Number.isFinite(deltaY) &&
       (deltaX !== 0 || deltaY !== 0)
     ) {
-      this.immobileObject.x += deltaX;
-      this.immobileObject.y += deltaY;
-      this.movement = true;
+      const nextX = this.immobileObject.x + deltaX;
+      const nextY = this.immobileObject.y + deltaY;
+      if (Math.abs(nextX) <= 1e8 && Math.abs(nextY) <= 1e8) {
+        this.immobileObject.x = nextX;
+        this.immobileObject.y = nextY;
+        this.movement = true;
+      }
     }
   }
```

---

- **ID & Title:** `[HIGH-04] Unbounded / Infinite Recursion Crash (RangeError) in Prefs.findWidgetByType on String or Cyclic Iterables`
- **Location:** [prefs.js:216-217](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L216-L217), [prefs.js:300-312](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L300-L312)
- **Verbatim Evidence:**

```js
// prefs.js:216-217 & 300-312
    const header = this.findWidgetByType(window.get_content(), Adw.HeaderBar);
    if (header) header.pack_start(button);
...
  findWidgetByType(parent, type) {
    if (!parent || typeof parent[Symbol.iterator] !== 'function') {
      return null;
    }

    for (const child of [...parent]) {
      if (child instanceof type) return child;

      const match = this.findWidgetByType(child, type);
      if (match) return match;
    }
    return null;
  }
```

- **Mechanism & Impact:** `String.prototype[Symbol.iterator]` is a function, and iterating a 1-character string yields `"a"` again (`[..."a"][0] === "a"`). Calling `findWidgetByType("a", Adw.HeaderBar)` (or encountering any iterable string property or cyclic object graph) triggers immediate infinite recursion (`RangeError: Maximum call stack size exceeded`), crashing the `org.gnome.Extensions` preferences dialog. Additionally, `typeof type !== 'function'` throws `TypeError` on `instanceof`, `[...parent]` allocates temporary arrays at every tree node, and traversing `window.get_content()` relies on private internal `Adw.PreferencesWindow` widget structure (`[UNVERIFIED API CHANGE — CONFIRM AGAINST TARGET SHELL VERSION]` if future Libadwaita releases restructure internal header bars).
- **Remediation:** Guard `typeof parent === 'object'`, `typeof type === 'function'`, visited set, and max depth (or place the Reset button inside an `Adw.PreferencesGroup` on the page so private `Adw.PreferencesWindow` internals are not needed as a fallback):

```diff
--- a/prefs.js
+++ b/prefs.js
@@ -297,16 +297,25 @@ export default class Prefs extends ExtensionPreferences {
    * @param {object} parent
    * @param {object} type
    */
-  findWidgetByType(parent, type) {
-    if (!parent || typeof parent[Symbol.iterator] !== 'function') {
+  findWidgetByType(parent, type, visited = new Set(), depth = 0) {
+    if (
+      !parent ||
+      typeof parent !== 'object' ||
+      typeof type !== 'function' ||
+      typeof parent[Symbol.iterator] !== 'function' ||
+      depth > 64 ||
+      visited.has(parent)
+    ) {
       return null;
     }
+    visited.add(parent);

-    for (const child of [...parent]) {
+    for (const child of parent) {
+      if (!child || typeof child !== 'object') continue;
       if (child instanceof type) return child;

-      const match = this.findWidgetByType(child, type);
+      const match = this.findWidgetByType(child, type, visited, depth + 1);
       if (match) return match;
     }
     return null;
   }
```

---

### MEDIUM

---

- **ID & Title:** `[MED-01] EGO Rejection Blocker: Precompiled schemas/gschemas.compiled & Repo Docs Shipped in Bundle Zip and Tracked in Git`
- **Location:** [tools/Makefile:30](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L30), [tools/Makefile:98-102](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L98-L102), [tools/Makefile:108-115](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L108-L115), [tools/Makefile:118-121](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L118-L121), [tools/build-deprecated:38-41](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L38-L41), [tools/build-deprecated:53](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L53), [.gitignore:20](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.gitignore#L20), [schemas/gschemas.compiled](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/gschemas.compiled)
- **Verbatim Evidence:**

```makefile
# tools/Makefile:30, 98-102, 118-121
DIST_FILES := schemas src extension.js LICENSE metadata.json prefs.js README.md
...
schemas: check
	@if [ -d "$(SCHEMAS_DIR)" ]; then \
		$(call log_info,Compiling schemas...); \
		$(GLIB_COMPILE_SCHEMAS) --strict "$(SCHEMAS_DIR)/"; \
	fi
...
zip: build
	@$(call log_info,Creating zip package...)
	(cd "$(DIST_DIR)" && $(ZIP) -r "$(ZIPNAME)" . >/dev/null)
```

```bash
# tools/build-deprecated:53
DIST_PATHS=("assets" "schemas" "src" "extension.js" "LICENSE" "metadata.json" "prefs.js" "README.md")
```

- **Mechanism & Impact:** `tools/Makefile` compiles `schemas/gschemas.compiled` in-place and packages both `schemas/gschemas.compiled` and `README.md` into `dist/gnome-wobbly-windows@kyleabaker.github.com.zip` (`tools/build-deprecated:53` also includes `assets/`). Under EGO review rules for GNOME 45+ (including 49-51), `gschemas.compiled` must **not** be included in uploaded `.zip` archives (`gnome-extensions pack` / `gnome-extensions install` compiles schemas automatically), and `README.md` / `assets/` bloat the distribution zip. Additionally, `schemas/gschemas.compiled` is tracked in Git despite [.gitignore:20](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.gitignore#L20).
- **Remediation:** Untrack `schemas/gschemas.compiled` (`git rm --cached schemas/gschemas.compiled`), exclude `README.md` and `gschemas.compiled` from the EGO zip (or use `gnome-extensions pack`), and validate schemas into a temporary target directory during `schemas` check:

```diff
--- a/tools/Makefile
+++ b/tools/Makefile
@@ -27,7 +27,7 @@ GNOME_EXTENSIONS := gnome-extensions
 METADATA := metadata.json
 DIST_DIR := ./dist
 SCHEMAS_DIR := schemas
-DIST_FILES := schemas src extension.js LICENSE metadata.json prefs.js README.md
+DIST_FILES := schemas src extension.js LICENSE metadata.json prefs.js
@@ -117,7 +117,7 @@ build: clean test schemas
 # Create zip package
 zip: build
 	@$(call log_info,Creating zip package...)
-	(cd "$(DIST_DIR)" && $(ZIP) -r "$(ZIPNAME)" . >/dev/null)
+	(cd "$(DIST_DIR)" && rm -f schemas/gschemas.compiled && $(ZIP) -r "$(ZIPNAME)" . -x "*.compiled" >/dev/null)
 	@$(call log_info,Packaged as: $(ZIP_PATH))
```

---

- **ID & Title:** `[MED-02] Disposed GTK4 Widget & Gio.Settings Closure Leak on Singleton ExtensionPreferences Instance`
- **Location:** [prefs.js:57-59](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L57-L59), [prefs.js:141-160](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L141-L160), [prefs.js:202-214](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L202-L214)
- **Verbatim Evidence:**

```js
// prefs.js:141-160
for (const ctrl of controls) {
  const accessor = settingsData[ctrl.prop];
  if (ctrl.type === 'slider') {
    const range = SETTINGS_RANGES[ctrl.prop];
    this[ctrl.field] = this.addSlider(
      ctrl.group,
      ctrl.label,
      accessor,
      range.min,
      range.max,
      range.digits
    );
  } else {
    this[ctrl.field] = this.addBooleanSwitch(ctrl.group, ctrl.label, accessor);
  }
}
```

- **Mechanism & Impact:** `ExtensionPreferences` instances live beyond the lifetime of individual `Adw.PreferencesWindow` dialogs in `org.gnome.Extensions`. Attaching 9 `Gtk.Scale` / `Gtk.Switch` instances onto `this` (`this.frictionSlider`, `this.springKSlider`, `this.speedupFactor`, `this.massSlider`, `this.xTilesSlider`, `this.yTilesSlider`, `this.maximizeEffectSwitch`, `this.resizeEffectSwitch`, `this.enableLoggingSwitch`) without nulling them on window close retains disposed GTK4 GObject wrappers and their `settingsData` / `Gio.Settings` closures in memory — an explicit EGO review rejection pattern.
- **Remediation:** Clear all widget fields on `window.connect('close-request', ...)`:

```diff
--- a/prefs.js
+++ b/prefs.js
@@ -167,6 +167,13 @@ export default class Prefs extends ExtensionPreferences {
     this.addResetButton(window, settingsData, controls);

     window.add(page);
+
+    window.connect?.('close-request', () => {
+      for (const ctrl of controls) {
+        this[ctrl.field] = null;
+      }
+      return false;
+    });
   }
```

---

- **ID & Title:** `[MED-03] Retained settingsData Closures on Effects, Anti-Pattern disable()-in-enable(), and Unbatched Sync dconf Writes on Unlock`
- **Location:** [extension.js:61-66](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L61-L66), [extension.js:243-245](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L243-L245), [src/effects/wobbly.js:70](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L70), [src/effects/wobbly.js:99](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L99), [src/effects/wobbly.js:271-292](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L271-L292), [src/effects/resize.js:68](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L68), [src/effects/resize.js:89](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L89), [src/effects/resize.js:193-206](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L193-L206), [src/settings/data.js:109-128](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L109-L128)
- **Verbatim Evidence:**

```js
// extension.js:61-66 & 243-245
  enable() {
    this.disable();

    const settings = this.getSettings();
    reconcileSettings(settings);
    this.settingsData = createSettingsData(settings);
...
  disable() {
    this.settingsData = null;
    this._pendingSourceRects = null;
```

```js
// src/effects/wobbly.js:70 (and src/effects/resize.js:68)
this.settingsData = params.settingsData;
```

```js
// src/settings/data.js:120-125
const raw = settings.get_double(key);
const sanitized = sanitizeNumericSetting(prop, raw);
if (!Number.isFinite(raw) || raw !== sanitized) {
  settings.set_double(key, sanitized);
  repaired.push(key);
}
```

- **Mechanism & Impact:**
  1. `WobblyEffect` and `ResizeEffect` assign `this.settingsData = params.settingsData` in `_init` solely to pass it to `readEffectSettings(...)` a few lines below, never reading `this.settingsData` again and never setting `this.settingsData = null` in `destroy()`. Every effect wrapper retains 18 `Gio.Settings` closures.
  2. Calling `this.disable()` at the start of `enable()` ([extension.js:62](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L62)) iterates all session window actors unnecessarily on initial load, and `this._settings` is not explicitly stored and nulled in `disable()`.
  3. `reconcileSettings(settings)` executes on every `enable()` (including every screen unlock) and issues up to 6 separate synchronous `dconf` D-Bus transactions on the compositor main thread without `settings.delay()` / `settings.apply()`.
- **Remediation:** Do not retain `this.settingsData` on effect instances after `_init`, store and clear `this._settings` in `extension.js`, only guard re-entrant `enable()` if already enabled, and batch `reconcileSettings` writes with `delay()`/`apply()`:

```diff
--- a/extension.js
+++ b/extension.js
@@ -59,10 +59,12 @@ export default class GnomeWobblyWindowsExtension extends Extension {
    * Enables the extension
    */
   enable() {
-    this.disable();
+    if (this._settings) {
+      this.disable();
+    }

-    const settings = this.getSettings();
-    reconcileSettings(settings);
-    this.settingsData = createSettingsData(settings);
+    this._settings = this.getSettings();
+    reconcileSettings(this._settings);
+    this.settingsData = createSettingsData(this._settings);
@@ -241,6 +243,7 @@ export default class GnomeWobblyWindowsExtension extends Extension {
    * Disable the effect.
    */
   disable() {
+    this._settings = null;
     this.settingsData = null;
     this._pendingSourceRects = null;
```

```diff
--- a/src/settings/data.js
+++ b/src/settings/data.js
@@ -110,6 +110,8 @@ export function reconcileSettings(settings) {
   if (!settings) return [];

   const repaired = [];
+  const canBatch =
+    typeof settings.delay === 'function' && typeof settings.apply === 'function';
   for (const [prop, key] of NUMERIC_SETTING_KEYS) {
     if (
       typeof settings.is_writable === 'function' &&
@@ -120,9 +122,13 @@ export function reconcileSettings(settings) {
     const raw = settings.get_double(key);
     const sanitized = sanitizeNumericSetting(prop, raw);
     if (!Number.isFinite(raw) || raw !== sanitized) {
+      if (canBatch && repaired.length === 0) settings.delay();
       settings.set_double(key, sanitized);
       repaired.push(key);
     }
   }
+  if (canBatch && repaired.length > 0) {
+    settings.apply();
+  }
   return repaired;
 }
```

---

- **ID & Title:** `[MED-04] Unguarded actor.is_destroyed() Calls Throw TypeError on Plain Clutter.Actor Instances (All 13 Occurrences)`
- **Location:** [extension.js:92](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L92), [extension.js:124](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L124), [extension.js:139](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L139), [extension.js:176](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L176), [extension.js:279](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L279), [src/effects/common.js:109](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/common.js#L109), [src/effects/resize.js:145](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L145), [src/effects/resize.js:217](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L217), [src/effects/resize.js:258](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L258), [src/effects/resize.js:284](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L284), [src/effects/wobbly.js:138](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L138), [src/effects/wobbly.js:317](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L317), [src/effects/wobbly.js:354](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L354)
- **Verbatim Evidence:**

```js
// extension.js:92, 124, 139, 176, 279
if (!actor || actor.is_destroyed()) {
...
if (!actor || actor.is_destroyed() || !actor.meta_window) {
...
if (!actor || actor.is_destroyed() || !sourceRect || !actor.meta_window) {
```

```js
// src/effects/common.js:109
if (actor && !actor.is_destroyed()) {
// src/effects/resize.js:145, 217, 258, 284
if (actor.is_destroyed()) {
if (!targetActor || targetActor.is_destroyed()) {
if (!actor || actor.is_destroyed()) {
if (this._destroyed || !actor || actor.is_destroyed()) return;
// src/effects/wobbly.js:138, 317, 354
if (actor.is_destroyed()) {
if (this._destroyed || !actor || actor.is_destroyed() || !this.wobblyModel) {
if (!actor || actor.is_destroyed()) {
```

- **Mechanism & Impact:** Verified against GNOME Shell 51.0 GI typelibs (`Meta` / `Clutter`): `is_destroyed()` is defined exclusively on `Meta.WindowActor.prototype`, whereas `Clutter.Actor.prototype.is_destroyed` is `undefined`. Because `WobblyEffect` and `ResizeEffect` subclass `Clutter.DeformEffect` (which Clutter allows attaching to any `Clutter.Actor`) and `destroyActorEffect` is documented as accepting `{Clutter.Actor}`, any non-`Meta.WindowActor` actor passed to these 13 call sites throws `TypeError: actor.is_destroyed is not a function` — which, if triggered inside `disable()` ([extension.js:269](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L269)), aborts cleanup before remaining window effects are removed on lock screen transition.
- **Remediation:** Introduce a shared helper `isActorDestroyed(actor)` in [src/effects/common.js](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/common.js) using optional chaining (`!actor || Boolean(actor.is_destroyed?.())`) and use `actor.is_destroyed?.()` across all 13 sites:

```js
// In src/effects/common.js:
export function isActorDestroyed(actor) {
  return !actor || Boolean(actor.is_destroyed?.());
}
```

---

- **ID & Title:** `[MED-05] Object.prototype Key Confusion in sanitizeNumericSetting Returns Function or NaN`
- **Location:** [src/settings/data.js:31-53](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L31-L53), [src/settings/data.js:83-100](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L83-L100)
- **Verbatim Evidence:**

```js
// src/settings/data.js:83-99
export function sanitizeNumericSetting(prop, value) {
  const fallback = DEFAULT_SETTINGS[prop];
  const range = SETTINGS_RANGES[prop];
  if (!Number.isFinite(value)) {
    return fallback;
  }
  if (!range) {
    return value;
  }
  const clamped = Math.min(Math.max(value, range.min), range.max);
  if (range.digits === 0) {
    const rounded = Math.round(clamped);
    return rounded === 0 ? 0 : rounded;
  }
  const factor = 10 ** range.digits;
  const rounded = Math.round(clamped * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}
```

- **Mechanism & Impact:** `DEFAULT_SETTINGS` and `SETTINGS_RANGES` inherit from `Object.prototype`. When `prop` is an inherited key (`'toString'`, `'valueOf'`, `'constructor'`, `'__proto__'`), `DEFAULT_SETTINGS[prop]` and `SETTINGS_RANGES[prop]` resolve to truthy `Function`/`Object` values: `sanitizeNumericSetting('toString', NaN)` returns `Object.prototype.toString` (a function), while `sanitizeNumericSetting('toString', 5)` evaluates `Math.max(5, undefined)` and returns `NaN`, violating `@returns {number}`.
- **Remediation:** Guard lookups with `Object.hasOwn`:

```diff
--- a/src/settings/data.js
+++ b/src/settings/data.js
@@ -81,8 +81,12 @@ export const BOOLEAN_SETTING_KEYS = Object.freeze([
  * @returns {number} Sanitized numeric value.
  */
 export function sanitizeNumericSetting(prop, value) {
-  const fallback = DEFAULT_SETTINGS[prop];
-  const range = SETTINGS_RANGES[prop];
+  const fallback = Object.hasOwn(DEFAULT_SETTINGS, prop)
+    ? DEFAULT_SETTINGS[prop]
+    : 0;
+  const range = Object.hasOwn(SETTINGS_RANGES, prop)
+    ? SETTINGS_RANGES[prop]
+    : null;
   if (!Number.isFinite(value)) {
     return fallback;
   }
```

---

- **ID & Title:** `[MED-06] Continuous Main-Thread Physics & GPU Mesh Invalidation While Holding a Stationary Grabbed Window`
- **Location:** [src/effects/wobbly.js:384-416](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L384-L416)
- **Verbatim Evidence:**

```js
// src/effects/wobbly.js:384-393
if (numSteps > 0) {
  this.wobblyModel.step(numSteps);
  this._dirty = true;
}

if (!this._dirty) {
  return;
}
this._dirty = false;
```

- **Mechanism & Impact:** Whenever a user holds a window titlebar stationary during a move grab (`this.ended === false`, `this.wobblyModel.movement === false`, `this._dirty === false`), `on_new_frame_event` still calls `this.wobblyModel.step(numSteps)`, forces `this._dirty = true`, recomputes up to `21 * 21 * 16 = 7,056` Bernstein basis multiplications, and calls `this.invalidate()` every `SPEEDUP_FACTOR` ms — forcing Mutter to re-deform and composite the window at monitor refresh rate despite zero motion.
- **Remediation:** Only step and mark `_dirty = true` when `this.wobblyModel.movement` or `this._dirty` is active:

```diff
--- a/src/effects/wobbly.js
+++ b/src/effects/wobbly.js
@@ -382,7 +382,7 @@ export class WobblyEffect extends Clutter.DeformEffect {
     }
     this.msecOld = msec;

-    if (numSteps > 0) {
+    if (numSteps > 0 && this.wobblyModel.movement) {
       this.wobblyModel.step(numSteps);
       this._dirty = true;
     }
```

---

- **ID & Title:** `[MED-07] Spurious Maximize Wobble on Unrelated size-changed Events & Ignored _oldFrameRect Parameter`
- **Location:** [extension.js:138-144](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L138-L144), [extension.js:169-217](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L169-L217)
- **Verbatim Evidence:**

```js
// extension.js:138-144
      (_wm, actor, op, _oldFrameRect, _oldBufferRect) => {
        if (!actor || actor.is_destroyed() || !actor.meta_window) {
          return;
        }

        this._pendingSourceRects.set(actor, actor.meta_window.get_frame_rect());
```

```js
// extension.js:199-217
          if (
            maximizedFlags === Meta.MaximizeFlags.BOTH ||
            (maximizedFlags === Meta.MaximizeFlags.VERTICAL &&
              monitor && ...
```

- **Mechanism & Impact:** `size-change` discards `_oldFrameRect` (Mutter's pre-transition geometry snapshot) and drops `op` (`Meta.SizeChange`). When an already-maximized window emits `size-change`/`size-changed` for `Meta.SizeChange.UNFULLSCREEN`, `Meta.SizeChange.MONITOR_MOVE`, or a no-op configure where `sourceRect` equals `targetRect`, `maximizedFlags === Meta.MaximizeFlags.BOTH` unconditionally attaches a `'maximized'` `WobblyEffect`.
- **Remediation:** Store `{ rect: _oldFrameRect ?? actor.meta_window.get_frame_rect(), op }` in `this._pendingSourceRects` and verify geometry actually changed (or `op === Meta.SizeChange.MAXIMIZE`) before attaching `'maximized'`:

```diff
--- a/extension.js
+++ b/extension.js
@@ -135,12 +135,14 @@ export default class GnomeWobblyWindowsExtension extends Extension {
     this.startResizeOpId = global.window_manager.connect(
       'size-change',
       // eslint-disable-next-line no-unused-vars
-      (_wm, actor, op, _oldFrameRect, _oldBufferRect) => {
+      (_wm, actor, op, oldFrameRect, _oldBufferRect) => {
         if (!actor || actor.is_destroyed() || !actor.meta_window) {
           return;
         }

-        this._pendingSourceRects.set(actor, actor.meta_window.get_frame_rect());
+        this._pendingSourceRects.set(actor, {
+          rect: oldFrameRect ?? actor.meta_window.get_frame_rect(),
+          op,
+        });
@@ -166,7 +168,8 @@ export default class GnomeWobblyWindowsExtension extends Extension {
     this.endResizeOpId = global.window_manager.connect(
       'size-changed',
       (wm, actor) => {
-        const sourceRect = actor ? this._pendingSourceRects?.get(actor) : null;
+        const pending = actor ? this._pendingSourceRects?.get(actor) : null;
+        const sourceRect = pending?.rect ?? null;
         if (actor) {
           this._pendingSourceRects?.delete(actor);
         }
@@ -196,8 +199,13 @@ export default class GnomeWobblyWindowsExtension extends Extension {

           const monitorRight = monitor ? monitor.x + monitor.width : 0;
+          const rectChanged =
+            sourceRect.x !== targetRect.x ||
+            sourceRect.y !== targetRect.y ||
+            sourceRect.width !== targetRect.width ||
+            sourceRect.height !== targetRect.height;
           // check if the window is maximized vertically
           if (
-            maximizedFlags === Meta.MaximizeFlags.BOTH ||
+            (maximizedFlags === Meta.MaximizeFlags.BOTH && rectChanged) ||
             (maximizedFlags === Meta.MaximizeFlags.VERTICAL &&
```

---

- **ID & Title:** `[MED-08] Compositor Test Leaks Orphaned dbus-daemon on Failure (trap RETURN + set -e), prefs-ui.mjs Never Imports prefs.js, and Mock Enum Drift`
- **Location:** [tests/integration/compositor-test.sh:35-41](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/compositor-test.sh#L35-L41), [tests/integration/compositor-test.sh:54-58](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/compositor-test.sh#L54-L58), [tests/integration/prefs-ui.mjs:8-18](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L8-L18), [tests/integration/prefs-ui.mjs:72-163](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L72-L163), [tests/helpers/gjs-mocks.js:202-207](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/helpers/gjs-mocks.js#L202-L207)
- **Verbatim Evidence:**

```bash
# tests/integration/compositor-test.sh:35-41 & 55-56
  cleanup() {
    if [[ -n "$sysbus_pid" ]]; then
      kill "$sysbus_pid" 2>/dev/null || true
    fi
    rm -rf "$tmpdir"
  }
  trap cleanup RETURN
...
    dbus-daemon --session --address="unix:path=$tmpdir/sysbus" --fork --print-pid > "$tmpdir/sysbus.pid"
```

```js
// tests/helpers/gjs-mocks.js:202-207
  SizeChange: {
    MAXIMIZE: 0,
    UNMAXIMIZE: 1,
    TILE: 2,
    FULLSCREEN: 3,
  },
```

- **Mechanism & Impact:**
  1. Confirmed in Bash (`set -euo pipefail`): `trap cleanup RETURN` does **not** run when a function aborts due to `errexit` (`set -e`) or `SIGINT`/`SIGTERM`. Any test assertion failure in `compositor-test.sh` leaks the forked background `dbus-daemon` process (`$sysbus_pid`) and `$tmpdir`.
  2. [tests/integration/prefs-ui.mjs:8-163](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L8-L163) never imports `prefs.js`; it reimplements `addRealSlider`, `addRealSwitch`, and `findWidgetByType` locally, so breaking changes in `prefs.js` pass integration tests silently.
  3. [tests/helpers/gjs-mocks.js:205](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/helpers/gjs-mocks.js#L205) defines `Meta.SizeChange.TILE: 2`, whereas real Mutter 49-51 defines `MAXIMIZE: 0, UNMAXIMIZE: 1, FULLSCREEN: 2, UNFULLSCREEN: 3, MONITOR_MOVE: 4`.
- **Remediation:** Track active temp dirs and PIDs at script level with `trap ... EXIT INT TERM` in `compositor-test.sh`, register `org.gnome.Shell.Extensions.src.gresource` (or subclass stub) to import real `Prefs` in `prefs-ui.mjs`, and align `Meta.SizeChange` in `gjs-mocks.js`:

```diff
--- a/tests/helpers/gjs-mocks.js
+++ b/tests/helpers/gjs-mocks.js
@@ -202,8 +202,9 @@ export const Meta = {
   SizeChange: {
     MAXIMIZE: 0,
     UNMAXIMIZE: 1,
-    TILE: 2,
-    FULLSCREEN: 3,
+    FULLSCREEN: 2,
+    UNFULLSCREEN: 3,
+    MONITOR_MOVE: 4,
   },
 };
```

---

### LOW

---

- **ID & Title:** `[LOW-01] TypeError on Null Constructor Parameter in WobblyEffect._init(null) and ResizeEffect._init(null)`
- **Location:** [src/effects/wobbly.js:63-70](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L63-L70), [src/effects/resize.js:62-69](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L62-L69)
- **Verbatim Evidence:**

```js
// src/effects/wobbly.js:63-70 (and src/effects/resize.js:62-68)
  _init(params = {}) {
    super._init();
    this._destroyed = false;
    this._actor = null;
    this._dirty = true;

    this.operationType = params.op;
    this.settingsData = params.settingsData;
```

- **Mechanism & Impact:** Default parameter `params = {}` only handles `undefined`, so `new WobblyEffect(null)` or `new ResizeEffect(null)` throws `TypeError: Cannot read properties of null (reading 'op')` (inconsistent with `new WobblyModel(null)`, which uses optional chaining).
- **Remediation:** Use `params?.op` and `params?.settingsData` in both `_init` methods:

```diff
--- a/src/effects/wobbly.js
+++ b/src/effects/wobbly.js
@@ -66,8 +66,7 @@ export class WobblyEffect extends Clutter.DeformEffect {
     this._actor = null;
     this._dirty = true;

-    this.operationType = params.op;
-    this.settingsData = params.settingsData;
+    this.operationType = params?.op;
```

```diff
--- a/src/effects/resize.js
+++ b/src/effects/resize.js
@@ -64,8 +64,7 @@ export class ResizeEffect extends Clutter.DeformEffect {
     this._destroyed = false;
     this._actor = null;

-    this.operationType = params.op;
-    this.settingsData = params.settingsData;
+    this.operationType = params?.op;
```

---

- **ID & Title:** `[LOW-02] Missing External GSettings Sync, Missing activatable-widget A11y Binding, Unbatched Reset Writes, and Hardcoded 400px Scale Width in prefs.js`
- **Location:** [prefs.js:61-63](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L61-L63), [prefs.js:184](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L184), [prefs.js:202-214](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L202-L214), [prefs.js:248](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L248), [prefs.js:286-290](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L286-L290)
- **Verbatim Evidence:**

```js
// prefs.js:184, 248, 286-290
    button.set_icon_name('edit-clear');
...
    scale.set_size_request(400, 15);
...
    const row = Adw.ActionRow.new();
    row.set_title(labelText);
    row.add_suffix(gtkSwitch);
    group.add(row);
```

- **Mechanism & Impact:**
  1. `addBooleanSwitch` omits `row.set_activatable_widget(gtkSwitch)` (or `Adw.SwitchRow`), preventing keyboard `Enter`/`Space` and row-click activation on switch rows.
  2. `scale.set_size_request(400, 15)` forces a rigid 400px minimum width on all 6 sliders, causing horizontal clipping on narrow/tiled displays; `edit-clear` should use symbolic icon `'edit-clear-symbolic'` inside `Adw.HeaderBar`.
  3. External `gsettings` / `dconf` modifications while Preferences is open do not update open widgets, and Reset performs 9 unbatched dconf writes instead of `settings.delay()` / `settings.apply()`.
- **Remediation:** Add `row.set_activatable_widget?.(gtkSwitch)`, use `'edit-clear-symbolic'`, reduce/remove rigid width request (`240` or `hexpand: true`), and batch Reset updates with `settings.delay()` / `settings.apply()`:

```diff
--- a/prefs.js
+++ b/prefs.js
@@ -181,7 +181,7 @@ export default class Prefs extends ExtensionPreferences {
       valign: Gtk.Align.CENTER,
       tooltip_text: 'Reset to Defaults',
     });
-    button.set_icon_name('edit-clear');
+    button.set_icon_name('edit-clear-symbolic');
@@ -286,6 +286,7 @@ export default class Prefs extends ExtensionPreferences {
     const row = Adw.ActionRow.new();
     row.set_title(labelText);
     row.add_suffix(gtkSwitch);
+    row.set_activatable_widget?.(gtkSwitch);
     group.add(row);
```

---

- **ID & Title:** `[LOW-03] Deprecated metadata.json version Field, Obsolete Xorg Restart Instructions for GNOME 49-51, SPDX License Mismatch, and Plaintext HTTP License URLs`
- **Location:** [metadata.json:3](file:///home/kylebaker/dev/git/gnome-wobbly-windows/metadata.json#L3), [metadata.json:7-8](file:///home/kylebaker/dev/git/gnome-wobbly-windows/metadata.json#L7-L8), [package.json:23](file:///home/kylebaker/dev/git/gnome-wobbly-windows/package.json#L23), [.github/workflows/release.yaml:57](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L57), [README.md:38](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L38), [README.md:82](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L82), [README.md:128](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L128), [tools/Makefile:130](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L130), [extension.js:14-15](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L14-L15), [extension.js:24](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L24), [prefs.js:14-15](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L14-L15), [prefs.js:24](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L24), [src/effects/common.js:12-13](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/common.js#L12-L13), [src/effects/common.js:22](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/common.js#L22), [src/effects/resize.js:14-15](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L14-L15), [src/effects/resize.js:24](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L24), [src/effects/wobbly.js:14-15](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L14-L15), [src/effects/wobbly.js:24](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L24), [src/helpers/getMaximized.js:12-13](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/helpers/getMaximized.js#L12-L13), [src/helpers/getMaximized.js:22](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/helpers/getMaximized.js#L22), [src/settings/data.js:13-14](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L13-L14), [src/settings/data.js:24](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L24)
- **Verbatim Evidence:**

```json
// metadata.json:7-8
  "shell-version": ["49", "50", "51"],
  "version": 1
```

```json
// package.json:23
  "license": "GPL-3.0-only",
```

```js
// extension.js:14-15, 24 (and prefs.js:14-15,24; common.js:12-13,22; resize.js:14-15,24; wobbly.js:14-15,24; getMaximized.js:12-13,22; data.js:13-14,24)
 * Foundation, either version 3 of the License, or (at your option)
 * any later version.
...
 * <http://www.gnu.org/licenses/>.
```

- **Mechanism & Impact:**
  1. EGO manages `"version"` automatically and recommends `"version-name"` (e.g. `"1.0.0"`) for upstream semver; `"version": 1` also causes `release.yaml:57` to generate mismatched titles like `Release v1.0.1 (v1)`.
  2. GNOME 49-51 runs Wayland-only by default (Xorg session removed upstream), making `Alt+F2 -> r` instructions obsolete; `metadata.json:3` also ends with `\n\n\n`.
  3. [package.json:23](file:///home/kylebaker/dev/git/gnome-wobbly-windows/package.json#L23) states `"GPL-3.0-only"`, contradicting all 7 GPL headers and [README.md:137](file:///home/kylebaker/dev/git/gnome-wobbly-windows/README.md#L137) (`GPL-3.0-or-later`), and all 7 headers use `http://www.gnu.org/licenses/` instead of `https://www.gnu.org/licenses/`.
- **Remediation:** Replace `"version": 1` with `"version-name": "1.0.0"` in `metadata.json`, update `"license"` in `package.json` to `"GPL-3.0-or-later"`, update the 7 license URLs to `https://www.gnu.org/licenses/`, and trim trailing newlines / Xorg instructions in `metadata.json`.

---

- **ID & Title:** `[LOW-04] Non-Existent Global _ in eslint.config.js, Literal ~/ Rule in .gitignore, and CWD-Relative Symlink in tools/setup-dev-symlink`
- **Location:** [eslint.config.js:15-19](file:///home/kylebaker/dev/git/gnome-wobbly-windows/eslint.config.js#L15-L19), [.gitignore:21](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.gitignore#L21), [tools/setup-dev-symlink:5-6](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/setup-dev-symlink#L5-L6)
- **Verbatim Evidence:**

```js
// eslint.config.js:15-19
      globals: {
        _: 'readonly',
        console: 'readonly',
        global: 'readonly',
      },
```

```gitignore
# .gitignore:21
~/.local/share/gnome-shell/extensions/*
```

```bash
# tools/setup-dev-symlink:5-6
mkdir -p ~/.local/share/gnome-shell/extensions
ln -sfn "$PWD" ~/.local/share/gnome-shell/extensions/gnome-wobbly-windows@kyleabaker.github.com
```

- **Mechanism & Impact:**
  1. In GNOME 45+ ESM extensions, `_` is not a global (it must be imported from `extension.js` / `prefs.js`); declaring `_: 'readonly'` in ESLint suppresses `no-undef` errors that would crash at runtime with `ReferenceError: _ is not defined`, and `global: 'readonly'` should not be enabled for `prefs.js` (where `global` does not exist in `org.gnome.Extensions`).
  2. Git does not expand `~` in `.gitignore`, making line 21 dead config.
  3. Running `./setup-dev-symlink` from inside `tools/` links `.../tools` instead of the repo root.
- **Remediation:** Remove `_` from globals in `eslint.config.js` (and scope `global: 'readonly'` away from `prefs.js`), remove `~/.local/...` from `.gitignore`, and resolve `ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"` in `tools/setup-dev-symlink`.

---

## 5. GNOME Shell Best Practices & EGO Compliance

| Review Area                                          | Status                                              | Audit Verification & Exact Citations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| :--------------------------------------------------- | :-------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Signal Cleanup (`enable()` / `disable()`)**        | **Partial Gap (`[HIGH-01]`)**                       | All 5 `global.display` / `global.window_manager` connections ([extension.js:75](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L75), [extension.js:115](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L115), [extension.js:135](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L135), [extension.js:166](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L166), [extension.js:232](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L232)) are disconnected and nulled in `disable()` ([extension.js:247-266](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L247-L266)). Per-actor `notify::allocation`, `Main.overview` `showing`, and `Clutter.Timeline` signals are cleaned up in `destroy()` ([src/effects/common.js:82-118](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/common.js#L82-L118)). However, post-grab `size-changed` (`[HIGH-01]`) can orphan active effects during normal runtime, and `extension.js:62` calls `this.disable()` inside `enable()` (`[MED-03]`). |
| **Preferences Lifecycle (`prefs.js`)**               | **Blocker (`[MED-02]`)**                            | 9 GTK4 widget instances are stored as properties on `this` (`ExtensionPreferences` singleton) at [prefs.js:145-158](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L145-L158) without cleanup on window close. EGO reviewers reject widget retention on `ExtensionPreferences`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Process Isolation (`extension.js` vs `prefs.js`)** | **Compliant**                                       | Strict separation verified: [extension.js:28-36](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L28-L36) imports only `gi://Meta`, Shell UI/Extension resources, and effect/helper modules (`gi://Clutter`, `gi://GObject`); [prefs.js:28-38](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L28-L38) imports only `gi://Adw`, `gi://Gtk`, `ExtensionPreferences`, and pure-JS [src/settings/data.js](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js). Zero forbidden GTK-in-Shell or Clutter/Meta-in-Prefs cross-imports.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Main Thread Health**                               | **Needs Fix (`[HIGH-01]`, `[MED-03]`, `[MED-06]`)** | Zero synchronous file or network I/O. However, stationary grabbed windows run physics + full mesh `invalidate()` every frame (`[MED-06]`), orphaned post-grab effects run for 1,000s (`[HIGH-01]`), and `reconcileSettings` performs unbatched sync dconf writes on every unlock (`[MED-03]`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **ESM, `GObject.registerClass` & Packaging**         | **Blocker (`[HIGH-02]`, `[MED-01]`)**               | Proper ESM `Extension` and `ExtensionPreferences` default exports, but `GObject.registerClass(this)` lacks unique `GTypeName` (`[HIGH-02]`), and the packaged `.zip` includes binary `schemas/gschemas.compiled` (`[MED-01]`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

---

## 6. DRY Methodology, Maintainability & Architecture

### 6.1 Exhaustive Catalogue of Duplicated Logic

1. **Duplicate 9-Control Settings Metadata in `prefs.js`:**
   - [prefs.js:75-139](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L75-L139) (`const controls = [...]`) and [prefs.js:186-200](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L186-L200) (`const resetTargets = controls ?? [...]`) list the exact same 9 setting descriptors (`FRICTION`, `SPRING_K`, `SPEEDUP_FACTOR`, `MASS`, `X_TILES`, `Y_TILES`, `MAXIMIZE_EFFECT`, `RESIZE_EFFECT`, `ENABLE_LOGGING`), duplicating keys already mapped in [src/settings/data.js:58-74](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/settings/data.js#L58-L74).
2. **Full Copy-Paste Re-Implementation of `prefs.js` UI Builders in `tests/integration/prefs-ui.mjs`:**
   - Slider builder: [prefs.js:232-264](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L232-L264) vs [tests/integration/prefs-ui.mjs:72-101](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L72-L101).
   - Switch builder: [prefs.js:273-292](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L273-L292) vs [tests/integration/prefs-ui.mjs:103-119](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L103-L119).
   - Recursive widget search: [prefs.js:300-312](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L300-L312) vs [tests/integration/prefs-ui.mjs:139-149](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L139-L149).
   - HeaderBar reset button wiring: [prefs.js:180-185](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L180-L185), [prefs.js:216-217](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L216-L217) vs [tests/integration/prefs-ui.mjs:151-162](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L151-L162).
3. **Duplicated `Clutter.DeformEffect` Lifecycle Plumbing Across `ResizeEffect` and `WobblyEffect`:**
   - Base field initialization (`_destroyed`, `_actor`, `operationType`, signal IDs, `readEffectSettings`, `set_n_tiles`, `initialized`): [src/effects/resize.js:62-112](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L62-L112) vs [src/effects/wobbly.js:63-112](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L63-L112).
   - `_log(message)` method: [src/effects/resize.js:119-121](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L119-L121) vs [src/effects/wobbly.js:119-121](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L119-L121).
   - `vfunc_set_actor` null/destroy/overview setup: [src/effects/resize.js:135-177](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L135-L177) vs [src/effects/wobbly.js:128-159](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L128-L159) & [src/effects/wobbly.js:234-236](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L234-L236).
   - `vfunc_modify_paint_volume`: [src/effects/resize.js:186-188](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L186-L188) vs [src/effects/wobbly.js:264-266](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L264-L266).
   - `destroy()` teardown (`_destroyed` guard, `Main.overview` disconnect, `stopEffectTimeline`, `detachEffectActor`): [src/effects/resize.js:193-206](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L193-L206) vs [src/effects/wobbly.js:271-292](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L271-L292).
   - `Clutter.Timeline` setup & signal wiring: [src/effects/resize.js:231-242](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L231-L242) vs [src/effects/wobbly.js:238-250](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L238-L250).
4. **Duplicated Anchor Impulse Loop in `WobblyModel`:**
   - [src/models/wobbly.js:236-246](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L236-L246) (`maximize()`) and [src/models/wobbly.js:260-270](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L260-L270) (`unmaximize()`) execute the exact same spring-impulse loop + `this.step(1)`.
5. **Repetitive Manual Signal ID Tracking in `extension.js`:**
   - 5 signal ID fields ([extension.js:69-73](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L69-L73)) and 5 identical `if (this.*Id) { ...disconnect(...); this.*Id = null; }` blocks ([extension.js:247-266](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L247-L266)).
6. **Duplicated CI Execution & Redundant Build Script:**
   - [.github/workflows/ci.yaml:33-44](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/ci.yaml#L33-L44) and [.github/workflows/release.yaml:32-43](file:///home/kylebaker/dev/git/gnome-wobbly-windows/.github/workflows/release.yaml#L32-L43) duplicate 25 lines of workflow setup and **execute Prettier, ESLint, and `npm test` twice on every run** because `make -f tools/Makefile` (`all: zip` -> `build: clean test schemas` -> `test: lint` at [tools/Makefile:62-91](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L62-L91), [tools/Makefile:105](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L105)) re-runs all three steps immediately after the workflow steps already ran them.
   - [tools/build-deprecated:1-83](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/build-deprecated#L1-L83) duplicates [tools/Makefile:1-130](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L1-L130) with divergent behavior (no `--strict` on `glib-compile-schemas`, bundles `assets/`).
7. **Unexplained Magic Numbers:**
   - Hardcoded `10` tile override on maximize (`'maximized' === this.operationType ? 10 : settings.xTiles` at [src/effects/wobbly.js:104-105](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L104-L105) — note `Math.max(10, settings.xTiles)` would also avoid downgrading users who set `16` or `20` tiles!), substep cap `4` ([src/effects/wobbly.js:374](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L374)), resize multipliers `10`, `2 / 10`, `6`, `1.5` ([src/effects/resize.js:91-93](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L91-L93), [src/effects/resize.js:229](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L229)), and physics thresholds `0.8`, `0.05`, `0.5`, `1e9` ([src/models/wobbly.js:52](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L52), [src/models/wobbly.js:320-328](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L320-L328)).

### 6.2 Recommended Idiomatic GJS Abstractions

1. **Extract `_applyImmobileImpulse()` in `WobblyModel` ([src/models/wobbly.js](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js)):**

```js
  _applyImmobileImpulse() {
    for (const spring of this.springs) {
      if (spring.a.immobile) {
        spring.b.velocityX -= spring.offsetX * this.INTENSITY;
        spring.b.velocityY -= spring.offsetY * this.INTENSITY;
      } else if (spring.b.immobile) {
        spring.a.velocityX -= spring.offsetX * this.INTENSITY;
        spring.a.velocityY -= spring.offsetY * this.INTENSITY;
      }
    }
    this.step(1);
  }
```

2. **Add `startEffectTimeline(effect, actor, duration, onFrame)` to [src/effects/common.js](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/common.js):** Consolidates timeline creation, `'new-frame'` / `'completed'` wiring, and `stopEffectTimeline` across `WobblyEffect` and `ResizeEffect` without introducing deep inheritance hierarchies.
3. **Export `PREFS_CONTROL_SPECS` as a frozen constant in [prefs.js](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js):** Eliminates the duplicate `resetTargets` fallback array ([prefs.js:186-200](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L186-L200)) and lets [tests/integration/prefs-ui.mjs](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs) test the real `Prefs.prototype.fillPreferencesWindow` implementation directly.

---

## 7. Documentation & Maintainability Audit

### 7.1 `metadata.json` & GSettings Schema Gaps

- **8 of 9 GSettings keys have empty `<description />` elements** in [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml):
  - `friction`: [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml:11](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml#L11)
  - `spring-k`: [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml:18](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml#L18)
  - `speedup-factor-divider`: [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml:25](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml#L25)
  - `mass`: [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml:32](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml#L32)
  - `x-tiles`: [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml:39](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml#L39)
  - `y-tiles`: [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml:46](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml#L46)
  - `maximize-effect`: [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml:52](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml#L52)
  - `resize-effect`: [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml:58](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml#L58)
- `x-tiles` and `y-tiles` use GVariant type `"d"` (double) rather than `"i"` / `"u"` solely for `Gtk.Scale` compatibility and backward dconf compatibility — undocumented in both schema XML and `src/settings/data.js`.

### 7.2 Code Documentation (JSDoc & Inline Comments)

- **Inaccurate/Stale Comment:** [tests/integration/prefs-ui.mjs:2-4](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tests/integration/prefs-ui.mjs#L2-L4) claims _"Verifies Prefs.fillPreferencesWindow, slider rounding, and Reset button behavior"_, contradicting lines 8-163 which never import `Prefs`.
- **Mismatched JSDoc Parameter Contracts:** [extension.js:276](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L276), [src/effects/resize.js:133](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L133), [src/effects/resize.js:211](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L211), [src/effects/resize.js:281](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L281), [src/effects/wobbly.js:126](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L126), [src/effects/wobbly.js:297](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L297), and [src/effects/wobbly.js:308](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L308) annotate `@param {Clutter.Actor} actor` while invoking `Meta.WindowActor`-specific `is_destroyed()`.
- **Missing `@returns` Contracts:** [prefs.js:179](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L179) (`addResetButton`), [prefs.js:232](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L232) (`addSlider`), [prefs.js:273](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L273) (`addBooleanSwitch`), [prefs.js:300](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L300) (`findWidgetByType`), and [src/models/wobbly.js:183](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js#L183) (`nearestObject`).
- **Undocumented GNOME Shell Workarounds:** Neither [src/effects/resize.js:186-188](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L186-L188) nor [src/effects/wobbly.js:264-266](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L264-L266) explains why `vfunc_modify_paint_volume` must return `false` (disabling Clutter's undeformed actor box clip so vertices extending past the window frame do not leave paint artifacts).

### 7.3 Project Documentation (`README.md`)

- Missing documentation on: Wayland nested dev testing (`dbus-run-session -- gnome-shell --devkit` / `--headless` instead of obsolete Xorg `Alt+F2 r` on GNOME 49-51), supported GNOME Shell versions (`49`–`51`), privacy/security posture (zero network/filesystem/clipboard/window-title access, disabled on `unlock-dialog` lock screen), and viewing debug logs (`journalctl -f -o cat /usr/bin/gnome-shell`).

### 7.4 Ready-to-Paste Documentation Snippets

#### GSettings Schema `<description>` Completions ([schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml](file:///home/kylebaker/dev/git/gnome-wobbly-windows/schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml))

```xml
    <key type="d" name="friction">
      <range min="1.0" max="10.0" />
      <default>3.5</default>
      <summary>Friction</summary>
      <description>Viscous damping coefficient applied to spring grid velocities on each physics substep.</description>
    </key>

    <key type="d" name="spring-k">
      <range min="1.0" max="10.0" />
      <default>3.8</default>
      <summary>Spring k</summary>
      <description>Hookean spring stiffness controlling how strongly deformed window vertices pull toward rest.</description>
    </key>

    <key type="d" name="speedup-factor-divider">
      <range min="2.0" max="40.0" />
      <default>12.0</default>
      <summary>Speedup Factor</summary>
      <description>Milliseconds per physics integration substep (lower values run more substeps per frame).</description>
    </key>

    <key type="d" name="mass">
      <range min="20.0" max="80.0" />
      <default>70.0</default>
      <summary>Mass</summary>
      <description>Inverted responsiveness weight mapped to node mass (100 - mass); higher values increase agility.</description>
    </key>

    <key type="d" name="x-tiles">
      <range min="3.0" max="20.0" />
      <default>6.0</default>
      <summary>X Tiles</summary>
      <description>Horizontal Clutter.DeformEffect mesh subdivisions (stored as rounded integer double for Gtk.Scale compatibility).</description>
    </key>

    <key type="d" name="y-tiles">
      <range min="3.0" max="20.0" />
      <default>6.0</default>
      <summary>Y Tiles</summary>
      <description>Vertical Clutter.DeformEffect mesh subdivisions (stored as rounded integer double for Gtk.Scale compatibility).</description>
    </key>

    <key type="b" name="maximize-effect">
      <default>true</default>
      <summary>Maximize effect</summary>
      <description>Animate wobbly spring deformation when windows maximize or unmaximize.</description>
    </key>

    <key type="b" name="resize-effect">
      <default>false</default>
      <summary>Resize effect</summary>
      <description>Enable elastic edge/corner deformation while interactively resizing windows.</description>
    </key>
```

#### JSDoc for `vfunc_modify_paint_volume` ([src/effects/wobbly.js:258-266](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L258-L266) & [src/effects/resize.js:180-188](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L180-L188))

```js
  /**
   * Report an unbounded paint volume while the deform effect is attached.
   *
   * Returning `false` instructs Mutter/Clutter not to clip redraw regions to
   * the actor's undeformed allocation box, preventing visual tearing/trails
   * when wobbly vertices extend outside the window frame.
   *
   * @param {Clutter.PaintVolume} _pv - Mutable paint volume queried by Clutter.
   * @returns {boolean} Always `false` to opt out of clipped paint-volume culling.
   */
  // eslint-disable-next-line no-unused-vars
  vfunc_modify_paint_volume(_pv) {
    return false;
  }
```

---

## 8. Prioritized Remediation Roadmap

### Phase 1: Immediate Blockers (Fix Before Release / EGO Submission)

1. **`[MED-01]` Strip binary `gschemas.compiled` & `README.md` from packaged `.zip` and untrack `schemas/gschemas.compiled` in Git** ([tools/Makefile:30](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L30), [tools/Makefile:120](file:///home/kylebaker/dev/git/gnome-wobbly-windows/tools/Makefile#L120)).
2. **`[MED-02]` Clear all 9 GTK4 widget properties on `Prefs` when `window` closes** ([prefs.js:141-170](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L141-L170)) so EGO reviewers do not reject for `ExtensionPreferences` widget retention.
3. **`[HIGH-02]` Namespace `GObject.registerClass` with unique `GTypeName`s** (`GnomeWobblyWindowsWobblyEffect`, `GnomeWobblyWindowsResizeEffect` in [src/effects/wobbly.js:53](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js#L53) and [src/effects/resize.js:52](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js#L52)).
4. **`[HIGH-01]` Fix post-grab `size-changed` effect resurrection (`!effect.ended`) and null-window `grab-op-end` tracking** ([extension.js:118-132](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L118-L132), [extension.js:221](file:///home/kylebaker/dev/git/gnome-wobbly-windows/extension.js#L221)).
5. **`[CRIT-01]` & `[CRIT-02]` Harden `tools/Makefile`, `tools/build`, `tools/update`, `.github/workflows/*.yaml`, and `README.md` Quick Install** against `UUID` shell injection, unpinned `npx ncu -u && npm install` during build, and mutable third-party `contents: write` release actions.

### Phase 2: Hardening & Stability (Next Milestone)

1. **`[HIGH-03]` Harden vertex & physics math** (`w >= 1 && h >= 1` reciprocal bounds, `ResizeEffect` delta clamping, `WobblyModel.move` overflow bounds + divergence offset reset, and `Number.isFinite` vertex write guards in [src/effects/resize.js](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/resize.js), [src/effects/wobbly.js](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/effects/wobbly.js), and [src/models/wobbly.js](file:///home/kylebaker/dev/git/gnome-wobbly-windows/src/models/wobbly.js)).
2. **`[HIGH-04]` Guard `Prefs.findWidgetByType`** against string iterables, cycles, non-callable types, and excessive recursion depth ([prefs.js:300-312](file:///home/kylebaker/dev/git/gnome-wobbly-windows/prefs.js#L300-L312)).
3. **`[MED-04]` Replace all 13 raw `actor.is_destroyed()` calls** with `isActorDestroyed(actor)` (`actor.is_destroyed?.()`).
4. **`[MED-05]`, `[MED-06]`, `[MED-07]`** Add `Object.hasOwn` to `sanitizeNumericSetting`, skip stationary grab `step()`/`invalidate()` churn, and check geometry/op changes on maximize in `size-changed`.
5. **`[MED-08]` Fix `compositor-test.sh` `EXIT`/`INT`/`TERM` trap cleanup**, wire `tests/integration/prefs-ui.mjs` to import real `Prefs`, align `Meta.SizeChange` in `gjs-mocks.js`, and add the Section 3.2 `property-fuzz.mjs` suite to CI.

### Phase 3: Refactoring, DRY & Documentation (Ongoing Hygiene)

1. **`[MED-03]` & `[LOW-01]`–`[LOW-04]`** Batch `GSettings` writes with `delay()`/`apply()`, add `row.set_activatable_widget(gtkSwitch)` + `'edit-clear-symbolic'`, switch `metadata.json` `"version"` to `"version-name"`, align `package.json` license to `"GPL-3.0-or-later"`, upgrade `http://` GNU license URLs to `https://`, and clean up `eslint.config.js`, `.gitignore`, and `tools/setup-dev-symlink`.
2. **DRY Consolidation (Section 6):** Remove duplicate `resetTargets` in `prefs.js`, deduplicate `_applyImmobileImpulse()` in `WobblyModel`, extract shared timeline helper in `src/effects/common.js`, delete `tools/build-deprecated`, and eliminate duplicate lint/test execution in `.github/workflows/ci.yaml` and `release.yaml`.
3. **Documentation Completion (Section 7):** Populate all 8 empty `<description />` tags in the GSettings schema XML, document `vfunc_modify_paint_volume`, and update `README.md` with GNOME 49-51 Wayland testing and security notes.
