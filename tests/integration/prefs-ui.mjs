/*
 * Real Adw + GTK4 Preferences UI integration check running against a live display.
 * Loads GNOME Shell's ExtensionPreferences resource, imports the real Prefs class
 * from prefs.js, and verifies fillPreferencesWindow, slider rounding, Reset button
 * behavior, findWidgetByType guards, and close-request cleanup with real Adw/GTK4
 * widgets and Gio.Settings.
 */
'use strict';

import GIRepository from 'gi://GIRepository';
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { DEFAULT_SETTINGS } from '../../src/settings/data.js';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      `${message}: expected ${String(expected)}, got ${String(actual)}`
    );
  }
}

function registerExtensionsResource() {
  const repo = GIRepository.Repository.dup_default
    ? GIRepository.Repository.dup_default()
    : GIRepository.Repository.get_default();
  for (const dir of [
    '/usr/lib/x86_64-linux-gnu/gnome-shell/girepository-1.0',
    '/usr/lib/x86_64-linux-gnu/gnome-extensions-app/girepository-1.0',
    '/usr/lib64/gnome-shell/girepository-1.0',
    '/usr/lib64/gnome-extensions-app/girepository-1.0',
    '/usr/lib/gnome-shell/girepository-1.0',
    '/usr/lib/gnome-extensions-app/girepository-1.0',
    '/usr/lib/x86_64-linux-gnu/gnome-shell',
    '/usr/lib64/gnome-shell',
    '/usr/lib/gnome-shell',
  ]) {
    if (GLib.file_test(dir, GLib.FileTest.IS_DIR)) {
      repo.prepend_search_path(dir);
      repo.prepend_library_path(dir);
    }
  }

  const candidates = [
    '/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource',
    '/usr/local/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource',
  ];
  const gresourcePath = candidates.find((p) =>
    GLib.file_test(p, GLib.FileTest.IS_REGULAR)
  );
  if (!gresourcePath) {
    throw new Error(
      'Unable to locate org.gnome.Shell.Extensions.src.gresource'
    );
  }

  const resource = Gio.Resource.load(gresourcePath);
  resource._register();
}

function findButtonByTooltip(parent, tooltipText, visited = new Set()) {
  if (
    !parent ||
    typeof parent !== 'object' ||
    typeof parent[Symbol.iterator] !== 'function' ||
    visited.has(parent)
  ) {
    return null;
  }
  visited.add(parent);
  for (const child of parent) {
    if (!child || typeof child !== 'object') continue;
    if (child instanceof Gtk.Button && child.tooltip_text === tooltipText) {
      return child;
    }
    const match = findButtonByTooltip(child, tooltipText, visited);
    if (match) return match;
  }
  return null;
}

registerExtensionsResource();
const { default: Prefs, PREFS_CONTROL_SPECS } = await import('../../prefs.js');

Adw.init();

const rootDir = GLib.get_current_dir();
const metadataBytes = GLib.file_get_contents(
  GLib.build_filenamev([rootDir, 'metadata.json'])
)[1];
const metadata = JSON.parse(new globalThis.TextDecoder().decode(metadataBytes));

const schemaDir = GLib.build_filenamev([rootDir, 'schemas']);
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
  schemaDir,
  Gio.SettingsSchemaSource.get_default(),
  false
);
const schema = schemaSource.lookup(metadata['settings-schema'], true);
assert(schema !== null, 'Compiled GSettings schema must load');

const tmpDir = GLib.dir_make_tmp('wobbly-prefs-ui-XXXXXX');
const keyfilePath = GLib.build_filenamev([tmpDir, 'prefs.keyfile']);
let prefWin = null;

