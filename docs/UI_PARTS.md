# 插件可用的界面部件和服务

## 插件怎样使用

- 完整回复：`network.tcp` 的 `exchange` 加 `responseTerminator:'nul'`。
- 共用连接：能力 `network.tcp.interactive` 的 `current/open/claim/release/exchange/close`；连接变化看事件 `communication:interactive-tcp`。
- 退出前询问：监听 `dkds:prepare-to-close`，调用 `event.detail.waitUntil(承诺)`。结果是 `true` 才会退出。
- Unit 部件：先取 `const parts=ctx.ui.parts`，再用 `createNumericPad`、`createPopoverToggle`、`attachBandSelect`、`createTree`、`createGroupedList`（表头可拖动换位和改宽，自动保存；`trail` 给出层级线）、`fitOrFold`（放得下显示完整形式，否则显示折叠形式，二者只出现一个）、`createRailDrawer`、`showCompactAlert`、`createCompactField`、`markRowButton`（行尾加减按钮）、`markHeader`（单行或紧凑标题栏）、`setShown`（显示或隐藏）。样式自带，插件不用再写。
- AI 跑马灯指向哪里：给元素写 `data-dkds-ai-target`。
- 工程恢复：`ctx.recovery.create` 等。
- 插件包：`ctx.packages.newerVersion`、`sha256Hex`、`install`（只能更新自己）。
- 切到别的功能：`ctx.ui.activities.activateEmbedded`。
- AI 测量流程：注册能力 `studio.workflow`，提供 `tools`、`guide`、`conversation`、`appendTurn`、`scopeMatches`。注册后 AI 不能直接调用底层能力、运行自动化测试、停用或卸载插件；可以安装和启用插件。
- 测量授权：`studio.workflow` 再提供 `authorization()`（返回 `{title, target, active, owned, remaining, expiresAt, canAuthorize, reason, detail, choices:{runs, minutes}, defaults:{runs, minutes}}`；`choices` 里的 `null` 显示为「不限」，`remaining`／`expiresAt` 为 `null` 表示不限）、`authorize({runs, minutes})`（插件自己弹确认，取消返回 `false`）、`revokeAuthorization()`，「AI Agent / MCP」设置窗口的 MCP Server 一节就显示授权区。状态变化时发事件 `studio:workflow-authorization`。
- AI 光点指向真实控件：`studio.workflow` 提供同步的 `presenceTarget(commandId, input)`，返回 `{target, press}`（`target` 对应 `data-dkds-ai-target`；`press:false` 只指向不按下）或 `null`（不移动）。按下的命令会等光点落下再执行；停止类命令从不等待。

- 界面语言：`ctx.ui.parts.language` 的 `current`、`set`、`toggle`、`subscribe`、`register`。`register(名字, {中文: 英文})` 登记自己的词表，`§` 代表数值。
- 数据图：双指缩放自带。图窗图标用 `ctx.ui.parts.plotIcon(action, 'view' 或 'data')`。曲线写 `pointMarks: true` 画数据点，大小自动。
- 样式文件名以 `-page.css` 结尾时排在主题之后，不需要 `!important`。
- `requiresCore` 可写 `ui.parts`、`recovery`、`packages`。没有这些能力的旧程序会拒绝加载该插件。
- 数据只在用户指定时进入某个工作台：插件清单写 `data.assignment: "explicit"`。
- 修改 AI 光效后运行 `node tools/mobile/generate-ai-stage.js`。

## 外观名称（`src/core/ui/look.js`）

插件样式不写颜色、边框、圆角、阴影和字体，只写名称，例如 `--dkds-look:soft line-bottom`。框架加载样式时填入真正的值；名称不存在会报错。数据颜色由插件放在 `--dkds-tone`。

控件大小和行高也用这些名字，数值由 Core 定。框架内部组件用公开名字引用：样式里写 `:dkds(list-item)`，脚本里写 `ctx.ui.parts.part('list-item')`；框架以后改内部类名，只改 `look.js` 一处。打开别的功能用 `openActivity`，导出图窗用 `plotImage` 和 `pageColor`。

