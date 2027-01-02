# Interface Manager: coordinated display settings and host diagnostics

Open **软件管理 → 界面管理 · 缩放与密度**. The existing **状态栏** and
**桌面表格行距** entries next to it manage separate preferences.

* Enter an integer percentage between 80 and 150, or pick 80, 90, 100, 110,
  125 or 150%. Standard is the unchanged default. Choose compact or spacious
  to change inherited Core control and table geometry, not measurement
  settings, axis scales or explicit plugin layouts.
* A preview changes the current app windows. Apply persists it locally through
  the Core SettingsRegistry. Reset is also a preview. Cancel, Escape, clicking
  the backdrop or closing the panel returns to the saved profile. A failed
  save restores the prior display, reports the problem and leaves the panel open.
* Import and export are for the display profile only. A malformed version,
  extra key, unknown density, fractional percentage or out-of-range scale is
  rejected. Import is preview-only until Apply; Undo import restores the
  prior draft without discarding subsequent manual edits. The status layout
  has its own independent transfer and reset commands.
* On a narrow status bar the ellipsis gives access to the currently presented
  contributions in order. It invokes the original contribution, never toggles
  a background service merely to hide an indicator. The persistent status
  area is separate. Mandatory and alarm state cannot be hidden by ordinary
  visibility settings. This is not a substitute for an instrument's independent
  warning and stop controls.

## One source of truth

The profile shape is `{"schema":1,"uiScale":1,"density":"default"}`;
density is `default`, `compact` or `spacious`. The host uses
`@core/interface` / `desktopAppearance`, not a project slice or plugin setting.
The optional mobile adapter uses `mobileAppearance` and must explicitly
report coordinated native/renderer support. An adapter with
`supportsScale:false` exposes density only and rejects non-100% scale imports.
No generic web or single-WebView CSS magnification fallback is installed.
The desktop menu remains hidden on those hosts.

Desktop inherited metrics, in CSS pixels:

| Metric | Compact | Standard | Spacious |
| --- | ---: | ---: | ---: |
| Core control height | 30 | 32 | 34 |
| Action gap | 4 | 6 | 8 |
| Surface gap | 6 | 8 | 10 |
| Surface inline padding | 8 | 10 | 12 |
| Managed table body cell block padding | 4 | inherit | 8 |

The structure metric owner uses the existing Unit defaults with a two-pixel
step. A separate table-row preference takes precedence, including explicitly
selected standard (6 px). At the default with no saved override, no density
attribute is present. Domain-specific component details and existing Unit
contracts remain unchanged.

## Electron coordination

The main and every dedicated renderer register through the same isolated
preload API. The primary renderer reads SettingsRegistry on each startup;
the main process serializes projections and knows only the current live
profile. It reasserts it on registration, because Chromium can remember zoom
by page URL, even after a discarded renderer. A newly opened or prewarmed
window inherits the in-progress preview. Only the primary can initiate edits.

1. Mark the display transition in all registered windows before changing
   zoom. That also protects the last ordinary scientific export geometry.
2. Apply native page zoom once to each app window, including hidden ones.
   The host rejects a magnified draft when a window would have fewer than
   600 × 360 logical pixels. There is no CSS zoom, transform, font multiplier,
   reload, project restore, task start or workspace remount.
3. Wait for actual CSS viewport dimensions (two DIP rounding tolerance), the
   breakpoint profile and the native zoom getter. A failed window rolls back
   the surviving windows. This is a checked transaction, not a claim of
   frame-atomic cross-process rendering.

Input, menus, overlays, scrolling and tooltip placement stay in CSS pixels.
OS DPI and devicePixelRatio are not applied a second time. Screenshot
calibration uses actual decoded frame dimensions, not an inferred DPR.
The display preference is independent of chart axis display scales.

