/*
 * Copyright © 2005 Novell, Inc.
 * Copyright © 2022 Mauro Pepe
 * Copyright © 2025 Kyle Baker
 *
 * Permission to use, copy, modify, distribute, and sell this software
 * and its documentation for any purpose is hereby granted without
 * fee, provided that the above copyright notice appear in all copies
 * and that both that copyright notice and this permission notice
 * appear in supporting documentation, and that the name of
 * Novell, Inc. not be used in advertising or publicity pertaining to
 * distribution of the software without specific, written prior permission.
 * Novell, Inc. makes no representations about the suitability of this
 * software for any purpose. It is provided "as is" without express or
 * implied warranty.
 *
 * NOVELL, INC. DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE,
 * INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS, IN
 * NO EVENT SHALL NOVELL, INC. BE LIABLE FOR ANY SPECIAL, INDIRECT OR
 * CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
 * OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
 * NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION
 * WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * Author: David Reveman <davidr@novell.com>
 *         Scott Moreau <oreaus@gmail.com>
 *         Mauro Pepe <https://github.com/hermes83/compiz-windows-effect>
 *         Kyle Baker <https://github.com/kyleabaker/gnome-wobbly-windows>
 *
 * Spring model implemented by Kristian Hogsberg.
 */
'use strict';

import { DEFAULT_SETTINGS } from '../settings/data.js';

const GRID_SIZE = 4;
const DEFAULT_INTENSITY = 0.8;
const MAX_WINDOW_SIZE = 1e6;
const MAX_PHYSICS_PARAM = 1000;
const SPRING_K_SCALE = 0.5;
const MAX_STEPS_PER_CALL = 100;
const VELOCITY_EPSILON = 0.05;
const FORCE_EPSILON = 0.5;
const DIVERGENCE_LIMIT = 1e9;
const MAX_ANCHOR_COORD = 1e8;

/**
 * Check whether an integrated grid object has become non-finite or diverged.
 *
 * @param {object} object
 * @returns {boolean}
 */
function isObjectDiverged(object) {
  return (
    !Number.isFinite(object.x) ||
    !Number.isFinite(object.y) ||
    !Number.isFinite(object.velocityX) ||
    !Number.isFinite(object.velocityY) ||
    Math.abs(object.x) > DIVERGENCE_LIMIT ||
    Math.abs(object.y) > DIVERGENCE_LIMIT
  );
}

/**
 * Check whether an integrated grid object still exceeds rest thresholds.
 *
 * @param {object} object
 * @returns {boolean}
 */
function isObjectMoving(object) {
  return (
    Math.abs(object.velocityX) > VELOCITY_EPSILON ||
    Math.abs(object.velocityY) > VELOCITY_EPSILON ||
    Math.abs(object.forceX) > FORCE_EPSILON ||
    Math.abs(object.forceY) > FORCE_EPSILON
  );
}

/**
 * Wobbly model: creates a grid of objects and springs between them to simulate a wobbly window.
 *
 * @name WobblyModel
 * @description Wobbly model that creates a grid of objects and springs between them to simulate a wobbly window.
 * @module models/wobbly
 */
export class WobblyModel {
  /**
   * Constructor for the WobblyModel class.
   *
   * @param {object} [config={}]
   */
  constructor(config = {}) {
    this.GRID_WIDTH = GRID_SIZE;
    this.GRID_HEIGHT = GRID_SIZE;
    this.INTENSITY = DEFAULT_INTENSITY;

    const totalPoints = this.GRID_WIDTH * this.GRID_HEIGHT;
    this.objects = Array.from({ length: totalPoints }, () =>
      this._createObject()
    );
    this.springs = [];
    this.movement = false;
    this.resetOccurred = false;
    this.immobileObject = null;

    this.width =
      Number.isFinite(config?.sizeX) && config.sizeX >= 0
        ? Math.min(config.sizeX, MAX_WINDOW_SIZE)
        : 0;
    this.height =
      Number.isFinite(config?.sizeY) && config.sizeY >= 0
        ? Math.min(config.sizeY, MAX_WINDOW_SIZE)
        : 0;
    this.friction =
      Number.isFinite(config?.friction) && config.friction > 0
        ? Math.min(config.friction, MAX_PHYSICS_PARAM)
        : DEFAULT_SETTINGS.FRICTION;
    const rawSpringK =
      Number.isFinite(config?.springK) && config.springK > 0
        ? Math.min(config.springK, MAX_PHYSICS_PARAM)
        : DEFAULT_SETTINGS.SPRING_K;
    this.springK = rawSpringK * SPRING_K_SCALE;

    const clampedMass = Number.isFinite(config?.mass)
      ? Math.min(Math.max(config.mass, 1), 99)
      : DEFAULT_SETTINGS.MASS;
    this.mass = 100 - clampedMass;
    this.invMass = 1 / this.mass;

    this._initializeObjectPositions();
    this.initSprings();
  }

