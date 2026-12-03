/*
 * GNOME Wobbly Windows for GNOME Shell
 *
 * Copyright (C) 2020
 *     Mauro Pepe <https://github.com/hermes83/compiz-windows-effect>
 * Copyright (C) 2025
 *     Kyle Baker <https://github.com/kyleabaker/gnome-wobbly-windows>
 *
 * This file is part of the gnome-shell extension GNOME Wobbly Windows.
 *
 * gnome-shell extension GNOME Wobbly Windows is free software: you can
 * redistribute it and/or modify it under the terms of the GNU
 * General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option)
 * any later version.
 *
 * gnome-shell extension GNOME Wobbly Windows is distributed in the hope that it
 * will be useful, but WITHOUT ANY WARRANTY; without even the
 * implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR
 * PURPOSE.  See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with gnome-shell extension GNOME Wobbly Windows.  If not, see
 * <https://www.gnu.org/licenses/>.
 */
'use strict';

import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  detachEffectActor,
  isActorDestroyed,
  logEffect,
  readEffectSettings,
  startEffectTimeline,
  stopEffectTimeline,
} from './common.js';

const MAX_RESIZE_DELTA = 1000;
const END_RESIZE_TIMELINE_DURATION_MS = 1000;
const END_EFFECT_FRICTION_SCALE = 10;
const END_EFFECT_FRICTION_OFFSET = 10;
const SPRING_MULTIPLIER_SCALE = 0.2;
const CORNER_RESIZING_DIVIDER = 6;
const END_DELTA_BOOST = 1.5;
const pow2 = (x) => x * x;

/**
 * Resize Effect: Resize Effect for GNOME Shell. Renders a window resize effect for wobbly windows effect for GNOME Shell.
 *
 * @name ResizeEffect
 * @description Resize Effect for GNOME Shell. Renders a window resize effect for wobbly windows effect for GNOME Shell.
 * @module effects/resize
 */
export class ResizeEffect extends Clutter.DeformEffect {
  static {
    GObject.registerClass(
      { GTypeName: 'GnomeWobblyWindowsResizeEffect' },
      this
    );
  }

  /**
   * Constructor for the ResizeEffect class.
   *
   * @constructor
   * @description Constructor for the ResizeEffect class.
   * @param {object} [params={}] - Parameters for the effect.
   */
  _init(params = {}) {
    super._init();
    this._destroyed = false;
    this._actor = null;

    this.operationType = params?.op;

    this.CLUTTER_TIMELINE_END_RESIZE_EFFECT_DURATION =
      END_RESIZE_TIMELINE_DURATION_MS;

    this.moveEvent = null;
    this.newFrameEvent = null;
    this.completedEvent = null;
    this.overviewShowingEvent = null;

    this.xPickedUp = 0;
    this.yPickedUp = 0;
    this.xNew = 0;
    this.yNew = 0;
    this.xOld = 0;
    this.yOld = 0;
    this.xDelta = 0;
    this.yDelta = 0;
    this.xDeltaStop = 0;
    this.yDeltaStop = 0;
    this.timerId = null;

    const settings = readEffectSettings(params?.settingsData);

    this.END_EFFECT_MULTIPLIER =
      settings.friction * END_EFFECT_FRICTION_SCALE +
      END_EFFECT_FRICTION_OFFSET;
    this.X_MULTIPLIER = this.Y_MULTIPLIER =
      settings.springK * SPRING_MULTIPLIER_SCALE;
    this.CORNER_RESIZING_DIVIDER = CORNER_RESIZING_DIVIDER;

    this.X_TILES = settings.xTiles;
    this.Y_TILES = settings.yTiles;

    this._lastW = 0;
    this._lastH = 0;
    this._lastXDelta = 0;
    this._lastYDelta = 0;
    this._dxFactor = 0;
    this._dyFactor = 0;
    this._dxCornerFactor = 0;
    this._dyCornerFactor = 0;

    this.ENABLE_LOGGING = settings.enableLogging;

    this.set_n_tiles(this.X_TILES, this.Y_TILES);

    this.initialized = false;
  }

  /**
   * Log debug message when logging is enabled.
   *
   * @param {string} message
   */
  _log(message) {
    logEffect(this.ENABLE_LOGGING, message);
  }

  /**
   * Stop and disconnect any active end-effect timeline.
   */
  _stopTimer() {
    stopEffectTimeline(this);
  }

