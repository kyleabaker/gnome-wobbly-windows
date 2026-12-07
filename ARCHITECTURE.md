# Architecture: `gnome-wobbly-windows`

`gnome-wobbly-windows` (`gnome-wobbly-windows@kyleabaker.github.com`) is a GNOME Shell ECMAScript module (ESM) extension targeting GNOME Shell `49`, `50`, and `51`. It renders Compiz-style spring-mass wobbly deformation during window move, maximize/unmaximize, and optional interactive resize operations without external runtime libraries.

## 1. System Overview & Process Boundaries

GNOME Shell runs extension logic and extension preferences in separate OS processes. `gnome-wobbly-windows` preserves strict separation between those processes and communicates exclusively through `Gio.Settings` / `dconf`.

```mermaid
flowchart LR
  subgraph Inputs["Session & Desktop Inputs"]
    Client["Wayland / Xwayland Client Windows\n(Geometry, Maximize, Resize Events)"]
    Pointer["Input Pointer Coordinates\n(global.get_pointer)"]
    Dconf["User Session dconf / GSettings\n(9 schema keys)"]
  end

  subgraph PrefsProc["Preferences Process (GTK4 / Libadwaita)"]
    Prefs["prefs.js (ExtensionPreferences)"]
  end

  subgraph ShellProc["Compositor Process (gnome-shell)"]
    Ext["extension.js (Extension)"]
    Effects["WobblyEffect & ResizeEffect\n(Clutter.DeformEffect / Cogl Mesh)"]
    Model["WobblyModel (Spring-Mass Integrator)"]
  end

  subgraph Tooling["Build & Packaging Pipeline"]
    Build["tools/Makefile, tools/build\n& GitHub Actions"]
  end

  Client -->|"Shell.WM & Meta.Display signals"| Ext
  Pointer -->|"x, y coordinates"| Effects
  Dconf <-->|"Gio.Settings IPC"| Prefs
  Dconf <-->|"Gio.Settings read & batched reconcile"| Ext
  Ext -->|"Actor attachment & lifecycle"| Effects
  Effects <-->|"Substeps & control grid"| Model
  Build -->|"Packaged .zip archive"| ShellProc
```

### Runtime Process Isolation

- **Compositor process (`gnome-shell`):** [extension.js](extension.js) imports only `gi://Meta`, GNOME Shell UI/Extension modules, and local `src/` modules (which use `gi://Clutter` and `gi://GObject`). It never imports GTK or Libadwaita.
- **Preferences process (`org.gnome.Extensions`):** [prefs.js](prefs.js) imports only `gi://Adw`, `gi://Gio`, `gi://Gtk`, `ExtensionPreferences`, and pure-JavaScript [src/settings/data.js](src/settings/data.js). It never imports `Meta`, `Clutter`, or Shell UI resources, and has no access to GNOME Shell's `global` object.
- **Pure-JavaScript core:** [src/settings/data.js](src/settings/data.js) and [src/models/wobbly.js](src/models/wobbly.js) contain zero GObject Introspection (`gi://`) imports and execute identically under both GJS (SpiderMonkey) and Node.js.

### Session Mode & Extension Lifecycle

[metadata.json](metadata.json) omits `"session-modes"`, so GNOME Shell defaults strictly to `["user"]` (`"unlock-dialog"` is not requested):

- On screen lock, GNOME Shell transitions from `"user"` to `"unlock-dialog"` and calls `GnomeWobblyWindowsExtension.disable()`. All tracked compositor signals are disconnected, internal references (`_settings`, `settingsData`, `_pendingSourceRects`, `_grabbedActor`) are cleared, and active effects on every actor returned by `global.get_window_actors?.()` are destroyed.
- On login or screen unlock, GNOME Shell calls `enable()`. If `this._settings` is already populated (re-entrant call), `enable()` calls `disable()` first; otherwise it acquires `Gio.Settings`, runs `reconcileSettings()`, creates the `settingsData` accessor map, initializes `_pendingSourceRects` (`WeakMap`) and `_grabbedActor`, and connects the 5 compositor signals.

## 2. Module Map & Dependencies

