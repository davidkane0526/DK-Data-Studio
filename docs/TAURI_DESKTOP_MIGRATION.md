# DKDS 桌面宿主迁移：Tauri / Rust

独立分支 `feat/tauri-rust-desktop`。这不是正式版，也不是 Electron 全量平替。现有 Web、Android、DKTS 和签名更新不变。

## 当前分支做什么

- 用 Tauri 2 / WebView2 启动同一套 DKDS 页面、插件索引和 SDK，不重写科学逻辑或界面。
- 先将主窗口的工程打开、保存和另存为移到 Rust。仍由共享格式解码器处理历史工程和字符编码；保存仍用 DKDS 工程 schema 3。Tauri 不冒充 Electron，也不暴露 Shell、网络命令或通用文件 IPC。
- 原位保存仅允许由本会话选择或保存过的项目路径，检测外部改写后拒绝，保存前保留旧数据独立快照，再以同目录临时文件替换。另存为不覆盖已有文件。预览版仅处理 `.dkds.json`，单文件上限 128 MiB。
- 在导入下拉菜单使用「打开 DKDS 工程…」，工程保存仍走原按钮。「导入数据/项目」可用 Rust 的本机文件选择器读取数据；数据权限不等于工程写权限。预览只用副本测试；关闭检查覆盖所有工程标签；有未保存修改时提供取消和显式放弃，超时或插件拒绝时保持窗口打开。尚未迁移 Electron 的完整恢复策略。
- 数据读取由原生选择器授权：每次读取绑定当前窗口和临时令牌，按块读取，文件大小或修改时间变化就中止。工程只保存不含授权令牌或绝对路径的来源标识。

- CSV、文本、SVG 和常见图片等导出走主窗口的系统保存对话框。仍需用户触发导出动作；取消、导出失败和已有同名文件不会回退到浏览器下载或覆盖原件。预览导出上限 64 MiB。

- 复制表格或诊断文字走本机剪贴板写入，仍需要显式点击现有的复制操作；失败不会退回网页剪贴板。仅支持写文本，不读取或监视系统剪贴板。

- 插件管理器的「导出SDK」走原生保存对话框，只提供编译时核验的当前 SDK ZIP，不读取任意路径，不覆盖同名文件。

- Windows 主窗口沿用 DKDS 原有自绘标题栏及原来的最小化、最大化、还原和关闭按钮；空白处拖动、双击最大化。主窗从创建起隐藏且不带系统标题栏，原自绘按钮绑定后立即显示，不等待绘图和插件启动。若界面无法初始化，8 秒后只显示带系统标题栏的兜底窗口，晚到的脚本不再切换。关闭仍经过工程未保存检查和独立窗口同步。Windows 联测分别记录首窗及工作区就绪时间。

## 独立窗口预览

- 沿用现有内置 TOP 工作区和窗口配置。默认构建不开放实验入口；专用 Windows 分支构建同时启用前端开关和 Rust 功能。分支 CI 用实际 WebView2 验证插件窗口打开、重复打开、修改状态、关闭与重开，再上传 EXE。
- 每次可开一个插件独立窗口。绑定到打开时的项目标签；首次打开读取该项目的快照，重复打开只聚焦现有窗口。暂不实时同步主窗的后续新数据，也不支持插件预热。已批准安装的外部 ZIP 可声明独立窗口，限定项目持久化、唯一工作区 ID、无其他插件依赖、无额外任务或算法提供者；其声明脚本只在关联子窗口启动期间可读，不使用内联 JavaScript。
- 关闭时只允许把本插件的状态和新增结果交回原项目。已有结果不由子窗口覆盖或删除。如主窗与子窗改了同一插件状态、原项目被替换或超出传输上限，窗口保持打开并提示，不静默覆盖。主程序退出前先关闭并同步子窗口。
- 子窗口没有主窗的项目文件、通用数据文件、系统剪贴板、HTTP 或 AI 权限；现有插件 TCP 契约仍按窗口约束提供设备会话。主窗专用权限不下放；需要这些功能请回到主窗口。没有移植 Electron 的所有独立窗口功能。

## ZIP 外部插件首装

插件管理器的「安装 ZIP」使用原生选择器与一次原生确认。仅支持 SDK 1.19 Format 2 ZIP，新插件按原包原子写入此预览版专属目录。重启检查 ID、内容摘要与 SDK 清单，任何不匹配的包不加载。旧预览已经暂存的包不会自动执行；如需安装，重新选择原 ZIP 并确认。

插件脚本只从原生受限资源源加载，不使用 inline、eval、blob 或通用文件路径。主窗口可加载已验证包声明的脚本；子窗口只有所属包的启动授权，不拿主窗授权或通用脚本加载器。外部 ZIP 可从“安装 / 更新 ZIP”选择更高 SemVer 版本，也可在插件卡片上卸载。两者均由 Windows 对话框确认、下次启动生效，无需热替换或强制退出，旧 ZIP、插件设置及工程数据均保留。不能覆盖或卸载内置插件。

## 设备通信验收范围

Rust 已有第一版带帧界限和总超时的 TCP 会话，Windows 自动验收的测试二进制只连接其启动的本机回环模拟器。只允许原工程建立会话；测试工作区的独立窗口复用该会话，不自己连接，也不能更换项目。半包断线会关闭旧会话；重连后拒绝旧会话号，不重发旧请求。测试读数经独立窗口追加到原工程，不覆盖已有数据。

