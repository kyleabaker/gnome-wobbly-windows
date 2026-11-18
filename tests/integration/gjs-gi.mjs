/*
 * Real GJS + GObject Introspection integration tests for GNOME Wobbly Windows.
 * Runs natively in GJS (SpiderMonkey) against compiled GSettings schemas,
 * Gio.Settings keyfile backend, GLib, Meta, and Clutter typelibs.
 */
'use strict';

import GIRepository from 'gi://GIRepository';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
  DEFAULT_SETTINGS,
  NUMERIC_SETTING_KEYS,
  SETTINGS_RANGES,
  createSettingsData,
  reconcileSettings,
} from '../../src/settings/data.js';
import { WobblyModel } from '../../src/models/wobbly.js';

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

function testRealGSettingsAndPreExistingDconfValues() {
  const schemaDir = GLib.build_filenamev([GLib.get_current_dir(), 'schemas']);
  const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
    schemaDir,
    Gio.SettingsSchemaSource.get_default(),
    false
  );
  const schemaId =
    'org.gnome.shell.extensions.com.github.kyleabaker.gnome-wobbly-windows';
  const schema = schemaSource.lookup(schemaId, true);
  assert(schema !== null, 'Compiled GSettings schema must load');

  // Verify schema <range> constraints match SETTINGS_RANGES
  for (const [prop, key] of NUMERIC_SETTING_KEYS) {
    const schemaKey = schema.get_key(key);
    const range = SETTINGS_RANGES[prop];
    assert(
      schemaKey.range_check(GLib.Variant.new_double(range.min)),
      `${key} should accept min=${range.min}`
    );
    assert(
      schemaKey.range_check(GLib.Variant.new_double(range.max)),
      `${key} should accept max=${range.max}`
    );
    assert(
      !schemaKey.range_check(GLib.Variant.new_double(range.min - 0.5)),
      `${key} should reject below min`
    );
    assert(
      !schemaKey.range_check(GLib.Variant.new_double(range.max + 0.5)),
      `${key} should reject above max`
    );
  }

  // Simulate pre-existing user dconf/keyfile with out-of-range and fractional values
  const tmpDir = GLib.dir_make_tmp('wobbly-gi-test-XXXXXX');
  const keyfilePath = GLib.build_filenamev([tmpDir, 'user.keyfile']);
  const keyfileData = [
    '[org/gnome/shell/extensions/com/github/kyleabaker/gnome-wobbly-windows]',
    'friction=0.1',
    'spring-k=42.0',
    'speedup-factor-divider=-5.0',
    'mass=150.0',
    'x-tiles=6.37',
    'y-tiles=8.71',
    '',
  ].join('\n');
  GLib.file_set_contents(keyfilePath, keyfileData);

  const backend = Gio.keyfile_settings_backend_new(keyfilePath, '/', null);
  const settings = Gio.Settings.new_full(schema, backend, null);

  // Out-of-range entries are rejected by GLib <range> -> fall back to defaults
  assertEqual(
    settings.get_double('friction'),
    DEFAULT_SETTINGS.FRICTION,
    'Out-of-range friction falls back to schema default'
  );
  assertEqual(
    settings.get_double('mass'),
    DEFAULT_SETTINGS.MASS,
    'Out-of-range mass falls back to schema default'
  );

  // In-range fractional entries are read raw until reconciled
  assertEqual(
    settings.get_double('x-tiles'),
    6.37,
    'Raw in-range fractional x-tiles before reconciliation'
  );
  assertEqual(
    settings.get_double('y-tiles'),
    8.71,
    'Raw in-range fractional y-tiles before reconciliation'
  );

  // Reconcile heals persisted fractional entries on disk
  const repaired = reconcileSettings(settings);
  assertEqual(repaired.length, 2, 'Two fractional keys should be repaired');
  assert(repaired.includes('x-tiles'), 'x-tiles repaired');
  assert(repaired.includes('y-tiles'), 'y-tiles repaired');

  // Re-open fresh Gio.Settings against the same backend to confirm persistence
  const settingsReloaded = Gio.Settings.new_full(schema, backend, null);
  assertEqual(
    settingsReloaded.get_double('x-tiles'),
    6,
    'Persisted x-tiles must be rounded integer 6'
  );
  assertEqual(
    settingsReloaded.get_double('y-tiles'),
    9,
    'Persisted y-tiles must be rounded integer 9'
  );

  const settingsData = createSettingsData(settingsReloaded);
  assertEqual(settingsData.X_TILES.get(), 6, 'settingsData X_TILES');
  assertEqual(settingsData.Y_TILES.get(), 9, 'settingsData Y_TILES');
  assertEqual(
    settingsData.MASS.get(),
    DEFAULT_SETTINGS.MASS,
    'settingsData MASS'
  );

  GLib.unlink(keyfilePath);
  GLib.rmdir(tmpDir);
}

async function testRealMutterTypelibs() {
  const repo = GIRepository.Repository.dup_default
    ? GIRepository.Repository.dup_default()
    : GIRepository.Repository.get_default();
  for (const baseDir of [
    '/usr/lib/x86_64-linux-gnu',
    '/usr/lib64',
    '/usr/lib',
  ]) {
    for (const ver of ['51', '50', '49']) {
      const mutterDir = `${baseDir}/mutter-${ver}`;
      if (GLib.file_test(mutterDir, GLib.FileTest.IS_DIR)) {
        repo.prepend_search_path(mutterDir);
        repo.prepend_library_path(mutterDir);
      }
    }
  }

  let Meta;
  let Clutter;
  try {
    ({ default: Meta } = await import('gi://Meta'));
    ({ default: Clutter } = await import('gi://Clutter'));
  } catch (err) {
    console.log(
      `[gjs-gi] Skipping Meta/Clutter typelib check (${err.message})`
    );
    return;
  }

  const { getMaximizedFlags } =
    await import('../../src/helpers/getMaximized.js');

  assertEqual(
    getMaximizedFlags({
      maximized_horizontally: true,
      maximized_vertically: true,
    }),
    Meta.MaximizeFlags.BOTH,
    'getMaximizedFlags BOTH against real Meta.MaximizeFlags'
  );
  assertEqual(
    getMaximizedFlags({
      maximized_horizontally: false,
      maximized_vertically: true,
    }),
    Meta.MaximizeFlags.VERTICAL,
    'getMaximizedFlags VERTICAL against real Meta.MaximizeFlags'
  );
  assertEqual(
    getMaximizedFlags(null),
    0,
    'getMaximizedFlags null against real Meta'
  );
  assert(
    typeof Clutter.DeformEffect === 'function',
    'Real Clutter.DeformEffect class must be available'
  );
}

function testWobblyModelInSpiderMonkey() {
  const model = new WobblyModel({
    friction: 3.5,
    springK: 3.8,
    mass: 70,
    sizeX: 800,
    sizeY: 600,
  });
  model.grab(10, 10);
  model.move(40, 20);
  assertEqual(model.movement, true, 'Model marks movement after move()');

  for (let i = 0; i < 400 && model.movement; i++) {
    model.step(2);
  }
  assertEqual(model.movement, false, 'Model settles cleanly in GJS');
  model.dispose();
}

testRealGSettingsAndPreExistingDconfValues();
await testRealMutterTypelibs();
testWobblyModelInSpiderMonkey();
console.log('[gjs-gi] All GJS + GI integration checks passed');