  /**
   * Set the actor for the effect.
   *
   * @param {Clutter.Actor | Meta.WindowActor | null} actor
   */
  vfunc_set_actor(actor) {
    super.vfunc_set_actor(actor);

    if (!actor) {
      if (this.initialized && !this._destroyed) {
        this.destroy();
      }
      return;
    }

    if (isActorDestroyed(actor)) {
      return;
    }

    if (!this.initialized) {
      this.initialized = true;
      this._actor = actor;

      const [rawMouseX = 0, rawMouseY = 0] = global.get_pointer() ?? [];
      const [rawXWin = 0, rawYWin = 0] = actor.get_position() ?? [];

      this.xNew = Number.isFinite(rawMouseX) ? rawMouseX : 0;
      this.yNew = Number.isFinite(rawMouseY) ? rawMouseY : 0;
      const xWin = Number.isFinite(rawXWin) ? rawXWin : 0;
      const yWin = Number.isFinite(rawYWin) ? rawYWin : 0;

      this.xOld = this.xNew;
      this.yOld = this.yNew;
      this.xPickedUp = this.xNew - xWin;
      this.yPickedUp = this.yNew - yWin;

      this.moveEvent = actor.connect('notify::allocation', () =>
        this.on_move_event(actor)
      );

      this.overviewShowingEvent = Main.overview?.connect('showing', () =>
        this.destroy()
      );

      this._log(
        `ResizeEffect started (op=${this.operationType}, tiles=${this.X_TILES}x${this.Y_TILES})`
      );
    }
  }

  /**
   * Report an unbounded paint volume while the deform effect is attached.
   *
   * Returning `false` instructs Mutter/Clutter not to clip redraw regions to
   * the actor's undeformed allocation box, preventing visual tearing/trails
   * when wobbly vertices extend outside the window frame.
   *
   * @param {Clutter.PaintVolume} _pv - Mutable paint volume queried by Clutter.
   * @returns {boolean} Always `false` to opt out of clipped paint-volume culling.
   */
  // eslint-disable-next-line no-unused-vars
  vfunc_modify_paint_volume(_pv) {
    return false;
  }

  /**
   * Destroy the effect.
   */
  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;

    if (this.overviewShowingEvent) {
      Main.overview?.disconnect(this.overviewShowingEvent);
      this.overviewShowingEvent = null;
    }

    this._stopTimer();
    detachEffectActor(this);

