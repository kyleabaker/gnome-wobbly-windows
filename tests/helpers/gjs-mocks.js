/*
 * Mock GJS / GNOME Shell runtime environment for Node.js unit and fuzz testing.
 */
'use strict';

export class SignalEmitter {
  constructor() {
    this._nextSignalId = 1;
    this._signals = new Map();
  }

  connect(signalName, callback) {
    const id = this._nextSignalId++;
    this._signals.set(id, { signalName, callback });
    return id;
  }

  disconnect(id) {
    if (!this._signals.has(id)) {
      throw new Error(`Signal ID ${id} is not connected`);
    }
    this._signals.delete(id);
  }

  emit(signalName, ...args) {
    for (const { signalName: name, callback } of [...this._signals.values()]) {
      if (name === signalName) {
        callback(this, ...args);
      }
    }
  }

  signalCount(signalName) {
    let count = 0;
    for (const { signalName: name } of this._signals.values()) {
      if (!signalName || name === signalName) count++;
    }
    return count;
  }
}

export class MockTimeline extends SignalEmitter {
  constructor({ actor = null, duration = 1000 } = {}) {
    super();
    this.actor = actor;
    this.duration = duration;
    this.running = false;
    this._progress = 0;
  }

  start() {
    this.running = true;
  }

  stop() {
    this.running = false;
  }

  get_progress() {
    return this._progress;
  }

  setProgress(progress) {
    this._progress = progress;
  }
}

export class MockDeformEffect {
  constructor(params = {}) {
    this._actor = null;
    this._nTilesX = 0;
    this._nTilesY = 0;
    this.invalidatedCount = 0;
    if (typeof this._init === 'function') {
      this._init(params);
    }
  }

  _init() {}

  set_n_tiles(xTiles, yTiles) {
    this._nTilesX = xTiles;
    this._nTilesY = yTiles;
  }

  get_n_tiles() {
    return [this._nTilesX, this._nTilesY];
  }

  vfunc_set_actor(actor) {
    this._actor = actor;
  }

  get_actor() {
    return this._actor;
  }

  invalidate() {
    this.invalidatedCount++;
  }
}

export class MockActor extends SignalEmitter {
  constructor({
    width = 800,
    height = 600,
    x = 100,
    y = 100,
    metaWindow = null,
  } = {}) {
    super();
    this._width = width;
    this._height = height;
    this._x = x;
    this._y = y;
    this._destroyed = false;
    this._effects = new Map();
    this.meta_window = metaWindow;
  }

  get_size() {
    return [this._width, this._height];
  }

  set_size(width, height) {
    this._width = width;
    this._height = height;
  }

  get_position() {
    return [this._x, this._y];
  }

  set_position(x, y) {
    this._x = x;
    this._y = y;
  }

  is_destroyed() {
    return this._destroyed;
  }

  destroy() {
    this._destroyed = true;
  }

  add_effect_with_name(name, effect) {
    this._effects.set(name, effect);
    effect.vfunc_set_actor(this);
  }

  get_effect(name) {
    return this._effects.get(name) || null;
  }

  remove_effect(effect) {
    for (const [name, eff] of this._effects.entries()) {
      if (eff === effect) {
        this._effects.delete(name);
        eff.vfunc_set_actor(null);
      }
    }
  }

  remove_effect_by_name(name) {
    const eff = this._effects.get(name);
    if (eff) {
      this._effects.delete(name);
      eff.vfunc_set_actor(null);
    }
  }
}

export const Clutter = {
  DeformEffect: MockDeformEffect,
  Timeline: MockTimeline,
};

export const GObject = {
  registerClass: (metaOrCls, maybeCls) => {
    const cls = maybeCls ?? metaOrCls;
    if (maybeCls && metaOrCls && typeof metaOrCls === 'object') {
      cls.$gtypeName = metaOrCls.GTypeName;
    }
    return cls;
  },
};

export const Meta = {
  GrabOp: {
    MOVING: 1,
    MOVING_UNCONSTRAINED: 2,
    RESIZING_W: 10,
    RESIZING_E: 11,
    RESIZING_S: 12,
    RESIZING_N: 13,
    RESIZING_NW: 14,
    RESIZING_NE: 15,
    RESIZING_SE: 16,
    RESIZING_SW: 17,
    OTHER: 99,
  },
  MaximizeFlags: {
    HORIZONTAL: 1,
    VERTICAL: 2,
    BOTH: 3,
  },
  SizeChange: {
    MAXIMIZE: 0,
    UNMAXIMIZE: 1,
    FULLSCREEN: 2,
    UNFULLSCREEN: 3,
    MONITOR_MOVE: 4,
  },
};

export const Main = {
  overview: new SignalEmitter(),
  layoutManager: {
    monitors: [{ x: 0, y: 0, width: 1920, height: 1080 }],
  },
};

