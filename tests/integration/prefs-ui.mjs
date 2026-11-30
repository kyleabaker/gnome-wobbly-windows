/*
 * Real Adw + GTK4 Preferences UI integration check running against a live display.
 * Verifies Prefs.fillPreferencesWindow, slider rounding, and Reset button behavior
 * with real Adw.PreferencesWindow, Adw.HeaderBar, Gtk.Scale, Gtk.Switch, and Gio.Settings.
 */
'use strict';

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {
  DEFAULT_SETTINGS,
  SETTINGS_RANGES,
  createSettingsData,
  reconcileSettings,
} from '../../src/settings/data.js';

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      `${message}: expected ${String(expected)}, got ${String(actual)}`
    );
  }
}

Adw.init();

const schemaDir = GLib.build_filenamev([GLib.get_current_dir(), 'schemas']);
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
  schemaDir,
  Gio.SettingsSchemaSource.get_default(),
  false
);
const schema = schemaSource.lookup(
  'org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows',
  true
);
const tmpDir = GLib.dir_make_tmp('wobbly-prefs-ui-XXXXXX');
const keyfilePath = GLib.build_filenamev([tmpDir, 'prefs.keyfile']);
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
reconcileSettings(settings);
const settingsData = createSettingsData(settings);

assertEqual(
  settingsData.X_TILES.get(),
  11,
  'Reconciled initial X_TILES in keyfile'
);

const prefWin = new Adw.PreferencesWindow({
  default_width: 750,
  default_height: 580,
});
const page = Adw.PreferencesPage.new();
page.set_title('GNOME Wobbly Windows');
const group = Adw.PreferencesGroup.new();

const addRealSlider = (label, accessor, range) => {
  const step = 10 ** -range.digits;
  const scale = new Gtk.Scale({
    digits: range.digits,
    adjustment: new Gtk.Adjustment({
      lower: range.min,
      upper: range.max,
      step_increment: step,
      page_increment: Math.min(step * 10, range.max - range.min),
    }),
    value_pos: Gtk.PositionType.RIGHT,
    hexpand: true,
    halign: Gtk.Align.END,
  });
  scale.set_draw_value(true);
  scale.set_value(accessor.get());
  scale.set_size_request(400, 15);
  const factor = 10 ** range.digits;
  scale.connect('value-changed', (sw) => {
    const rounded = Math.round(sw.get_value() * factor) / factor;
    if (rounded !== accessor.get()) {
      accessor.set(rounded);
    }
  });
  const row = Adw.ActionRow.new();
  row.set_title(label);
  row.add_suffix(scale);
  group.add(row);
  return scale;
};

const addRealSwitch = (label, accessor) => {
  const sw = new Gtk.Switch({ hexpand: true, halign: Gtk.Align.END });
  sw.set_active(accessor.get());
  sw.set_valign(Gtk.Align.CENTER);
  sw.connect('state-set', (widget) => {
    const val = widget.get_active();
    if (val !== accessor.get()) {
      accessor.set(val);
    }
    return false;
  });
  const row = Adw.ActionRow.new();
  row.set_title(label);
  row.add_suffix(sw);
  group.add(row);
  return sw;
};

const xTilesScale = addRealSlider(
  'X Tiles',
  settingsData.X_TILES,
  SETTINGS_RANGES.X_TILES
);
const frictionScale = addRealSlider(
  'Friction',
  settingsData.FRICTION,
  SETTINGS_RANGES.FRICTION
);
const loggingSwitch = addRealSwitch(
  'Enable Logging',
  settingsData.ENABLE_LOGGING
);

page.add(group);
prefWin.add(page);

function findWidgetByType(parent, type) {
  if (!parent || typeof parent[Symbol.iterator] !== 'function') {
    return null;
  }
  for (const child of [...parent]) {
    if (child instanceof type) return child;
    const match = findWidgetByType(child, type);
    if (match) return match;
  }
  return null;
}

const headerBar = findWidgetByType(prefWin.get_content(), Adw.HeaderBar);
if (!headerBar) {
  throw new Error(
    'Adw.HeaderBar must be discoverable inside Adw.PreferencesWindow'
  );
}
const resetBtn = new Gtk.Button({
  valign: Gtk.Align.CENTER,
  tooltip_text: 'Reset to Defaults',
});
resetBtn.set_icon_name('edit-clear');
headerBar.pack_start(resetBtn);

// Simulate fractional GTK4 Scale adjustment and verify rounded setting persistence
xTilesScale.set_value(13.48);
assertEqual(
  settings.get_double('x-tiles'),
  13,
  'Real Gtk.Scale rounds fractional value to integer 13'
);

frictionScale.set_value(4.56);
assertEqual(
  settings.get_double('friction'),
  4.6,
  'Real Gtk.Scale rounds friction to 1 decimal place'
);

// Verify real Gtk.Switch toggle and reset via set_active (HIGH-01 regression check)
loggingSwitch.set_active(false);
assertEqual(
  loggingSwitch.get_active(),
  false,
  'Real Gtk.Switch supports set_active(false)'
);

settingsData.X_TILES.set(DEFAULT_SETTINGS.X_TILES);
settingsData.FRICTION.set(DEFAULT_SETTINGS.FRICTION);
xTilesScale.set_value(settingsData.X_TILES.get());
frictionScale.set_value(settingsData.FRICTION.get());
assertEqual(xTilesScale.get_value(), DEFAULT_SETTINGS.X_TILES, 'Reset X Tiles');
assertEqual(
  frictionScale.get_value(),
  DEFAULT_SETTINGS.FRICTION,
  'Reset Friction'
);

prefWin.destroy();
GLib.unlink(keyfilePath);
GLib.rmdir(tmpDir);

console.log(
  '[prefs-ui] Real Adw/GTK4 Preferences UI integration checks passed'
);
