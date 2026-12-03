'use strict';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { WobblyModel } from '../src/models/wobbly.js';

describe('WobblyModel Physics & Edge-Case Resilience', () => {
  it('initializes a 4x4 grid (16 objects) and 24 orthogonal springs', () => {
    const model = new WobblyModel({
      friction: 3.5,
      springK: 3.8,
      mass: 70,
      sizeX: 300,
      sizeY: 600,
    });

    assert.equal(model.objects.length, 16);
    assert.equal(model.springs.length, 24);
    assert.deepEqual(
      { x: model.objects[0].x, y: model.objects[0].y },
      { x: 0, y: 0 }
    );
    assert.deepEqual(
      { x: model.objects[15].x, y: model.objects[15].y },
      { x: 300, y: 600 }
    );
  });

  it('anchors nearest object on grab and resets previous immobile object on re-grab', () => {
    const model = new WobblyModel({
      friction: 3.5,
      springK: 3.8,
      mass: 70,
      sizeX: 300,
      sizeY: 300,
    });

    model.grab(10, 10);
    const firstGrabbed = model.immobileObject;
    assert.equal(firstGrabbed, model.objects[0]);
    assert.equal(firstGrabbed.immobile, true);

    model.grab(295, 295);
    const secondGrabbed = model.immobileObject;
    assert.equal(secondGrabbed, model.objects[15]);
    assert.equal(secondGrabbed.immobile, true);
    assert.equal(
      firstGrabbed.immobile,
      false,
      'Previous grabbed object must be unlocked'
    );
  });

  it('sets movement=true when move() translates the immobile anchor by non-zero delta', () => {
    const model = new WobblyModel({
      friction: 3.5,
      springK: 3.8,
      mass: 70,
      sizeX: 300,
      sizeY: 300,
    });

    model.grab(0, 0);
    assert.equal(model.movement, false);

    // Zero move should not flag movement
    model.move(0, 0);
    assert.equal(model.movement, false);

    // Non-zero move must flag movement=true so flick-and-release is not prematurely destroyed
    model.move(25, -15);
    assert.equal(model.movement, true);
    assert.equal(model.immobileObject.x, 25);
    assert.equal(model.immobileObject.y, -15);

    // Stepping should propagate forces and eventually settle back to movement=false
    for (let i = 0; i < 300 && model.movement; i++) {
      model.step(2);
    }
    assert.equal(
      model.movement,
      false,
      'Model must converge to rest under damping'
    );
  });

  it('simulates maximize() with 4 corner anchors and converges to rest', () => {
    const model = new WobblyModel({
      friction: 3.5,
      springK: 3.8,
      mass: 70,
      sizeX: 600,
      sizeY: 400,
    });

    model.maximize();
    assert.equal(model.movement, true);

    const immobileCount = model.objects.filter((o) => o.immobile).length;
    assert.equal(immobileCount, 4);

    for (let i = 0; i < 400 && model.movement; i++) {
      model.step(2);
    }
    assert.equal(model.movement, false);
  });

  it('simulates unmaximize() with center anchor and converges to rest', () => {
    const model = new WobblyModel({
      friction: 3.5,
      springK: 3.8,
      mass: 70,
      sizeX: 600,
      sizeY: 400,
    });

    model.unmaximize();
    assert.equal(model.movement, true);
    assert.ok(model.immobileObject);
    assert.equal(model.immobileObject.immobile, true);

    for (let i = 0; i < 400 && model.movement; i++) {
      model.step(2);
    }
    assert.equal(model.movement, false);
  });

  it('handles post-dispose method calls safely without throwing', () => {
    const model = new WobblyModel({
      friction: 3.5,
      springK: 3.8,
      mass: 70,
      sizeX: 300,
      sizeY: 300,
    });

    model.dispose();
    assert.equal(model.nearestObject(10, 10), null);
    assert.doesNotThrow(() => {
      model.grab(10, 10);
      model.move(5, 5);
      model.maximize();
      model.unmaximize();
      model.step(3);
    });
    assert.equal(model.movement, false);
  });

  it('fuzzes WobblyModel with extreme, NaN, Infinity, zero, and boundary mass>=100 inputs', () => {
    const configs = [
      undefined,
      {},
      { mass: 100, friction: 0, springK: 0, sizeX: -100, sizeY: -200 },
      { mass: 250, friction: -5, springK: -10, sizeX: 0, sizeY: 0 },
      {
        mass: NaN,
        friction: NaN,
        springK: Infinity,
        sizeX: NaN,
        sizeY: Infinity,
      },
      {
        mass: -999,
        friction: Infinity,
        springK: -Infinity,
        sizeX: 1,
        sizeY: 1,
      },
    ];

    for (const cfg of configs) {
      const model = new WobblyModel(cfg);
      assert.ok(Number.isFinite(model.mass) && model.mass > 0);
      assert.ok(Number.isFinite(model.invMass) && model.invMass > 0);
      assert.ok(Number.isFinite(model.friction) && model.friction > 0);
      assert.ok(Number.isFinite(model.springK) && model.springK > 0);

      model.grab(NaN, Infinity);
      model.move(NaN, -Infinity);
      model.move(50, 50);
      model.step(0);
      model.step(-10);
      model.step(NaN);
      model.step(1e6); // capped to prevent hang

      for (const obj of model.objects) {
        assert.ok(
          Number.isFinite(obj.x) && Number.isFinite(obj.y),
          `Non-finite object coordinates (${obj.x}, ${obj.y})`
        );
        assert.ok(
          Number.isFinite(obj.velocityX) && Number.isFinite(obj.velocityY),
          `Non-finite object velocity (${obj.velocityX}, ${obj.velocityY})`
        );
      }
    }
  });

  it('handles null config, zero-sized maximize/unmaximize, move before grab, and recovers from numerical divergence', () => {
    const nullModel = new WobblyModel(null);
    assert.equal(nullModel.width, 0);
    assert.equal(nullModel.height, 0);
    nullModel.move(10, 10);
    assert.equal(nullModel.movement, false);
    nullModel.maximize();
    assert.equal(nullModel.movement, false);
    nullModel.unmaximize();
    assert.equal(nullModel.movement, false);

    // Extreme unstable config that would otherwise overflow Euler integration to Infinity/NaN
    const unstable = new WobblyModel({
      mass: 99,
      springK: 100,
      friction: 0.001,
      sizeX: 800,
      sizeY: 600,
    });
    unstable.grab(0, 0);
    unstable.move(200, 200);
    for (let i = 0; i < 10; i++) {
      unstable.step(100);
    }

    for (const obj of unstable.objects) {
      assert.ok(
        Number.isFinite(obj.x) && Number.isFinite(obj.y),
        `Diverged object coordinates (${obj.x}, ${obj.y})`
      );
      assert.ok(
        Number.isFinite(obj.velocityX) && Number.isFinite(obj.velocityY),
        `Diverged object velocity (${obj.velocityX}, ${obj.velocityY})`
      );
    }
    assert.equal(unstable.resetOccurred, true);
  });

  it('bounds cumulative move() coordinates to prevent Infinity overflow (HIGH-03)', () => {
    const model = new WobblyModel({
      friction: 3.5,
      springK: 3.8,
      mass: 70,
      sizeX: 300,
      sizeY: 300,
    });
    model.grab(0, 0);

    assert.equal(model.move(5e7, -5e7), true);
    assert.equal(model.immobileObject.x, 5e7);
    assert.equal(model.immobileObject.y, -5e7);

    // Next move would exceed 1e8 bound and must be rejected
    assert.equal(model.move(6e7, 0), false);
    assert.equal(model.immobileObject.x, 5e7);

    // Overflowing finite deltas (1e308 + 1e308 = Infinity) must be rejected
    assert.equal(model.move(1e308, 1e308), false);
    assert.ok(Number.isFinite(model.immobileObject.x));
    assert.ok(Number.isFinite(model.immobileObject.y));
  });
});