  /**
   * Dispose the model.
   */
  dispose() {
    this.objects = null;
    this.springs = null;
    this.immobileObject = null;
    this.movement = false;
  }

  /**
   * Create a new object.
   *
   * @returns {object}
   */
  _createObject() {
    return {
      forceX: 0,
      forceY: 0,
      x: 0,
      y: 0,
      velocityX: 0,
      velocityY: 0,
      immobile: false,
    };
  }

  /**
   * Reset immobile state and accumulated forces on all grid objects.
   */
  _resetImmobile() {
    this.immobileObject = null;
    if (!this.objects) return;
    for (const object of this.objects) {
      object.immobile = false;
      object.forceX = 0;
      object.forceY = 0;
    }
  }

  /**
   * Initialize the object positions.
   */
  _initializeObjectPositions() {
    const gw = this.GRID_WIDTH - 1;
    const gh = this.GRID_HEIGHT - 1;
    let i = 0;

    for (let gridY = 0; gridY < this.GRID_HEIGHT; gridY++) {
      for (let gridX = 0; gridX < this.GRID_WIDTH; gridX++) {
        const object = this.objects[i++];
        object.x = (gridX * this.width) / gw;
        object.y = (gridY * this.height) / gh;
      }
    }
  }

  /**
   * Initialize the springs.
   */
  initSprings() {
    let i = 0;
    const hpad = this.width / (this.GRID_WIDTH - 1);
    const vpad = this.height / (this.GRID_HEIGHT - 1);

    // Horizontal and vertical springs, one per object
    for (let gridY = 0; gridY < this.GRID_HEIGHT; gridY++) {
      for (let gridX = 0; gridX < this.GRID_WIDTH; gridX++) {
        if (gridX > 0) {
          this.springs.push({
            a: this.objects[i - 1],
            b: this.objects[i],
            offsetX: hpad,
            offsetY: 0,
          });
        }
        if (gridY > 0) {
          this.springs.push({
            a: this.objects[i - this.GRID_WIDTH],
            b: this.objects[i],
            offsetX: 0,
            offsetY: vpad,
          });
        }
        i++;
      }
    }
  }

  /**
   * Find the nearest object to the given coordinates.
   *
   * @param {number} x
   * @param {number} y
   * @returns {object | null}
   */
  nearestObject(x, y) {
    if (!this.objects) return null;

    const targetX = Number.isFinite(x) ? x : 0;
    const targetY = Number.isFinite(y) ? y : 0;
    let minDistance = Infinity;
    let result = null;

    // Find the nearest object
    for (const object of this.objects) {
      const dx = Math.abs(object.x - targetX);
      const dy = Math.abs(object.y - targetY);
      const distance = dx + dy;

      if (distance < minDistance) {
        minDistance = distance;
        result = object;
      }
    }

    return result;
  }

  /**
   * Grab the nearest object to the given coordinates.
   *
   * @param {number} x
   * @param {number} y
   */
  grab(x, y) {
    if (!this.objects) return;
    this._resetImmobile();
    this.immobileObject = this.nearestObject(x, y);
    if (this.immobileObject) this.immobileObject.immobile = true;
  }

  /**
   * Apply an initial velocity impulse to neighbors connected to anchored
   * (immobile) grid objects and advance the simulation by one substep.
   */
  _applyImmobileImpulse() {
    for (const spring of this.springs) {
      if (spring.a.immobile) {
        spring.b.velocityX -= spring.offsetX * this.INTENSITY;
        spring.b.velocityY -= spring.offsetY * this.INTENSITY;
      } else if (spring.b.immobile) {
        spring.a.velocityX -= spring.offsetX * this.INTENSITY;
        spring.a.velocityY -= spring.offsetY * this.INTENSITY;
      }
    }

    this.step(1);
  }