```mermaid
flowchart TD
  Ext["extension.js"]
  Prefs["prefs.js"]
  WobblyEff["src/effects/wobbly.js"]
  ResizeEff["src/effects/resize.js"]
  Common["src/effects/common.js"]
  MaxHelper["src/helpers/getMaximized.js"]
  Model["src/models/wobbly.js"]
  Settings["src/settings/data.js"]

  Ext --> WobblyEff
  Ext --> ResizeEff
  Ext --> Common
  Ext --> MaxHelper
  Ext --> Settings

  WobblyEff --> Model
  WobblyEff --> Common
  ResizeEff --> Common
  Common --> Settings
  Model --> Settings

  Prefs --> Settings
```

| Path                                                                                                                                                                                   | Runtime Environment     | Responsibilities                                                                                                                                                                    |
| :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [extension.js](extension.js)                                                                                                                                                           | `gnome-shell`           | Default `Extension` subclass. Tracks compositor signals, maintains grab and pending-resize state, and attaches/destroys named actor effects (`gnome-wobbly-windows`).               |
| [prefs.js](prefs.js)                                                                                                                                                                   | `org.gnome.Extensions`  | Default `ExtensionPreferences` subclass. Exports `PREFS_CONTROL_SPECS` and builds the Libadwaita/GTK4 preferences window with batched reset and external `dconf` sync.              |
| [src/effects/common.js](src/effects/common.js)                                                                                                                                         | `gnome-shell`           | Shared `Clutter.DeformEffect` helpers: `isActorDestroyed`, `logEffect`, `readEffectSettings`, `startEffectTimeline`, `stopEffectTimeline`, and `detachEffectActor`.                 |
| [src/effects/wobbly.js](src/effects/wobbly.js)                                                                                                                                         | `gnome-shell`           | `WobblyEffect` (`GTypeName: GnomeWobblyWindowsWobblyEffect`). Drives `WobblyModel` via `Clutter.Timeline`, evaluates precomputed bicubic Bézier weights, and deforms mesh vertices. |
| [src/effects/resize.js](src/effects/resize.js)                                                                                                                                         | `gnome-shell`           | `ResizeEffect` (`GTypeName: GnomeWobblyWindowsResizeEffect`). Applies edge/corner quadratic bending during interactive resize and a damped sinusoidal decay on release.             |
| [src/models/wobbly.js](src/models/wobbly.js)                                                                                                                                           | Pure JS (GJS & Node.js) | `WobblyModel`. 4x4 (16-node, 24-spring) orthogonal Hookean spring-mass simulator using semi-implicit Euler integration with divergence detection and recovery.                      |
| [src/settings/data.js](src/settings/data.js)                                                                                                                                           | Pure JS (GJS & Node.js) | Schema defaults, numeric ranges, key mappings, `sanitizeNumericSetting`, `runBatchedSettingsWrite`, `reconcileSettings`, and `createSettingsData`.                                  |
| [src/helpers/getMaximized.js](src/helpers/getMaximized.js)                                                                                                                             | `gnome-shell`           | Computes a `Meta.MaximizeFlags` bitmask from `win.maximized_horizontally` and `win.maximized_vertically`.                                                                           |
| [schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml](schemas/org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows.gschema.xml) | GLib / GSettings        | Declares the 9 schema keys (6 doubles, 3 booleans), valid `<range>` bounds, defaults, summaries, and descriptions.                                                                  |

## 3. Runtime & Tooling Interface Inventory

