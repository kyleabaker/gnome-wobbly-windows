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
 * <https://www.gnu.org/licenses/>.
 */
'use strict';

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
  createSettingsData,
  DEFAULT_SETTINGS,
  reconcileSettings,
  runBatchedSettingsWrite,
  SETTINGS_RANGES,
} from './src/settings/data.js';

/**
 * Single source of truth for preferences UI controls, GSettings keys, and widget fields.
 */
export const PREFS_CONTROL_SPECS = Object.freeze([
  Object.freeze({
    type: 'slider',
    groupIndex: 0,
    label: 'Friction',
    prop: 'FRICTION',
    key: 'friction',
    field: 'frictionSlider',
  }),
  Object.freeze({
    type: 'slider',
    groupIndex: 0,
    label: 'Spring',
    prop: 'SPRING_K',
    key: 'spring-k',
    field: 'springKSlider',
  }),
  Object.freeze({
    type: 'slider',
    groupIndex: 0,
    label: 'Speedup Factor',
    prop: 'SPEEDUP_FACTOR',
    key: 'speedup-factor-divider',
    field: 'speedupFactor',
  }),
  Object.freeze({
    type: 'slider',
    groupIndex: 0,
    label: 'Mass',
    prop: 'MASS',
    key: 'mass',
    field: 'massSlider',
  }),
  Object.freeze({
    type: 'slider',
    groupIndex: 1,
    label: 'X Tiles',
    prop: 'X_TILES',
    key: 'x-tiles',
    field: 'xTilesSlider',
  }),
  Object.freeze({
    type: 'slider',
    groupIndex: 1,
    label: 'Y Tiles',
    prop: 'Y_TILES',
    key: 'y-tiles',
    field: 'yTilesSlider',
  }),
  Object.freeze({
    type: 'switch',
    groupIndex: 1,
    label: 'Maximize effect',
    prop: 'MAXIMIZE_EFFECT',
    key: 'maximize-effect',
    field: 'maximizeEffectSwitch',
  }),
  Object.freeze({
    type: 'switch',
    groupIndex: 1,
    label: 'Resize effect',
    prop: 'RESIZE_EFFECT',
    key: 'resize-effect',
    field: 'resizeEffectSwitch',
  }),
  Object.freeze({
    type: 'switch',
    groupIndex: 2,
    label: 'Enable Logging',
    prop: 'ENABLE_LOGGING',
    key: 'enable-logging',
    field: 'enableLoggingSwitch',
  }),
]);

const CONTROL_SPEC_BY_KEY = new Map(
  PREFS_CONTROL_SPECS.map((spec) => [spec.key, spec])
);

/**
 * Preferences window
 *
 * @name Prefs
 * @description Preferences window implementation for GNOME Wobbly Windows
 */
export default class Prefs extends ExtensionPreferences {
  /**
   * Fill preferences window
   *
   * @param {Gtk.Window} window
   */
  fillPreferencesWindow(window) {
    if (!window) {
      return;
    }

    const settings = this.getSettings();
    reconcileSettings(settings);
    const settingsData = createSettingsData(settings);

    const width = 750;
    const height = 580;
    window.set_default_size(width, height);

    const page = Adw.PreferencesPage.new();
    page.set_title('GNOME Wobbly Windows');

    // Settings group 1: Friction, Spring, Speedup Factor, Mass
    // Settings group 2: X Tiles, Y Tiles, Maximize effect, Resize effect
    // Settings group 3: Enable Logging
    const groups = [
      Adw.PreferencesGroup.new(),
      Adw.PreferencesGroup.new(),
      Adw.PreferencesGroup.new(),
    ];

    for (const ctrl of PREFS_CONTROL_SPECS) {
      const accessor = settingsData[ctrl.prop];
      const group = groups[ctrl.groupIndex];
      if (ctrl.type === 'slider') {
        const range = SETTINGS_RANGES[ctrl.prop];
        this[ctrl.field] = this.addSlider(
          group,
          ctrl.label,
          accessor,
          range.min,
          range.max,
          range.digits
        );
      } else {
        this[ctrl.field] = this.addBooleanSwitch(group, ctrl.label, accessor);
      }
    }

    for (const group of groups) {
      page.add(group);
    }

    // Keep open preference widgets in sync with external gsettings/dconf updates
    let settingsChangedId =
      settings?.connect?.('changed', (_settings, key) => {
        const ctrl = CONTROL_SPEC_BY_KEY.get(key);
        if (!ctrl) return;
        const widget = this[ctrl.field];
        if (!widget) return;
        const value = settingsData[ctrl.prop].get();
        if (ctrl.type === 'slider') {
          if (widget.get_value() !== value) {
            widget.set_value(value);
          }
        } else if (widget.get_active() !== value) {
          widget.set_active(value);
        }
      }) ?? null;

    // Reset button
    this.addResetButton(window, settingsData, PREFS_CONTROL_SPECS, settings);

    window.add(page);

    window.connect?.('close-request', () => {
      if (settingsChangedId) {
        settings?.disconnect?.(settingsChangedId);
        settingsChangedId = null;
      }
      for (const ctrl of PREFS_CONTROL_SPECS) {
        this[ctrl.field] = null;
      }
      return false;
    });
  }

