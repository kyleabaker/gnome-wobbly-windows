/*
 * Node.js ESM loader hook registering virtual GJS modules (`gi://*` and `resource:///*`).
 */
'use strict';

import { registerHooks } from 'node:module';
import { URL } from 'node:url';

const mocksUrl = new URL('./gjs-mocks.js', import.meta.url).href;

const VIRTUAL_MODULES = {
  'gi://Clutter': `import { Clutter } from ${JSON.stringify(mocksUrl)}; export default Clutter;`,
  'gi://GObject': `import { GObject } from ${JSON.stringify(mocksUrl)}; export default GObject;`,
  'gi://Meta': `import { Meta } from ${JSON.stringify(mocksUrl)}; export default Meta;`,
  'gi://Adw': `import { Adw } from ${JSON.stringify(mocksUrl)}; export default Adw;`,
  'gi://Gio': `import { Gio } from ${JSON.stringify(mocksUrl)}; export default Gio;`,
  'gi://Gtk': `import { Gtk } from ${JSON.stringify(mocksUrl)}; export default Gtk;`,
  'resource:///org/gnome/shell/ui/main.js': `import { Main } from ${JSON.stringify(mocksUrl)}; export const overview = Main.overview; export const layoutManager = Main.layoutManager; export default Main;`,
  'resource:///org/gnome/shell/extensions/extension.js': `export { Extension } from ${JSON.stringify(mocksUrl)};`,
  'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js': `export { ExtensionPreferences } from ${JSON.stringify(mocksUrl)};`,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(VIRTUAL_MODULES, specifier)) {
      return {
        url: `gjs-virtual:${encodeURIComponent(specifier)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('gjs-virtual:')) {
      const specifier = decodeURIComponent(url.slice('gjs-virtual:'.length));
      return {
        format: 'module',
        source: VIRTUAL_MODULES[specifier],
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});