| Surface Category                                           | Runtime Extension (`extension.js`, `prefs.js`, `src/**`)                                                                                                                                                                                                                                                                         | Repo Tooling & Tests (`tools/**`, `tests/**`, `.github/**`)                                                                                                                                                                                                                                                                         |
| :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D-Bus Interfaces / Signals**                             | None exported or proxied directly. Indirect `dconf` persistence through `Gio.Settings` ([src/settings/data.js](src/settings/data.js)).                                                                                                                                                                                           | `gdbus call` and isolated `dbus-daemon --fork` / `dbus-run-session` inside [tests/integration/compositor-test.sh](tests/integration/compositor-test.sh).                                                                                                                                                                            |
| **`GSettings` Keys**                                       | 6 doubles (`friction`, `spring-k`, `speedup-factor-divider`, `mass`, `x-tiles`, `y-tiles`) and 3 booleans (`maximize-effect`, `resize-effect`, `enable-logging`).                                                                                                                                                                | Validated against compiled schema in [tests/integration/gjs-gi.mjs](tests/integration/gjs-gi.mjs), [tests/integration/prefs-ui.mjs](tests/integration/prefs-ui.mjs), and [tests/integration/compositor-test.sh](tests/integration/compositor-test.sh).                                                                              |
| **Compositor & Clutter Hooks**                             | `global.display` (`grab-op-begin`, `grab-op-end`), `global.window_manager` (`size-change`, `size-changed`, `destroy`), actor (`notify::allocation`), `Main.overview` (`showing`), `Clutter.Timeline` (`new-frame`, `completed`), `Clutter.DeformEffect` (`vfunc_set_actor`, `vfunc_modify_paint_volume`, `vfunc_deform_vertex`). | Mocked for Node.js unit tests via [tests/helpers/register.js](tests/helpers/register.js) and [tests/helpers/gjs-mocks.js](tests/helpers/gjs-mocks.js).                                                                                                                                                                              |
| **Filesystem I/O**                                         | None.                                                                                                                                                                                                                                                                                                                            | Build staging and archiving in [tools/Makefile](tools/Makefile); symlink setup in [tools/setup-dev-symlink](tools/setup-dev-symlink); temporary keyfile fixtures via `GLib.file_set_contents` in [tests/integration/gjs-gi.mjs](tests/integration/gjs-gi.mjs) and [tests/integration/prefs-ui.mjs](tests/integration/prefs-ui.mjs). |
| **Subprocess / Shell Spawning**                            | None (`Gio.Subprocess` and `GLib.spawn_*` are never used).                                                                                                                                                                                                                                                                       | Shell scripts in `tools/`, `.github/workflows/*.yaml`, and [tests/integration/compositor-test.sh](tests/integration/compositor-test.sh).                                                                                                                                                                                            |
| **Network, Clipboard, Titles / `WM_CLASS`, Notifications** | None. Optional debug logging ([src/effects/common.js](src/effects/common.js)) prints only internal operation types, dimensions, and tile counts.                                                                                                                                                                                 | `curl` quick-install instructions in [README.md](README.md); `npm` / `npx --no-install ncu` in [tools/update](tools/update); `gh release create` in [.github/workflows/release.yaml](.github/workflows/release.yaml).                                                                                                               |
| **Cross-Process IPC (`prefs.js` <-> `extension.js`)**      | Shared `Gio.Settings` schema only.                                                                                                                                                                                                                                                                                               | Exercised end-to-end in [tests/integration/prefs-ui.mjs](tests/integration/prefs-ui.mjs).                                                                                                                                                                                                                                           |

## 4. Compositor Signals & Effect Lifecycle

[extension.js](extension.js) attaches at most one named effect (`EFFECT_NAME = 'gnome-wobbly-windows'`) per window actor and registers all global signal connections via `_connectSignal(emitter, signal, callback)` into `this._signalConnections` for unified teardown in `disable()`.

### Signal Subscriptions

| Emitter                 | Signal               | Scope      | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| :---------------------- | :------------------- | :--------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `global.display`        | `grab-op-begin`      | Extension  | Filters for `MOVING`, `MOVING_UNCONSTRAINED`, or (when `resize-effect` is enabled) the 8 edge/corner ops in `ALLOWED_RESIZE_OPS`. Destroys any prior effect on `_grabbedActor` or the target actor, sets `_grabbedActor`, and attaches `WobblyEffect({ op: 'move' })` or `ResizeEffect({ op })`.                                                                                                                                                                                                             |
| `global.display`        | `grab-op-end`        | Extension  | Resolves the actor from `window?.get_compositor_private?.() ?? this._grabbedActor`, clears `_grabbedActor`, and invokes `effect.on_end_event(actor)`.                                                                                                                                                                                                                                                                                                                                                        |
| `global.window_manager` | `size-change`        | Extension  | Records `{ rect: oldFrameRect ?? frameRect, op }` in `this._pendingSourceRects` (`WeakMap`). On `Meta.SizeChange.UNMAXIMIZE` (when `maximize-effect` is enabled and no active `'move'` effect exists), attaches `WobblyEffect({ op: 'unmaximized' })`.                                                                                                                                                                                                                                                       |
| `global.window_manager` | `size-changed`       | Extension  | Consumes the `_pendingSourceRects` entry. If maximized (`getMaximizedFlags`), destroys existing effect and, when `pending.op === Meta.SizeChange.MAXIMIZE` and geometry actually changed (or vertical half-tiling changed top/bottom edges or monitor left/right flushness), attaches `WobblyEffect({ op: 'maximized' })`. If unmaximized and an active move effect is attached (`effect.operationType === 'move' && !effect.ended`), recreates `WobblyEffect({ op: 'move' })` for the new actor dimensions. |
| `global.window_manager` | `destroy`            | Extension  | Removes pending rect entry, clears `_grabbedActor` if matching, and calls `destroyActorEffect(actor)`.                                                                                                                                                                                                                                                                                                                                                                                                       |
| Window actor            | `notify::allocation` | Per-effect | Feeds position deltas to `WobblyEffect.on_move_event` (for `'move'`) or pointer deltas to `ResizeEffect.on_move_event`.                                                                                                                                                                                                                                                                                                                                                                                      |
| `Main.overview`         | `showing`            | Per-effect | Immediately destroys the active effect when entering the GNOME Overview.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `Clutter.Timeline`      | `new-frame`          | Per-effect | Advances `WobblyEffect` substeps or `ResizeEffect` post-release decay oscillation.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `Clutter.Timeline`      | `completed`          | Per-effect | Destroys and detaches the effect when the timeline ends.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### Interactive Move & Transition Flow

