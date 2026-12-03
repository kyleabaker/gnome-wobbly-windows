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

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
  createSettingsData,
  DEFAULT_SETTINGS,
  reconcileSettings,
  SETTINGS_RANGES,
} from './src/settings/data.js';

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
    const group1 = Adw.PreferencesGroup.new();
    // Settings group 2: X Tiles, Y Tiles, Maximize effect, Resize effect
    const group2 = Adw.PreferencesGroup.new();
    // Settings group 3: Enable Logging
    const group3 = Adw.PreferencesGroup.new();

    const controls = [
      {
        type: 'slider',
        group: group1,
        label: 'Friction',
        prop: 'FRICTION',
        field: 'frictionSlider',
      },
      {
        type: 'slider',
        group: group1,
        label: 'Spring',
        prop: 'SPRING_K',
        field: 'springKSlider',
      },
      {
        type: 'slider',
        group: group1,
        label: 'Speedup Factor',
        prop: 'SPEEDUP_FACTOR',
        field: 'speedupFactor',
      },
      {
        type: 'slider',
        group: group1,
        label: 'Mass',
        prop: 'MASS',
        field: 'massSlider',
      },
      {
        type: 'slider',
        group: group2,
        label: 'X Tiles',
        prop: 'X_TILES',
        field: 'xTilesSlider',
      },
      {
        type: 'slider',
        group: group2,
        label: 'Y Tiles',
        prop: 'Y_TILES',
        field: 'yTilesSlider',
      },
      {
        type: 'switch',
        group: group2,
        label: 'Maximize effect',
        prop: 'MAXIMIZE_EFFECT',
        field: 'maximizeEffectSwitch',
      },
      {
        type: 'switch',
        group: group2,
        label: 'Resize effect',
        prop: 'RESIZE_EFFECT',
        field: 'resizeEffectSwitch',
      },
      {
        type: 'switch',
        group: group3,
        label: 'Enable Logging',
        prop: 'ENABLE_LOGGING',
        field: 'enableLoggingSwitch',
      },
    ];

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
        this[ctrl.field] = this.addBooleanSwitch(
          ctrl.group,
          ctrl.label,
          accessor
        );
      }
    }

    page.add(group1);
    page.add(group2);
    page.add(group3);

    // Reset button
    this.addResetButton(window, settingsData, controls);

    window.add(page);

    window.connect?.('close-request', () => {
      for (const ctrl of controls) {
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
   * @param {Array<Object>} [controls]
   */
  addResetButton(window, settingsData, controls = null) {
    const button = new Gtk.Button({
      valign: Gtk.Align.CENTER,
      tooltip_text: 'Reset to Defaults',
    });
    button.set_icon_name('edit-clear');

    const resetTargets = controls ?? [
      { type: 'slider', prop: 'FRICTION', field: 'frictionSlider' },
      { type: 'slider', prop: 'SPRING_K', field: 'springKSlider' },
      { type: 'slider', prop: 'SPEEDUP_FACTOR', field: 'speedupFactor' },
      { type: 'slider', prop: 'MASS', field: 'massSlider' },
      { type: 'slider', prop: 'X_TILES', field: 'xTilesSlider' },
      { type: 'slider', prop: 'Y_TILES', field: 'yTilesSlider' },
      {
        type: 'switch',
        prop: 'MAXIMIZE_EFFECT',
        field: 'maximizeEffectSwitch',
      },
      { type: 'switch', prop: 'RESIZE_EFFECT', field: 'resizeEffectSwitch' },
      { type: 'switch', prop: 'ENABLE_LOGGING', field: 'enableLoggingSwitch' },
    ];

    button.connect('clicked', () => {
      for (const ctrl of resetTargets) {
        const accessor = settingsData[ctrl.prop];
        accessor.set(DEFAULT_SETTINGS[ctrl.prop]);
        const widget = this[ctrl.field];
        if (!widget) continue;
        if (ctrl.type === 'slider') {
          widget.set_value(accessor.get());
        } else {
          widget.set_active(accessor.get());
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
    scale.set_size_request(400, 15);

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
