/*
 * GNOME Wobbly Windows for GNOME Shell
 *
 * Copyright (C) 2025
 *     Kyle Baker <https://github.com/kyleabaker/gnome-wobbly-windows>
 *
 * This file is part of the gnome-shell extension gnome-wobbly-windows.
 *
 * gnome-shell extension gnome-wobbly-windows is free software: you can
 * redistribute it and/or modify it under the terms of the GNU
 * General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option)
 * any later version.
 *
 * gnome-shell extension gnome-wobbly-windows is distributed in the hope that it
 * will be useful, but WITHOUT ANY WARRANTY; without even the
 * implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR
 * PURPOSE.  See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with gnome-shell extension gnome-wobbly-windows.  If not, see
 * <https://www.gnu.org/licenses/>.
 */
'use strict';

import Meta from 'gi://Meta';

/**
 * Compute Meta.MaximizeFlags bitmask for a Meta.Window instance.
 *
 * @param {Meta.Window | null | undefined} win
 * @returns {number} Bitmask of Meta.MaximizeFlags
 */
export const getMaximizedFlags = (win) => {
  if (!win) return 0;

  let flags = 0;
  if (win.maximized_horizontally) flags |= Meta.MaximizeFlags.HORIZONTAL;
  if (win.maximized_vertically) flags |= Meta.MaximizeFlags.VERTICAL;
  return flags;
};
