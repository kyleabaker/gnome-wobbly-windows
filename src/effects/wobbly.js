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
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { WobblyModel } from '../models/wobbly.js';
import {
  detachEffectActor,
  isActorDestroyed,
  logEffect,
  readEffectSettings,
  startEffectTimeline,
  stopEffectTimeline,
} from './common.js';

/** Minimum mesh subdivisions per axis for maximize deformations. */
const MAXIMIZED_MIN_TILES = 10;

/** Maximum spring integration substeps executed per compositor frame. */
const MAX_SUBSTEPS_PER_FRAME = 4;

/**
 * Return `value` when finite, otherwise `0`.
 *
 * @param {number} value
 * @returns {number}
 */
function toFiniteOrZero(value) {
  return Number.isFinite(value) ? value : 0;
}

/**
 * Return `value` when finite and at least one pixel wide/tall, otherwise `0`.
 *
 * @param {number} value
 * @returns {number}
 */
function toValidDimension(value) {
  return Number.isFinite(value) && value >= 1 ? value : 0;
}

/**
 * Wobbly effect: wobbly windows effect for GNOME Shell. Based on the
 * Compiz Wobbly Windows effect.
 *
 * @name WobblyEffect
 * @description Wobbly windows effect for GNOME Shell (similar to the Compiz Wobbly Windows effect).
 * @module effects/wobbly
 */
export class WobblyEffect extends Clutter.DeformEffect {
  static CLUTTER_TIMELINE_DURATION = 1000 * 1000;

  static {
    GObject.registerClass(
      { GTypeName: 'GnomeWobblyWindowsWobblyEffect' },
      this
    );
  }

