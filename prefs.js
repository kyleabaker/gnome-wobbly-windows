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
    this.frictionSlider = this.addSlider(
      group1,
      'Friction',
      settingsData.FRICTION,
      SETTINGS_RANGES.FRICTION.min,
      SETTINGS_RANGES.FRICTION.max,
      SETTINGS_RANGES.FRICTION.digits
    );
    this.springKSlider = this.addSlider(
      group1,
      'Spring',
      settingsData.SPRING_K,
      SETTINGS_RANGES.SPRING_K.min,
      SETTINGS_RANGES.SPRING_K.max,
      SETTINGS_RANGES.SPRING_K.digits
    );
    this.speedupFactor = this.addSlider(
      group1,
      'Speedup Factor',
      settingsData.SPEEDUP_FACTOR,
      SETTINGS_RANGES.SPEEDUP_FACTOR.min,
      SETTINGS_RANGES.SPEEDUP_FACTOR.max,
      SETTINGS_RANGES.SPEEDUP_FACTOR.digits
    );
    this.massSlider = this.addSlider(
      group1,
      'Mass',
      settingsData.MASS,
      SETTINGS_RANGES.MASS.min,
      SETTINGS_RANGES.MASS.max,
      SETTINGS_RANGES.MASS.digits
    );
    page.add(group1);

    // Settings group 2: X Tiles, Y Tiles, Maximize effect, Resize effect
    const group2 = Adw.PreferencesGroup.new();
    this.xTilesSlider = this.addSlider(
      group2,
      'X Tiles',
      settingsData.X_TILES,
      SETTINGS_RANGES.X_TILES.min,
      SETTINGS_RANGES.X_TILES.max,
      SETTINGS_RANGES.X_TILES.digits
    );
    this.yTilesSlider = this.addSlider(
      group2,
      'Y Tiles',
      settingsData.Y_TILES,
      SETTINGS_RANGES.Y_TILES.min,
      SETTINGS_RANGES.Y_TILES.max,
      SETTINGS_RANGES.Y_TILES.digits
    );
    this.maximizeEffectSwitch = this.addBooleanSwitch(
      group2,
      'Maximize effect',
      settingsData.MAXIMIZE_EFFECT
    );
    this.resizeEffectSwitch = this.addBooleanSwitch(
      group2,
      'Resize effect',
      settingsData.RESIZE_EFFECT
    );
    page.add(group2);

    // Settings group 3: Enable Logging
    const group3 = Adw.PreferencesGroup.new();
    this.enableLoggingSwitch = this.addBooleanSwitch(
      group3,
      'Enable Logging',
      settingsData.ENABLE_LOGGING
    );
    page.add(group3);

    // Reset button
    this.addResetButton(window, settingsData);

    window.add(page);
  }

  /**
   * Add reset button
   *
   * @param {Gtk.Window} window
   * @param {Object} settingsData
   */
  addResetButton(window, settingsData) {
    const button = new Gtk.Button({ vexpand: true, valign: Gtk.Align.END });
    button.set_icon_name('edit-clear');

    button.connect('clicked', () => {
      settingsData.FRICTION.set(DEFAULT_SETTINGS.FRICTION);
      settingsData.SPRING_K.set(DEFAULT_SETTINGS.SPRING_K);
      settingsData.SPEEDUP_FACTOR.set(DEFAULT_SETTINGS.SPEEDUP_FACTOR);
      settingsData.MASS.set(DEFAULT_SETTINGS.MASS);
      settingsData.X_TILES.set(DEFAULT_SETTINGS.X_TILES);
      settingsData.Y_TILES.set(DEFAULT_SETTINGS.Y_TILES);
      settingsData.MAXIMIZE_EFFECT.set(DEFAULT_SETTINGS.MAXIMIZE_EFFECT);
      settingsData.RESIZE_EFFECT.set(DEFAULT_SETTINGS.RESIZE_EFFECT);
      settingsData.ENABLE_LOGGING.set(DEFAULT_SETTINGS.ENABLE_LOGGING);

      this.frictionSlider.set_value(settingsData.FRICTION.get());
      this.springKSlider.set_value(settingsData.SPRING_K.get());
      this.speedupFactor.set_value(settingsData.SPEEDUP_FACTOR.get());
      this.massSlider.set_value(settingsData.MASS.get());
      this.xTilesSlider.set_value(settingsData.X_TILES.get());
      this.yTilesSlider.set_value(settingsData.Y_TILES.get());
      this.maximizeEffectSwitch.set_active(settingsData.MAXIMIZE_EFFECT.get());
      this.resizeEffectSwitch.set_active(settingsData.RESIZE_EFFECT.get());
      this.enableLoggingSwitch.set_active(settingsData.ENABLE_LOGGING.get());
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
    const scale = new Gtk.Scale({
      digits: decimalDigits,
      adjustment: new Gtk.Adjustment({ lower: lower, upper: upper }),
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

    gtkSwitch.connect('state-set', (sw) => {
      const newval = sw.get_active();
      if (newval !== settingsData.get()) {
        settingsData.set(newval);
      }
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
   * @param {object} type
   */
  findWidgetByType(parent, type) {
    if (!parent || typeof parent[Symbol.iterator] !== 'function') {
      return null;
    }

    for (const child of [...parent]) {
      if (child instanceof type) return child;

      const match = this.findWidgetByType(child, type);
      if (match) return match;
    }
    return null;
  }
}