Scientific image export retains the current data and selection, not a stale
raster. Under modified display settings, a resized D3 chart renders into a
detached export surface at its ordinary pre-zoom dimensions, including its
original D3 axis pixel offset. Explicit layout sizes and requested PNG sizes
retain priority. If a chart first exists only in a modified display, auto
geometry has no unscaled reference; it uses the renderer's intrinsic
640 × 360 fallback per unspecified dimension. This is a deterministic export
default, not an inference about what a different workspace would have drawn.

## Diagnostics and reproduction

`DKDSUI.host.interfaceLayout.preflight(profile)` and `.begin()` are still
read-only. Local draft reset/cancel never mutate the app. Preflight reports
the live host's available controls only after registration; the actual form
is `DKDSUI.host.interfaceAppearance.open()`. The viewport estimate reverses
the current app scale once, then applies the requested profile. An unsettled
or shifted visual viewport is not a capture calibration.

`captureHealth({kind:'full-viewport',cssWidth,cssHeight,pixelWidth,pixelHeight})`
reports measured pixels per CSS pixel and accepts one raster pixel of
rounding per axis. The dimensions cannot authenticate the frame or prove
freshness. Never pass cropped widgets or desktop screenshots.

Run from the repository root with dependencies and generated runtimes ready:

```sh
npm run check
npm test
npm run mobile:test
node tests/test-interface-appearance.js
node_modules/.bin/electron --ozone-platform=headless --ozone-override-screen-size=4800,3000 --disable-gpu --disable-dev-shm-usage --force-device-scale-factor=1.25 tools/quality/interface-appearance-electron.cjs
```

The last command is a Linux Electron integration fixture. It uses a new
temporary profile, production preload and actual primary, dedicated and
prewarmed renderers. Unrelated native services are stubbed; network access
is denied. It drives the settings menu, not a mock display switch. Synthetic
charts verify decoded PNG/SVG, data and mounted page identity. Mouse and
emulated touch target a test pad. It also exercises narrow status overflow,
Escape, failed storage, reload mid-preview and reset. Repeat with DPI
factors 1, 1.5 and 2. This does not install a Windows/Android application,
attach to hardware, or prove every chart type or native touchscreen.

## Android: native scale, density and status controls

Tap the active project tab, then **界面管理 · 缩放与密度** or **界面管理 · 状态栏**
above the version row. Compact / standard / spacious live preview updates
the native plugin-button, status-item and sheet gaps (3/5/7, 10/14/18 and
5/7/9 dp, respectively) as well as inherited renderer metrics. The same
spacing is passed to both overflow solvers. The existing SettingsRegistry
stores only an applied profile under `@core/interface` / `mobileAppearance`;
Cancel and Android Back restore the prior choice. Reset is a draft until Apply.
A failed viewport acknowledgment restores the previous preview; a storage
failure restores the saved profile. Neither preview nor Apply remounts the
working activity, shell or workspace.

The status editor reuses Core's status policy and the existing `statusBar`
preference. Only opted-in, currently editable indicators appear. The native
left side is a ticker, so clickable or icon-only items cannot be moved there.
Visibility is not a service switch. The running, warning, mandatory and native
synthetic controls are not ordinary optional indicators.

Android starts at 100%. The same profile changes the RN header, status,
drawers and update dialog, the renderer WebView, and every active AI light
WebView (root and modal). RN receives the design size in DPs and reflows
native controls using measured space; enlarged narrow headers have two rows.
Both WebView roles use Chromium's layout viewport and page scale, with
`textZoom={100}`. No CSS `zoom`, transformed canvas or DPR override exists.
At 100% the renderer restores its original viewport declaration. Native
regular font scaling still follows Android accessibility settings.

The window must retain at least 240 logical DPs of width for enlarged UI.
For example a 320 dp window permits up to 133%; the app reports the cap instead
of silently accepting an unworkable preview. Rotation or split-screen can
temporarily cap an already-saved choice; restoring width restores the chosen
zoom and does not rewrite it. IME-only height changes are remeasured without
changing percentage. Closing, reopening and Cancel use the per-device profile.

