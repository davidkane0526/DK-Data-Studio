# Interface scale/density: host preflight, not a live switch

`DKDSUI.host.interfaceLayout` is a host diagnostic, not a plugin capability or an
export preference. It has no Apply operation, active menu, startup work, new
storage key, event subscription or style writer. Nothing is mounted or
remounted. Its control flags remain false: it is unsafe to resize just one
renderer. Existing settings, including status-bar display and Reset/Cancel,
continue through their own SettingsRegistry surfaces.

```js
const layout = window.DKDSUI.host.interfaceLayout;
const draft = layout.begin();
const result = draft.preview({ schema: 1, uiScale: 1.25, density: 'compact' });
// Read result.current, result.estimate, result.unitExamples and blockers.
draft.reset();  // local 100% / inherit, no write
draft.cancel(); // discard and close; subsequent calls fail
```

The closed schema accepts a numeric scale of 0.80–1.50 in whole percentage
points and a density of default, compact or spacious. Presets are 80, 90,
100, 110, 125 and 150%. Bad, extra, non-data and project fields are rejected
before changing a draft. One preview cannot affect another. The estimated
layout budget is the current CSS viewport divided once by **requested app
scale**, classified by the existing platform breakpoint owner. It is not a
live DPI measurement or a screenshot prediction. A missing, shifted, pinched
or clipped visual viewport yields no estimate; the host must remeasure when
the viewport settles (including keyboard visibility and rotation).

`captureHealth({ kind:'full-viewport', cssWidth, cssHeight, pixelWidth,
pixelHeight })` takes dimensions only. Call it only for a known full viewport
frame, not a widget crop or desktop screenshot. It compares shape and size
against the current unshifted viewport, allows one raster pixel of rounding
per axis and reports measured pixels per CSS pixel. It does not assume that
devicePixelRatio equals screenshot scale, OS DPI, browser zoom, or native
screen-to-window ratio. A size match cannot authenticate the frame or rule
out a stale frame of equal dimensions. No pixels, clipboard reads or
synthetic inputs enter Core through this diagnostic.

## Why controls are unavailable

* Desktop: the main BrowserWindow and auxiliary plugin windows are created
  separately in desktop/main.js and desktop/main-modules/auxiliary-window-runtime.js.
  There is no coordinated app-scale apply/acknowledge/revert for all windows
  and a window created during a preview. Capture reads the whole webContents
  in screen-capture-runtime.js. Browser zoom is not an app preference.
* Mobile: RendererWorkspace and AiStage have separate WebViews with
  textZoom=100. The native shell owns status items and touches; AiStage uses
  measureInWindow, a renderer-width ratio, and a distinct PixelRatio path.
  Protocol 3 does not acknowledge live scale for these surfaces together.
  Changing textZoom or applying CSS zoom would not solve this.
* Density: in unit-template-scientific.js the PlotGroup compact/regular/
  comfortable gaps derive from BASE_METRICS (10/12/14 px). TableSurface
  accepts compact/comfortable/spacious, yet the structure stylesheet only
  specializes compact vs the baseline. Thus spacious has **no** claimed
  separate table geometry. Examples are unmounted defaults, not a request
  to rewrite accepted scientific detail, explicit gaps or local overrides.
* Scientific export: chart-runtime displayScale is an axis mode. D3 PNG uses
  export width/height and scale; with omitted dimensions it uses rendered
  chart state. SVG clones the rendered node. Reflow can therefore change
  implicit exports. Current preflight changes neither rendering nor export.
  Before live scale, verify explicit and implicit exports under actual zoom
  and decouple export geometry where necessary.

A future activation must use the existing Core SettingsRegistry per device
and host, transactional preview/Cancel, one coordinate contract for menus,
keypad, tooltips, touch, scroll, selection, overlays and captures, and real
main/dedicated-window and native shell evidence. Do not infer support from a
host string, screenshot ratio or the existence of a draft.