Windows Tauri 沿用 Electron 插件的 `ctx.services.require('tcp')` 和 `open / exchange / close` 接口，原设备连接、测量和解析逻辑仍由插件持有。不增加“只读识别”菜单或额外确认。Rust 支持 OS 路由、Wi-Fi/以太网/指定网卡、显式源 IPv4、NUL 帧和普通 TCP 静默窗口、残帧诊断、超时关闭与共享会话。可下载预览不包含模拟器。自动验收使用原 TCP 服务接口但固定在本机模拟设备；真实设备、真实网卡组合、长时测量尚需实测，Electron/DKTS 正式版未改。

## AI 请求和凭证

沿用原 AI 面板和内核：日常聊天仍按原来的 OpenAI 兼容 / Anthropic JSON 契约，云端选项保留 OpenAI 官方 Responses、SSE、文档传输、后台任务查询和取消接口。Rust 不接管或扩大 AI 工具权限；原工程上下文、工具审计和数据保护仍由 Core 处理。取消本地流会断开连接，不等于远端后台任务已取消；远端仍走原有云端取消操作。

Windows 预览使用 DPAPI 保存密钥，绑定输入的完整服务地址，拒绝凭证重定向，不把已保存密钥回填到网页。更换地址后要对新地址保存密钥，不能移用旧地址的密钥；正式版 Electron 凭证尚未迁移。自动验收通过本机模拟服务，不调用付费接口。旧用户设置迁移及真实云端验收仍是切换项。

## MCP 本机接口

原 AI / MCP 面板仍能启动和停止 MCP。Rust 服务默认关闭，启用后监听 `127.0.0.1:8766/mcp`，仍使用 `x-dkds-token` 与原来的 Streamable HTTP JSON 返回方式，保留 `2025-06-18`、`2025-11-25` 协议。工具和资源由同一个 Studio Kernel 提供，不复制或放宽项目权限，也不新增电脑、终端或设备操作入口。子窗口没有 MCP 的 IPC 权限；主窗口只在用户确认关闭后撤销 MCP 会话。取消关闭不停止服务。

Token 和启用状态由 Windows DPAPI 保存；已有 Token 时可留空再启动。服务绑定回环、检查 Host/Origin、校验 Token，不发布局域网地址。此预览不保留 Electron 自动发布 LAN 地址的行为；异机 MCP 接入还需要单独设计和验收，不等同于此功能。Electron 配置不自动导入。

## 桌面截屏

Windows 预览沿用「截屏和录屏」面板的截屏按钮，使用当前 DKDS 主窗自己的 WebView2 捕获 PNG，不调用系统选屏，也不抓其他窗口。默认保存在「图片 / DK Data Studio」，可以手动选择文件夹，同名截图不覆盖。录屏仍未移植；跨电脑 MCP、LAN 和 SMB 不属于此次截图功能。

## 在 Windows 构建

装好 Rust、MSVC Build Tools（Desktop development with C++）和 WebView2。Node.js 22 以上。

```powershell
npm install --ignore-scripts --no-package-lock
node scripts/prepare-tauri-desktop.cjs
node --test tests/tauri-project-host.test.cjs tests/tauri-data-host.test.cjs tests/tauri-export-host.test.cjs tests/tauri-close-host.test.cjs tests/tauri-clipboard-host.test.cjs tests/tauri-window-catalog-host.test.cjs tests/tauri-activity-host.test.cjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo build --locked --release --manifest-path src-tauri/Cargo.toml --features custom-protocol
.\src-tauri\target\release\dkds-tauri-desktop.exe
```

要本地启用此独立窗口实验，先设置 `$env:DKDS_TAURI_TOP_PREVIEW = "1"`，重新运行打包，再用 `--features custom-protocol,experimental-top` 构建。

分支 CI 只上传内测 EXE 到 Actions（无签名、无安装器、不触碰线上）；不覆盖正式版。

## 旧工程与采集回放

Windows 打开工程使用相同的兼容转换器，接受旧版普通 `.json` 和 `.dkds.json`，包括带 BOM 的 UTF-16。打开文件本身不写入；手动保存仍须是有效 Schema 3，覆盖当前文件前保留独立备份，发现外部改写不覆盖。建议第一次另存为新文件。

分支的 Windows 联测使用合成的旧版工程，不访问用户原始数据。对照使用正式 Electron 的工程解析器与磁盘保存服务，然后经过 Tauri 实际 WebView 界面打开、读取一个模拟设备值、另存和重开；逐列对照 65,536 个 I–V 行及 256 个脉冲行、原始行号、ZIP 插件状态和独立新增结果。真实用户工程、接线、混合网卡和长时采集仍需另外验证。

## 停用 Electron 之前的验收顺序

1. Windows 真机开同版本和旧项目副本：大表、中文路径、编码、历史迁移、保存后重开、外部改写冲突、异常关闭。
2. 验证 CSV/文本原生分块读取和 Electron→Tauri 的来源识别；验证常见导出格式，迁移剪贴板、SDK 插件 ZIP 安装与隔离窗口，使用现有 Core API，不添加产品专用旁路。
3. 迁移 MCP、凭证、局域网和仪器 TCP；先验证回包/取消/重复请求和接线安全，不连接真机作为开发默认。
4. 迁移录屏等 Windows 专有功能及签名安装、自动更新；做新旧工程、现有插件和旧用户设置的迁移验证，再决定何时切换。