```mermaid
sequenceDiagram
  participant Mutter as "Mutter / Shell Signals"
  participant Ext as "extension.js"
  participant Eff as "WobblyEffect / ResizeEffect"
  participant Actor as "Meta.WindowActor"

  Mutter->>Ext: grab-op-begin (window, op)
  Ext->>Ext: Destroy previous effect & store _grabbedActor
  Ext->>Actor: add_effect_with_name("gnome-wobbly-windows", effect)
  Actor->>Eff: vfunc_set_actor(actor)
  Eff->>Actor: connect("notify::allocation")
  Eff->>Eff: connect(Main.overview, "showing")

  loop While grabbed
    Actor->>Eff: notify::allocation
    Eff->>Eff: Accumulate movement / pointer delta
    Note over Eff: WobblyEffect steps timeline and invalidates when dirty
    Note over Eff: ResizeEffect invalidates directly on allocation updates
    Actor->>Eff: vfunc_deform_vertex(w, h, v)
  end

  Mutter->>Ext: grab-op-end (window | null, op)
  Ext->>Eff: on_end_event(actor)
  Note over Eff: WobblyEffect sets ended = true until !model.movement
  Note over Eff: ResizeEffect runs 1000 ms cubic decay timeline
  Eff->>Actor: destroy() -> stop timeline, disconnect signals, remove_effect
```

## 5. Deformation Effects Architecture (`src/effects/`)

### Shared Conventions & `GType` Registration

- **Namespaced `GTypeName`:** Because GLib's `GType` table is process-wide and non-unloadable across a `gnome-shell` session, both `Clutter.DeformEffect` subclasses register explicit extension-scoped names:
  - `WobblyEffect` -> `GnomeWobblyWindowsWobblyEffect`
  - `ResizeEffect` -> `GnomeWobblyWindowsResizeEffect`
- **Safe actor destruction checks:** `isActorDestroyed(actor)` in [src/effects/common.js](src/effects/common.js) uses `!actor || Boolean(actor.is_destroyed?.())`, because `is_destroyed()` is defined on `Meta.WindowActor.prototype` and absent on plain `Clutter.Actor` instances.
- **Settings snapshots:** Effects read and sanitize their configuration once inside `_init()` via `readEffectSettings(params?.settingsData)` and do not retain references to `settingsData` or `Gio.Settings`.
- **Unbounded paint volume:** Both effects override `vfunc_modify_paint_volume(_pv)` to return `false`, instructing Clutter/Mutter not to clip redraw regions to the actor's undeformed allocation box when vertices extend past the window frame.
- **Shared timeline & teardown helpers:** `startEffectTimeline`, `stopEffectTimeline`, and `detachEffectActor` in [src/effects/common.js](src/effects/common.js) guarantee idempotent teardown when `destroy()` runs from timeline completion, Overview activation, `vfunc_set_actor(null)`, `window_manager::destroy`, or `disable()`.

### `WobblyEffect` ([src/effects/wobbly.js](src/effects/wobbly.js))

Handles `'move'`, `'maximized'`, and `'unmaximized'` deformations over a `Clutter.DeformEffect` tile mesh:

```mermaid
flowchart LR
  Grid["4x4 Control Grid\n(16 nodes, 24 springs)"] -->|"model.step(numSteps)"| Eval["Bicubic Bezier Evaluation\n(Float32Array coeff: points x 16)"]
  Eval --> Buf["deformedX / deformedY\n(Float32Array per mesh vertex)"]
  Buf -->|"O(1) quantized (tx, ty) lookup"| Vert["vfunc_deform_vertex(w, h, v)\nscaled by (w * invWidth, h * invHeight)"]
```

