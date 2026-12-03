/*
 * GNOME Wobbly Windows for GNOME Shell
 *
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

import { DEFAULT_SETTINGS, sanitizeNumericSetting } from '../settings/data.js';

/**
 * Check whether an actor is missing or has been destroyed.
 * Uses optional chaining because `is_destroyed()` exists on `Meta.WindowActor`
 * but not on plain `Clutter.Actor` instances.
 *
 * @param {object | null | undefined} actor
 * @returns {boolean}
 */
export function isActorDestroyed(actor) {
  return !actor || Boolean(actor.is_destroyed?.());
}

/**
 * Log a formatted debug message when logging is enabled on the effect.
 *
 * @param {boolean} enabled
 * @param {string} message
 */
export function logEffect(enabled, message) {
  if (enabled) {
    console.log(`[gnome-wobbly-windows] ${message}`);
  }
}

/**
 * Read and sanitize common settings for an effect instance.
 *
 * @param {object | null | undefined} settingsData
 * @returns {{
 *   friction: number,
 *   springK: number,
 *   speedupFactor: number,
 *   mass: number,
 *   xTiles: number,
 *   yTiles: number,
 *   enableLogging: boolean,
 * }}
 */
export function readEffectSettings(settingsData) {
  return {
    friction: sanitizeNumericSetting(
      'FRICTION',
      settingsData?.FRICTION?.get?.()
    ),
    springK: sanitizeNumericSetting(
      'SPRING_K',
      settingsData?.SPRING_K?.get?.()
    ),
    speedupFactor: sanitizeNumericSetting(
      'SPEEDUP_FACTOR',
      settingsData?.SPEEDUP_FACTOR?.get?.()
    ),
    mass: sanitizeNumericSetting('MASS', settingsData?.MASS?.get?.()),
    xTiles: sanitizeNumericSetting('X_TILES', settingsData?.X_TILES?.get?.()),
    yTiles: sanitizeNumericSetting('Y_TILES', settingsData?.Y_TILES?.get?.()),
    enableLogging: Boolean(
      settingsData?.ENABLE_LOGGING?.get?.() ?? DEFAULT_SETTINGS.ENABLE_LOGGING
    ),
  };
}

/**
 * Start a Clutter.Timeline on an effect, stopping any previous timeline first
 * and connecting `new-frame` and `completed` handlers.
 *
 * @param {object} effect
 * @param {Clutter.Actor | Meta.WindowActor} actor
 * @param {number} duration - Timeline duration in milliseconds.
 * @param {(timer: Clutter.Timeline, msec: number) => void} onFrame
 */
export function startEffectTimeline(effect, actor, duration, onFrame) {
  stopEffectTimeline(effect);

  effect.timerId = new Clutter.Timeline({
    actor,
    duration,
  });
  effect.newFrameEvent = effect.timerId.connect('new-frame', onFrame);
  effect.completedEvent = effect.timerId.connect('completed', () =>
    effect.destroy()
  );
  effect.timerId.start();
}

/**
 * Stop an active Clutter.Timeline on an effect and disconnect its handlers.
 *
 * @param {object} effect
 */
export function stopEffectTimeline(effect) {
  if (!effect.timerId) {
    return;
  }

  effect.timerId.stop();
  if (effect.completedEvent) {
    effect.timerId.disconnect(effect.completedEvent);
    effect.completedEvent = null;
  }
  if (effect.newFrameEvent) {
    effect.timerId.disconnect(effect.newFrameEvent);
    effect.newFrameEvent = null;
  }
  effect.timerId = null;
}

/**
 * Disconnect move signals and remove the effect from its attached actor.
 *
 * @param {object} effect
 */
export function detachEffectActor(effect) {
  const currentActor = effect.get_actor();
  const actor = currentActor || effect._actor;
  effect._actor = null;

  if (!isActorDestroyed(actor)) {
    if (effect.moveEvent) {
      actor.disconnect(effect.moveEvent);
    }
    if (currentActor === actor) {
      actor.remove_effect(effect);
    }
  }
  effect.moveEvent = null;
}
