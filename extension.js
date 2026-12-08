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

import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { createSettingsData, reconcileSettings } from './src/settings/data.js';
import { isActorDestroyed } from './src/effects/common.js';
import { WobblyEffect } from './src/effects/wobbly.js';
import { ResizeEffect } from './src/effects/resize.js';
import { getMaximizedFlags } from './src/helpers/getMaximized.js';

const EFFECT_NAME = 'gnome-wobbly-windows';

const ALLOWED_RESIZE_OPS = new Set([
  Meta.GrabOp.RESIZING_W,
  Meta.GrabOp.RESIZING_E,
  Meta.GrabOp.RESIZING_S,
  Meta.GrabOp.RESIZING_N,
  Meta.GrabOp.RESIZING_NW,
  Meta.GrabOp.RESIZING_NE,
  Meta.GrabOp.RESIZING_SE,
  Meta.GrabOp.RESIZING_SW,
]);

/**
 * Check whether a vertical maximize/tile transition changed vertical extent
 * or monitor-edge snapping.
 *
 * @param {object} sourceRect
 * @param {object} targetRect
 * @param {object | undefined} monitor
 * @returns {boolean}
 */
function didVerticalMaximizeChange(sourceRect, targetRect, monitor) {
  if (!monitor) {
    return false;
  }
  const monitorRight = monitor.x + monitor.width;
  return (
    sourceRect.y !== targetRect.y ||
    sourceRect.y + sourceRect.height !== targetRect.y + targetRect.height ||
    (sourceRect.x === monitor.x) !== (targetRect.x === monitor.x) ||
    (sourceRect.x + sourceRect.width === monitorRight) !==
      (targetRect.x + targetRect.width === monitorRight)
  );
}

/**
 * Determine whether a maximized `size-changed` transition should play the
 * maximize wobble animation.
 *
 * @param {number} op
 * @param {number} maximizedFlags
 * @param {object} sourceRect
 * @param {object} targetRect
 * @param {object | undefined} monitor
 * @returns {boolean}
 */
function shouldAnimateMaximize(
  op,
  maximizedFlags,
  sourceRect,
  targetRect,
  monitor
) {
  if (op !== Meta.SizeChange.MAXIMIZE) {
    return false;
  }
  if (maximizedFlags === Meta.MaximizeFlags.BOTH) {
    return (
      sourceRect.x !== targetRect.x ||
      sourceRect.y !== targetRect.y ||
      sourceRect.width !== targetRect.width ||
      sourceRect.height !== targetRect.height
    );
  }
  if (maximizedFlags === Meta.MaximizeFlags.VERTICAL) {
    return didVerticalMaximizeChange(sourceRect, targetRect, monitor);
  }
  return false;
}

/**
 * Gnome Wobbly Windows extension
 *
 * @name GnomeWobblyWindowsExtension
 * @description Gnome Wobbly Windows extension
 */
export default class GnomeWobblyWindowsExtension extends Extension {
  /**
   * Connect and track a GObject signal for automatic cleanup in `disable()`.
   *
   * @param {object} emitter
   * @param {string} signal
   * @param {Function} callback
   */
  _connectSignal(emitter, signal, callback) {
    const id = emitter.connect(signal, callback);
    this._signalConnections.push([emitter, id]);
  }

