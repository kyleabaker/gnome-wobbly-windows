'use strict';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import Meta from 'gi://Meta';
import { getMaximizedFlags } from '../src/helpers/getMaximized.js';

describe('getMaximizedFlags Helper', () => {
  it('returns 0 for null or undefined window', () => {
    assert.equal(getMaximizedFlags(null), 0);
    assert.equal(getMaximizedFlags(undefined), 0);
  });

  it('returns 0 when window is not maximized in either direction', () => {
    assert.equal(
      getMaximizedFlags({
        maximized_horizontally: false,
        maximized_vertically: false,
      }),
      0
    );
  });

  it('returns HORIZONTAL flag when only horizontally maximized', () => {
    assert.equal(
      getMaximizedFlags({
        maximized_horizontally: true,
        maximized_vertically: false,
      }),
      Meta.MaximizeFlags.HORIZONTAL
    );
  });

  it('returns VERTICAL flag when only vertically maximized', () => {
    assert.equal(
      getMaximizedFlags({
        maximized_horizontally: false,
        maximized_vertically: true,
      }),
      Meta.MaximizeFlags.VERTICAL
    );
  });

  it('returns BOTH flag when maximized horizontally and vertically', () => {
    assert.equal(
      getMaximizedFlags({
        maximized_horizontally: true,
        maximized_vertically: true,
      }),
      Meta.MaximizeFlags.BOTH
    );
  });
});
