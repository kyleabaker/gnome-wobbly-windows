#!/bin/bash
set -euo pipefail

# Real GNOME Shell Compositor Integration Test
# Boots an isolated headless GNOME Shell session (Wayland + optional Xwayland),
# installs the extension, seeds out-of-range/fractional dconf settings,
# enables the extension, launches a real GTK4 client window (maximize/unmaximize/close),
# exercises Adw/GTK4 Prefs UI, verifies extension disable/re-enable lifecycle,
# and asserts zero extension errors in compositor logs.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
UUID="$(jq -r .uuid "$ROOT_DIR/metadata.json")"
SCHEMA_ID="$(jq -r '."settings-schema"' "$ROOT_DIR/metadata.json")"

for cmd in gnome-shell gjs gdbus gsettings glib-compile-schemas dbus-run-session; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "[compositor-test] ERROR: Required tool '$cmd' not found." >&2
    exit 1
  fi
done

glib-compile-schemas --strict "$ROOT_DIR/schemas/"

ACTIVE_PIDS=()
ACTIVE_TMPDIRS=()

cleanup_all() {
  local pid dir
  for pid in "${ACTIVE_PIDS[@]}"; do
    if [[ -n "$pid" ]]; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  for dir in "${ACTIVE_TMPDIRS[@]}"; do
    if [[ -n "$dir" && -d "$dir" ]]; then
      rm -rf "$dir"
    fi
  done
  ACTIVE_PIDS=()
  ACTIVE_TMPDIRS=()
}
trap cleanup_all EXIT INT TERM