    this._log(`ResizeEffect destroyed (op=${this.operationType})`);
  }

  /**
   * End the effect and start the decay oscillation timeline.
   *
   * @param {Clutter.Actor | Meta.WindowActor | null} actor
   */
  on_end_event(actor) {
    if (this._destroyed) return;

    const targetActor = actor || this.get_actor() || this._actor;
    if (isActorDestroyed(targetActor)) {
      this.destroy();
      return;
    }

    if (this.moveEvent) {
      targetActor.disconnect(this.moveEvent);
      this.moveEvent = null;
    }

    const nextXStop = this.xDelta * END_DELTA_BOOST;
    const nextYStop = this.yDelta * END_DELTA_BOOST;
    this.xDeltaStop = Number.isFinite(nextXStop) ? nextXStop : 0;
    this.yDeltaStop = Number.isFinite(nextYStop) ? nextYStop : 0;

    startEffectTimeline(
      this,
      targetActor,
      this.CLUTTER_TIMELINE_END_RESIZE_EFFECT_DURATION,
      (t, m) => this.on_stop_effect_event(t, m)
    );

    this._log(`ResizeEffect end animation started (op=${this.operationType})`);
  }

  /**
   * Update the decay oscillation on each frame after resize ends.
   *
   * @param {Clutter.Timeline} timer
   * @param {number} msec
   */
  // eslint-disable-next-line no-unused-vars
  on_stop_effect_event(timer, _msec) {
    if (this._destroyed) return;

    const actor = this.get_actor();
    if (isActorDestroyed(actor)) {
      this.destroy();
      return;
    }

    const rawProgress = timer?.get_progress?.();
    const progress = Number.isFinite(rawProgress)
      ? Math.min(Math.max(rawProgress, 0), 1)
      : 1;

    // Cubic decay envelope: f(t) = (1 - t)^3, decaying from 1 at t=0 to 0 at t=1
    const decay = (1 - progress) ** 3;
    const oscillation = progress * this.END_EFFECT_MULTIPLIER;

    const nextX = this.xDeltaStop * decay * Math.sin(oscillation);
    const nextY = this.yDeltaStop * decay * Math.sin(oscillation);
    this.xDelta = Number.isFinite(nextX) ? Math.trunc(nextX) : 0;
    this.yDelta = Number.isFinite(nextY) ? Math.trunc(nextY) : 0;

    this.invalidate();
  }

  /**
   * Update deformation delta while the actor is being resized.
   *
   * @param {Clutter.Actor | Meta.WindowActor} actor
   */
  on_move_event(actor) {
    if (this._destroyed || isActorDestroyed(actor)) return;

    const [xPointer, yPointer] = global.get_pointer() ?? [];
    if (!Number.isFinite(xPointer) || !Number.isFinite(yPointer)) {
      return;
    }

    const nextX = this.xDelta + (this.xOld - xPointer) * this.X_MULTIPLIER;
    const nextY = this.yDelta + (this.yOld - yPointer) * this.Y_MULTIPLIER;
    this.xDelta = Number.isFinite(nextX)
      ? Math.min(Math.max(nextX, -MAX_RESIZE_DELTA), MAX_RESIZE_DELTA)
      : 0;
    this.yDelta = Number.isFinite(nextY)
      ? Math.min(Math.max(nextY, -MAX_RESIZE_DELTA), MAX_RESIZE_DELTA)
      : 0;

    this.xOld = xPointer;
    this.yOld = yPointer;
    this.invalidate();
  }

  /**
   * Deform the vertex. Creates a wobbly resize effect.
   *
   * @param {number} w
   * @param {number} h
   * @param {Clutter.Vertex} v
   */
  vfunc_deform_vertex(w, h, v) {
    if (
      !v ||
      !Number.isFinite(w) ||
      !Number.isFinite(h) ||
      w < 1 ||
      h < 1 ||
      !Number.isFinite(v.x) ||
      !Number.isFinite(v.y) ||
      !Number.isFinite(this.xDelta) ||
      !Number.isFinite(this.yDelta)
    ) {
      return;
    }

    if (
      this._lastW !== w ||
      this._lastH !== h ||
      this._lastXDelta !== this.xDelta ||
      this._lastYDelta !== this.yDelta
    ) {
      this._lastW = w;
      this._lastH = h;
      this._lastXDelta = this.xDelta;
      this._lastYDelta = this.yDelta;

      const denomHW = h * h * w;
      const denomWH = w * w * h;
      const invH2W = Number.isFinite(denomHW) && denomHW >= 1 ? 1 / denomHW : 0;
      const invW2H = Number.isFinite(denomWH) && denomWH >= 1 ? 1 / denomWH : 0;

      this._dxFactor = this.xDelta * invH2W;
      this._dyFactor = this.yDelta * invW2H;
      this._dxCornerFactor =
        (this.xDelta / this.CORNER_RESIZING_DIVIDER) * invH2W;
      this._dyCornerFactor =
        (this.yDelta / this.CORNER_RESIZING_DIVIDER) * invW2H;
    }

    const xPickedUp = Number.isFinite(this.xPickedUp)
      ? Math.min(Math.max(this.xPickedUp, 0), w)
      : 0;
    const yPickedUp = Number.isFinite(this.yPickedUp)
      ? Math.min(Math.max(this.yPickedUp, 0), h)
      : 0;

    const op = this.operationType;
    let nextX = v.x;
    let nextY = v.y;

    switch (op) {
      case Meta.GrabOp.RESIZING_W:
        nextX = v.x + (w - v.x) * pow2(v.y - yPickedUp) * this._dxFactor;
        break;

      case Meta.GrabOp.RESIZING_E:
        nextX = v.x + v.x * pow2(v.y - yPickedUp) * this._dxFactor;
        break;

      case Meta.GrabOp.RESIZING_S:
        nextY = v.y + v.y * pow2(v.x - xPickedUp) * this._dyFactor;
        break;

      case Meta.GrabOp.RESIZING_N:
        nextY = v.y + (h - v.y) * pow2(v.x - xPickedUp) * this._dyFactor;
        break;

      case Meta.GrabOp.RESIZING_NW:
        nextX = v.x + (w - v.x) * pow2(v.y) * this._dxCornerFactor;
        nextY = v.y + (h - v.y) * pow2(v.x) * this._dyCornerFactor;
        break;

      case Meta.GrabOp.RESIZING_NE:
        nextX = v.x + v.x * pow2(v.y) * this._dxCornerFactor;
        nextY = v.y + (h - v.y) * pow2(w - v.x) * this._dyCornerFactor;
        break;

      case Meta.GrabOp.RESIZING_SE:
        nextX = v.x + v.x * pow2(h - v.y) * this._dxCornerFactor;
        nextY = v.y + v.y * pow2(w - v.x) * this._dyCornerFactor;
        break;

      case Meta.GrabOp.RESIZING_SW:
        nextX = v.x + (w - v.x) * pow2(v.y - h) * this._dxCornerFactor;
        nextY = v.y + v.y * pow2(v.x) * this._dyCornerFactor;
        break;
    }

    if (Number.isFinite(nextX)) {
      v.x = nextX;
    }
    if (Number.isFinite(nextY)) {
      v.y = nextY;
    }
  }
}
