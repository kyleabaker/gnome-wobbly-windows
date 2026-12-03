/*
 * GNOME Wobbly Windows for GNOME Shell
 *
 * Copyright (C) 2020
 *     Mauro Pepe <https://github.com/hermes83/compiz-windows-effect>
 * Copyright (C) 2025
 *     Kyle Baker <https://github.com/kyleabaker/gnome-wobbly-windows>
 *
 * This file is part of the gnome-shell extension gnome-wobbly-windows.
 *
 * gnome-shell extension gnome-wobbly-windows is free software: you can
 * redistribute it and/or modify it under the terms of the GNU
 * General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option)
 * any later version.
 *
 * gnome-shell extension gnome-wobbly-windows is distributed in the hope that it
 * will be useful, but WITHOUT ANY WARRANTY; without even the
 * implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR
 * PURPOSE.  See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with gnome-shell extension gnome-wobbly-windows.  If not, see
 * <http://www.gnu.org/licenses/>.
 */
'use strict';

/**
 * Default configuration values matching the GSettings schema.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  FRICTION: 3.5,
  SPRING_K: 3.8,
  SPEEDUP_FACTOR: 12.0,
  MASS: 70.0,
  X_TILES: 6.0,
  Y_TILES: 6.0,
  MAXIMIZE_EFFECT: true,
  RESIZE_EFFECT: false,
  ENABLE_LOGGING: false,
});

/**
 * Valid ranges and decimal precision for numeric settings.
 */
export const SETTINGS_RANGES = Object.freeze({
  FRICTION: Object.freeze({ min: 1.0, max: 10.0, digits: 1 }),
  SPRING_K: Object.freeze({ min: 1.0, max: 10.0, digits: 1 }),
  SPEEDUP_FACTOR: Object.freeze({ min: 2.0, max: 40.0, digits: 1 }),
  MASS: Object.freeze({ min: 20.0, max: 80.0, digits: 0 }),
  X_TILES: Object.freeze({ min: 3.0, max: 20.0, digits: 0 }),
  Y_TILES: Object.freeze({ min: 3.0, max: 20.0, digits: 0 }),
});

/**
 * Mapping of numeric setting property names to GSettings schema keys.
 */
export const NUMERIC_SETTING_KEYS = Object.freeze([
  ['FRICTION', 'friction'],
  ['SPRING_K', 'spring-k'],
  ['SPEEDUP_FACTOR', 'speedup-factor-divider'],
  ['MASS', 'mass'],
  ['X_TILES', 'x-tiles'],
  ['Y_TILES', 'y-tiles'],
]);

/**
 * Mapping of boolean setting property names to GSettings schema keys.
 */
export const BOOLEAN_SETTING_KEYS = Object.freeze([
  ['MAXIMIZE_EFFECT', 'maximize-effect'],
  ['RESIZE_EFFECT', 'resize-effect'],
  ['ENABLE_LOGGING', 'enable-logging'],
]);

/**
 * Clamp and round a numeric setting value to its valid schema range.
 *
 * @param {string} prop - Property key in DEFAULT_SETTINGS / SETTINGS_RANGES.
 * @param {number} value - Raw input value.
 * @returns {number} Sanitized numeric value.
 */
export function sanitizeNumericSetting(prop, value) {
  const fallback =
    Object.hasOwn(DEFAULT_SETTINGS, prop) &&
    typeof DEFAULT_SETTINGS[prop] === 'number'
      ? DEFAULT_SETTINGS[prop]
      : 0;
  const range = Object.hasOwn(SETTINGS_RANGES, prop)
    ? SETTINGS_RANGES[prop]
    : null;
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

/**
 * Reconcile persisted numeric settings in Gio.Settings so pre-existing
 * out-of-range or unrounded fractional values are healed on disk.
 *
 * @param {object} settings - Gio.Settings instance
 * @returns {string[]} List of GSettings keys that were reconciled
 */
export function reconcileSettings(settings) {
  if (!settings) return [];

  const repaired = [];
  for (const [prop, key] of NUMERIC_SETTING_KEYS) {
    if (
      typeof settings.is_writable === 'function' &&
      !settings.is_writable(key)
    ) {
      continue;
    }
    const raw = settings.get_double(key);
    const sanitized = sanitizeNumericSetting(prop, raw);
    if (!Number.isFinite(raw) || raw !== sanitized) {
      settings.set_double(key, sanitized);
      repaired.push(key);
    }
  }
  return repaired;
}

/**
 * Create the settings data object for the extension and preferences window.
 *
 * @param {object} settings - Gio.Settings instance
 * @returns {object} Settings data accessor object
 */
export function createSettingsData(settings) {
  const data = {};

  for (const [prop, key] of NUMERIC_SETTING_KEYS) {
    data[prop] = {
      get: () =>
        settings
          ? sanitizeNumericSetting(prop, settings.get_double(key))
          : DEFAULT_SETTINGS[prop],
      set: (v) => {
        if (settings) {
          settings.set_double(key, sanitizeNumericSetting(prop, v));
        }
      },
    };
  }

  for (const [prop, key] of BOOLEAN_SETTING_KEYS) {
    data[prop] = {
      get: () =>
        settings ? Boolean(settings.get_boolean(key)) : DEFAULT_SETTINGS[prop],
      set: (v) => {
        if (settings) {
          settings.set_boolean(key, Boolean(v));
        }
      },
    };
  }

  return data;
}
