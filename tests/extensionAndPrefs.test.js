'use strict';

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import Meta from 'gi://Meta';
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import GnomeWobblyWindowsExtension from '../extension.js';
import Prefs, { PREFS_CONTROL_SPECS } from '../prefs.js';
import { DEFAULT_SETTINGS } from '../src/settings/data.js';
import {
  MockActor,
  MockGioSettings,
  resetGlobalState,
} from './helpers/gjs-mocks.js';

function createWindowWithActor({
  width = 800,
  height = 600,
  x = 100,
  y = 100,
  maxH = false,
  maxV = false,
  monitor = 0,
} = {}) {
  let frameRect = { x, y, width, height };
  const metaWindow = {
    maximized_horizontally: maxH,
    maximized_vertically: maxV,
    get_frame_rect: () => frameRect,
    setFrameRect: (rect) => {
      frameRect = rect;
    },
    get_monitor: () => monitor,
  };
  const actor = new MockActor({ width, height, x, y, metaWindow });
  metaWindow.get_compositor_private = () => actor;
  return { metaWindow, actor };
}

describe('GnomeWobblyWindowsExtension & Prefs Integration', () => {
  beforeEach(() => {
    resetGlobalState();
  });

  describe('GnomeWobblyWindowsExtension', () => {
    it('attaches and ends WobblyEffect on window move grab operations', () => {
      const ext = new GnomeWobblyWindowsExtension();
      ext.enable();

      const { metaWindow, actor } = createWindowWithActor();
      global.set_window_actors([actor]);

      global.display.emit('grab-op-begin', metaWindow, Meta.GrabOp.MOVING);
      const effect = actor.get_effect('gnome-wobbly-windows');
      assert.ok(effect);
      assert.equal(effect.operationType, 'move');

      global.display.emit('grab-op-end', metaWindow, Meta.GrabOp.MOVING);
      assert.equal(effect.ended, true);

      ext.disable();
      assert.equal(actor.get_effect('gnome-wobbly-windows'), null);
    });

    it('attaches ResizeEffect only when RESIZE_EFFECT is enabled', () => {
      const settings = new MockGioSettings({ 'resize-effect': false });
      const ext = new GnomeWobblyWindowsExtension(settings);
      ext.enable();

      const { metaWindow, actor } = createWindowWithActor();

      global.display.emit('grab-op-begin', metaWindow, Meta.GrabOp.RESIZING_SE);
      assert.equal(actor.get_effect('gnome-wobbly-windows'), null);

      settings.set_boolean('resize-effect', true);
      global.display.emit('grab-op-begin', metaWindow, Meta.GrabOp.RESIZING_SE);
      const effect = actor.get_effect('gnome-wobbly-windows');
      assert.ok(effect);
      assert.equal(effect.operationType, Meta.GrabOp.RESIZING_SE);

      ext.disable();
    });

    it('respects MAXIMIZE_EFFECT for both maximize and unmaximize and handles invalid monitor index (HIGH-04, MED-04)', () => {
      const settings = new MockGioSettings({ 'maximize-effect': true });
      const ext = new GnomeWobblyWindowsExtension(settings);
      ext.enable();

      const { actor } = createWindowWithActor({
        maxH: true,
        maxV: true,
      });

      // Unmaximize via size-change should attach WobblyEffect and not pollute actor with sourceRect expando
      global.window_manager.emit(
        'size-change',
        actor,
        Meta.SizeChange.UNMAXIMIZE,
        null,
        null
      );
      assert.equal('sourceRect' in actor, false);
      const unmaxEffect = actor.get_effect('gnome-wobbly-windows');
      assert.ok(unmaxEffect);
      assert.equal(unmaxEffect.operationType, 'unmaximized');

      // When MAXIMIZE_EFFECT is false, UNMAXIMIZE should not attach an effect
      ext.destroyActorEffect(actor);
      settings.set_boolean('maximize-effect', false);
      global.window_manager.emit(
        'size-change',
        actor,
        Meta.SizeChange.UNMAXIMIZE,
        null,
        null
      );
      assert.equal(actor.get_effect('gnome-wobbly-windows'), null);

      // Vertical maximize with invalid monitor index (-1) must not throw TypeError
      settings.set_boolean('maximize-effect', true);
      const { actor: vActor, metaWindow: vWin } = createWindowWithActor({
        maxH: false,
        maxV: true,
        monitor: -1,
      });
      global.window_manager.emit(
        'size-change',
        vActor,
        Meta.SizeChange.MAXIMIZE,
        null,
        null
      );
      vWin.setFrameRect({ x: 0, y: 0, width: 800, height: 1080 });
      assert.doesNotThrow(() => {
        global.window_manager.emit('size-changed', vActor);
      });

      // Vertical maximize on valid monitor 0 attaches 'maximized' WobblyEffect
      const { actor: vActor2, metaWindow: vWin2 } = createWindowWithActor({
        maxH: false,
        maxV: true,
        monitor: 0,
      });
      global.window_manager.emit(
        'size-change',
        vActor2,
        Meta.SizeChange.MAXIMIZE,
        null,
        null
      );
      vWin2.setFrameRect({ x: 100, y: 0, width: 800, height: 1080 });
      global.window_manager.emit('size-changed', vActor2);
      const maxEffect = vActor2.get_effect('gnome-wobbly-windows');
      assert.ok(maxEffect);
      assert.equal(maxEffect.operationType, 'maximized');

      ext.disable();
    });

    it('reconciles pre-existing fractional or out-of-range settings during enable()', () => {
      const settings = new MockGioSettings({
        'x-tiles': 6.37,
        'y-tiles': 8.71,
        mass: 150.0,
      });
      const ext = new GnomeWobblyWindowsExtension(settings);
      ext.enable();

      assert.equal(settings.get_double('x-tiles'), 6);
      assert.equal(settings.get_double('y-tiles'), 9);
      assert.equal(settings.get_double('mass'), 80);

      ext.disable();
    });

    it('tracks size-change sourceRect per actor without cross-window clobbering and handles null/destroyed inputs', () => {
      const settings = new MockGioSettings({ 'maximize-effect': true });
      const ext = new GnomeWobblyWindowsExtension(settings);
      ext.enable();

      const winA = createWindowWithActor({ maxH: true, maxV: true });
      const winB = createWindowWithActor({ maxH: true, maxV: true });

      // Interleaved size-change for A then B before either emits size-changed
      global.window_manager.emit(
        'size-change',
        winA.actor,
        Meta.SizeChange.MAXIMIZE,
        null,
        null
      );
      global.window_manager.emit(
        'size-change',
        winB.actor,
        Meta.SizeChange.MAXIMIZE,
        null,
        null
      );

      // Both A and B transition to maximized frame rects and receive 'maximized' effects
      winA.metaWindow.setFrameRect({ x: 0, y: 0, width: 1920, height: 1080 });
      winB.metaWindow.setFrameRect({ x: 0, y: 0, width: 1920, height: 1080 });
      global.window_manager.emit('size-changed', winA.actor);
      global.window_manager.emit('size-changed', winB.actor);
      assert.equal(
        winA.actor.get_effect('gnome-wobbly-windows')?.operationType,
        'maximized'
      );
      assert.equal(
        winB.actor.get_effect('gnome-wobbly-windows')?.operationType,
        'maximized'
      );

      // Destroy signal cleans up effect cleanly
      global.window_manager.emit('destroy', winA.actor);
      assert.equal(winA.actor.get_effect('gnome-wobbly-windows'), null);

      // Null window, null actor, and destroyed actor are handled without throwing
      assert.doesNotThrow(() => {
        global.display.emit('grab-op-begin', null, Meta.GrabOp.MOVING);
        global.display.emit('grab-op-end', null, Meta.GrabOp.MOVING);
        global.display.emit(
          'grab-op-begin',
          { get_compositor_private: () => null },
          Meta.GrabOp.MOVING_UNCONSTRAINED
        );
        winB.actor.destroy();
        global.display.emit(
          'grab-op-begin',
          winB.metaWindow,
          Meta.GrabOp.MOVING_UNCONSTRAINED
        );
        global.window_manager.emit('size-changed', null);
      });

      ext.disable();
    });

    it('does not resurrect ended move effects on post-grab size-changed and handles null-window grab-op-end (HIGH-01)', () => {
      const settings = new MockGioSettings({ 'resize-effect': true });
      const ext = new GnomeWobblyWindowsExtension(settings);
      ext.enable();

      const { metaWindow, actor } = createWindowWithActor();
      global.set_window_actors([actor]);

      // Start move grab, then end it while effect is still settling
      global.display.emit('grab-op-begin', metaWindow, Meta.GrabOp.MOVING);
      const originalEffect = actor.get_effect('gnome-wobbly-windows');
      assert.ok(originalEffect);
      assert.equal(originalEffect.ended, false);

      global.display.emit('grab-op-end', metaWindow, Meta.GrabOp.MOVING);
      assert.equal(originalEffect.ended, true);

      // Post-grab size-change/size-changed on unmaximized window must NOT replace ended move effect
      global.window_manager.emit(
        'size-change',
        actor,
        Meta.SizeChange.UNMAXIMIZE,
        null,
        null
      );
      global.window_manager.emit('size-changed', actor);
      const afterEffect = actor.get_effect('gnome-wobbly-windows');
      assert.equal(afterEffect, originalEffect);
      assert.equal(afterEffect.ended, true);

      // During an active move grab (!effect.ended), size-changed refreshes the move effect
      global.display.emit('grab-op-begin', metaWindow, Meta.GrabOp.MOVING);
      const activeEffect = actor.get_effect('gnome-wobbly-windows');
      assert.equal(activeEffect.ended, false);
      global.window_manager.emit(
        'size-change',
        actor,
        Meta.SizeChange.UNMAXIMIZE,
        null,
        null
      );
      global.window_manager.emit('size-changed', actor);
      const refreshedEffect = actor.get_effect('gnome-wobbly-windows');
      assert.ok(refreshedEffect);
      assert.notEqual(refreshedEffect, activeEffect);
      assert.equal(refreshedEffect.operationType, 'move');
      assert.equal(refreshedEffect.ended, false);

      // Null-window grab-op-end still ends the tracked grabbed actor's effect
      global.display.emit('grab-op-end', null, Meta.GrabOp.MOVING);
      assert.equal(refreshedEffect.ended, true);

      // Starting a grab on another window cleans up a previously tracked grabbed actor
      const win2 = createWindowWithActor();
      global.display.emit('grab-op-begin', metaWindow, Meta.GrabOp.RESIZING_SE);
      assert.ok(actor.get_effect('gnome-wobbly-windows'));
      global.display.emit('grab-op-begin', win2.metaWindow, Meta.GrabOp.MOVING);
      assert.equal(actor.get_effect('gnome-wobbly-windows'), null);
      assert.ok(win2.actor.get_effect('gnome-wobbly-windows'));

      ext.disable();
    });

    it('uses oldFrameRect and skips spurious maximize wobble on UNFULLSCREEN, MONITOR_MOVE, or unchanged geometry (MED-07, MED-04)', () => {
      const settings = new MockGioSettings({ 'maximize-effect': true });
      const ext = new GnomeWobblyWindowsExtension(settings);
      ext.enable();

      // Already-maximized window transitioning UNFULLSCREEN must NOT trigger maximize wobble
      const { actor: maxActor, metaWindow: maxWin } = createWindowWithActor({
        x: 0,
        y: 32,
        width: 1920,
        height: 1048,
        maxH: true,
        maxV: true,
      });
      maxActor.is_destroyed = undefined; // plain Clutter.Actor without is_destroyed()
      global.window_manager.emit(
        'size-change',
        maxActor,
        Meta.SizeChange.UNFULLSCREEN,
        { x: 0, y: 0, width: 1920, height: 1080 },
        null
      );
      global.window_manager.emit('size-changed', maxActor);
      assert.equal(maxActor.get_effect('gnome-wobbly-windows'), null);

      // MONITOR_MOVE on already-maximized window must NOT trigger maximize wobble
      global.window_manager.emit(
        'size-change',
        maxActor,
        Meta.SizeChange.MONITOR_MOVE,
        { x: 1920, y: 32, width: 1920, height: 1048 },
        null
      );
      global.window_manager.emit('size-changed', maxActor);
      assert.equal(maxActor.get_effect('gnome-wobbly-windows'), null);

      // No-op MAXIMIZE where sourceRect === targetRect must NOT trigger maximize wobble
      global.window_manager.emit(
        'size-change',
        maxActor,
        Meta.SizeChange.MAXIMIZE,
        { x: 0, y: 32, width: 1920, height: 1048 },
        null
      );
      global.window_manager.emit('size-changed', maxActor);
      assert.equal(maxActor.get_effect('gnome-wobbly-windows'), null);

      // Real MAXIMIZE with distinct oldFrameRect (even if metaWindow.get_frame_rect() already updated) triggers wobble
      maxWin.setFrameRect({ x: 0, y: 32, width: 1920, height: 1048 });
      global.window_manager.emit(
        'size-change',
        maxActor,
        Meta.SizeChange.MAXIMIZE,
        { x: 100, y: 100, width: 800, height: 600 },
        null
      );
      global.window_manager.emit('size-changed', maxActor);
      assert.equal(
        maxActor.get_effect('gnome-wobbly-windows')?.operationType,
        'maximized'
      );

      ext.disable();
      assert.equal(ext._settings, null);
      assert.equal(global.display.signalCount(), 0);
      assert.equal(global.window_manager.signalCount(), 0);
    });

    it('skips redundant disable() on initial enable() and cleans up on re-entrant enable() (MED-03)', () => {
      const ext = new GnomeWobblyWindowsExtension();
      let disableCalls = 0;
      const origDisable = ext.disable.bind(ext);
      ext.disable = () => {
        disableCalls++;
        origDisable();
      };

      ext.enable();
      assert.equal(
        disableCalls,
        0,
        'Initial enable() must not invoke disable()'
      );
      assert.ok(ext._settings);
      assert.equal(global.display.signalCount(), 2);
      assert.equal(global.window_manager.signalCount(), 3);

      // Re-entrant enable() cleans up prior connections before re-subscribing
      ext.enable();
      assert.equal(disableCalls, 1);
      assert.equal(global.display.signalCount(), 2);
      assert.equal(global.window_manager.signalCount(), 3);

      ext.disable();
      assert.equal(ext._settings, null);
      assert.equal(global.display.signalCount(), 0);
      assert.equal(global.window_manager.signalCount(), 0);
    });
  });

  describe('Prefs Window', () => {
    it('populates preferences, rounds slider adjustments, and resets all controls without crashing (HIGH-01, CRIT-01)', () => {
      const gioSettings = new MockGioSettings({
        friction: 8.0,
        'spring-k': 9.0,
        'speedup-factor-divider': 30.0,
        mass: 50.0,
        'x-tiles': 12.0,
        'y-tiles': 14.0,
        'maximize-effect': false,
        'resize-effect': true,
        'enable-logging': true,
      });
      const prefs = new Prefs(gioSettings);
      const window = new Gtk.Window();

      prefs.fillPreferencesWindow(window);

      // Simulate user dragging integer slider (X Tiles) to a fractional float value
      prefs.xTilesSlider.set_value(9.43);
      prefs.xTilesSlider.emit('value-changed');
      assert.equal(
        gioSettings.get_double('x-tiles'),
        9,
        '0-digit slider must round fractional value to integer'
      );

      // Simulate user dragging 1-digit slider (Friction)
      prefs.frictionSlider.set_value(4.26);
      prefs.frictionSlider.emit('value-changed');
      assert.equal(gioSettings.get_double('friction'), 4.3);

      // Verify slider adjustments define non-zero step_increment and page_increment for keyboard/a11y
      assert.equal(prefs.xTilesSlider.adjustment.step_increment, 1);
      assert.equal(prefs.xTilesSlider.adjustment.page_increment, 10);
      assert.equal(prefs.frictionSlider.adjustment.step_increment, 0.1);
      assert.equal(prefs.frictionSlider.adjustment.page_increment, 1);
      assert.equal(prefs.frictionSlider.widthRequest, 240);

      // Verify PREFS_CONTROL_SPECS is exported and frozen
      assert.equal(Object.isFrozen(PREFS_CONTROL_SPECS), true);
      assert.equal(PREFS_CONTROL_SPECS.length, 9);

      // Verify activatable rows (2 effect switches + Restore Default Configuration) and Diagnostics group
      const activatableRows = [];
      const groups = [];
      const collectWidgets = (node) => {
        if (!node || typeof node[Symbol.iterator] !== 'function') return;
        for (const child of node) {
          if (child instanceof Adw.PreferencesGroup) {
            groups.push(child);
          }
          if (child instanceof Adw.ActionRow && child.activatableWidget) {
            activatableRows.push(child);
          }
          collectWidgets(child);
        }
      };
      collectWidgets(window);
      assert.equal(groups.length, 3);
      assert.equal(activatableRows.length, 3);

      // Verify Diagnostics group is placed at the bottom with Enable Logging SwitchRow and Reset ActionRow
      const diagnosticsGroup = groups[groups.length - 1];
      assert.equal(diagnosticsGroup.title, 'Diagnostics');
      const diagnosticsRows = [...diagnosticsGroup];
      assert.equal(diagnosticsRows.length, 2);

      const [loggingRow, resetRow] = diagnosticsRows;
      assert.ok(loggingRow instanceof Adw.SwitchRow);
      assert.equal(loggingRow, prefs.enableLoggingSwitch);
      assert.equal(loggingRow.title, 'Enable Logging');
      assert.equal(
        loggingRow.subtitle,
        'Write verbose debug logs to the GNOME Shell journal.'
      );
      assert.equal(loggingRow.get_active(), true);

      // Verify bidirectional settings.bind on loggingRow
      loggingRow.set_active(false);
      assert.equal(gioSettings.get_boolean('enable-logging'), false);
      gioSettings.set_boolean('enable-logging', true);
      assert.equal(loggingRow.get_active(), true);

      assert.ok(resetRow instanceof Adw.ActionRow);
      assert.equal(resetRow.title, 'Restore Default Configuration');
      assert.equal(
        resetRow.subtitle,
        'Reset all effect and logging preferences to their defaults.'
      );
      const resetButton = resetRow.activatableWidget;
      assert.ok(resetButton instanceof Gtk.Button);
      assert.equal(resetButton.label, 'Reset to Defaults');
      assert.equal(resetButton.valign, Gtk.Align.CENTER);
      assert.equal(resetButton.has_css_class('destructive-action'), true);
      assert.equal([...window.headerBar].length, 0);

      // Verify external GSettings updates sync open widgets (LOW-02)
      gioSettings.set_double('friction', 6.4);
      assert.equal(prefs.frictionSlider.get_value(), 6.4);
      gioSettings.set_boolean('resize-effect', false);
      assert.equal(prefs.resizeEffectSwitch.get_active(), false);

      // Verify switch state-set handler updates settings and returns false per GTK4 contract
      prefs.maximizeEffectSwitch.set_active(true);
      prefs.maximizeEffectSwitch.emit('state-set', true);
      assert.equal(gioSettings.get_boolean('maximize-effect'), true);

      // Simulate clicking the Reset button inside Diagnostics group
      const delayBeforeReset = gioSettings.delayCount;
      assert.doesNotThrow(() => {
        resetButton.emit('clicked');
      });
      assert.equal(
        gioSettings.delayCount,
        delayBeforeReset + 1,
        'Reset button must batch default resets with delay()/apply()'
      );

      for (const { key } of PREFS_CONTROL_SPECS) {
        assert.equal(
          gioSettings.get_user_value(key),
          null,
          `Expected ${key} user value to be reset`
        );
      }

      assert.equal(
        gioSettings.get_double('friction'),
        DEFAULT_SETTINGS.FRICTION
      );
      assert.equal(
        gioSettings.get_double('spring-k'),
        DEFAULT_SETTINGS.SPRING_K
      );
      assert.equal(
        gioSettings.get_double('speedup-factor-divider'),
        DEFAULT_SETTINGS.SPEEDUP_FACTOR
      );
      assert.equal(gioSettings.get_double('mass'), DEFAULT_SETTINGS.MASS);
      assert.equal(gioSettings.get_double('x-tiles'), DEFAULT_SETTINGS.X_TILES);
      assert.equal(gioSettings.get_double('y-tiles'), DEFAULT_SETTINGS.Y_TILES);
      assert.equal(
        gioSettings.get_boolean('maximize-effect'),
        DEFAULT_SETTINGS.MAXIMIZE_EFFECT
      );
      assert.equal(
        gioSettings.get_boolean('resize-effect'),
        DEFAULT_SETTINGS.RESIZE_EFFECT
      );
      assert.equal(
        gioSettings.get_boolean('enable-logging'),
        DEFAULT_SETTINGS.ENABLE_LOGGING
      );
      assert.equal(
        prefs.maximizeEffectSwitch.get_active(),
        DEFAULT_SETTINGS.MAXIMIZE_EFFECT
      );
      assert.equal(
        prefs.resizeEffectSwitch.get_active(),
        DEFAULT_SETTINGS.RESIZE_EFFECT
      );
      assert.equal(prefs.enableLoggingSwitch.get_active(), false);

      // Verify closing the preferences window releases all 9 widget references, disconnects listener, and unbinds loggingRow
      assert.equal(gioSettings.signalCount('changed'), 1);
      assert.equal(gioSettings.signalCount('changed::enable-logging'), 1);
      window.emit('close-request');
      assert.equal(gioSettings.signalCount('changed'), 0);
      assert.equal(gioSettings.signalCount('changed::enable-logging'), 0);
      gioSettings.set_boolean('enable-logging', true);
      assert.equal(loggingRow.get_active(), false);
      for (const ctrl of PREFS_CONTROL_SPECS) {
        assert.equal(
          prefs[ctrl.field],
          null,
          `Expected prefs.${ctrl.field} to be cleared on close-request`
        );
      }
    });
  });
});