- **Mesh resolution:** Uses sanitized `x-tiles` and `y-tiles` (`3`–`20`), raising `'maximized'` operations to at least `MAXIMIZED_MIN_TILES = 10` per axis (`Math.max(10, tiles)`).
- **Precomputed Bernstein basis:** In `vfunc_set_actor`, precomputes the 16 tensor-product cubic Bézier weights `(1-t)^3, 3t(1-t)^2, 3t^2(1-t), t^3` for each of `(X_TILES + 1) * (Y_TILES + 1)` mesh vertices into a contiguous `Float32Array` (at most `21 * 21 * 16 = 7,056` floats).
- **Fixed-step frame accumulator:** Driven by a `Clutter.Timeline` (`CLUTTER_TIMELINE_DURATION = 1,000,000 ms`). On each `new-frame`, elapsed milliseconds are divided by `SPEEDUP_FACTOR` and accumulated into integer substeps capped at `MAX_SUBSTEPS_PER_FRAME = 4`.
- **Idle/dirty skipping:** Physics integration executes only when `numSteps > 0 && wobblyModel.movement`. When `!_dirty` (for example, holding a grabbed window stationary after springs settle), Bézier recalculation and `this.invalidate()` are skipped.
- **Coordinate synchronization & numerical bounds:** Requires `width >= 1` and `height >= 1` before computing `invWidth` / `invHeight`. Cumulative window translation offsets are stored in `deltaX` / `deltaY`; if `wobblyModel.resetOccurred` is raised after divergence recovery, `deltaX` and `deltaY` reset to `0`. `vfunc_deform_vertex` checks `Number.isFinite` on dimensions, texture coordinates, offsets, reciprocals, and outputs before updating `v.x` and `v.y`.
- **Completion:** For `'maximized'` and `'unmaximized'`, `this.ended` starts `true` immediately after applying the initial impulse. For `'move'`, `this.ended` becomes `true` on `on_end_event`. The effect destroys itself on the next frame where `this.ended && !this.wobblyModel.movement`.

### `ResizeEffect` ([src/effects/resize.js](src/effects/resize.js))

Supports all 8 `Meta.GrabOp.RESIZING_*` edge and corner operations (`W`, `E`, `S`, `N`, `NW`, `NE`, `SE`, `SW`):

- **Active resize (`notify::allocation`):** Accumulates pointer deltas scaled by `springK * SPRING_MULTIPLIER_SCALE`, clamped to `[-MAX_RESIZE_DELTA, MAX_RESIZE_DELTA]`, and calls `invalidate()`.
- **Release oscillation (`on_end_event`):** Disconnects `notify::allocation`, scales stop deltas by `END_DELTA_BOOST`, and starts a `1000 ms` `Clutter.Timeline` evaluating:
  `delta = trunc(deltaStop * (1 - progress)^3 * sin(progress * (friction * 10 + 10)))`
  with `progress` clamped to `[0, 1]`.
- **Cached vertex factors (`vfunc_deform_vertex`):** Requires `w >= 1`, `h >= 1`, and finite inputs. Whenever `(w, h, xDelta, yDelta)` changes, caches `invH2W = 1 / (h^2 * w)` and `invW2H = 1 / (w^2 * h)` (guarded by `Number.isFinite(denom) && denom >= 1`), along with edge and corner scaling factors. Clamps anchor offsets `(xPickedUp, yPickedUp)` to `[0, w]` and `[0, h]` and checks `Number.isFinite` before writing `v.x` and `v.y`.

| Constant                          | Value  | Role                                                                  |
| :-------------------------------- | :----- | :-------------------------------------------------------------------- |
| `MAX_RESIZE_DELTA`                | `1000` | Maximum absolute accumulated pixel delta during drag.                 |
| `END_RESIZE_TIMELINE_DURATION_MS` | `1000` | Post-release oscillation duration in milliseconds.                    |
| `END_EFFECT_FRICTION_SCALE`       | `10`   | Frequency scale applied to `friction` in oscillation envelope.        |
| `END_EFFECT_FRICTION_OFFSET`      | `10`   | Base angular frequency offset in oscillation envelope.                |
| `SPRING_MULTIPLIER_SCALE`         | `0.2`  | Pointer delta scale multiplier applied to `springK`.                  |
| `CORNER_RESIZING_DIVIDER`         | `6`    | Divisor softening dual-axis displacement during corner drags.         |
| `END_DELTA_BOOST`                 | `1.5`  | Multiplier applied to `xDelta`/`yDelta` entering release oscillation. |

