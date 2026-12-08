// Defensive CI/QA property-testing harness for pure settings & physics modules.
// Runs under both Node.js (`node tests/fuzz/property-fuzz.mjs`) and GJS (`gjs -m tests/fuzz/property-fuzz.mjs`).
'use strict';

import {
  DEFAULT_SETTINGS,
  SETTINGS_RANGES,
  sanitizeNumericSetting,
} from '../../src/settings/data.js';
import { WobblyModel } from '../../src/models/wobbly.js';

// Deterministic Mulberry32 PRNG for reproducible CI failures
function createRng(seed = 0x5eedc0de) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ADVERSARIAL_NUMS = [
  0,
  -0,
  1,
  -1,
  Number.MIN_VALUE,
  -Number.MIN_VALUE,
  1e-160,
  1e160,
  Number.MAX_SAFE_INTEGER,
  Number.MAX_VALUE,
  -Number.MAX_VALUE,
  Number.NaN,
  Infinity,
  -Infinity,
  null,
  undefined,
  '6.5',
  {},
];

const ADVERSARIAL_KEYS = [
  ...Object.keys(SETTINGS_RANGES),
  'MAXIMIZE_EFFECT',
  'UNKNOWN_KEY',
  '__proto__',
  'constructor',
  'toString',
  'valueOf',
];

function formatValue(val) {
  if (
    val === null ||
    val === undefined ||
    typeof val === 'number' ||
    typeof val === 'string' ||
    typeof val === 'boolean'
  ) {
    return String(val);
  }
  return JSON.stringify(val);
}

function assertAdversarialSetting(key, val) {
  const out = sanitizeNumericSetting(key, val);
  if (typeof out !== 'number' || !Number.isFinite(out)) {
    throw new TypeError(
      `Non-finite or non-number output ${String(out)} for (${key}, ${formatValue(val)})`
    );
  }
  if (!Object.hasOwn(SETTINGS_RANGES, key)) {
    if (typeof out === 'function') {
      throw new TypeError(`Prototype confusion for key=${key}: got function`);
    }
    return;
  }

  const { min, max, digits } = SETTINGS_RANGES[key];
  if (!Number.isFinite(val) && out !== DEFAULT_SETTINGS[key]) {
    throw new Error(
      `Expected default ${DEFAULT_SETTINGS[key]} for (${key}, ${formatValue(val)}), got ${out}`
    );
  }
  if (out < min || out > max) {
    throw new Error(`Out-of-range ${out} for ${key} [${min}, ${max}]`);
  }
  if (digits === 0 && !Number.isInteger(out)) {
    throw new Error(`Non-integer ${out} for 0-digit setting ${key}`);
  }
}

function fuzzSettingsInvariants(rng, iterations = 2000) {
  for (const key of ADVERSARIAL_KEYS) {
    for (const val of ADVERSARIAL_NUMS) {
      assertAdversarialSetting(key, val);
    }
  }

  const keys = Object.keys(SETTINGS_RANGES);
  for (let i = 0; i < iterations; i++) {
    const key = keys[Math.floor(rng() * keys.length)];
    const raw = (rng() - 0.5) * 1e6;
    const out = sanitizeNumericSetting(key, raw);
    const { min, max } = SETTINGS_RANGES[key];
    if (!Number.isFinite(out) || out < min || out > max) {
      throw new Error(`Random fuzz failure: ${key}(${raw}) -> ${out}`);
    }
  }
}

function applyRandomModelAction(model, rng, pickNum) {
  const action = Math.floor(rng() * 5);
  if (action === 0) model.grab(pickNum(), pickNum());
  else if (action === 1) model.move(pickNum(), pickNum());
  else if (action === 2) model.maximize();
  else if (action === 3) model.unmaximize();
  else model.step(pickNum());
}

function assertFiniteModelState(model, ep, op) {
  for (const obj of model.objects) {
    if (
      !Number.isFinite(obj.x) ||
      !Number.isFinite(obj.y) ||
      !Number.isFinite(obj.velocityX) ||
      !Number.isFinite(obj.velocityY) ||
      !Number.isFinite(obj.forceX) ||
      !Number.isFinite(obj.forceY)
    ) {
      throw new TypeError(
        `Episode ${ep} op ${op}: non-finite physics state ${JSON.stringify(obj)}`
      );
    }
  }
}

function fuzzWobblyModelInvariants(rng, episodes = 250) {
  const pickNum = () =>
    rng() < 0.25
      ? ADVERSARIAL_NUMS[Math.floor(rng() * ADVERSARIAL_NUMS.length)]
      : (rng() - 0.5) * 5000;

  for (let ep = 0; ep < episodes; ep++) {
    const model = new WobblyModel({
      friction: pickNum(),
      springK: pickNum(),
      mass: pickNum(),
      sizeX: pickNum(),
      sizeY: pickNum(),
    });

    for (let op = 0; op < 60; op++) {
      applyRandomModelAction(model, rng, pickNum);
      assertFiniteModelState(model, ep, op);
    }
    model.dispose();
  }
}

const rng = createRng(0x20261129);
fuzzSettingsInvariants(rng);
fuzzWobblyModelInvariants(rng);
console.log('[property-fuzz] All settings and WobblyModel invariants held.');
