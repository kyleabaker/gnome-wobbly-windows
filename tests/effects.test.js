'use strict';

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { WobblyEffect } from '../src/effects/wobbly.js';
import { ResizeEffect } from '../src/effects/resize.js';
import { isActorDestroyed } from '../src/effects/common.js';
import { createSettingsData } from '../src/settings/data.js';
import {
  MockActor,
  MockGioSettings,
  resetGlobalState,
} from './helpers/gjs-mocks.js';

describe('WobblyEffect & ResizeEffect', () => {
  beforeEach(() => {
    resetGlobalState();
  });

  describe('WobblyEffect', () => {
    it('registers unique extension-namespaced GTypeName values (HIGH-02)', () => {
      assert.equal(WobblyEffect.$gtypeName, 'GnomeWobblyWindowsWobblyEffect');
      assert.equal(ResizeEffect.$gtypeName, 'GnomeWobblyWindowsResizeEffect');
    });

    it('rounds fractional X_TILES/Y_TILES to integers and produces valid vertex coordinates (CRIT-01)', () => {
      const settings = new MockGioSettings({
        'x-tiles': 6.37,
        'y-tiles': 8.71,
      });
      const settingsData = createSettingsData(settings);
      const effect = new WobblyEffect({ settingsData, op: 'move' });

      assert.equal(effect.X_TILES, 6);
      assert.equal(effect.Y_TILES, 9);

      const actor = new MockActor({ width: 800, height: 600, x: 50, y: 50 });
      actor.add_effect_with_name('wobbly', effect);

      assert.equal(effect.stride, 7);

      // Verify Bernstein basis partition of unity at every grid point
      const totalPoints = effect.stride * (effect.Y_TILES + 1);
      for (let p = 0; p < totalPoints; p++) {
        let sum = 0;
        for (let i = 0; i < 16; i++) {
          sum += effect.coeff[p * 16 + i];
        }
        assert.ok(
          Math.abs(sum - 1.0) < 1e-5,
          `Bernstein basis sum ${sum} !== 1 at point ${p}`
        );
      }

      // Deform vertices across all tile coordinates and ensure no NaN values
      for (let iy = 0; iy <= effect.Y_TILES; iy++) {
        for (let ix = 0; ix <= effect.X_TILES; ix++) {
          const v = {
            tx: ix / effect.X_TILES,
            ty: iy / effect.Y_TILES,
            x: 0,
            y: 0,
          };
          effect.vfunc_deform_vertex(800, 600, v);
          assert.ok(
            Number.isFinite(v.x) && Number.isFinite(v.y),
            `Vertex (${ix}, ${iy}) produced non-finite coords (${v.x}, ${v.y})`
          );
          assert.ok(Math.abs(v.x - (ix / effect.X_TILES) * 800) < 1e-2);
          assert.ok(Math.abs(v.y - (iy / effect.Y_TILES) * 600) < 1e-2);
        }
      }

      effect.destroy();
    });

    it('handles msec=0 first frame and skips redundant Bezier updates when numSteps=0 and clean (MED-01, MED-03)', () => {
      const settingsData = createSettingsData(new MockGioSettings());
      const effect = new WobblyEffect({ settingsData, op: 'move' });
      const actor = new MockActor({ width: 500, height: 400, x: 100, y: 100 });
      actor.add_effect_with_name('wobbly', effect);

      // Move actor to introduce deformation
      actor.set_position(140, 130);
      actor.emit('notify::allocation', null, 0);

      // Frame 1 at msec=0
      effect.timerId.emit('new-frame', 0);
      assert.equal(effect.msecOld, 0);
      assert.equal(effect.invalidatedCount, 1);

      // Frame 2 at msec=4 (elapsed=4ms < SPEEDUP_FACTOR=12ms -> numSteps=0, not dirty)
      effect.timerId.emit('new-frame', 4);
      assert.equal(
        effect.invalidatedCount,
        1,
        'Should skip Bezier evaluation and invalidate when numSteps=0 and no move occurred'
      );

      // Frame 3 at msec=16 (accumulated 16/12 >= 1 -> numSteps=1 -> steps and invalidates)
      effect.timerId.emit('new-frame', 16);
      assert.equal(effect.invalidatedCount, 2);

      effect.destroy();
    });

    it('does not prematurely destroy on flick-and-release after settling (HIGH-02)', () => {
      const settingsData = createSettingsData(new MockGioSettings());
      const effect = new WobblyEffect({ settingsData, op: 'move' });
      const actor = new MockActor({ width: 500, height: 400, x: 100, y: 100 });
      actor.add_effect_with_name('wobbly', effect);

      // Simulate paused window where model.movement is false
      assert.equal(effect.wobblyModel.movement, false);

      // User flicks window and immediately releases before next frame
      actor.set_position(160, 140);
      actor.emit('notify::allocation', null, 0);
      effect.on_end_event(actor);

      assert.equal(effect.ended, true);
      assert.equal(effect.wobblyModel.movement, true);

      // Next frame must NOT destroy the effect prematurely
      effect.timerId.emit('new-frame', 16);
      assert.equal(effect._destroyed, false);

      effect.destroy();
    });

    it('cleans up timeline and signals when Main.overview is shown or actor removes effect', () => {
      const settingsData = createSettingsData(
        new MockGioSettings({ 'enable-logging': true })
      );
      const effect = new WobblyEffect({ settingsData, op: 'maximized' });
      const actor = new MockActor({ width: 1920, height: 1080, x: 0, y: 0 });
      actor.add_effect_with_name('wobbly', effect);

      assert.equal(effect.X_TILES, 10);
      assert.equal(effect.Y_TILES, 10);
      assert.equal(effect.timerId.running, true);

      Main.overview.emit('showing');
      assert.equal(effect._destroyed, true);
      assert.equal(actor.get_effect('wobbly'), null);

      // Also test external removal via actor.remove_effect_by_name
      const effect2 = new WobblyEffect({ settingsData, op: 'unmaximized' });
      actor.add_effect_with_name('wobbly', effect2);
      actor.remove_effect_by_name('wobbly');
      assert.equal(effect2._destroyed, true);
    });

    it('handles zero-sized actors, non-finite msec frames, and destroyed actors safely', () => {
      const settingsData = createSettingsData(new MockGioSettings());
      const zeroEffect = new WobblyEffect({ settingsData, op: 'move' });
      const zeroActor = new MockActor({ width: 0, height: 0, x: 10, y: 10 });
      zeroActor.add_effect_with_name('wobbly', zeroEffect);

      assert.equal(zeroEffect.vfunc_modify_paint_volume(null), false);

      // Zero-sized actor must not collapse vertices to (0, 0)
      const vertex = { tx: 0.5, ty: 0.5, x: 123, y: 456 };
      zeroEffect.vfunc_deform_vertex(100, 100, vertex);
      assert.equal(vertex.x, 123);
      assert.equal(vertex.y, 456);

      // Non-finite msec must not poison timeAccumulator or msecOld
      zeroEffect.timerId.emit('new-frame', 0);
      zeroEffect.timerId.emit('new-frame', NaN);
      zeroEffect.timerId.emit('new-frame', -5);
      assert.equal(zeroEffect.msecOld, 0);
      assert.ok(Number.isFinite(zeroEffect.timeAccumulator));

      // Destroyed actor on frame destroys effect cleanly
      zeroActor.destroy();
      zeroEffect.timerId.emit('new-frame', 16);
      assert.equal(zeroEffect._destroyed, true);
      assert.equal(zeroEffect.moveEvent, null);
    });

    it('guards sub-pixel dimensions, non-finite vertices, divergence delta reset, and stationary frame churn (HIGH-03, MED-06)', () => {
      const settingsData = createSettingsData(new MockGioSettings());

      // Sub-pixel actor width/height (< 1) must not overflow invWidth/invHeight to Infinity -> NaN
      const tinyEffect = new WobblyEffect({ settingsData, op: 'move' });
      const tinyActor = new MockActor({ width: 1e-315, height: 1e-315 });
      tinyActor.add_effect_with_name('wobbly', tinyEffect);
      assert.equal(tinyEffect.invWidth, 0);
      assert.equal(tinyEffect.invHeight, 0);
      const tinyV = { tx: 0.5, ty: 0.5, x: 10, y: 20 };
      tinyEffect.vfunc_deform_vertex(100, 100, tinyV);
      assert.equal(tinyV.x, 10);
      assert.equal(tinyV.y, 20);
      tinyEffect.destroy();

      // Stationary grabbed window skips redundant step()/invalidate() after initial frame (MED-06)
      const effect = new WobblyEffect({ settingsData, op: 'move' });
      const actor = new MockActor({ width: 600, height: 400, x: 50, y: 50 });
      actor.add_effect_with_name('wobbly', effect);

      effect.timerId.emit('new-frame', 0);
      assert.equal(effect.invalidatedCount, 1);
      effect.timerId.emit('new-frame', 20);
      effect.timerId.emit('new-frame', 40);
      effect.timerId.emit('new-frame', 60);
      assert.equal(
        effect.invalidatedCount,
        1,
        'Stationary grabbed window must not step or invalidate repeatedly'
      );

      // Extreme move jump exceeding model bounds is rejected cleanly without desyncing deltaX/Y
      actor.set_position(1e308, -1e308);
      actor.emit('notify::allocation', null, 0);
      assert.equal(effect.deltaX, 0);
      assert.equal(effect.deltaY, 0);

      // Non-finite v.tx/v.ty or deltaX/deltaY must not poison vertex coordinates
      const badV = { tx: NaN, ty: Infinity, x: 42, y: 84 };
      effect.vfunc_deform_vertex(600, 400, badV);
      assert.equal(badV.x, 42);
      assert.equal(badV.y, 84);

      // Divergence reset in WobblyModel clears effect.deltaX and effect.deltaY
      actor.set_position(150, 150);
      actor.emit('notify::allocation', null, 0);
      assert.notEqual(effect.deltaX, 0);
      effect.wobblyModel.objects[1].velocityX = 1e20;
      effect.timerId.emit('new-frame', 80);
      assert.equal(effect.deltaX, 0);
      assert.equal(effect.deltaY, 0);
      assert.equal(effect.wobblyModel.resetOccurred, false);

      effect.destroy();
    });

    it('accepts null constructor params, avoids retaining settingsData, and preserves >10 tiles on maximize (LOW-01, MED-03)', () => {
      assert.doesNotThrow(() => new WobblyEffect(null));
      assert.doesNotThrow(() => new ResizeEffect(null));

      const highTileSettings = createSettingsData(
        new MockGioSettings({ 'x-tiles': 16, 'y-tiles': 18 })
      );
      const maxEffect = new WobblyEffect({
        settingsData: highTileSettings,
        op: 'maximized',
      });
      assert.equal(maxEffect.X_TILES, 16);
      assert.equal(maxEffect.Y_TILES, 18);
      assert.equal('settingsData' in maxEffect, false);

      const resizeEffect = new ResizeEffect({
        settingsData: highTileSettings,
        op: Meta.GrabOp.RESIZING_E,
      });
      assert.equal('settingsData' in resizeEffect, false);
    });

    it('handles plain Clutter.Actor objects without is_destroyed() safely (MED-04)', () => {
      assert.equal(isActorDestroyed(null), true);
      assert.equal(isActorDestroyed({}), false);
      assert.equal(isActorDestroyed({ is_destroyed: () => true }), true);
      assert.equal(isActorDestroyed({ is_destroyed: () => false }), false);

      const settingsData = createSettingsData(new MockGioSettings());
      const actor = new MockActor({ width: 500, height: 400, x: 10, y: 20 });
      actor.is_destroyed = undefined;

      const effect = new WobblyEffect({ settingsData, op: 'move' });
      assert.doesNotThrow(() => {
        actor.add_effect_with_name('wobbly', effect);
        actor.set_position(30, 40);
        actor.emit('notify::allocation', null, 0);
        effect.timerId.emit('new-frame', 16);
        effect.destroy();
      });
      assert.equal(effect._destroyed, true);
    });
  });

  describe('ResizeEffect', () => {
    it('initializes safely without settingsData and deforms vertices for all 8 resize directions (HIGH-04)', () => {
      const ops = [
        Meta.GrabOp.RESIZING_W,
        Meta.GrabOp.RESIZING_E,
        Meta.GrabOp.RESIZING_S,
        Meta.GrabOp.RESIZING_N,
        Meta.GrabOp.RESIZING_NW,
        Meta.GrabOp.RESIZING_NE,
        Meta.GrabOp.RESIZING_SE,
        Meta.GrabOp.RESIZING_SW,
      ];

      for (const op of ops) {
        const effect = new ResizeEffect({ op });
        const actor = new MockActor({
          width: 600,
          height: 400,
          x: 100,
          y: 100,
        });
        actor.add_effect_with_name('resize', effect);

        global.set_pointer(200, 220);
        actor.emit('notify::allocation');

        const v = { tx: 0.5, ty: 0.5, x: 300, y: 200 };
        effect.vfunc_deform_vertex(600, 400, v);
        assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y));

        effect.destroy();
      }
    });

    it('decays oscillation amplitude from t=0 down to 0 at t=1 and disconnects moveEvent on end (CRIT-02, HIGH-05)', () => {
      const settingsData = createSettingsData(new MockGioSettings());
      const effect = new ResizeEffect({
        settingsData,
        op: Meta.GrabOp.RESIZING_E,
      });
      const actor = new MockActor({ width: 600, height: 400, x: 100, y: 100 });
      actor.add_effect_with_name('resize', effect);

      // Move pointer during resize
      global.set_pointer(50, 50);
      actor.emit('notify::allocation');
      assert.ok(effect.xDelta !== 0);

      // End resize grab
      effect.on_end_event(actor);
      assert.equal(
        effect.moveEvent,
        null,
        'moveEvent must be disconnected on end'
      );

      // Calling on_end_event a second time should stop previous timeline cleanly
      const firstTimer = effect.timerId;
      effect.on_end_event(actor);
      assert.equal(firstTimer.running, false);

      // Near start of decay (progress = 0.05) vs near end (progress = 0.95) vs completion (progress = 1.0)
      effect.xDeltaStop = 200;
      effect.yDeltaStop = 200;

      // Choose two points where sin(oscillation) = 1 (peaks)
      const peak1 = Math.PI / 2 / effect.END_EFFECT_MULTIPLIER;
      const peak2 = (5 * Math.PI) / 2 / effect.END_EFFECT_MULTIPLIER;

      effect.timerId.setProgress(peak1);
      effect.timerId.emit('new-frame', 50);
      const ampEarly = Math.abs(effect.xDelta);

      effect.timerId.setProgress(peak2);
      effect.timerId.emit('new-frame', 350);
      const ampLater = Math.abs(effect.xDelta);

      assert.ok(
        ampEarly > ampLater,
        `Expected early peak amplitude (${ampEarly}) > later peak amplitude (${ampLater})`
      );

      // At progress = 1.0, amplitude must decay completely to 0
      effect.timerId.setProgress(1.0);
      effect.timerId.emit('new-frame', 1000);
      assert.equal(effect.xDelta, 0);
      assert.equal(effect.yDelta, 0);

      effect.timerId.emit('completed');
      assert.equal(effect._destroyed, true);
    });

    it('guards ResizeEffect against non-finite pointer/dimensions/progress and cleans up on overview', () => {
      const settingsData = createSettingsData(new MockGioSettings());
      const effect = new ResizeEffect({
        settingsData,
        op: Meta.GrabOp.RESIZING_SE,
      });
      const actor = new MockActor({ width: 500, height: 400, x: 50, y: 50 });
      actor.add_effect_with_name('resize', effect);

      assert.equal(effect.vfunc_modify_paint_volume(null), false);

      global.set_pointer(NaN, Infinity);
      actor.emit('notify::allocation');
      assert.equal(effect.xDelta, 0);
      assert.equal(effect.yDelta, 0);

      const v = { tx: 0.5, ty: 0.5, x: 250, y: 200 };
      effect.vfunc_deform_vertex(NaN, 400, v);
      assert.equal(v.x, 250);
      assert.equal(v.y, 200);

      effect.on_end_event(actor);
      effect.timerId.setProgress(NaN);
      effect.timerId.emit('new-frame', 50);
      assert.ok(Number.isFinite(effect.xDelta));
      assert.ok(Number.isFinite(effect.yDelta));

      Main.overview.emit('showing');
      assert.equal(effect._destroyed, true);
      assert.equal(effect.moveEvent, null);
    });

    it('prevents sub-pixel 0*Infinity=NaN overflow, clamps resize deltas and pickup anchors, and supports actors without is_destroyed (HIGH-03, MED-04)', () => {
      const settingsData = createSettingsData(new MockGioSettings());
      const effect = new ResizeEffect({
        settingsData,
        op: Meta.GrabOp.RESIZING_E,
      });
      const actor = new MockActor({ width: 500, height: 400, x: 50, y: 50 });
      actor.is_destroyed = undefined;
      actor.add_effect_with_name('resize', effect);

      // Sub-pixel dimensions (h*h*w underflows to 0) with xDelta=0 must never write NaN
      const subPixelVertex = { tx: 0.5, ty: 0.5, x: 1e-120, y: 1e-120 };
      effect.vfunc_deform_vertex(1e-120, 1e-120, subPixelVertex);
      assert.ok(
        Number.isFinite(subPixelVertex.x) && Number.isFinite(subPixelVertex.y)
      );

      // Extreme pointer delta must be clamped to [-1000, 1000] and invalidate the effect
      const beforeInvalidate = effect.invalidatedCount;
      global.set_pointer(-1e6, 1e6);
      actor.emit('notify::allocation');
      assert.equal(effect.xDelta, 1000);
      assert.equal(effect.yDelta, -1000);
      assert.equal(effect.invalidatedCount, beforeInvalidate + 1);

      // Pickup anchor outside shrunken window bounds stays clamped and finite
      effect.xPickedUp = 50000;
      effect.yPickedUp = -50000;
      const clampedV = { tx: 0.5, ty: 0.5, x: 50, y: 50 };
      effect.vfunc_deform_vertex(100, 100, clampedV);
      assert.ok(Number.isFinite(clampedV.x) && Number.isFinite(clampedV.y));
      assert.ok(Math.abs(clampedV.x - 50) <= 1000);

      // Non-finite xDeltaStop in decay loop must not produce NaN xDelta
      effect.on_end_event(actor);
      effect.xDeltaStop = Infinity;
      effect.timerId.setProgress(1.0);
      effect.timerId.emit('new-frame', 1000);
      assert.equal(effect.xDelta, 0);

      effect.destroy();
      assert.equal(effect._destroyed, true);
    });
  });
});
