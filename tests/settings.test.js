'use strict';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  createSettingsData,
  DEFAULT_SETTINGS,
  reconcileSettings,
  runBatchedSettingsWrite,
  SETTINGS_RANGES,
  sanitizeNumericSetting,
} from '../src/settings/data.js';
import { MockGioSettings } from './helpers/gjs-mocks.js';

describe('Settings Data & Sanitization', () => {
  it('returns default values when initialized with default MockGioSettings', () => {
    const gioSettings = new MockGioSettings();
    const data = createSettingsData(gioSettings);

    for (const [key, expected] of Object.entries(DEFAULT_SETTINGS)) {
      assert.equal(data[key].get(), expected, `Mismatch for ${key}`);
    }
  });

  it('gracefully falls back to DEFAULT_SETTINGS when settings is null or undefined', () => {
    const data = createSettingsData(null);

    for (const [key, expected] of Object.entries(DEFAULT_SETTINGS)) {
      assert.equal(data[key].get(), expected);
      assert.doesNotThrow(() => data[key].set(expected));
    }
  });

  it('clamps and rounds numeric settings to schema ranges and decimal precision', () => {
    assert.equal(sanitizeNumericSetting('FRICTION', 0.1), 1.0);
    assert.equal(sanitizeNumericSetting('FRICTION', 25.0), 10.0);
    assert.equal(sanitizeNumericSetting('FRICTION', 3.56), 3.6);

    assert.equal(sanitizeNumericSetting('MASS', 5.0), 20);
    assert.equal(sanitizeNumericSetting('MASS', 100.0), 80);
    assert.equal(sanitizeNumericSetting('MASS', 65.49), 65);

    assert.equal(sanitizeNumericSetting('X_TILES', 6.37), 6);
    assert.equal(sanitizeNumericSetting('X_TILES', 6.62), 7);
    assert.equal(sanitizeNumericSetting('X_TILES', 1.0), 3);
    assert.equal(sanitizeNumericSetting('X_TILES', 50.0), 20);

    assert.equal(sanitizeNumericSetting('Y_TILES', -10), 3);
    assert.equal(sanitizeNumericSetting('Y_TILES', 14.8), 15);
  });

  it('rejects NaN, Infinity, -Infinity, null, undefined, and strings by returning default', () => {
    const adversarial = [
      NaN,
      Infinity,
      -Infinity,
      null,
      undefined,
      'invalid',
      {},
      [],
    ];

    for (const prop of Object.keys(SETTINGS_RANGES)) {
      for (const bad of adversarial) {
        assert.equal(
          sanitizeNumericSetting(prop, bad),
          DEFAULT_SETTINGS[prop],
          `Expected default for ${prop} with input ${String(bad)}`
        );
      }
    }
  });

  it('persists sanitized double and boolean values through createSettingsData', () => {
    const gioSettings = new MockGioSettings();
    const data = createSettingsData(gioSettings);

    data.X_TILES.set(8.42);
    assert.equal(data.X_TILES.get(), 8);
    assert.equal(gioSettings.get_double('x-tiles'), 8);

    data.MASS.set(150);
    assert.equal(data.MASS.get(), 80);

    data.MAXIMIZE_EFFECT.set(0);
    assert.equal(data.MAXIMIZE_EFFECT.get(), false);

    data.ENABLE_LOGGING.set(1);
    assert.equal(data.ENABLE_LOGGING.get(), true);
  });

  it('reconciles pre-existing out-of-range and fractional dconf values on startup', () => {
    const gioSettings = new MockGioSettings({
      friction: 0.1,
      'spring-k': 42.0,
      'speedup-factor-divider': NaN,
      mass: 150.0,
      'x-tiles': 6.37,
      'y-tiles': 8.71,
    });

    assert.deepEqual(reconcileSettings(null), []);

    const repaired = reconcileSettings(gioSettings);
    assert.deepEqual(repaired, [
      'friction',
      'spring-k',
      'speedup-factor-divider',
      'mass',
      'x-tiles',
      'y-tiles',
    ]);

    assert.equal(gioSettings.get_double('friction'), 1.0);
    assert.equal(gioSettings.get_double('spring-k'), 10.0);
    assert.equal(
      gioSettings.get_double('speedup-factor-divider'),
      DEFAULT_SETTINGS.SPEEDUP_FACTOR
    );
    assert.equal(gioSettings.get_double('mass'), 80);
    assert.equal(gioSettings.get_double('x-tiles'), 6);
    assert.equal(gioSettings.get_double('y-tiles'), 9);

    // Second pass should report zero repairs needed
    assert.deepEqual(reconcileSettings(gioSettings), []);
    assert.equal(
      gioSettings.delayCount,
      1,
      'reconcileSettings should batch all repairs in a single delay()/apply() transaction'
    );
    assert.equal(gioSettings.applyCount, 1);
  });

  it('batches writes with runBatchedSettingsWrite and reverts on error (MED-03)', () => {
    const gioSettings = new MockGioSettings();

    runBatchedSettingsWrite(gioSettings, (target) => {
      target.set_double('friction', 5.0);
      target.set_double('spring-k', 6.0);
    });
    assert.equal(gioSettings.delayCount, 1);
    assert.equal(gioSettings.applyCount, 1);
    assert.equal(gioSettings.get_double('friction'), 5.0);
    assert.equal(gioSettings.get_double('spring-k'), 6.0);

    assert.throws(() => {
      runBatchedSettingsWrite(gioSettings, (target) => {
        target.set_double('friction', 9.0);
        throw new Error('simulated write error');
      });
    }, /simulated write error/);
    assert.equal(gioSettings.revertCount, 1);
    assert.equal(gioSettings.get_double('friction'), 5.0);
  });

  it('skips non-writable locked GSettings keys during reconcileSettings', () => {
    const gioSettings = new MockGioSettings(
      { friction: 0.1, 'x-tiles': 6.37 },
      { readOnlyKeys: ['friction'] }
    );

    const repaired = reconcileSettings(gioSettings);
    assert.deepEqual(repaired, ['x-tiles']);
    assert.equal(gioSettings.get_double('friction'), 0.1);
    assert.equal(gioSettings.get_double('x-tiles'), 6);
  });

  it('resists Object.prototype key confusion in sanitizeNumericSetting (MED-05)', () => {
    const protoKeys = [
      'toString',
      'valueOf',
      'constructor',
      '__proto__',
      'UNKNOWN_KEY',
      'MAXIMIZE_EFFECT',
    ];
    for (const key of protoKeys) {
      assert.equal(sanitizeNumericSetting(key, NaN), 0);
      assert.equal(sanitizeNumericSetting(key, undefined), 0);
      assert.equal(sanitizeNumericSetting(key, 5), 5);
    }
  });
});