The browser handles touch, scrolling, selection and zoomed element positions
in CSS px. The bridge measures Android windows in DP. Status-button rectangles
cross into workspace CSS using `visualViewport` width, height and offset.
The AI light maps workspace CSS → measured window DP → active light-stage CSS.
Only the external screen-pixel tap indicator divides by `PixelRatio` once.
Android application window screenshots still use the existing PixelCopy
physical-pixel surface, not browser CSS size. The screenshot call does not
accept or infer a crop from the current UI zoom. A separate system/OS modal is
not part of that app-window capture. Dataset values and exported chart image
pixels never receive the UI scale.

The host commits a native layout generation, acknowledges the AI stages and
only then commits the measured renderer layout. Late or mismatched ACKs are
rejected. Edition of a profile does not mutate a project, chart parameters or
native app settings outside the interface.

The optional integration fixture runs the real React component tree and host
request/response handlers using doubles for Android view primitives, plus the
actual offline web bundle in Chromium touch emulation. Run against a separate
staging directory, never an installed profile. Install React and TypeScript
from mobile/package.json with matching `react-test-renderer`, and Playwright
in an external directory, then point `NODE_PATH` at its node_modules:

```sh
CHROME=/path/to/chromium WIDTH=360 HEIGHT=710 DPR=3 node tools/quality/mobile-interface-appearance.cjs /path/to/mobile/assets/web
```

The fixture opens both native project-drawer commands, verifies previews,
rollback, narrow-width caps, width/IME-height reflow, a simulated bad
acknowledgment, a rejected storage write, restart, reset, status visibility,
and the same mounted workspace. It verifies a real browser touch drag and
context menu, tooltip boundaries, the modal AI light and external pixel indicator coordinates, the native
screenshot call boundary, and synthetic scientific values and decoded PNG
hashes. It compares a fresh clean tab after
deferred plugin activation; the original blank startup tab can independently
become dirty when late-registered plugins enter its fingerprint. This is not
an APK install, a native keyboard/capture test, or a real measurement.

This fixture is not a substitute for running the installed APK. Before
marking physical Android acceptance complete, compare ADB/PixelCopy landmarks
and presses at 80%, 100% and 150% on two display densities, while resizing
the keyboard, rotating, opening a native sheet, and leaving/resuming the app.
Record the renderer position, the native status popover target, both AI light
stage positions and original screenshot dimensions. The cloud fixture runs
no instrument measurements and does not use a user's files.

## Ordinary Action optical spacing

Keep a normal labelled action intrinsic. A ContentRow, full-width command, choice, or
fixed chrome retains its existing width/hit-area contract; Local UI must not add a
second padding or ink-measurement owner. Core resolves the real font's line box,
upper/lower glyph ink and side bearings, independently measuring a leading text
glyph or simple SVG and an optional trailing menu caret. Edge/gap geometry follows
the local type and density, not a global 16 px rule. The native button remains the
click and keyboard target; no experiment, theme color or saved setting is changed.

SVG contours are measured for bounded, visible, axis-aligned shapes. Masked,
rotated, external, unsupported or complex artwork, rich/multiline or unsupported
label layouts, and compact/icon-only/fused chrome keep their authored fallback;
do not claim their visible contour was measured. Geometry is read in batches,
cached per font/label, and invalidated on scoped mutations, font readiness and
profile changes. The content-width owner consumes pending optics before its one
natural-width read. Run `node tests/test-action-optical-spacing.js` after building
the renderer for pixel, click, keyboard, density and Plugin Manager checks.

## Pixel action families and owner boundary
- A single ordinary Action owns one painted button. A wrapper used for a menu or subscription is not a second integrated toolbar. Keep explicit furnished/compound controls and scientific title bars integrated.
- Toolbar actions with the same explicit, valid Core-authored variant keep it after repeated semantic scans. Quiet actions do not silently become primary; add, delete and disabled states inherit the matching theme tokens.
- Opt a real mutually exclusive mode switch into the segmented Toolbar Unit instead of globally repainting arbitrary button groups. Button-label descendants (including the version badge) inherit the control foreground; do not substitute a generic muted body color.
