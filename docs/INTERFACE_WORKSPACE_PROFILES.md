# Interface Manager: navigation, toolbars and workspace layouts

Use **软件管理 → 界面管理 · 搜索与恢复…** on desktop, or open the project
drawer on mobile. Try **固定** for navigation or **停靠** for workspace
panels. Enter opens the first result. The direct shortcuts remain available.
For density, status and scale, see [display settings](INTERFACE_LAYOUT_PREFLIGHT.md).

## Navigation and toolbar

* **优先固定** keeps a command ahead of ordinary ones; use the order number
  within its priority group. A narrow window still needs the overflow menu.
* **收纳到菜单** keeps the original action, including its enabled state.
  On desktop look under **工具** for workspaces, **更多功能** for toolbar
  buttons. On mobile use **分析 → 更多工作区** or the plugin overflow.
* Icon/text choices are for contributions with real icons. A text-only
  contribution is never replaced by an empty button. The active SUPER
  workspace cannot be sent to the menu. System commands, the primary view
  and the separate parameter control are not ordinary toolbar entries.
* Search and edit the current controls. Import validates schema 1 and the
  registered IDs, modes and orders. Undo import keeps subsequent manual
  edits. Nothing is saved until **应用**. Reset is also a draft.

## Workspace layout

1. Open the desired plugin and its panels. Open **工作区布局**.
2. Start with **当前布局**, **默认**, **数据浏览**, **分析与绘图**,
   **任务监控** or **专注**. Change logical panel width/height in pixels;
   0 means automatic. The splitter applies its own minimum, reserve and
   aspect rules. A size for a dock takes effect when a panel occupies it.
3. Expand a panel to choose its supported docking positions and collapse
   state. Only registered, mounted panels and their own capabilities appear.
   This does not create, close, reset or remount an experiment. A native
   mobile overlay is still subject to the host's region/viewport policies.
4. **每行默认图窗数** changes the requested number of plots per row in
   managed groups. Explicit plugin selections win, and a narrow viewport may
   show fewer per row. No plots, traces or scientific values are removed.
5. Enter a name before **应用** to save a reusable layout. To update a
   saved plan, select it and enter its name; a new name saves a copy.
   **仅删除选中的自定义方案** deletes that name without applying its settings.
   Reopen the same panels before using or importing a saved layout.
6. Workspace transfer carries only schema, owner, activity and supported
   layout fields. Reject unknown IDs, unsupported placements, malformed
   numbers and wrong workspaces. Apply writes through the normal split and
   portable state keys; originals remain intact if persistence fails.

**恢复全局设置** requires confirmation. It resets this device's display,
density, table spacing, navigation, toolbar and status preferences. It
preserves named layouts, individual workspace positions, theme preferences,
projects and instrument state. Use a workspace's **恢复默认 → 应用** to
reset that workspace. UI magnification is not an independent font multiplier
or a chart/export style editor.

## Reproduction

Run the usual runtime, styles, plugin index and SDK generation first.
The optional desktop fixture uses real isolated Electron windows, denies
network access and receives save requests in a test handler without writing
a user's file. The Android fixture runs the app's React components and
staged WebView under touch Chromium; native primitives are doubles, not an
APK or physical-device test.

```sh
node tests/test-interface-customization.js
DKDS_LAYOUT_TEST=1 electron tools/quality/interface-appearance-electron.cjs
DKDS_LAYOUT_TEST=1 CHROME=/path/to/chromium node tools/quality/mobile-interface-appearance.cjs mobile/assets/web
```