## 6. Spring-Mass Physics Model (`src/models/wobbly.js`)

`WobblyModel` simulates a 4x4 grid (`16` mass objects) connected by `24` orthogonal Hookean springs (`12` horizontal, `12` vertical):

```text
  (0) --- (1) --- (2) --- (3)      Maximize anchors: corners (0, 3, 12, 15)
   |       |       |       |       Unmaximize anchor: nearest to (width/2, height/2)
  (4) --- (5) --- (6) --- (7)      Move grab anchor: nearest node (Manhattan distance)
   |       |       |       |
  (8) --- (9) --- (10) -- (11)     Nodes:   4 x 4 = 16 objects
   |       |       |       |       Springs: 12 horizontal + 12 vertical = 24
  (12) -- (13) -- (14) -- (15)
```

- **Integration method:** Semi-implicit (symplectic) Euler integration. Each substep accumulates spring restoring forces `f = springK * (b - a - offset)`, applies viscous damping `force -= friction * velocity`, updates `velocity += force * invMass`, advances `pos += velocity`, and resets accumulated forces to `0`.
- **Mass mapping:** The user-facing `mass` setting is clamped to `[1, 99]` and inverted via `this.mass = 100 - clampedMass` so higher slider values produce lower inertial mass and snappier motion.
- **Anchor impulses:** `maximize()` and `unmaximize()` share `_applyImmobileImpulse()`, imparting an initial velocity impulse proportional to `spring.offset * INTENSITY` on neighbors attached to anchored (`immobile`) nodes and stepping once (`this.step(1)`).
- **Anchor movement:** `move(deltaX, deltaY)` updates `immobileObject` only when the resulting coordinates stay within `[-MAX_ANCHOR_COORD, MAX_ANCHOR_COORD]`, returning a boolean indicating whether the anchor moved.
- **Settling & divergence recovery:** A substep sets `movement = true` when any free node exceeds `VELOCITY_EPSILON` or `FORCE_EPSILON`. If any coordinate or velocity becomes non-finite or exceeds `DIVERGENCE_LIMIT`, all velocities/forces are zeroed, node positions are reset to the rest grid, `movement` is set to `false`, and `resetOccurred` is set to `true`.

| Constant             | Value  | Role                                                               |
| :------------------- | :----- | :----------------------------------------------------------------- |
| `GRID_SIZE`          | `4`    | Grid width and height (`16` control nodes).                        |
| `DEFAULT_INTENSITY`  | `0.8`  | Initial velocity impulse factor for maximize/unmaximize.           |
| `SPRING_K_SCALE`     | `0.5`  | Scale converting configured `springK` to internal spring constant. |
| `MAX_WINDOW_SIZE`    | `1e6`  | Upper clamp for `sizeX` and `sizeY` constructor inputs.            |
| `MAX_PHYSICS_PARAM`  | `1000` | Upper clamp for `friction` and raw `springK` constructor inputs.   |
| `MAX_STEPS_PER_CALL` | `100`  | Upper bound on substeps per `step(steps)` call.                    |
| `VELOCITY_EPSILON`   | `0.05` | Minimum free-node velocity considered active motion.               |
| `FORCE_EPSILON`      | `0.5`  | Minimum free-node force considered active motion.                  |
| `DIVERGENCE_LIMIT`   | `1e9`  | Coordinate magnitude threshold triggering rest-grid reset.         |
| `MAX_ANCHOR_COORD`   | `1e8`  | Maximum absolute coordinate permitted in `move()`.                 |

## 7. Configuration & GSettings Layer (`src/settings/data.js`)

- **Schema ID:** `org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows`
- **Schema Path:** `/org/gnome/shell/extensions/com/github/kyleabaker/gnome-wobbly-windows/`