const DEFAULT_MOCK_SETTINGS = Object.freeze({
  friction: 3.5,
  'spring-k': 3.8,
  'speedup-factor-divider': 12.0,
  mass: 70.0,
  'x-tiles': 6.0,
  'y-tiles': 6.0,
  'maximize-effect': true,
  'resize-effect': false,
  'enable-logging': false,
});

const RESET_SENTINEL = Symbol('reset');
const _settingsBindings = new WeakMap();

export class MockGioSettings extends SignalEmitter {
  static unbind(object, property) {
    const propMap = _settingsBindings.get(object);
    const cleanup = propMap?.get(property);
    if (cleanup) {
      cleanup();
      propMap.delete(property);
    }
  }

  constructor(initial = {}, { readOnlyKeys = [] } = {}) {
    super();
    this._readOnlyKeys = new Set(readOnlyKeys);
    this._userKeys = new Set(Object.keys(initial));
    this._store = new Map([
      ...Object.entries(DEFAULT_MOCK_SETTINGS),
      ...Object.entries(initial),
    ]);
    this._pending = null;
    this.delayCount = 0;
    this.applyCount = 0;
    this.revertCount = 0;
  }

  delay() {
    this.delayCount++;
    if (!this._pending) {
      this._pending = new Map();
    }
  }

  apply() {
    this.applyCount++;
    if (!this._pending) return;
    const entries = [...this._pending.entries()];
    this._pending = null;
    for (const [key, val] of entries) {
      if (val === RESET_SENTINEL) {
        this._userKeys.delete(key);
        this._store.set(key, DEFAULT_MOCK_SETTINGS[key]);
      } else {
        this._userKeys.add(key);
        this._store.set(key, val);
      }
    }
    for (const [key] of entries) {
      this.emit('changed', key);
      this.emit(`changed::${key}`, key);
    }
  }

  revert() {
    this.revertCount++;
    this._pending = null;
  }

  is_writable(key) {
    return !this._readOnlyKeys.has(key);
  }

  get_user_value(key) {
    if (this._pending?.has(key)) {
      const val = this._pending.get(key);
      return val === RESET_SENTINEL ? null : val;
    }
    return this._userKeys.has(key) ? this._store.get(key) : null;
  }

  reset(key) {
    if (!this.is_writable(key)) return;
    if (!Object.hasOwn(DEFAULT_MOCK_SETTINGS, key)) return;
    if (this._pending) {
      this._pending.set(key, RESET_SENTINEL);
    } else {
      this._userKeys.delete(key);
      this._store.set(key, DEFAULT_MOCK_SETTINGS[key]);
      this.emit('changed', key);
      this.emit(`changed::${key}`, key);
    }
  }

  bind(key, object, property, _flags = 0) {
    MockGioSettings.unbind(object, property);
    let syncing = false;
    const isBoolean = typeof DEFAULT_MOCK_SETTINGS[key] === 'boolean';
    const readSetting = () =>
      isBoolean ? this.get_boolean(key) : this.get_double(key);
    const writeSetting = (val) => {
      if (isBoolean) {
        this.set_boolean(key, val);
      } else {
        this.set_double(key, val);
      }
    };

    const applyToObject = () => {
      if (syncing) return;
      const val = readSetting();
      if (object[property] !== val) {
        syncing = true;
        try {
          object[property] = val;
        } finally {
          syncing = false;
        }
      }
    };

    applyToObject();

    const changedId = this.connect(`changed::${key}`, applyToObject);
    const notifyId = object.connect(`notify::${property}`, () => {
      if (syncing) return;
      const val = object[property];
      if (readSetting() !== val) {
        syncing = true;
        try {
          writeSetting(val);
        } finally {
          syncing = false;
        }
      }
    });

    let propMap = _settingsBindings.get(object);
    if (!propMap) {
      propMap = new Map();
      _settingsBindings.set(object, propMap);
    }
    propMap.set(property, () => {
      this.disconnect(changedId);
      object.disconnect(notifyId);
    });
    void _flags;
  }

  get_double(key) {
    if (this._pending?.has(key)) {
      const val = this._pending.get(key);
      return val === RESET_SENTINEL ? DEFAULT_MOCK_SETTINGS[key] : val;
    }
    return this._store.get(key);
  }

  set_double(key, val) {
    if (!this.is_writable(key)) return;
    if (this._pending) {
      this._pending.set(key, val);
    } else {
      this._userKeys.add(key);
      this._store.set(key, val);
      this.emit('changed', key);
      this.emit(`changed::${key}`, key);
    }
  }

  get_boolean(key) {
    if (this._pending?.has(key)) {
      const val = this._pending.get(key);
      return val === RESET_SENTINEL ? DEFAULT_MOCK_SETTINGS[key] : val;
    }
    return this._store.get(key);
  }