run_compositor_pass() {
  local mode="$1"
  local tmpdir
  tmpdir="$(mktemp -d)"
  ACTIVE_TMPDIRS+=("$tmpdir")
  local sysbus_pid=""

  export XDG_RUNTIME_DIR="$tmpdir/runtime"
  export XDG_DATA_HOME="$tmpdir/data"
  export XDG_CONFIG_HOME="$tmpdir/config"
  export XDG_CACHE_HOME="$tmpdir/cache"
  export NO_AT_BRIDGE=1
  mkdir -p "$XDG_RUNTIME_DIR" "$XDG_DATA_HOME/gnome-shell/extensions" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
  chmod 700 "$XDG_RUNTIME_DIR"

  ln -sfn "$ROOT_DIR" "$XDG_DATA_HOME/gnome-shell/extensions/$UUID"

  # Provide an isolated system D-Bus socket if host system bus is unreachable (e.g. sandbox/CI)
  if [[ ! -S /run/dbus/system_bus_socket ]] || ! gdbus call --system --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.GetId >/dev/null 2>&1; then
    dbus-daemon --session --address="unix:path=$tmpdir/sysbus" --fork --print-pid > "$tmpdir/sysbus.pid"
    sysbus_pid="$(cat "$tmpdir/sysbus.pid")"
    ACTIVE_PIDS+=("$sysbus_pid")
    export DBUS_SYSTEM_BUS_ADDRESS="unix:path=$tmpdir/sysbus"
  fi

  echo "[compositor-test] Starting headless GNOME Shell ($mode)..."

  export ROOT_DIR UUID SCHEMA_ID
  export COMPOSITOR_LOG="$tmpdir/gnome-shell.log"
  export COMPOSITOR_MODE="$mode"

  dbus-run-session -- bash -c '
    set -euo pipefail

    # Seed fractional in-range settings (and out-of-range via dconf if available) before extension enables
    gsettings set org.gnome.shell disable-user-extensions false
    gsettings --schemadir "$ROOT_DIR/schemas" set "$SCHEMA_ID" x-tiles 6.37
    gsettings --schemadir "$ROOT_DIR/schemas" set "$SCHEMA_ID" y-tiles 8.71
    gsettings --schemadir "$ROOT_DIR/schemas" set "$SCHEMA_ID" friction 3.567
    gsettings --schemadir "$ROOT_DIR/schemas" set "$SCHEMA_ID" maximize-effect true
    gsettings --schemadir "$ROOT_DIR/schemas" set "$SCHEMA_ID" resize-effect true
    gsettings --schemadir "$ROOT_DIR/schemas" set "$SCHEMA_ID" enable-logging true

    if command -v dconf >/dev/null 2>&1; then
      dconf write "/org/gnome/shell/extensions/com/github/kyleabaker/gnome-wobbly-windows/mass" "150.0"
    fi

    if [[ "$COMPOSITOR_MODE" == "wayland-only" ]]; then
      gnome-shell --headless --virtual-monitor 1280x720 --no-x11 > "$COMPOSITOR_LOG" 2>&1 &
    else
      gnome-shell --headless --virtual-monitor 1280x720 > "$COMPOSITOR_LOG" 2>&1 &
    fi
    SHELL_PID=$!
    trap "kill $SHELL_PID 2>/dev/null || true; wait $SHELL_PID 2>/dev/null || true" EXIT INT TERM

    # Wait for org.gnome.Shell Extensions D-Bus service
    ready=0
    for _ in $(seq 1 60); do
      if gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Extensions.GetExtensionInfo "$UUID" >/dev/null 2>&1; then
        ready=1
        break
      fi
      sleep 0.25
    done
    if [[ "$ready" -ne 1 ]]; then
      echo "[compositor-test] ERROR: GNOME Shell D-Bus did not become ready in time" >&2
      cat "$COMPOSITOR_LOG" >&2
      exit 1
    fi

    # Enable extension inside live GNOME Shell (activation is asynchronous via dynamic import)
    enable_out=$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Extensions.EnableExtension "$UUID")
    if [[ "$enable_out" != *"(true,)"* ]]; then
      echo "[compositor-test] ERROR: Failed to enable extension: $enable_out" >&2
      cat "$COMPOSITOR_LOG" >&2
      exit 1
    fi

    info_out=""
    activated=0
    for _ in $(seq 1 40); do
      info_out=$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Extensions.GetExtensionInfo "$UUID")
      if [[ "$info_out" == *"'\''enabled'\'': <true>"* ]] && [[ "$info_out" == *"'\''state'\'': <1.0>"* ]]; then
        activated=1
        break
      fi
      if [[ "$info_out" == *"'\''state'\'': <3.0>"* ]]; then
        break
      fi
      sleep 0.1
    done

    echo "[compositor-test] Enabled extension info: $info_out"
    if [[ "$activated" -ne 1 ]] || [[ "$info_out" != *"'\''error'\'': <'\'''\''>"* ]]; then
      echo "[compositor-test] ERROR: Extension not active/clean after enable: $info_out" >&2
      cat "$COMPOSITOR_LOG" >&2
      exit 1
    fi

    # Verify reconcileSettings() healed persisted fractional/out-of-range values on enable()
    reconciled_x=$(gsettings --schemadir "$ROOT_DIR/schemas" get "$SCHEMA_ID" x-tiles)
    reconciled_y=$(gsettings --schemadir "$ROOT_DIR/schemas" get "$SCHEMA_ID" y-tiles)
    reconciled_f=$(gsettings --schemadir "$ROOT_DIR/schemas" get "$SCHEMA_ID" friction)
    reconciled_m=$(gsettings --schemadir "$ROOT_DIR/schemas" get "$SCHEMA_ID" mass)
    echo "[compositor-test] Reconciled settings: x-tiles=$reconciled_x y-tiles=$reconciled_y friction=$reconciled_f mass=$reconciled_m"
    [[ "$reconciled_x" == "6.0" ]] || { echo "Expected x-tiles=6.0, got $reconciled_x" >&2; exit 1; }
    [[ "$reconciled_y" == "9.0" ]] || { echo "Expected y-tiles=9.0, got $reconciled_y" >&2; exit 1; }
    [[ "$reconciled_f" == 3.6* ]] || { echo "Expected friction~3.6, got $reconciled_f" >&2; exit 1; }
    [[ "$reconciled_m" == "70.0" ]] || { echo "Expected mass=70.0, got $reconciled_m" >&2; exit 1; }

    # Detect actual Wayland display socket created inside XDG_RUNTIME_DIR
    WL_SOCKET=$(ls "$XDG_RUNTIME_DIR"/wayland-* 2>/dev/null | grep -v "\.lock$" | head -n1 || true)
    if [[ -z "$WL_SOCKET" ]]; then
      echo "[compositor-test] ERROR: No Wayland socket created in $XDG_RUNTIME_DIR" >&2
      exit 1
    fi
    WL_NAME=$(basename "$WL_SOCKET")

    # Launch a real GTK4 client window on the live Wayland display and exercise maximize -> unmaximize -> close
    WAYLAND_DISPLAY="$WL_NAME" GDK_BACKEND=wayland GTK_A11Y=none gjs -c "
      imports.gi.versions.Gtk = \"4.0\";
      const Gtk = imports.gi.Gtk;
      const GLib = imports.gi.GLib;
      const app = new Gtk.Application({ application_id: \"org.gnome.WobblyIntegrationClient\" });
      app.connect(\"activate\", () => {
        const win = new Gtk.ApplicationWindow({
          application: app,
          default_width: 640,
          default_height: 480,
          title: \"Wobbly Compositor Client\"
        });
        let phase = \"initial\";
        win.connect(\"map\", () => {
          if (phase !== \"initial\") return;
          phase = \"maximizing\";
          GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            win.maximize();
            return GLib.SOURCE_REMOVE;
          });
        });
        win.connect(\"notify::maximized\", () => {
          if (phase === \"maximizing\" && win.maximized) {
            phase = \"unmaximizing\";
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
              win.unmaximize();
              return GLib.SOURCE_REMOVE;
            });
          } else if (phase === \"unmaximizing\" && !win.maximized) {
            phase = \"closing\";
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
              win.close();
              app.quit();
              return GLib.SOURCE_REMOVE;
            });
          }
        });
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
          win.close();
          app.quit();
          return GLib.SOURCE_REMOVE;
        });
        win.present();
      });
      app.run([]);
    "

    # Also test real Adw/GTK4 Preferences UI window construction & Reset button on live Wayland display
    WAYLAND_DISPLAY="$WL_NAME" GDK_BACKEND=wayland GTK_A11Y=none gjs -m "$ROOT_DIR/tests/integration/prefs-ui.mjs"

    # Allow pending timeline frames to settle, then test Disable -> Enable lifecycle
    sleep 0.4
    disable_out=$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Extensions.DisableExtension "$UUID")
    if [[ "$disable_out" != *"(true,)"* ]]; then
      echo "[compositor-test] ERROR: Failed to disable extension: $disable_out" >&2
      exit 1
    fi

    disabled_ok=0
    for _ in $(seq 1 30); do
      info_out=$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Extensions.GetExtensionInfo "$UUID")
      if [[ "$info_out" == *"'\''enabled'\'': <false>"* ]] && [[ "$info_out" == *"'\''state'\'': <2.0>"* ]] && [[ "$info_out" == *"'\''error'\'': <'\'''\''>"* ]]; then
        disabled_ok=1
        break
      fi
      sleep 0.1
    done
    if [[ "$disabled_ok" -ne 1 ]]; then
      echo "[compositor-test] ERROR: Extension did not cleanly transition to DISABLED: $info_out" >&2
      exit 1
    fi

    re_enable_out=$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Extensions.EnableExtension "$UUID")
    if [[ "$re_enable_out" != *"(true,)"* ]]; then
      echo "[compositor-test] ERROR: Failed to re-enable extension: $re_enable_out" >&2
      exit 1
    fi

    re_enabled_ok=0
    for _ in $(seq 1 30); do
      info_out=$(gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Extensions.GetExtensionInfo "$UUID")
      if [[ "$info_out" == *"'\''enabled'\'': <true>"* ]] && [[ "$info_out" == *"'\''state'\'': <1.0>"* ]] && [[ "$info_out" == *"'\''error'\'': <'\'''\''>"* ]]; then
        re_enabled_ok=1
        break
      fi
      sleep 0.1
    done
    if [[ "$re_enabled_ok" -ne 1 ]]; then
      echo "[compositor-test] ERROR: Extension did not cleanly transition back to ACTIVE: $info_out" >&2
      exit 1
    fi
  '

  # Verify WobblyEffect actually ran inside GNOME Shell on real Meta.WindowActor
  if ! grep -q "\[gnome-wobbly-windows\] WobblyEffect started (op=maximized" "$tmpdir/gnome-shell.log"; then
    echo "[compositor-test] ERROR: Expected WobblyEffect maximized log entry not found in compositor log" >&2
    cat "$tmpdir/gnome-shell.log" >&2
    exit 1
  fi
  if ! grep -q "\[gnome-wobbly-windows\] WobblyEffect started (op=unmaximized" "$tmpdir/gnome-shell.log"; then
    echo "[compositor-test] ERROR: Expected WobblyEffect unmaximized log entry not found in compositor log" >&2
    cat "$tmpdir/gnome-shell.log" >&2
    exit 1
  fi
  if ! grep -q "\[gnome-wobbly-windows\] WobblyEffect destroyed" "$tmpdir/gnome-shell.log"; then
    echo "[compositor-test] ERROR: Expected WobblyEffect destroyed log entry not found in compositor log" >&2
    cat "$tmpdir/gnome-shell.log" >&2
    exit 1
  fi

  # Ensure zero JS errors from the extension in GNOME Shell logs
  if grep -E "gnome-wobbly-windows.*(JS ERROR|TypeError|ReferenceError|RangeError|SyntaxError)" "$tmpdir/gnome-shell.log" >/dev/null 2>&1; then
    echo "[compositor-test] ERROR: Extension JS errors found in compositor log:" >&2
    cat "$tmpdir/gnome-shell.log" >&2
    exit 1
  fi

  echo "[compositor-test] Headless GNOME Shell ($mode) integration test PASSED"
  cleanup_all
}

run_compositor_pass "wayland-only"

if command -v Xwayland >/dev/null 2>&1 && [[ -w /tmp/.X11-unix ]]; then
  run_compositor_pass "wayland+xwayland"
else
  echo "[compositor-test] Xwayland unavailable or /tmp/.X11-unix not writable; skipping Xwayland pass."
fi