  /**
   * Constructor for the WobblyEffect class.
   *
   * @constructor
   * @description Constructor for the WobblyEffect class.
   * @param {object} [params={}] - Parameters for the effect.
   */
  _init(params = {}) {
    super._init();
    this._destroyed = false;
    this._actor = null;
    this._dirty = true;

    this.operationType = params?.op;

    this.moveEvent = null;
    this.newFrameEvent = null;
    this.completedEvent = null;
    this.overviewShowingEvent = null;

    this.timerId = null;
    this.width = 0;
    this.height = 0;
    this.newX = 0;
    this.newY = 0;
    this.oldX = 0;
    this.oldY = 0;
    this.deltaX = 0;
    this.deltaY = 0;
    this.mouseX = 0;
    this.mouseY = 0;
    this.msecOld = null;

    this.wobblyModel = null;
    this.stride = 0;
    this.coeff = null;
    this.deformedX = null;
    this.deformedY = null;
    this.invWidth = 0;
    this.invHeight = 0;
    this.timeAccumulator = 0;

    const settings = readEffectSettings(params?.settingsData);
    this.FRICTION = settings.friction;
    this.SPRING_K = settings.springK;
    this.SPEEDUP_FACTOR = settings.speedupFactor;
    this.MASS = settings.mass;
    this.X_TILES =
      'maximized' === this.operationType
        ? Math.max(MAXIMIZED_MIN_TILES, settings.xTiles)
        : settings.xTiles;
    this.Y_TILES =
      'maximized' === this.operationType
        ? Math.max(MAXIMIZED_MIN_TILES, settings.yTiles)
        : settings.yTiles;
    this.ENABLE_LOGGING = settings.enableLogging;

    this.set_n_tiles(this.X_TILES, this.Y_TILES);

    this.initialized = false;
    this.ended = false;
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
   * Snapshot and sanitize initial actor size, position, and pointer state.
   *
   * @param {Clutter.Actor | Meta.WindowActor} actor
   */
  _initGeometry(actor) {
    const [rawW = 0, rawH = 0] = actor.get_size() ?? [];
    const [rawX = 0, rawY = 0] = actor.get_position() ?? [];
    const [rawMouseX = 0, rawMouseY = 0] = global.get_pointer() ?? [];

    this.width = toValidDimension(rawW);
    this.height = toValidDimension(rawH);
    this.newX = toFiniteOrZero(rawX);
    this.newY = toFiniteOrZero(rawY);
    this.oldX = this.newX;
    this.oldY = this.newY;
    this.mouseX = toFiniteOrZero(rawMouseX);
    this.mouseY = toFiniteOrZero(rawMouseY);
    this.invWidth = this.width >= 1 ? 1 / this.width : 0;
    this.invHeight = this.height >= 1 ? 1 / this.height : 0;
  }

  /**
   * Precompute static cubic Bernstein basis weights and rest vertex buffers.
   */
  _initMeshBuffers() {
    this.stride = this.X_TILES + 1;
    const numPoints = this.stride * (this.Y_TILES + 1);

    this.coeff = new Float32Array(numPoints * 16);
    this.deformedX = new Float32Array(numPoints);
    this.deformedY = new Float32Array(numPoints);

    let pIdx = 0;
    let cIdx = 0;

    for (let y = 0; y <= this.Y_TILES; y++) {
      const ty = y / this.Y_TILES;
      const invTy = 1 - ty;
      const ty1 = invTy ** 3;
      const ty2 = 3 * ty * invTy ** 2;
      const ty3 = 3 * ty ** 2 * invTy;
      const ty4 = ty ** 3;

      for (let x = 0; x <= this.X_TILES; x++) {
        const tx = x / this.X_TILES;
        const invTx = 1 - tx;
        const tx1 = invTx ** 3;
        const tx2 = 3 * tx * invTx ** 2;
        const tx3 = 3 * tx ** 2 * invTx;
        const tx4 = tx ** 3;

        this.coeff[cIdx] = tx1 * ty1;
        this.coeff[cIdx + 1] = tx2 * ty1;
        this.coeff[cIdx + 2] = tx3 * ty1;
        this.coeff[cIdx + 3] = tx4 * ty1;
        this.coeff[cIdx + 4] = tx1 * ty2;
        this.coeff[cIdx + 5] = tx2 * ty2;
        this.coeff[cIdx + 6] = tx3 * ty2;
        this.coeff[cIdx + 7] = tx4 * ty2;
        this.coeff[cIdx + 8] = tx1 * ty3;
        this.coeff[cIdx + 9] = tx2 * ty3;
        this.coeff[cIdx + 10] = tx3 * ty3;
        this.coeff[cIdx + 11] = tx4 * ty3;
        this.coeff[cIdx + 12] = tx1 * ty4;
        this.coeff[cIdx + 13] = tx2 * ty4;
        this.coeff[cIdx + 14] = tx3 * ty4;
        this.coeff[cIdx + 15] = tx4 * ty4;

        this.deformedX[pIdx] = tx * this.width;
        this.deformedY[pIdx] = ty * this.height;

        pIdx++;
        cIdx += 16;
      }
    }
  }

  /**
   * Configure initial physics anchor or impulse for the active operation type.
   *
   * @param {Clutter.Actor | Meta.WindowActor} actor
   */
  _initOperation(actor) {
    if (this.operationType === 'unmaximized') {
      this.wobblyModel.unmaximize();
      this.ended = true;
    } else if (this.operationType === 'maximized') {
      this.wobblyModel.maximize();
      this.ended = true;
    } else {
      this.wobblyModel.grab(this.mouseX - this.newX, this.mouseY - this.newY);
      this.moveEvent = actor.connect(
        'notify::allocation',
        this.on_move_event.bind(this)
      );
    }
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

    if (isActorDestroyed(actor) || this.initialized) {
      return;
    }

    this.initialized = true;
    this._actor = actor;

    this._initGeometry(actor);
    this._initMeshBuffers();

    this.wobblyModel = new WobblyModel({
      friction: this.FRICTION,
      springK: this.SPRING_K,
      mass: this.MASS,
      sizeX: this.width,
      sizeY: this.height,
    });

    this._initOperation(actor);

    this.overviewShowingEvent = Main.overview?.connect('showing', () =>
      this.destroy()
    );

    startEffectTimeline(
      this,
      actor,
      WobblyEffect.CLUTTER_TIMELINE_DURATION,
      (timer, msec) => this.on_new_frame_event(timer, msec)
    );

    this._log(
      `WobblyEffect started (op=${this.operationType}, size=${this.width}x${this.height}, tiles=${this.X_TILES}x${this.Y_TILES})`
    );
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

    stopEffectTimeline(this);

    this.wobblyModel?.dispose();
    this.wobblyModel = null;
    this.coeff = null;
    this.deformedX = null;
    this.deformedY = null;
    this.timeAccumulator = 0;

    detachEffectActor(this);

    this._log(`WobblyEffect destroyed (op=${this.operationType})`);
  }

  /**
   * End the effect.
   *
   * @param {Clutter.Actor | Meta.WindowActor | null} _actor
   */
  // eslint-disable-next-line no-unused-vars
  on_end_event(_actor) {
    this.ended = true;
    this._log(`WobblyEffect ended (op=${this.operationType})`);
  }

  /**
   * Move the effect.
   *
   * @param {Clutter.Actor | Meta.WindowActor} actor
   * @param {Clutter.ActorAllocation} _allocation
   * @param {number} _flags
   */
  // eslint-disable-next-line no-unused-vars
  on_move_event(actor, _allocation, _flags) {
    if (this._destroyed || isActorDestroyed(actor) || !this.wobblyModel) {
      return;
    }

    const [nx, ny] = actor.get_position() ?? [];
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
      return;
    }

    const deltaX = nx - this.newX;
    const deltaY = ny - this.newY;
    if (
      (deltaX === 0 && deltaY === 0) ||
      !Number.isFinite(deltaX) ||
      !Number.isFinite(deltaY) ||
      !Number.isFinite(this.deltaX - deltaX) ||
      !Number.isFinite(this.deltaY - deltaY)
    ) {
      return;
    }

    if (this.wobblyModel.move(deltaX, deltaY)) {
      this.oldX = this.newX;
      this.oldY = this.newY;
      this.newX = nx;
      this.newY = ny;
      this.deltaX -= deltaX;
      this.deltaY -= deltaY;
      this._dirty = true;
    }
  }

