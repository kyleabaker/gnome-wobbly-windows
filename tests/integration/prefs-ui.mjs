/*
 * Real Adw + GTK4 Preferences UI integration check running against a live display.
 * Loads GNOME Shell's ExtensionPreferences resource, imports the real Prefs class
 * from prefs.js, and verifies fillPreferencesWindow, slider rounding, Diagnostics
 * group (Enable Logging SwitchRow + Restore Default Configuration ActionRow),
 * Reset button behavior, and close-request cleanup with real Adw/GTK4 widgets and
 * Gio.Settings.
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

function collectWidgets(parent, predicate, results = [], visited = new Set()) {
  if (
    !parent ||
    typeof parent !== 'object' ||
    typeof parent[Symbol.iterator] !== 'function' ||
    visited.has(parent)
  ) {
    return results;
  }
  visited.add(parent);
  for (const child of parent) {
    if (!child || typeof child !== 'object') continue;
    if (predicate(child)) {
      results.push(child);
    }
    collectWidgets(child, predicate, results, visited);
  }
  return results;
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

  // Verify Diagnostics group is last on the preferences page and contains logging + reset rows
  const pages = collectWidgets(
    prefWin.get_content(),
    (w) =>
      w instanceof Adw.PreferencesPage &&
      w.get_title() === 'GNOME Wobbly Windows'
  );
  assertEqual(
    pages.length,
    1,
    'Expected 1 GNOME Wobbly Windows PreferencesPage'
  );
  const groups = collectWidgets(
    pages[0],
    (w) => w instanceof Adw.PreferencesGroup
  );
  assertEqual(groups.length, 3, 'Expected 3 PreferencesGroups on page');
  const diagnosticsGroup = groups[groups.length - 1];
  assertEqual(
    diagnosticsGroup.get_title(),
    'Diagnostics',
    'Last PreferencesGroup must be titled Diagnostics'
  );

  const diagnosticsRows = collectWidgets(
    diagnosticsGroup,
    (w) => w instanceof Adw.ActionRow
  );
  assertEqual(
    diagnosticsRows.length,
    2,
    'Diagnostics group must contain 2 rows'
  );
  const [loggingRow, resetRow] = diagnosticsRows;
  assert(
    loggingRow instanceof Adw.SwitchRow,
    'First Diagnostics row must be an Adw.SwitchRow'
  );
  assertEqual(
    loggingRow,
    prefs.enableLoggingSwitch,
    'prefs.enableLoggingSwitch must reference the Enable Logging Adw.SwitchRow'
  );
  assertEqual(
    loggingRow.get_title(),
    'Enable Logging',
    'Logging row title must match'
  );
  assertEqual(
    loggingRow.get_subtitle(),
    'Write verbose debug logs to the GNOME Shell journal.',
    'Logging row subtitle must match'
  );

  assert(
    !(resetRow instanceof Adw.SwitchRow),
    'Second Diagnostics row must be a plain Adw.ActionRow'
  );
  assertEqual(
    resetRow.get_title(),
    'Restore Default Configuration',
    'Reset row title must match'
  );
  assertEqual(
    resetRow.get_subtitle(),
    'Reset all effect and logging preferences to their defaults.',
    'Reset row subtitle must match'
  );
  const resetBtn = resetRow.get_activatable_widget();
  assert(
    resetBtn instanceof Gtk.Button,
    'Reset row activatable widget must be a Gtk.Button'
  );
  assertEqual(
    resetBtn.get_label(),
    'Reset to Defaults',
    'Reset button label must match'
  );
  assertEqual(
    resetBtn.get_valign(),
    Gtk.Align.CENTER,
    'Reset button must be vertically centered'
  );
  assert(
    resetBtn.has_css_class('destructive-action'),
    'Reset button must have destructive-action CSS class'
  );

  // Confirm reset button is no longer packed in Adw.HeaderBar
  const headerResetButtons = collectWidgets(
    prefWin.get_content(),
    (w) => w instanceof Adw.HeaderBar
  ).flatMap((hb) =>
    collectWidgets(
      hb,
      (w) =>
        w instanceof Gtk.Button &&
        (w.tooltip_text === 'Reset to Defaults' ||
          w.get_label() === 'Reset to Defaults')
    )
  );
  assertEqual(
    headerResetButtons.length,
    0,
    'Adw.HeaderBar must not contain a Reset to Defaults button'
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

  // Verify real Adw.SwitchRow bidirectional Gio.Settings binding
  prefs.enableLoggingSwitch.set_active(false);
  assertEqual(
    settings.get_boolean('enable-logging'),
    false,
    'Toggling Adw.SwitchRow updates GSettings enable-logging to false'
  );
  settings.set_boolean('enable-logging', true);
  assertEqual(
    prefs.enableLoggingSwitch.get_active(),
    true,
    'External GSettings update syncs bound Adw.SwitchRow to true'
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
  for (const { key } of PREFS_CONTROL_SPECS) {
    assertEqual(
      settings.get_user_value(key),
      null,
      `Reset must unset user value for ${key}`
    );
  }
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

  // Verify close-request clears all 9 widget fields on Prefs and unbinds loggingRow
  prefWin.emit('close-request');
  settings.set_boolean('enable-logging', true);
  assertEqual(
    loggingRow.get_active(),
    DEFAULT_SETTINGS.ENABLE_LOGGING,
    'close-request must unbind Enable Logging Adw.SwitchRow'
  );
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