| Property (`settingsData`) | Schema Key               | GVariant Type  | Default | Range           | Digits | Purpose                                               |
| :------------------------ | :----------------------- | :------------- | :------ | :-------------- | :----- | :---------------------------------------------------- |
| `FRICTION`                | `friction`               | `d` (double)   | `3.5`   | `1.0` – `10.0`  | `1`    | Viscous damping applied to spring velocities.         |
| `SPRING_K`                | `spring-k`               | `d` (double)   | `3.8`   | `1.0` – `10.0`  | `1`    | Hookean spring stiffness pulling nodes toward rest.   |
| `SPEEDUP_FACTOR`          | `speedup-factor-divider` | `d` (double)   | `12.0`  | `2.0` – `40.0`  | `1`    | Milliseconds per physics integration substep.         |
| `MASS`                    | `mass`                   | `d` (double)   | `70.0`  | `20.0` – `80.0` | `0`    | Inverted responsiveness weight (`100 - mass`).        |
| `X_TILES`                 | `x-tiles`                | `d` (double)\* | `6.0`   | `3.0` – `20.0`  | `0`    | Horizontal mesh subdivisions.                         |
| `Y_TILES`                 | `y-tiles`                | `d` (double)\* | `6.0`   | `3.0` – `20.0`  | `0`    | Vertical mesh subdivisions.                           |
| `MAXIMIZE_EFFECT`         | `maximize-effect`        | `b` (boolean)  | `true`  | —               | —      | Toggle wobbly animation on maximize/unmaximize.       |
| `RESIZE_EFFECT`           | `resize-effect`          | `b` (boolean)  | `false` | —               | —      | Toggle elastic deformation during interactive resize. |
| `ENABLE_LOGGING`          | `enable-logging`         | `b` (boolean)  | `false` | —               | —      | Toggle `[gnome-wobbly-windows]` journal logging.      |

\* `x-tiles` and `y-tiles` use GVariant type `"d"` rather than integer for `Gtk.Scale` and `dconf` backward compatibility; `digits: 0` enforces integer rounding on every read and write.

### Key Settings Mechanisms

- **`sanitizeNumericSetting(prop, value)`:** Uses `Object.hasOwn` lookups against frozen `DEFAULT_SETTINGS` and `SETTINGS_RANGES`, falls back to the numeric default (or `0`) for non-finite values, clamps to `[min, max]`, rounds to `digits` decimal places, and normalizes `-0` to `0`.
- **`runBatchedSettingsWrite(settings, writer)`:** Executes multi-key writes inside a single delayed `Gio.Settings` transaction. Because GLib's `g_settings_delay()` is irreversible on a given instance, when `settings.constructor.new_full`, `settings_schema`, and `backend` are available it clones a short-lived `Gio.Settings` instance for `delay()` / `apply()` (calling `revert()` on error), leaving the caller's instance in immediate-apply mode.
- **`reconcileSettings(settings)`:** Checks writable numeric keys on startup (`enable()` and `fillPreferencesWindow()`) and writes any out-of-range or unrounded values back in a single batched transaction.
- **`createSettingsData(settings)`:** Returns normalized `{ get, set }` accessors for all 9 keys, with safe fallback to `DEFAULT_SETTINGS` when `settings` is absent.

## 8. Preferences UI (`prefs.js`)

`PREFS_CONTROL_SPECS` (frozen array) and `CONTROL_SPEC_BY_KEY` (`Map`) define the single source of truth linking every control's type, group index, label, `settingsData` property, GSettings key, and widget field name.

- **Layout:** Single `Adw.PreferencesPage` inside a `750x580` default window organized into three `Adw.PreferencesGroup` sections:
  1. **Group 0 (Physics):** Friction, Spring, Speedup Factor, and Mass (`Adw.ActionRow` + `Gtk.Scale`, `hexpand: true`, minimum width `240px`).
  2. **Group 1 (Mesh & Effects):** X Tiles and Y Tiles sliders; Maximize effect and Resize effect toggles (`Adw.ActionRow` + `Gtk.Switch` wired with `set_activatable_widget`).
  3. **Group 2 (`Diagnostics`):** `Enable Logging` (`Adw.SwitchRow` bound directly via `Gio.Settings.bind` with `DEFAULT` flags) and `Restore Default Configuration` (`Adw.ActionRow` + `destructive-action` `Reset to Defaults` button calling `runBatchedSettingsWrite` to reset all 9 keys).
- **Live external sync:** Connects `settings.connect('changed', ...)` to update open sliders and switches whenever `gsettings` / `dconf` changes externally (`enable-logging` is handled automatically by `Gio.Settings.bind`).
- **Window cleanup:** On `close-request`, disconnects the `changed` handler, calls `Gio.Settings.unbind(loggingRow, 'active')`, and nulls all 9 widget properties on the singleton `ExtensionPreferences` instance.