  /**
   * Enables the extension
   */
  enable() {
    if (this._settings) {
      this.disable();
    }

    this._settings = this.getSettings();
    reconcileSettings(this._settings);
    this.settingsData = createSettingsData(this._settings);

    this._pendingSourceRects = new WeakMap();
    this._grabbedActor = null;
    this._signalConnections = [];

    this._connectSignal(
      global.display,
      'grab-op-begin',
      (display, window, op) => {
        if (
          op !== Meta.GrabOp.MOVING &&
          op !== Meta.GrabOp.MOVING_UNCONSTRAINED &&
          (!this.settingsData.RESIZE_EFFECT.get() ||
            !ALLOWED_RESIZE_OPS.has(op))
        ) {
          return;
        }

        if (!window) {
          return;
        }

        const actor = window.get_compositor_private();
        if (isActorDestroyed(actor)) {
          return;
        }

        if (this._grabbedActor && this._grabbedActor !== actor) {
          this.destroyActorEffect(this._grabbedActor);
        }

        this.destroyActorEffect(actor);
        this._grabbedActor = actor;

        if (
          Meta.GrabOp.MOVING === op ||
          Meta.GrabOp.MOVING_UNCONSTRAINED === op
        ) {
          actor.add_effect_with_name(
            EFFECT_NAME,
            new WobblyEffect({ settingsData: this.settingsData, op: 'move' })
          );
        } else {
          actor.add_effect_with_name(
            EFFECT_NAME,
            new ResizeEffect({ settingsData: this.settingsData, op: op })
          );
        }
      }
    );

    this._connectSignal(
      global.display,
      'grab-op-end',
      // eslint-disable-next-line no-unused-vars
      (_display, window, _op) => {
        const actor = window?.get_compositor_private?.() ?? this._grabbedActor;
        this._grabbedActor = null;
        if (isActorDestroyed(actor)) {
          return;
        }

        const effect = actor.get_effect(EFFECT_NAME);
        if (effect) {
          effect.on_end_event(actor);
        }
      }
    );

    this._connectSignal(
      global.window_manager,
      'size-change',
      // eslint-disable-next-line no-unused-vars
      (_wm, actor, op, oldFrameRect, _oldBufferRect) => {
        if (isActorDestroyed(actor) || !actor.meta_window) {
          return;
        }

        this._pendingSourceRects.set(actor, {
          rect: oldFrameRect ?? actor.meta_window.get_frame_rect(),
          op,
        });

        if (
          op !== Meta.SizeChange.UNMAXIMIZE ||
          !this.settingsData.MAXIMIZE_EFFECT.get()
        ) {
          return;
        }

        const effect = actor.get_effect(EFFECT_NAME);
        if (effect?.operationType !== 'move') {
          this.destroyActorEffect(actor);
          actor.add_effect_with_name(
            EFFECT_NAME,
            new WobblyEffect({
              settingsData: this.settingsData,
              op: 'unmaximized',
            })
          );
        }
      }
    );

    this._connectSignal(global.window_manager, 'size-changed', (wm, actor) => {
      if (!actor) {
        return;
      }

      const pending = this._pendingSourceRects?.get(actor);
      const sourceRect = pending?.rect ?? null;
      this._pendingSourceRects?.delete(actor);

      if (isActorDestroyed(actor) || !sourceRect || !actor.meta_window) {
        return;
      }

      const targetRect = actor.meta_window.get_frame_rect();
      const maximizedFlags = getMaximizedFlags(actor.meta_window);

      if (!maximizedFlags) {
        // check if the window is moved
        const effect = actor.get_effect(EFFECT_NAME);
        if (effect?.operationType === 'move' && !effect.ended) {
          this.destroyActorEffect(actor);
          actor.add_effect_with_name(
            EFFECT_NAME,
            new WobblyEffect({ settingsData: this.settingsData, op: 'move' })
          );
        }
        return;
      }

      // check if the window is maximized
      this.destroyActorEffect(actor);

      if (!this.settingsData.MAXIMIZE_EFFECT.get()) {
        return;
      }

      const monitor =
        Main.layoutManager?.monitors?.[actor.meta_window.get_monitor()];

      if (
        shouldAnimateMaximize(
          pending.op,
          maximizedFlags,
          sourceRect,
          targetRect,
          monitor
        )
      ) {
        actor.add_effect_with_name(
          EFFECT_NAME,
          new WobblyEffect({
            settingsData: this.settingsData,
            op: 'maximized',
          })
        );
      }
    });

    this._connectSignal(global.window_manager, 'destroy', (wm, actor) => {
      if (actor) {
        this._pendingSourceRects?.delete(actor);
        if (this._grabbedActor === actor) {
          this._grabbedActor = null;
        }
      }
      this.destroyActorEffect(actor);
    });
  }

  /**
   * Disable the effect.
   */
  disable() {
    this._settings = null;
    this.settingsData = null;
    this._pendingSourceRects = null;
    this._grabbedActor = null;

    if (this._signalConnections) {
      for (const [emitter, id] of this._signalConnections) {
        emitter.disconnect(id);
      }
      this._signalConnections = null;
    }

    global.get_window_actors?.().forEach((actor) => {
      this.destroyActorEffect(actor);
    });
  }

  /**
   * Destroy the actor effect.
   *
   * @param {Clutter.Actor | Meta.WindowActor | null} actor
   */
  destroyActorEffect(actor) {
    if (isActorDestroyed(actor)) {
      return;
    }

    const effect = actor.get_effect(EFFECT_NAME);
    if (effect) {
      effect.destroy();
      if (actor.get_effect(EFFECT_NAME)) {
        actor.remove_effect_by_name(EFFECT_NAME);
      }
    }
  }
}