  /**
   * Maximize the window.
   */
  maximize() {
    if (!this.objects || !this.springs) return;
    this._resetImmobile();

    const topLeft = this.nearestObject(0, 0);
    const topRight = this.nearestObject(this.width, 0);
    const bottomLeft = this.nearestObject(0, this.height);
    const bottomRight = this.nearestObject(this.width, this.height);

    for (const obj of [topLeft, topRight, bottomLeft, bottomRight]) {
      if (obj) obj.immobile = true;
    }

    this._applyImmobileImpulse();
  }

  /**
   * Unmaximize the window.
   */
  unmaximize() {
    if (!this.objects || !this.springs) return;
    this._resetImmobile();

    this.immobileObject = this.nearestObject(this.width / 2, this.height / 2);
    if (this.immobileObject) this.immobileObject.immobile = true;

    this._applyImmobileImpulse();
  }

  /**
   * Reset velocities, forces, and grid positions after numerical divergence.
   */
  _resetAfterDivergence() {
    for (const object of this.objects) {
      object.velocityX = 0;
      object.velocityY = 0;
      object.forceX = 0;
      object.forceY = 0;
    }
    this._initializeObjectPositions();
    this.movement = false;
    this.resetOccurred = true;
  }

  /**
   * Execute a single spring-mass integration substep.
   *
   * @returns {boolean | null} Whether motion remains, or `null` if diverged and reset.
   */
  _stepSubstep() {
    for (const spring of this.springs) {
      const fx = this.springK * (spring.b.x - spring.a.x - spring.offsetX);
      spring.a.forceX += fx;
      spring.b.forceX -= fx;

      const fy = this.springK * (spring.b.y - spring.a.y - spring.offsetY);
      spring.a.forceY += fy;
      spring.b.forceY -= fy;
    }

    let moved = false;
    let diverged = false;
    for (const object of this.objects) {
      if (!object.immobile) {
        object.forceX -= this.friction * object.velocityX;
        object.forceY -= this.friction * object.velocityY;

        object.velocityX += object.forceX * this.invMass;
        object.velocityY += object.forceY * this.invMass;

        object.x += object.velocityX;
        object.y += object.velocityY;

        if (isObjectDiverged(object)) {
          diverged = true;
        } else if (isObjectMoving(object)) {
          moved = true;
        }
      }

      object.forceX = 0;
      object.forceY = 0;
    }

    if (diverged) {
      this._resetAfterDivergence();
      return null;
    }

    return moved;
  }

  /**
   * Step the model.
   *
   * @param {number} [steps=1]
   */
  step(steps = 1) {
    if (!this.objects || !this.springs) {
      this.movement = false;
      return;
    }

    let movementStep = false;
    const count = Number.isFinite(steps)
      ? Math.min(Math.max(1, Math.floor(steps)), MAX_STEPS_PER_CALL)
      : 1;

    // Apply forces across substeps
    for (let j = 0; j < count; j++) {
      const moved = this._stepSubstep();
      if (moved === null) {
        return;
      }
      movementStep = moved;
    }

    this.movement = movementStep;
  }

  /**
   * Move the anchored immobile object by the given delta.
   *
   * @param {number} deltaX
   * @param {number} deltaY
   * @returns {boolean} True when the anchor position was updated.
   */
  move(deltaX, deltaY) {
    if (
      this.immobileObject &&
      Number.isFinite(deltaX) &&
      Number.isFinite(deltaY) &&
      (deltaX !== 0 || deltaY !== 0)
    ) {
      const nextX = this.immobileObject.x + deltaX;
      const nextY = this.immobileObject.y + deltaY;
      if (
        Math.abs(nextX) <= MAX_ANCHOR_COORD &&
        Math.abs(nextY) <= MAX_ANCHOR_COORD
      ) {
        this.immobileObject.x = nextX;
        this.immobileObject.y = nextY;
        this.movement = true;
        return true;
      }
    }
    return false;
  }
}