## 9. Testing, Build & Release Architecture

### Test Layers

| Layer                              | Command                                       | Runtime                          | Scope & Implementation                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| :--------------------------------- | :-------------------------------------------- | :------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Unit tests**                     | `npm test`                                    | Node.js (`node:test`)            | Uses an ESM loader hook ([tests/helpers/register.js](tests/helpers/register.js)) mapping `gi://*` and `resource:///*` to virtual mocks ([tests/helpers/gjs-mocks.js](tests/helpers/gjs-mocks.js), matching Mutter 49–51 `Meta.SizeChange` values `0`–`4`). Covers settings, `WobblyModel`, `WobblyEffect`, `ResizeEffect`, `getMaximizedFlags`, `extension.js`, and `prefs.js`.                                                                        |
| **Property tests**                 | `npm run test:fuzz` / `npm run test:fuzz:gjs` | Node.js & GJS                    | Deterministic Mulberry32 PRNG suite ([tests/fuzz/property-fuzz.mjs](tests/fuzz/property-fuzz.mjs)) exercising edge-case numeric and key inputs against `sanitizeNumericSetting` and multi-episode `WobblyModel` sequences.                                                                                                                                                                                                                             |
| **GJS / GI integration**           | `npm run test:gi`                             | GJS (SpiderMonkey)               | Runs [tests/integration/gjs-gi.mjs](tests/integration/gjs-gi.mjs) against compiled GSettings schemas, keyfile backend, GLib, Meta, and Clutter typelibs.                                                                                                                                                                                                                                                                                               |
| **Headless compositor & Prefs UI** | `npm run test:compositor`                     | GNOME Shell (`--headless`) + GJS | [tests/integration/compositor-test.sh](tests/integration/compositor-test.sh) boots an isolated D-Bus + headless Wayland GNOME Shell session with script-level `EXIT`/`INT`/`TERM` trap cleanup, seeds dconf values, runs a GTK4 client window, invokes [tests/integration/prefs-ui.mjs](tests/integration/prefs-ui.mjs) (loading `org.gnome.Shell.Extensions.src.gresource` to import real `Prefs` from `prefs.js`), and verifies enable/disable logs. |

### Build & Packaging Pipeline

```mermaid
flowchart LR
  Check["check\n(tools + UUID regex)"] --> Lint["lint\n(format:check + eslint)"]
  Lint --> Test["test\n(unit + property tests)"]
  Check --> Schemas["schemas\n(glib-compile-schemas --strict)"]
  Schemas --> Build["build\n(clean + stage DIST_FILES)"]
  Build --> Package["package\n(zip excluding *.compiled)"]
  Test --> Zip["zip (default target)"]
  Package --> Zip
  Zip --> Install["install\n(gnome-extensions install & enable)"]
```

- **Packaging ([tools/Makefile](tools/Makefile)):** Validates the extension UUID in [metadata.json](metadata.json) against `UUID_REGEX`, compiles schemas with `--strict` for validation, copies `DIST_FILES` (`schemas`, `src`, `extension.js`, `LICENSE`, `metadata.json`, `prefs.js`), and zips them into `dist/<uuid>.zip` while excluding `*.compiled` (`schemas/gschemas.compiled` is also gitignored and generated on demand by GNOME Shell / `gnome-extensions install`).
- **Local scripts:** [tools/build](tools/build) runs `npm ci --ignore-scripts`, builds, and installs; [tools/update](tools/update) performs standalone dependency updates (`--ignore-scripts`, `npx --no-install ncu -u`) and formatting; [tools/setup-dev-symlink](tools/setup-dev-symlink) symlinks the resolved repo root into `~/.local/share/gnome-shell/extensions/`; [tools/logs](tools/logs) prints extension info and tails the GNOME Shell journal.
- **CI / Release workflows:** [.github/workflows/ci.yaml](.github/workflows/ci.yaml) and [.github/workflows/release.yaml](.github/workflows/release.yaml) pin actions to full commit SHAs, run `npm ci --ignore-scripts`, execute formatting, linting, unit tests, and property tests once, and call `make -f tools/Makefile package` (avoiding duplicate test runs). Tag pushes (`v*`) validate `uuid` and `version-name` from [metadata.json](metadata.json) and publish `<uuid>.zip` alongside `<uuid>.zip.sha256` via `gh release create`.