try {
  GLib.file_set_contents(
    keyfilePath,
    [
      '[org/gnome/shell/extensions/com/github/kyleabaker/gnome-wobbly-windows]',
      'x-tiles=11.42',
      'friction=7.25',
      'enable-logging=true',
      '',
    ].join('\n')
  );

  const backend = Gio.keyfile_settings_backend_new(keyfilePath, '/', null);
  const settings = Gio.Settings.new_full(schema, backend, null);

  const prefs = new Prefs({
    ...metadata,
    dir: Gio.File.new_for_path(rootDir),
    path: rootDir,
  });
  prefs.getSettings = () => settings;

  prefWin = new Adw.PreferencesWindow();
  prefs.fillPreferencesWindow(prefWin);

  // Verify reconcileSettings() healed persisted fractional values without sticking delay_apply
  assertEqual(
    settings.delay_apply,
    false,
    'Caller Gio.Settings must remain non-delayed after reconcileSettings()'
  );
  assertEqual(
    settings.get_double('x-tiles'),
    11,
    'Reconciled initial x-tiles in keyfile'
  );
  assertEqual(
    settings.get_double('friction'),
    7.3,
    'Reconciled initial friction in keyfile'
  );
  assertEqual(
    prefs.xTilesSlider.get_value(),
    11,
    'Initial X Tiles slider reflects reconciled setting'
  );
  assertEqual(
    prefs.enableLoggingSwitch.get_active(),
    true,
    'Initial Enable Logging switch reflects keyfile setting'
  );

  // Verify real Adw.HeaderBar discovery and Reset button packing
  const headerBar = prefs.findWidgetByType(
    prefWin.get_content(),
    Adw.HeaderBar
  );
  assert(
    headerBar !== null,
    'Adw.HeaderBar must be discoverable inside Adw.PreferencesWindow'
  );
  const resetBtn = findButtonByTooltip(headerBar, 'Reset to Defaults');
  assert(
    resetBtn !== null,
    'Reset to Defaults Gtk.Button must be packed in Adw.HeaderBar'
  );
  assertEqual(
    resetBtn.get_icon_name(),
    'edit-clear-symbolic',
    'Reset button must use symbolic icon'
  );

  // Guard checks on real Prefs.findWidgetByType (HIGH-04)
  assertEqual(
    prefs.findWidgetByType('a', Adw.HeaderBar),
    null,
    'findWidgetByType must ignore primitive string iterables'
  );
  assertEqual(
    prefs.findWidgetByType(prefWin.get_content(), null),
    null,
    'findWidgetByType must ignore non-function type'
  );

  // Simulate fractional GTK4 Scale adjustment and verify rounded setting persistence
  prefs.xTilesSlider.set_value(13.48);
  assertEqual(
    settings.get_double('x-tiles'),
    13,
    'Real Gtk.Scale rounds fractional value to integer 13'
  );

  prefs.frictionSlider.set_value(4.56);
  assertEqual(
    settings.get_double('friction'),
    4.6,
    'Real Gtk.Scale rounds friction to 1 decimal place'
  );

  // Verify real Gtk.Switch toggle
  prefs.enableLoggingSwitch.set_active(false);
  assertEqual(
    prefs.enableLoggingSwitch.get_active(),
    false,
    'Real Gtk.Switch supports set_active(false)'
  );

  // Verify external GSettings modification updates open widgets
  settings.set_double('friction', 5.4);
  assertEqual(
    prefs.frictionSlider.get_value(),
    5.4,
    'Open Gtk.Scale syncs with external GSettings updates'
  );
  settings.set_boolean('resize-effect', true);
  assertEqual(
    prefs.resizeEffectSwitch.get_active(),
    true,
    'Open Gtk.Switch syncs with external GSettings updates'
  );

  // Trigger real Reset button click handler from prefs.js
  resetBtn.emit('clicked');
  assertEqual(
    settings.delay_apply,
    false,
    'Caller Gio.Settings must remain non-delayed after batched Reset'
  );
  assertEqual(
    settings.get_double('x-tiles'),
    DEFAULT_SETTINGS.X_TILES,
    'Reset X Tiles setting'
  );
  assertEqual(
    settings.get_double('friction'),
    DEFAULT_SETTINGS.FRICTION,
    'Reset Friction setting'
  );
  assertEqual(
    prefs.xTilesSlider.get_value(),
    DEFAULT_SETTINGS.X_TILES,
    'Reset X Tiles slider'
  );
  assertEqual(
    prefs.frictionSlider.get_value(),
    DEFAULT_SETTINGS.FRICTION,
    'Reset Friction slider'
  );
  assertEqual(
    prefs.enableLoggingSwitch.get_active(),
    DEFAULT_SETTINGS.ENABLE_LOGGING,
    'Reset Enable Logging switch'
  );

  // Verify close-request clears all 9 widget fields on Prefs (MED-02)
  prefWin.emit('close-request');
  for (const ctrl of PREFS_CONTROL_SPECS) {
    assertEqual(
      prefs[ctrl.field],
      null,
      `close-request must clear prefs.${ctrl.field}`
    );
  }
} finally {
  if (prefWin) {
    prefWin.destroy();
  }
  GLib.unlink(keyfilePath);
  GLib.rmdir(tmpDir);
}

console.log(
  '[prefs-ui] Real Adw/GTK4 Preferences UI integration checks passed'
);