  set_boolean(key, val) {
    if (!this.is_writable(key)) return;
    if (this._pending) {
      this._pending.set(key, val);
    } else {
      this._userKeys.add(key);
      this._store.set(key, val);
      this.emit('changed', key);
      this.emit(`changed::${key}`, key);
    }
  }
}

export const Gio = {
  Settings: MockGioSettings,
  SettingsBindFlags: {
    DEFAULT: 0,
  },
};

export class Extension {
  constructor(settings = new MockGioSettings()) {
    this._mockSettings = settings;
  }

  getSettings() {
    return this._mockSettings;
  }
}

export class ExtensionPreferences {
  constructor(settings = new MockGioSettings()) {
    this._mockSettings = settings;
  }

  getSettings() {
    return this._mockSettings;
  }
}

class MockWidget extends SignalEmitter {
  constructor(props = {}) {
    super();
    Object.assign(this, props);
    this._children = [];
    this._cssClasses = new Set();
  }

  add(child) {
    this._children.push(child);
  }

  add_css_class(name) {
    this._cssClasses.add(name);
  }

  has_css_class(name) {
    return this._cssClasses.has(name);
  }

  [Symbol.iterator]() {
    return this._children[Symbol.iterator]();
  }
}

export class MockHeaderBar extends MockWidget {
  pack_start(widget) {
    this._children.push(widget);
  }
}

export class MockPreferencesPage extends MockWidget {
  static new() {
    return new MockPreferencesPage();
  }

  set_title(title) {
    this.title = title;
  }
}

export class MockPreferencesGroup extends MockWidget {
  static new() {
    return new MockPreferencesGroup();
  }
}

export class MockActionRow extends MockWidget {
  static new() {
    return new MockActionRow();
  }

  set_title(title) {
    this.title = title;
  }

  add_suffix(widget) {
    this._children.push(widget);
  }

  set_activatable_widget(widget) {
    this.activatableWidget = widget;
  }
}

export class MockSwitchRow extends MockActionRow {
  constructor(props = {}) {
    const { active = false, ...rest } = props;
    super(rest);
    this._active = Boolean(active);
  }

  get active() {
    return this._active;
  }

  set active(v) {
    this.set_active(v);
  }

  set_active(v) {
    const next = Boolean(v);
    if (this._active !== next) {
      this._active = next;
      this.emit('notify::active');
    }
  }

  get_active() {
    return this._active;
  }
}

export class MockButton extends MockWidget {
  set_icon_name(name) {
    this.iconName = name;
  }
}

export class MockAdjustment extends MockWidget {}

export class MockScale extends MockWidget {
  constructor(props = {}) {
    super(props);
    this._value = 0;
  }

  set_draw_value(v) {
    this.drawValue = v;
  }

  set_value(v) {
    this._value = v;
  }

  get_value() {
    return this._value;
  }

  set_size_request(w, h) {
    this.widthRequest = w;
    this.heightRequest = h;
  }
}

export class MockSwitch extends MockWidget {
  constructor(props = {}) {
    super(props);
    this._active = false;
  }

  set_active(v) {
    this._active = Boolean(v);
  }

  get_active() {
    return this._active;
  }

  set_valign(v) {
    this.valign = v;
  }
}

export class MockWindow extends MockWidget {
  constructor() {
    super();
    this.headerBar = new MockHeaderBar();
    this._content = new MockWidget();
    this._content.add(this.headerBar);
  }

  set_default_size(w, h) {
    this.defaultWidth = w;
    this.defaultHeight = h;
  }

  get_content() {
    return this._content;
  }
}

export const Adw = {
  HeaderBar: MockHeaderBar,
  PreferencesPage: MockPreferencesPage,
  PreferencesGroup: MockPreferencesGroup,
  ActionRow: MockActionRow,
  SwitchRow: MockSwitchRow,
};

export const Gtk = {
  Align: {
    END: 1,
    CENTER: 2,
  },
  PositionType: {
    RIGHT: 1,
  },
  Button: MockButton,
  Adjustment: MockAdjustment,
  Scale: MockScale,
  Switch: MockSwitch,
  Window: MockWindow,
};

export function resetGlobalState() {
  const display = new SignalEmitter();
  const window_manager = new SignalEmitter();
  let pointer = [150, 150];
  let windowActors = [];

  globalThis.global = {
    display,
    window_manager,
    get_pointer: () => pointer,
    set_pointer: (x, y) => {
      pointer = [x, y];
    },
    get_window_actors: () => windowActors,
    set_window_actors: (actors) => {
      windowActors = actors;
    },
  };

  Main.overview = new SignalEmitter();
  Main.layoutManager.monitors = [{ x: 0, y: 0, width: 1920, height: 1080 }];
}

resetGlobalState();