  /**
   * Compute the number of physics substeps to execute for the current frame.
   *
   * @param {number} msec
   * @returns {number}
   */
  _computeSubsteps(msec) {
    if (this.msecOld === null) {
      this.msecOld = msec;
      return 1;
    }

    const elapsed = Math.max(0, msec - this.msecOld);
    this.msecOld = msec;
    this.timeAccumulator += elapsed / this.SPEEDUP_FACTOR;
    const numSteps = Math.floor(this.timeAccumulator);
    if (numSteps > MAX_SUBSTEPS_PER_FRAME) {
      this.timeAccumulator = 0;
      return MAX_SUBSTEPS_PER_FRAME;
    }

    this.timeAccumulator -= numSteps;
    return numSteps;
  }

  /**
   * Recompute deformed mesh vertex coordinates from current model control points.
   */
  _updateDeformedMesh() {
    const obj = this.wobblyModel.objects;
    const coeff = this.coeff;
    const defX = this.deformedX;
    const defY = this.deformedY;
    const totalPoints = this.stride * (this.Y_TILES + 1);

    let cIdx = 0;
    for (let p = 0; p < totalPoints; p++) {
      let dx = 0;
      let dy = 0;
      for (let i = 0; i < 16; i++) {
        const c = coeff[cIdx + i];
        const o = obj[i];
        dx += c * o.x;
        dy += c * o.y;
      }
      defX[p] = dx;
      defY[p] = dy;
      cIdx += 16;
    }
  }

  /**
   * Update the effect on each timeline frame.
   *
   * @param {Clutter.Timeline} timer
   * @param {number} msec
   */
  on_new_frame_event(timer, msec) {
    if (this._destroyed || !this.wobblyModel) return;

    const actor = this.get_actor();
    if (isActorDestroyed(actor)) {
      this.destroy();
      return;
    }

    if (this.ended && !this.wobblyModel.movement) {
      this.destroy();
      return;
    }

    if (!Number.isFinite(msec) || msec < 0) {
      return;
    }

    const numSteps = this._computeSubsteps(msec);

    if (numSteps > 0 && this.wobblyModel.movement) {
      this.wobblyModel.step(numSteps);
      if (this.wobblyModel.resetOccurred) {
        this.deltaX = 0;
        this.deltaY = 0;
        this.wobblyModel.resetOccurred = false;
      }
      this._dirty = true;
    }

    if (!this._dirty) {
      return;
    }
    this._dirty = false;

    this._updateDeformedMesh();
    this.invalidate();
  }

  /**
   * Deform the vertex. Creates a wobbly effect.
   *
   * @param {number} w
   * @param {number} h
   * @param {Clutter.Vertex} v
   */
  vfunc_deform_vertex(w, h, v) {
    if (
      !this.deformedX ||
      !this.deformedY ||
      !v ||
      !Number.isFinite(this.invWidth) ||
      !Number.isFinite(this.invHeight) ||
      this.invWidth <= 0 ||
      this.invHeight <= 0 ||
      !Number.isFinite(w) ||
      !Number.isFinite(h) ||
      !Number.isFinite(v.tx) ||
      !Number.isFinite(v.ty) ||
      !Number.isFinite(this.deltaX) ||
      !Number.isFinite(this.deltaY)
    ) {
      return;
    }

    const ix = Math.min(
      Math.max(0, Math.trunc(v.tx * this.X_TILES + 0.5)),
      this.X_TILES
    );
    const iy = Math.min(
      Math.max(0, Math.trunc(v.ty * this.Y_TILES + 0.5)),
      this.Y_TILES
    );

    const idx = iy * this.stride + ix;
    const x = this.deformedX[idx];
    const y = this.deformedY[idx];

    const nextX = (x + this.deltaX) * (w * this.invWidth);
    const nextY = (y + this.deltaY) * (h * this.invHeight);
    if (Number.isFinite(nextX) && Number.isFinite(nextY)) {
      v.x = nextX;
      v.y = nextY;
    }
  }
}
