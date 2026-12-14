# Unit Responsive / Density Contract — 2.5.38
## Mobile Surface allocation ownership
SDK 1.51.43 keeps responsive density inside Unit ownership while making Mobile outer geometry strictly Workspace-owned. Every semantic right/bottom companion consumes the final track resolved by the Workspace SplitController from the actual Workspace geometry; shared Mobile CSS does not apply a second viewport-size bound. Unit minima, preferred block sizes, internal scroll extent and responsive density stay inside the allocated Surface and never resize its parent track. Parameter Drawers remain independent overlay Surfaces and may still consume generic Unit inline constraints for their own minimum reasonable width.

## Geometry ownership / Surface negotiation

Responsive density remains Unit-owned. Each Layout evaluates its accepted responsive state against its **real allocated content width** and remains the only writer of its internal grid/flex geometry. PRIME, PlotGroup and other Units may publish intrinsic/detail constraints for internal composition and for explicitly defined overlay contracts such as parameter-Drawer inline fitting.

Scientific companion outer allocation is not a Unit negotiation surface. Mobile Presenter does not read recipe names, plugin breakpoints, `scrollHeight`, Unit block minima or descendant overflow to resize right/bottom tracks. Workspace `SplitController` is the sole default/user-preference and final-bound resolver against the actual Workspace frame; shared Mobile CSS only consumes the resulting track token. A Unit that receives less comfortable space must adapt or scroll internally rather than resize its parent Surface.

For parameter/data-control Drawers, responsive density and Surface allocation remain separate owners. A Layout Unit may publish the minimum local inline width required to preserve accepted controls, and Presenter resolves that generic deficit into the overlay Drawer width. This Drawer-only path must not reserve or alter scientific companion tracks. Saved Drawer width is a preference clamped to its live minimum.

One Core-owned Mobile split-state schema isolates Mobile from Desktop. Plugins/profiles cannot introduce private split generations.

All **41 public Units** are covered by `units.responsiveDensityAudit`. The default design principle is `compact-first-single-last-v1`.

- Unknown / zero measured width preserves the base recipe. It never means “smallest viewport”.
- Form, action, metric, connection and ordinary two-column layouts retain useful horizontal density while controls remain usable.
- Multi-column reductions are staged where useful; a six-column connection grid is 6 → 4 → 3 → 2 rather than 6 → 2.
- One-column fallback is a last resort for density-oriented ordinary UI. Scientific plot/table split compositions may stack earlier when their own minimum scientific geometry requires it.
- Plugins may tune only public Unit parameters: semantic variant, column preference, min item width, accepted gap/density, accepted responsive geometry/breakpoints, content inset, PRIME fill sizing, and Header hierarchy/meta placement.
- Desktop parameter/`data-control` PRIME regions may declare a restrained Workspace minimum width (`leftMin`) together with a nearby preferred width (`leftWidth`) and a main-workspace reserve (`leftReserve`). Core must honor that minimum as a true lower bound; responsive recipes must not be used as a substitute for letting the parameter rail collapse below its declared usable width.
- Mobile/overlay Presenters derive a **density floor** from descendant Unit recipes before accepting a saved or dragged drawer width. If a width would force a density-oriented Unit into its last-resort single-column fallback while more viewport width is available, Presenter grows the drawer only enough to remain above that floor. This is a lower bound, not a greedy target.
- Plugins may not override Core paint, typography scale, minimum hit geometry, state/accessibility semantics, lifecycle or ownership boundaries.

The release gate `npm run unit:density` enforces complete 41-Unit audit coverage, unknown-width base preservation, compact single-column ceilings for density recipes, and the current staged high-risk recipes.

## Unit authoring: MUST / SHOULD / MAY

- **MUST** preserve semantic roles, disabled state, focus, keyboard/touch access, minimum usable targets and lifecycle. Theme owns state paint. Unit owns its internal geometry; Presenter owns the outer frame. One element/physical property/state must not have competing geometry writers. Do not replace this with global zoom or private selectors.
- **SHOULD** keep accepted defaults. Use actual allocated content width; preserve the base recipe at unknown width. Prefer public compact variants and supported column reductions before stacking. Review non-default geometry with the real controls, keyboard and touch; do not automatically resize content to remove a warning.
- **MAY** select published variants, accepted geometry and breakpoints, layout preferences, permitted gaps and density. Scope genuine domain styles to domain-owned elements/slots. An accepted declaration is not itself a CSS conflict. See unitOwnershipContract() in sdk/visual-contract.js for the same catalog's roles, immutable axes and bounded tunables. No new layout schema or plugin-specific exceptions.

### Opt-in browser evidence

Keep inspectPluginCss and the package/schema validators. A static class selector alone cannot prove whether a runtime Unit writes a property. A host-side browser test can also call the mounted audit. Run on a disposable document; use the matching SDK, start before mounting and release in finally. No application or plugin should start this by default. Older hosts without the diagnostic are **unverified**, not a pass.

    // Inside a browser test with the SDK visual-contract module bundled as sdk.
    const trace = window.DKDSUI.beginInlineTrace();
    try {
      await mountAndExerciseExample(); // test harness: wait for stable layout
      const root = document.querySelector('.example-workbench');
      const sheets = Array.from(document.styleSheets).filter(
        s => s.ownerNode?.getAttribute('data-plugin-id') === exampleManifest.id
      ); // supply all and only this plugin's sheets, including platform styles
      const report = sdk.inspectMountedUnitStyles({root, sheets, trace});
      if (!report.complete) throw Error('Incomplete mounted evidence');
      if (!report.ok) throw Error(JSON.stringify(report.findings));
    } finally { trace.release(); }

ERROR: changing a Unit-written inline longhand and declaring a different value in a matching active plugin CSS rule is a competing ownership claim, **not proof of a visible change**. Inspect the writer, selector, priorities, computed result and screenshots. WARNING: a redundant equal declaration or an accepted non-default geometry needs review, not a forced rewrite. INFO: observed coverage. An unsupported or unreadable relevant rule, missing evidence, or an unresolved matching container condition returns complete:false and ok:false; do not treat partial coverage as approval.

This snapshot covers changed inline declarations routed through the existing Gate, still present on the same element. It expands shorthands through the browser CSSOM and compares logical sizes and edges on their physical axes. No document observer, global claims, DOM mutation or automatic correction. This is not a general cascade solver: repeat for actual states, widths, themes and hosts. It does not replace bypass diagnostics, style/paint checks, screenshots, scientific and interaction tests, or verification of package resources.