  /**
   * Add reset button
   *
   * @param {Gtk.Window} window
   * @param {Object} settingsData
   * @param {ReadonlyArray<Object>} [controls=PREFS_CONTROL_SPECS]
   * @param {object | null} [settings=null]
   * @returns {Gtk.Button}
   */
  addResetButton(
    window,
    settingsData,
    controls = PREFS_CONTROL_SPECS,
    settings = null
  ) {
    const button = new Gtk.Button({
      valign: Gtk.Align.CENTER,
      tooltip_text: 'Reset to Defaults',
    });
    button.set_icon_name('edit-clear-symbolic');

    const resetTargets = controls ?? PREFS_CONTROL_SPECS;

    button.connect('clicked', () => {
      if (settings) {
        runBatchedSettingsWrite(settings, (batchTarget) => {
          const batchData = createSettingsData(batchTarget);
          for (const ctrl of resetTargets) {
            batchData[ctrl.prop].set(DEFAULT_SETTINGS[ctrl.prop]);
          }
        });
      } else {
        for (const ctrl of resetTargets) {
          settingsData[ctrl.prop].set(DEFAULT_SETTINGS[ctrl.prop]);
        }
      }

      for (const ctrl of resetTargets) {
        const widget = this[ctrl.field];
        if (!widget) continue;
        const value = settingsData[ctrl.prop].get();
        if (ctrl.type === 'slider') {
          if (widget.get_value() !== value) {
            widget.set_value(value);
          }
        } else if (widget.get_active() !== value) {
          widget.set_active(value);
        }
      }
    });

    const header = this.findWidgetByType(window.get_content(), Adw.HeaderBar);
    if (header) header.pack_start(button);

    return button;
  }

  /**
   * Add slider
   *
   * @param {Adw.PreferencesGroup} group
   * @param {string} labelText
   * @param {Object} settingsData
   * @param {number} lower
   * @param {number} upper
   * @param {number} decimalDigits
   * @returns {Gtk.Scale}
   */
  addSlider(group, labelText, settingsData, lower, upper, decimalDigits) {
    const step = 10 ** -decimalDigits;
    const scale = new Gtk.Scale({
      digits: decimalDigits,
      adjustment: new Gtk.Adjustment({
        lower: lower,
        upper: upper,
        step_increment: step,
        page_increment: Math.min(step * 10, upper - lower),
      }),
      value_pos: Gtk.PositionType.RIGHT,
      hexpand: true,
      halign: Gtk.Align.END,
    });
    scale.set_draw_value(true);
    scale.set_value(settingsData.get());
    scale.set_size_request(240, -1);

    const factor = 10 ** decimalDigits;
    scale.connect('value-changed', (sw) => {
      const newval = Math.round(sw.get_value() * factor) / factor;
      if (newval !== settingsData.get()) {
        settingsData.set(newval);
      }
    });

    const row = Adw.ActionRow.new();
    row.set_title(labelText);
    row.add_suffix(scale);
    group.add(row);

    return scale;
  }

  /**
   * Add boolean switch
   *
   * @param {Adw.PreferencesGroup} group
   * @param {string} labelText
   * @param {Object} settingsData
   * @returns {Gtk.Switch}
   */
  addBooleanSwitch(group, labelText, settingsData) {
    const gtkSwitch = new Gtk.Switch({ hexpand: true, halign: Gtk.Align.END });
    gtkSwitch.set_active(settingsData.get());
    gtkSwitch.set_valign(Gtk.Align.CENTER);

    gtkSwitch.connect('state-set', (sw, state) => {
      const newval = typeof state === 'boolean' ? state : sw.get_active();
      if (newval !== settingsData.get()) {
        settingsData.set(newval);
      }
      return false;
    });

    const row = Adw.ActionRow.new();
    row.set_title(labelText);
    row.add_suffix(gtkSwitch);
    row.set_activatable_widget?.(gtkSwitch);
    group.add(row);

    return gtkSwitch;
  }

  /**
   * Find widget by type
   *
   * @param {object} parent
   * @param {Function} type
   * @param {Set<object>} [visited]
   * @param {number} [depth]
   * @returns {object | null}
   */
  findWidgetByType(parent, type, visited = new Set(), depth = 0) {
    if (
      !parent ||
      typeof parent !== 'object' ||
      typeof type !== 'function' ||
      typeof parent[Symbol.iterator] !== 'function' ||
      depth > 64 ||
      visited.has(parent)
    ) {
      return null;
    }
    visited.add(parent);

    for (const child of parent) {
      if (!child || typeof child !== 'object') continue;
      if (child instanceof type) return child;

      const match = this.findWidgetByType(child, type, visited, depth + 1);
      if (match) return match;
    }
    return null;
  }
}
