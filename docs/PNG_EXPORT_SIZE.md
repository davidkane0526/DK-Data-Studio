# Explicit output size for scientific PNG saves

The existing `scientificPlot.saveImage(target, baseName, format, options)`
call now transports one opt-in setting all the way to the shared chart
exporter and Host I/O. It does not alter a chart, resize a panel or enable
UI scaling.

```js
await ctx.ui.scientificPlot.saveImage(plot, 'fit_result', 'png', {
  pngSize: { width: 300, height: 180, scale: 2 }
}); // 600 × 360 output pixels
```

* `width` and `height` are positive whole export units. The optional
  **output multiplier** `scale` defaults to 2 and must be an integer from
  1 to 4. The raster is limited to 8192 pixels on either edge and
  16,777,216 pixels total. These are request limits, not a guarantee of
  available host memory. Malformed explicit requests fail before rendering
  or saving. No UI scale, device-pixel ratio, viewport or physical DPI
  participates in this calculation.
* Supply a plain record with just these own data properties in `pngSize`.
  Unrelated options are not forwarded to the renderer or to Host I/O.
  Without this opt-in a PNG save still uses the current rendered dimensions
  at 2×, including after a normal resize. Direct `toImage` options are
  unchanged. SVG saves still serialize the rendered SVG without changing
  its dimensions, paths, labels or embedded heatmap.
* The requested PNG is the existing renderer's `toImage` at those dimensions,
  not a new plot. Match the source aspect ratio if distortion would matter.
  A responsive chart can still change its ticks, label positions, fonts,
  sampling or aspect ratio after reflow. A fixed raster size is **not** a
  guarantee of identical content across layouts. It is also not a DPI,
  print-size or publication-quality preset. No sizes are persisted or
  inferred on user resize or when switching devices.
