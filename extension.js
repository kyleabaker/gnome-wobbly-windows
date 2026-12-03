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
 * Gnome Wobbly Windows extension
 *
 * @name GnomeWobblyWindowsExtension
 * @description Gnome Wobbly Windows extension
 */
export default class GnomeWobblyWindowsExtension extends Extension {
  /**
   * Enables the extension
   */
  enable() {
    this.disable();

    const settings = this.getSettings();
    reconcileSettings(settings);
    this.settingsData = createSettingsData(settings);

    this._pendingSourceRects = new WeakMap();
    this._grabbedActor = null;
    this.grabOpBeginId = null;
    this.grabOpEndId = null;
    this.startResizeOpId = null;
    this.endResizeOpId = null;
    this.destroyId = null;

    this.grabOpBeginId = global.display.connect(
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

    this.grabOpEndId = global.display.connect(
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

    this.startResizeOpId = global.window_manager.connect(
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
        if (!effect || effect.operationType !== 'move') {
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

    this.endResizeOpId = global.window_manager.connect(
      'size-changed',
      (wm, actor) => {
        const pending = actor ? this._pendingSourceRects?.get(actor) : null;
        const sourceRect = pending?.rect ?? null;
        if (actor) {
          this._pendingSourceRects?.delete(actor);
        }

        if (isActorDestroyed(actor) || !sourceRect || !actor.meta_window) {
          return;
        }

        const targetRect = actor.meta_window.get_frame_rect();
        const maximizedFlags = getMaximizedFlags(actor.meta_window);

        // check if the window is maximized
        if (maximizedFlags) {
          this.destroyActorEffect(actor);

          if (!this.settingsData.MAXIMIZE_EFFECT.get()) {
            return;
          }

          const monitor =
            Main.layoutManager?.monitors?.[actor.meta_window.get_monitor()];

          const monitorRight = monitor ? monitor.x + monitor.width : 0;
          const isMaximizeOp = pending.op === Meta.SizeChange.MAXIMIZE;
          const rectChanged =
            sourceRect.x !== targetRect.x ||
            sourceRect.y !== targetRect.y ||
            sourceRect.width !== targetRect.width ||
            sourceRect.height !== targetRect.height;
          // check if the window is maximized
          if (
            isMaximizeOp &&
            ((maximizedFlags === Meta.MaximizeFlags.BOTH && rectChanged) ||
              (maximizedFlags === Meta.MaximizeFlags.VERTICAL &&
                monitor &&
                (sourceRect.y !== targetRect.y ||
                  sourceRect.y + sourceRect.height !==
                    targetRect.y + targetRect.height ||
                  (sourceRect.x === monitor.x) !==
                    (targetRect.x === monitor.x) ||
                  (sourceRect.x + sourceRect.width === monitorRight) !==
                    (targetRect.x + targetRect.width === monitorRight))))
          ) {
            actor.add_effect_with_name(
              EFFECT_NAME,
              new WobblyEffect({
                settingsData: this.settingsData,
                op: 'maximized',
              })
            );
          }
        } else {
          // check if the window is moved
          const effect = actor.get_effect(EFFECT_NAME);
          if (effect && 'move' === effect.operationType && !effect.ended) {
            this.destroyActorEffect(actor);
            actor.add_effect_with_name(
              EFFECT_NAME,
              new WobblyEffect({ settingsData: this.settingsData, op: 'move' })
            );
          }
        }
      }
    );

    this.destroyId = global.window_manager.connect('destroy', (wm, actor) => {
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
    this.settingsData = null;
    this._pendingSourceRects = null;
    this._grabbedActor = null;

    if (this.grabOpBeginId) {
      global.display.disconnect(this.grabOpBeginId);
      this.grabOpBeginId = null;
    }
    if (this.grabOpEndId) {
      global.display.disconnect(this.grabOpEndId);
      this.grabOpEndId = null;
    }
    if (this.endResizeOpId) {
      global.window_manager.disconnect(this.endResizeOpId);
      this.endResizeOpId = null;
    }
    if (this.startResizeOpId) {
      global.window_manager.disconnect(this.startResizeOpId);
      this.startResizeOpId = null;
    }
    if (this.destroyId) {
      global.window_manager.disconnect(this.destroyId);
      this.destroyId = null;
    }

    global.get_window_actors?.().forEach((actor) => {
      this.destroyActorEffect(actor);
    });
  }

  /**
   * Destroy the actor effect.
   *
   * @param {Clutter.Actor} actor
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
