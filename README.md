# GNOME Wobbly Windows effect for GNOME Shell

[![Build and Release Extension](https://github.com/kyleabaker/gnome-wobbly-windows/actions/workflows/release.yaml/badge.svg)](https://github.com/kyleabaker/gnome-wobbly-windows/actions)
![CI Status](https://github.com/kyleabaker/gnome-wobbly-windows/actions/workflows/ci.yaml/badge.svg)
[![Latest Release](https://img.shields.io/github/v/release/kyleabaker/gnome-wobbly-windows)](https://github.com/kyleabaker/gnome-wobbly-windows/releases)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)

GNOME Wobbly Windows effect for GNOME Shell (`49`, `50`, and `51`). This extension mimics the original Compiz plugin engine to render the Wobbly Windows feature.

This implementation introduces optimizations and bugfixes to the original implementation by [Mauro Pepe](https://github.com/hermes83/compiz-windows-effect).

Optimizations and bugfixes:

- Optimized code for increased performance.
- Reduced big-o complexity of multiple functions.
- Reduced code duplication.
- Reduced code complexity.
- Reduced memory usage.
- Added null checks for stabilization
- Modernized code structure and syntax.
- Stability fixes and bugfixes.
- Additional stability fixes for previously unchecked edge cases and undefined behavior.

[<img src="assets/screenshot.png" width="100%">](https://www.kyleabaker.com/goodies/linux/gnome-wobbly-windows-effect-for-gnome-shell/)

### Quick Install (One-Liner)

If you have `curl` and `jq` installed, you can install the latest release directly without cloning the repository:

```bash
(
  set -euo pipefail
  tmpdir="$(mktemp -d)"
  trap 'rm -rf "$tmpdir"' EXIT
  url="$(curl -fsSL --proto '=https' --tlsv1.2 https://api.github.com/repos/kyleabaker/gnome-wobbly-windows/releases/latest \
    | jq -r '[.assets[] | select(.name | endswith(".zip")) | .browser_download_url][0] // empty')"
  [[ -n "$url" ]]
  curl -fsSL --proto '=https' --tlsv1.2 -o "$tmpdir/extension.zip" "$url"
  gnome-extensions install --force "$tmpdir/extension.zip"
)
```

> **Note:** After running this, log out and log back in to reload GNOME Shell so the extension appears in your list. Then, enable it via the **Extensions** app or `gnome-extensions enable gnome-wobbly-windows@kyleabaker.github.com`.

### Contributions

Got ideas, suggestions, or found a bug?  
[Open an issue on GitHub](https://github.com/kyleabaker/gnome-wobbly-windows/issues) or submit a **pull request**.

### Build from Source

To build and install this extension from source, ensure you have the standard build utilities and GNOME development tools installed.

#### 1. Install Build Tools

- **Ubuntu/Debian:** `sudo apt install build-essential libglib2.0-bin zip jq npm`
- **Fedora:** `sudo dnf install make gcc glib2 zip jq npm`
- **Arch:** `sudo pacman -S base-devel glib2 zip jq npm`

#### 2. Compilation & Installation

Run these commands from the project root directory:

- **Check formatting, run linter and tests:** Verifies Prettier formatting, ESLint rules, and unit/fuzz test suites.
  ```bash
  npm run format:check
  npm run lint
  npm test
  ```
- **Run GNOME Shell integration tests:** Exercises real GJS/GI typelibs, GSettings reconciliation, and a live headless GNOME Shell compositor session (requires `gjs`, `gnome-shell`, `dbus-run-session`).
  ```bash
  npm run test:integration
  ```
- **Build the package:** Runs formatting checks, ESLint, unit tests, strict schema compilation, and creates a distributable `.zip` file in the `dist/` folder.
  ```bash
  make -f tools/Makefile
  ```
- **Install locally:** Compiles schemas and deploys the extension to your local GNOME folder.
  ```bash
  make -f tools/Makefile install
  ```

#### 3. Activate the Extension

GNOME Shell 49–51 requires a Wayland session reload to detect newly installed local extensions:

- **Reload Session:** Log out and log back in.
- **Enable:** Use the **Extensions** app or run:
  ```bash
  gnome-extensions enable gnome-wobbly-windows@kyleabaker.github.com
  ```

#### 4. Nested Wayland Development & Debug Logs

To test local changes without restarting your active desktop session:

- **Link the repository for development:**
  ```bash
  ./tools/setup-dev-symlink
  ```
- **Run a nested Wayland GNOME Shell session (GNOME 49–51):**
  ```bash
  dbus-run-session -- gnome-shell --devkit --wayland
  ```
  Or run the automated headless compositor suite (`gnome-shell --headless`):
  ```bash
  npm run test:integration
  ```
- **View debug logs** (after toggling **Enable Logging** in extension preferences):
  ```bash
  journalctl -f -o cat /usr/bin/gnome-shell
  ```
  You can also run `./tools/logs` to inspect extension status and follow GNOME Shell logs.

### Privacy & Security Posture

- **Zero external access:** The extension performs no network requests, no direct filesystem reads/writes, no subprocess spawning, and never inspects window titles, `WM_CLASS`, or clipboard contents.
- **Lock-screen isolation:** `"session-modes"` is intentionally restricted to `"user"`; GNOME Shell calls `disable()` and disconnects all handlers whenever the lock screen (`unlock-dialog`) activates.
- **Release integrity:** Automated GitHub Releases publish a `.zip.sha256` checksum alongside the extension archive.

### Release Process

To share a new version on the GitHub Releases tab:

1.  **Update Version:** Update the `version-name` field in `metadata.json`.
2.  **Generate Bundle:** Run `make -f tools/Makefile` to generate the latest `.zip` in the `dist/` directory.
3.  **Publish on GitHub:**
    - Navigate to **Releases** > **Draft a new release**.
    - Tag the version (e.g., `v1.0.0`).
    - Upload the `.zip` file located in the `dist/` folder.
    - Click **Publish release**.

### Automated Release Process

This project uses GitHub Actions to automate the creation of releases. When you are ready to publish a new version, follow these steps:

1. **Update Version:** Update the `version-name` field in `metadata.json` (and ensure your changes are committed).
2. **Tag the Release:** Create a new git tag and push it to GitHub.

```bash
# Replace v1.0.1 with your new version number
git add .
git commit -m "Update to version 1.0.1"
git tag v1.0.1
git push origin main --tags
```

3. **Automated Build:** GitHub Actions will automatically:
   - Detect the new tag.
   - Run formatting, ESLint, unit tests, property fuzz tests, and strict schema validation.
   - Package the extension bundle and `.sha256` checksum.
   - Create a new GitHub Release with the `.zip` and `.zip.sha256` assets attached.

4. **Verify:** After about 60 seconds, check your **Releases** tab on GitHub to see the new version and its compiled extension package.

## Troubleshooting

In case of an update error, log out and log back in to reload GNOME Shell. To inspect extension status and runtime logs, run:

```bash
gnome-extensions info gnome-wobbly-windows@kyleabaker.github.com
journalctl -f -o cat /usr/bin/gnome-shell
```

## Video

You can see the original GNOME extension in action in this [video](https://www.kyleabaker.com/goodies/linux/gnome-wobbly-windows-effect-for-gnome-shell/) as an example.

## License

This extension is distributed under the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.
