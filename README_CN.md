> **V3.72.128 Release**：Pixel 新增独立暗色调色板；普通按钮不再重复描边，统一图窗工具按钮、增删禁用状态和版本号对比度。

> **V3.72.127 Release**：普通按钮按文字墨迹和图标轮廓分别计算留白，字号变化时同步调整。保留紧凑工具栏、通栏宽度和点击区域；切换语言后按新标签重新计算布局。

> **V3.72.126 Release**：支持新版KULT范围资源的独立校验、后台安装与重试。仅实际已启用插件含相应资源时安装；保留旧资源和现有实验数据。

> **V3.72.125 Release**：保留 .124 的真实界面门禁，将统一检查器归入现有质量工具目录，保持原框架文件组织要求。

> **V3.72.124 Release**：统一两端框架门禁。插件资源卡片在默认与 Pixel 主题及窄屏下都由真实界面检查同语义尺寸、配色和可信点击，保留已有数据。

> **V3.72.123 Release**：保留资源卡片原地重试和安装状态刷新，把资源控件、原生主文档校验分离到独立模块，避免无资源时触发定时器。保持原有框架大小门禁。

> **V3.72.122 Release**：插件配套资源安装失败后，直接从对应插件卡片重试，状态原地刷新。内嵌资源优先；同会话内校验通过的在线资源无需重复下载。每次安装使用独立的临时目录，结束后只清理本次确认拥有的目录，不动原实验数据和厂商备份。

> **V3.72.121 Release**：修正 Windows 发布检查对旧布局的假设，核对内容自适应行的文字监听范围和 Pulse 工具栏的实际布局归属。包含上一版的启动及菜单修复。

> **V3.72.120 Release**：内容测宽在界面翻译完成后合并一次刷新；Pulse Analysis 2.12.17 文件工具栏不再压缩长标签，英文空间不足时自动重排，切回中文恢复单行。 统一右键菜单图标和文字列，Esc 优先关闭当前菜单；合并重复命令菜单与独立工作台导航的注册刷新。

> **V3.72.119 Release**：统一移动触屏下拉、右键菜单的 44px 命中高度，保留桌面菜单原有紧凑间距；长列表可滚动选择。

> **V3.72.118 Release**：插件管理和自动化测试的同类标题按钮统一按密度留间距；八张统计卡的数字及上下留白对齐，包括带刷新按钮的卡片。

> **V3.72.117 Release**：启动时点标题栏菜单不再需要点第二次；按 Esc 可以取消，不会自动执行菜单里的命令。

> **V3.72.116 Release**：从软件管理首次打开自动化测试后，菜单会正确收起，不再挡住“返回主图”。

> **V3.72.115 Release**：保存弹窗按焦点执行，Esc 取消。导入队列按钮依真实选择启用，冷启动后已打开的导入页会自动补齐用途，不用重开。

> **V3.72.114 Release**：Pixel 正式内置，随 SDK 提供主题蓝图。保留粉色按键、树行对齐和随密度变化的间距。

> **V3.72.113 Release**：新增 Pixel 可选浅色主题，以粉色按键、奶油白底和薄荷绿列表区分操作。修正树列表选中项轻微向左跳动；不改变当前主题和科学数据颜色。

> **V3.72.112 Release**：保留 3.72.111 的已审阅主题与界面修复，同步历史视觉回归检查至新的控件状态与容器语义。

> **V3.72.111 Release**：主题控件语义、预览隔离、按下/禁用/焦点样式及独立工作区表面修复；诊断根据实际渲染与映射报告。优化插件管理、小窗口尺寸适配及 JS 插件草稿入口，内置 Data Center 1.15.42。

> **V3.72.110 Release**：Windows 桌面端 SMB “浏览…”使用系统目录选择器，支持已映射网络盘和 UNC 目录。只读取明确选中的共享目录，保留原手动连接入口。

> **V3.72.109 Release**：SMB 网络文件支持粘贴普通 UNC 路径，明确打开后进入对应共享及目录。输入及取消不会触发网络访问，沿用原有凭据和导入入口。

> **V3.72.100 Release**：Electron 桌面增加本机当前工程跟随模式，配对后可共享当前流程、测试类型与公开科学数值表，并同步后续提交结果；工程切换或停止共享即撤销授权。保留独立局域网网页版和已有数据。

> **V3.72.99 Release**：主题框架补齐输入框、树形行、材质深度、标签与悬浮控件等语义外观，保留旧主题兼容。

> **V3.72.97 Release**：标题栏直接显示原始 Logo，去掉额外背景、边框和阴影，保持图标尺寸；AI 输入框简化提示文字，折叠高级选项保持紧凑。

> **V3.72.96 Release**：去掉重复标签和布局的说明文字，只保留单位、错误、不可用原因和安全提示；系统弹窗改为框架风格的确认窗口，由主程序管理，页面和插件脚本不能代替用户确认。

> **V3.72.95 Release**：插件更新只在用户确认后开始，确认后不再因软件忙碌而推迟；不能直接切换时按正常退出步骤关闭并自动重启到新版。空闲的 MCP 和局域网网页服务不再阻止插件更新。

> **V3.72.94 Release**：新增插件协作热更新与原生签名事务，空闲时保护原工程、数据与连接，运行中延后更新；同时修复 Data Center 初始化、增加旧版恢复与签名基线迁移保护。

> **V3.72.93 Release**：插件更新时保留仍在使用的独立窗口和原工程数据，版本冲突时明确等待启用，不再强制关闭旧工作区。

> **V3.72.92 Release**：桌面初始窗口在工作区足够时保留 1680×1040，在小屏幕上自动适配可用显示区域；不改变已打开窗口或工程数据。

> **V3.72.91 Release**：将桌面运行状态统计拆分为独立模块，修复批量导入模块导出，功能与既有数据保持不变。

> **V3.72.90 Release**：桌面数据导入增加文件夹批量选择与分页预览，按需读取文件，保持源文件及已有工程数据不变。

> **V3.72.89 Release**：独立插件窗口补齐 Core 既有数据保护策略，修复 DKTS 独立窗口插件激活失败。

> **V3.72.88 Release**：桌面状态栏取消长按就地编辑，仅保留右键菜单的显示、隐藏和排序；网页版与 Android 行为不变。

> **V3.72.87 Release**：新增历史恢复按需读取与工程身份回滚事务，预取可信内置插件脚本，保留完整原始数据和已有恢复快照。

> **V3.72.85 Release**：完整保留插件资源后台安装，资源生命周期归入独立宿主模块；取代未完成全平台构建的 3.72.84。

> **V3.72.84 Release**：Windows 桌面宿主支持后台安装经过校验的插件资源。DKTS 的 KULT 模块可随 ZIP 或固定官方地址取得，保留已有测量数据，不开放任意命令。

> **V3.72.83 Release**：派生产品可启用 Agent 与 MCP 共用的已有数据保护，不增加关机或终端权限。

> **V3.72.81 Release**：截屏和录屏恢复展开修复完成共享无障碍契约对齐。取代缺少 Windows 发布资产的 3.72.80。

> **V3.72.80 Release**：截屏和录屏小窗折叠后，从工具菜单再次打开会展开原窗口并保留已输入的设置。截屏、录屏和保存逻辑不变。

> **V3.72.79 Release**：科学曲线保留缺测断段和原图例，隐藏的图形预览不占用渲染，来源目录不再整表复制。框架的生命周期和导出归属通过正式门禁。本版取代未完成全平台验收的 3.72.78。

> **V3.72.78 Release**：科学曲线可在缺测处断开并保留原图例。数据中心仅在图形可见或明确导出时准备预览，来源目录不再整表复制。原始数据、点选择和导出保持不变。

> **V3.72.77 Release**：完整保留上一版布局和无障碍修复。Windows 发布前的关闭检查用独立进程组核验应用及其子进程，并明确限制等待时间，不误把系统进程当成软件残留。

> **V3.72.76 Release**：修复公共 Layout 配方的对齐声明被覆盖的问题。统一导入文件列表的勾选控件，改善项目页签和插件管理的控件名称与点击区域。真实渲染器检查纳入必跑门禁，科学图形和插件逻辑保持独立。

> **V3.72.75 Release**：展开项在不同系统字体下保持一致的点击高度。含云端选项和项目记忆、任务界面修复，原有权限和操作不变。

> **V3.72.74 Release**：统一 AI 助手云端选项与项目记忆、任务的界面控件。窄屏不拆散标签与下拉框，短屏可以滚动云端选项，输入框和发送按钮保持可用；原有权限和发送规则不变。

> **V3.72.73 Release**：界面管理的工作区和工具栏可直接拖动现有条目来排序，不另加图标。触屏短划仍滚动，长按后拖动。保留落点提示与“应用”后写入，状态栏编辑不变。

> **V3.72.71 Release**：长按编辑不再给每个状态项套亮色边框，桌面右键菜单改为单列勾选列表。显示、隐藏、拖拽和原有布局不变。

> **V3.72.70 Release**：编辑底部状态栏时，按钮不再抖动。点 × 隐藏、点 ✓ 恢复，拖动排序和桌面右键菜单的操作不变。

> **V3.72.69 Release**：长按底部状态栏即可就地编辑。点 × 隐藏，点 ✓ 恢复，拖动按钮调整顺序；桌面也可以在右键菜单里勾选、取消勾选或直接拖排。更改保存在本机，和原设置共用同一份布局。

> **V3.72.68 Release**：AI 可在本地预览 PDF 的指定物理页，包括没有文字层的扫描页。确认后发送时，附件只有这页 PNG，不会附整份 PDF。保存派生结果时保留页码与来源指纹。

> **V3.72.67 Release**：AI 后台请求若没收到回执，工程会保留“可能已提交”的记录，不会擅自重发。重开相同存档不会覆盖未保存的编辑，迟到的状态也不会把已结束的任务改回运行中。

> **V3.72.64 Release**：内置 Agent 和 MCP 可读取当前窗口的真实控件树。AI 操作可看到鼠标轨迹和跑马灯；没有对应控件的操作标为后台，独立插件窗口只对已确认的同项目控件显示提示。

> **V3.72.63 Release**：连续编辑数据时，撤销记录只保留修改过的值；检查未保存状态不再复制整张数据表。撤销、重做和原始数值精度保持不变。

> **V3.72.62 Release**：桌面和安卓的界面管理合并为一个入口。打开即可调整缩放和控件密度；布局、导航、状态栏和其他设置集中在「高级设置」。已有工作区和项目数据保持不变。

> **V3.72.59 Release（本地候选，尚未发布）**：可选导航树、列表图标、单行操作与页签样式；已有 Unit 默认不变。

> **V3.72.58 候选**：可选 Panel 标题栏与正文布局，保持已有主题、默认 Unit、滚动和数据。

> **V3.72.57 候选**：Field、Panel 正文及标准字段网格可按原容器流转，保留原来的参考栏、扫描参数与时序布局；未启用的界面和科学数据不变。

> **V3.72.56 候选**：公共 Field 按原生容器精确宽度适配窄屏参考下拉和表格控件；不改变领域面板、默认界面或科学数据。

> **V3.72.55 候选**：公共 Field 可选按排版方向适配控件宽度与上下限，不改变默认界面或输入方式。

> **V3.72.54 候选**：公共 Field 可选用表头作为宽屏标签，在指定容器宽度恢复逐字段标签。原插件默认不变。

> **V3.72.53 Release**：Unit 第 2 阶段：弹出框（Popover）新增可选的正文布局 `bodyGeometry` / `bodyResponsiveGeometry`，由 Core 用已接受的 Layout 词汇在定位前写到正文上，插件不再需要用 CSS 改 Core 的弹出框正文。不传新参数的弹出框不变。工程文件、数据格式和科学计算不变。

> **V3.72.52 Release**：Unit 第 1 阶段：输入框（Field）新增可选的按内容定宽 `widthPolicy`（可设最小、最大宽度）和紧凑密度 `density: 'compact'`（28px，与 Parts 紧凑字段一致）；content-row 在添加子项、编辑内容宽输入框时自动重算宽度；插件样式检查把裸控件宽度规则列为警告。现有插件不使用新选项，其他插件 36 个场景和共振分析 38 个场景与 3.72.51 逐像素一致。工程文件、数据格式和科学计算不变。

> **V3.72.51 Release**：界面偏好与数据、导出尺寸分离。AI 可直接选文件、选择工程表格和列，读取 PDF 文字层并保存有来源的派生数据；在线能力以所选服务实际支持的操作为准。可选操作提供方沿用已有命令和能力注册，不安装相应插件时不增加设备入口。

> **V3.72.50 Release**：手机宽度（720px 以下）的插件页头：标题和“关闭窗口”在第一行，按钮单独一行，不再出现“数据中/心”这种逐字折行，“运行工作流”“分析勾选”“计算 TER”等按钮不再被截成只剩图标；宽屏不变。Vth 工作台图例显示曲线名，不再显示内部编号，拟合线标为“拟合线”。TER 自动检测的参数显示到 12 位有效数字（step 显示 0.005 V，不再是 0.004999999999999893 V），内部保存的数值不变，手动修改照常生效。共振分析 38 个场景与 3.72.49 逐像素一致，其他插件只有这三处变化。工程文件、数据格式和科学计算不变。

> **V3.72.49 Release**：科学图坐标轴：数值很小或很大时（例如 0.000000004），刻度改用统一的 SI 前缀（4n、150p、7p），不再超出左边距被截断；普通刻度（0.4、0.045、-2）不变。共振分析：组图面板标题固定一行，窄屏下说明文字用省略号结尾，不再换行压到上面的曲线检查器。和 3.72.48 对比，只有组图、曲线检查器和栅压分析图的 y 轴刻度以及 390 宽的组图标题有变化。工程文件、数据格式和科学计算不变。

> **V3.72.48 Release**：Unit 新增可选的“按内容定宽”布局 `content-row`。每个控件声明最小、自然和最大宽度（px、ch、em 或按内容），以及放大和收缩权重；整行按实际宽度分配，放得下就排一行，放不下按插件声明退成对齐的少几列或横向滚动。窗口缩放、字体加载、换主题和换语言时都会重新计算。目前没有任何插件使用它，现有界面不变，共振分析 38 个场景的视觉基线与 3.72.47 逐像素一致。工程文件、数据格式和科学计算不变。

> **V3.72.47 Release**：修复 DKTS 界面热更新里的插件样式。DKTS 的热更新包还带着 4200 插件页样式（ui-shell.css），3.72.44 起这份样式被并进上一段主题样式，Unit 简写选择器没有展开，规则全部不生效；DKTS 跟上 3.72.44 及以后版本后，只改 4200 页面样式的热更新会看不到效果。现在插件样式放回插件层，按安装版本同样的方式展开，并排在插件自带样式之后，能正确替换。DKDS 自身热更新不变，工程文件、数据格式和科学计算不变。

> **V3.72.46 Release**：左上角品牌区固定宽度改为与 DKTS V0.3.102 一致（3.72.45 按 V0.3.101 定，V0.3.102 的版本号更宽，按钮组差 3 个屏幕像素）。现在“导入／保存／导出”起点与 DKTS V0.3.102 一致。工程文件、数据格式和科学计算不变。

> **V3.72.45 Release**：标题栏左上角品牌区改为固定宽度。原来它随名称和版本号文字变宽，DKDS 的“导入／保存／导出”按钮组比 DKTS 靠右约 6px。现在分隔线和按钮组起点与 DKTS 完全一致，名称或版本号稍长只占用分隔线前的留白。工程文件、数据格式和科学计算不变。

> **V3.72.44 Release**：修复界面热更新的样式优先级。已应用热更新的 Windows／安卓 DKDS 上，热更新样式原本放在所有样式层之外，盖过了 Unit 和插件页面样式，导致 4200 等插件页的标签变成胶囊、删除按钮不显示红色、导航选中和悬停变成整块填色。现在热更新样式回到各自原来的层，显示与 DKTS 一致。工程文件、数据格式和科学计算不变。

> **V3.72.43 Release**：全部插件统一使用 ZIP，文件名保留 `.dkplugin`。Windows 与安卓共用安装和更新包，插件管理、SDK、Python/Jupyter 和局域网发布均导出 ZIP。已安装的桌面插件会自动迁移，旧 4200 可从「插件管理 → 检查更新」升级到 0.8.206。

> **V3.72.42 Release**：Windows／安卓完整更新后，原版 4200 外部插件 **0.8.106** 的卡片恢复「检查更新」，可确认升到 **0.8.205**。程序更新不会自动换插件。请先保存或导出工程和旧插件，确认仪器已断开，再在卡片上安装。升级后，受支持的旧固定偏置／列表时序可按原模式继续编辑；无法核验的旧方案可打开检查和导出，不会直接执行。

> **V3.72.41 Release**：修复「更多功能」中点击命令后菜单关闭、页面却没有打开的问题。共振分析中的「栅压分析」「峰间距」「物理机制」现在都能从菜单进入，工具栏按钮也支持键盘激活。分析算法、导出格式和布局不变。

> **V3.72.40 Release（main，未发版）**：只升版本号，不改代码。main 已在 3.72.39 正式版之后多了 40 多个提交，升号后从版本号就能分清装的是 3.72.39 正式版还是之后的 main。没有打标签、出安装包或改更新渠道。

> **V3.72.39 Release（dev）**：科学绘图的坐标轴刻度和标题任何宽度下都不再重叠：按刻度文字的实际大小留出边距，刻度与标题之间留 8px；图变窄时自动减少刻度数量，刻度文字之间也至少留 8px。

> **V3.72.38 Release（dev）**：绿色实心按钮统一改为浅色样式：和标题栏 + 按钮同一个颜色，按钮底是这个颜色的浅色调，文字和细边框用这个颜色；深色模式同样适用。科学绘图框选没有指定动作时默认放大。

> **V3.72.37 Release（dev）**：标题栏里的 +／− 按钮缩小为 20px（符号 8px），不再撑高标题栏，移动端标题栏也不会把它裁掉。

> **V3.72.36 Release（dev）**：新增「只显示」字段和数值字段：数值字段只接受数字，触屏上点开内置数字键盘，不再弹出系统输入法；只读框点按不再获得焦点；字段可按内容定宽，圆角跟随主题；标题栏里的 +／− 按钮上下居中，底色改为薄薄一层。

> **V3.72.35 Release（dev）**：弹出面板（如顶栏按钮打开的选择面板）显示在顶栏和项目标签栏之上，标题栏不再被遮挡；数据管理表头显示「数据表／分析结果」，内部编号只在悬停时显示；数据管理预览表同一列数字位数统一（7 位有效数字、不足补 0，如 -3.000000、0.05000000、1.923858e-13），整数列保持整数。

> **V3.72.34 Release（dev）**：科学绘图鼠标悬停数据点时显示曲线名、序号和 x、y 值，插件可用 `formatPointTooltip` 自定义内容、`pointTooltip:false` 关闭；提示不拦截鼠标，框选、滚轮缩放和点选曲线不变。安卓状态栏语言图标「文」「A」上下重叠一半高度（需新 APK 生效）。

> **V3.72.33 Release（dev）**：撤回 V3.72.32 的单字「文」。安卓状态栏语言图标保持原来的「文A」，像桌面端一样「文」在左上、「A」在右下，画在 12 px 图标位内，不再折成上下两行（需新 APK 生效）。

> **V3.72.32 Release（dev）**：安卓状态栏语言图标改为单字「文」：原生图标位只有 12 px 宽，「文A」被折成上下两行；原生状态栏图标同时限定单行。

> **V3.72.31 Release（dev）**：图例真正自动换行：放在图上方，条目完整显示、最多两行，更多的上下滚动（4 px 细滚动条），鼠标悬停直接滚轮滚动且不缩放图。修复：工作台通用按钮样式把图例每项撑到 32 px 高，两行只露出一行半；标签在 120 px 处截断；条目多时自动改到窄侧栏；外壳滚动条颜色让细滚动条失效。

> **V3.72.30 Release（dev）**：关闭项目标签时发出「工程已关闭」事件（含是否已保存），插件可据此清掉未保存工程的本地恢复副本；对话框新增 `size:'comfortable'`，问次数、名称等短问题时文字、输入框和按钮更大。

> **V3.72.29 Release（dev）**：图上方或下方的图例最多两行，条目更多时上下滚动；滚动条变细，鼠标放在图例上直接用滚轮滚动，不用先点击。

> **V3.72.28 Release（dev）**：插件管理里，插件可以在自己的卡片上放操作按钮（如「检查更新」）；安卓状态栏的语言切换按钮恢复图标。

> **V3.72.27 Release（dev）**：科学绘图支持右侧第二 Y 轴。曲线设 `yAxis:'right'` 即画在右轴，右轴有自己的刻度、标题和数值格式；框选放大、滚轮和双指缩放、对数切换、复位同时作用于两个轴。

> **V3.72.26 Release（dev）**：在「工具 → 截屏和录屏」中选择保存位置，拖动或缩小设置窗。采集时自动隐藏设置窗，录屏期间从底栏计时、暂停、继续、停止保存或中止。语言切换采用用户提供的中英图标。MCP 能逐个演示被修改的控件，并报告写错或漏填的参数名。

> **V3.72.25 Release（dev）**：状态栏加入内置「截屏」「录屏」：Windows 截当前窗口存到「图片\<程序名>」，录屏只录本程序窗口、存到「视频\<程序名>」；安卓截屏存相册，录屏请用系统「屏幕录制」；网页版由浏览器选择画面后下载。功能由 Core 提供（`ctx.io.capture`）。语言切换图标改为「文A」，外国用户也能认出。

> **V3.72.24 Release（dev）**：AI Agent / MCP 窗口更紧凑：MCP 的 Token 与按钮、测量授权的次数／分钟与按钮各放一行，窄屏整行换行；授权次数和时长下拉框显示数值，不限时写「不限」（修复 `dom.create` 不认 `textContent` 导致的空白选项）；状态栏语言切换改用「文」图标，不再和「通信」相同。

> **V3.72.21 Release（dev）**：「AI Agent / MCP」设置窗口的 MCP Server 一节新增通用测量授权区（由注册 `studio.workflow` 的插件提供标题、限额与确认）；AI 光点可由插件指明真实控件，按下类命令等光点落下再执行。

> **V3.72.20 Release（dev）**：收敛 Android R8 第三方反射保护，精确保留 NTLM/SMB3 所需 MD4、AES-CMAC 实现；仅对已审计的桌面 Java 可选接口使用精确缺失类例外，并检查最终 DEX 的关键类定义。

> **V3.72.19 Release（dev）**：Android Release 启用 R8 保守代码裁剪，保留类名、方法行为、原生桥接、SMB 加密及全部资源；CI 验证 R8 输出并统计 DEX 体积。实机验收后再决定是否进一步优化。

> **V3.72.18 Release（dev）**：精简 Windows D3 重复模块资源，保留完整浏览器版与许可证；Android CI 使用预装 JDK 工具链，避免自动下载 JDK 所需的外部解析插件阻塞构建。

> **V3.72.17 Release（dev）**：Windows 生产包仅保留 Chromium 英语（美国、英国）和中文（简体、繁体）语言资源，通过实际产物检查确保所需语言包完整，保留 Chromium 核心、GPU、ICU、许可证及所有 DKDS 功能。

> **V3.72.16 Release（dev）**：生产打包审计工具归入 quality 工具层，SDK 导出使用标准 ZIP Deflate 压缩，保持完整文件、清单、内容哈希和离线导出能力。

> **V3.72.15 Release（dev）**：精简 Windows 和 Android 生产打包，排除已经进入生成 Runtime 的构建专用组成源码、构建清单及品牌设计原稿；保留 SDK、插件、运行时和界面资源，并在 CI 中统计实际发布包体积。

> **V3.72.14 Release（dev）**：底部状态栏中英切换按钮增加双向切换图标，沿用统一状态栏组件和主题样式。

> **V3.72.13 Release（dev）**：启动时只在后台检查更新、不再弹出对话框，有程序更新时版本号右上角显示绿点；点过的按钮（如「安装插件」）不再残留悬浮提示。

> **V3.72.8 Release（dev）**：更新对话框高度跟随内容，去掉「本次跳过」，关闭即跳过（桌面与安卓）。

> **V3.72.7 Release（dev）**：新增检查，防止仪器或 DK Test Studio 的代码进入 DKDS；SUPER 页说明改为“程序”，英文翻译在各产品中都能对上。

> **V3.72.6 Release（dev）**：语言切换改用 DKDS 统一的页面监听；其余内容与 V3.72.5 相同。

> **V3.72.5 Release — 界面部件与服务（dev）**：状态栏一键切换中英文；数据图内置双指缩放；AI 操作时显示光效；插件可直接使用数字键盘、树、分组列表等部件。已通过自动测试和浏览器比对，未在真 Windows 和平板上单独验证。

> **V3.72.4 Release — DKDS 软件内更新验证版（dev）**：将完整程序版本统一提升至 V3.72.4，供已安装旧版 DKDS 的 Windows、Android 用户通过软件内版本按钮测试更新检测、下载、校验和安装。GitHub Actions 的 Windows/Android 预览发布与独立 CSS 热更新均改从 `dev` 分支发布；热更新编号 `aNNNN` 与完整程序版本独立。DKDS 只保留通用通信与原有分析能力，不包含 DKTS 或 KXCI 专用仪器逻辑。更新成功需以 Actions 发布完成和真实设备安装验证为准。

> **V3.72.1 Release — Android 更新流程精简**：移除 DKDS 在 APK 安装前额外弹出的“安装更新/继续”确认框。点击“下载并安装”后，软件直接下载或复用 APK，完成 SHA-256 与签名校验，再调用 Android 系统安装器。Android 系统自身的安装确认和未知来源安装权限提示仍保留。本次修改涉及应用 JavaScript 逻辑，不属于 CSS 热更新范围，因此完整程序版本由 V3.72.0 升至 V3.72.1。Windows 便携版和 Android APK 均按 V3.72.1 与同一 aNNNN 构建编号发布。

> **v3.72.0 Release — 内置通用通信接口与跨平台软件内更新（开发分支 4200）**：DKDS 内置协议无关的 TCP/IP 通信插件，提供以太网、Wi-Fi、局域网连接及原始字节收发服务，不包含 4200A 仪器控制、专用测试逻辑或相关内置插件。DK Test Studio 的仪器功能通过独立 `.dkplugin` 安装。Windows 便携版和 Android 均可点击软件版本号检查完整程序更新；界面样式支持校验后直接热更新，且可独立发布，无需重新构建 EXE/APK。完整 JavaScript 工作区和原生功能仍通过正式程序更新发布。本版本为开发预览，真机验收结果以设备测试为准。

> **v3.72.0 Release — 稳定程序版本与独立热更新编号（开发分支 4200）**：完整程序版本固定为 V3.72.0；每次提交通过完整 Git 历史生成唯一且双端一致的 aNNNN 热更新编号。Windows 与 Android 每次开发均构建完整安装包，Actions 和 GitHub Release 同时标注 V3.72.0 与 aNNNN。纯 CSS 热更新只推进 aNNNN；当本机程序版本相同，客户端只应用热更新，不向用户显示完整安装更新。完整 Portable EXE 与 Android APK 始终保留在 GitHub Releases，可手动下载。Android versionName 保持 V3.72.0，versionCode 独立递增以支持同版本 APK 覆盖安装。此次从旧 CI 递增版本迁移，V3.72.0 高于此前 Windows 3.71.577 和 Android 3.71.1623，避免安装版本倒退。



> **v3.71.141 Release — Keithley 4200A 安卓以太网路由修复（开发分支 4200）**：安卓支持网线与 Wi-Fi 两种 TCP 接入；Windows 桌面程序新增网线、Wi-Fi 和经安卓平板 LAN 网关三种模式。仪器通信仍仅支持 `*IDN?` 只读身份识别。真实测试扫描、源表原始文件和仪器原生图像的获取尚未实现；此版本为测试版，不代表真机验收。

> **v3.71.133 Release Candidate (WIP) — Phase F DAG-aware Stage Execution / SDK 1.51.90**：生成插件的下游 Stage Action 自动执行前置 Stage，复用 Core Task Runner、ArtifactStore 和 canonical Stage DAG。未完成双端 CI 前不视为正式验收。

> **v3.71.132 Release — Phase F Typed non-table Artifact Boundaries / SDK 1.51.89**：Artifact-backed Stage chaining 从 DataTable 推广到现有执行类型系统已经支持的 `table / series / array / scalar` 四类值。默认 `all-observable` Root 行为保持不变；跨 Cell 的中间值单独以可选 `stageBoundaryCandidates` 暴露，只有作者显式选择时才成为 Stage。下游仍复用同一个最近边界切片算法，并以通用 `source.value + valueKind` 接入原 Core Task 编译器。Series 持久化为 canonical `data.series`；bounded Array / scalar 持久化为 `result.analysis`，payload 分别使用 `dkds.generated-array.v1` / `dkds.generated-scalar.v1`；通用 `artifact-value` binding 通过精确 Artifact ID 读取并做 kind / semanticType / payload / 长度校验。DataTable 原有 bounded column 路径不变，typed fan-in 与 lineage 继续使用同一 Stage DAG/ArtifactStore。没有新增 Core Task Runtime、Plugin API、Unit、Presenter、第二套 DAG/type system 或隐藏 Notebook 内存。

> **v3.71.131 Release — Phase F Artifact-backed Stage Chaining / SDK 1.51.88**：Multi-action composition 现在能把选中 table Root 之间的真实依赖提升为 canonical Artifact 链，而不是让下游 Action 重复计算上游 Cell。Composer 继续使用同一个 explicit-root planner；当 Stage B 依赖 Stage A 的 table Root 时，在最近的选中 table 边界处截断 B 的 IR，把该符号替换成精确的 ArtifactStore 输入，并将上游 Notebook Cell 标记为 delegated。PluginBuilder 的通用 `artifact-table` binding 新增 `source.scope="artifacts" + artifactId`，通过 `listMetadata / columnMetadata / readColumnRange` 读取；默认 `sources` + Unit Source Picker 合同保持不变。Producer Stage 发布稳定 ID、Stage 专属 semanticType 的 DataTable Artifact，后续 Artifact lineage 会把真实上游 Artifact 记录为 parent。支持 fan-in，多级链始终选择最近的选中 Artifact 边界；不伪装 importedSource，不共享隐藏 Task/Notebook 内存，也未新增 Core Task Runtime、Plugin API、Unit、Presenter、DAG 或第二套类型系统。

> **v3.71.130 Release — Phase F Multi-stage / Multi-action Composition / SDK 1.51.87**：在现有 Root Candidate、`dkds.workflow-slice.v1` 与 Core Task 编译链上新增 `dkds.workflow-composition.v1`。当选中 2–8 个 Root 时，每个 Root 独立复用同一显式 Root 切片并生成一个 Stage / Action / Core Task；多个 Stage 共用相同数据源时只生成一组 canonical Unit Source Picker，Stage 的结果控件、Plot、Artifact id 与 Task/Action id 使用独立前缀，互不泄漏。组合直接继承 declarative plugin 现有最多 8 个 Action 的公共合同，9 个 Root 在 Stage 分析前 fail-closed。Action 之间不共享隐藏 Notebook 内存；真正的跨 Stage 持久依赖后续必须通过 Artifact 合同表达。没有新增 Core Task Runtime、Plugin API、Unit、Presenter、Host 权限、第二套 DAG/type/slice 系统。

> **v3.71.129 Release — Phase F Explicit Root Selection / SDK 1.51.86**：Python/Jupyter 插件生成器在现有 `dkds.workflow-slice.v1` 上加入显式 Root 选择。默认仍为 `all-observable`，因此旧工作流行为不变；当作者在 Plugin Manager 中选择一个或多个 `rootCandidates` 后，宿主会重新静态分析并用同一反向依赖闭包生成新的预览，Build 再携带完全相同的 `selectedRootIds`，保证预览与 `.dkplugin` 一致。未选 Root 对应的终端结果、ScientificPlot/剪贴板/导出分支会被真正裁掉，共享依赖保留；未知 Root、空显式选择以及所选依赖链上的 blocker 都严格 fail-closed。Root ID 在 Desktop authoring IPC 与 Python CLI 两侧均有有界校验。未新增第二套 slicing/type/runtime、Unit、Presenter 或 Host 权限。

> **v3.71.128 Release — Phase F dependency-sliced workflow composition / SDK 1.51.85**：多 Cell DAG 之后新增 `dkds.workflow-slice.v1`。生成器仍先静态分析完整 Notebook，但 value kind 不另建第二套推断器，而是复用现有 Table Transform Execution analyzer 统一给出 `table / series / array / scalar`；随后从可发布终端结果与映射 Host effect 识别 observable roots，沿 Cell DAG 反向求依赖闭包，只让该闭包进入最终 IR coverage 与 Core Task 编译。与任何选中 root 无关的探索/废弃 Cell 可以被裁剪，其错误不再阻断插件；但一旦坏 Cell 位于结果、绘图、剪贴板或导出依赖链上，仍严格 fail-closed。Plugin Manager 作者界面同步显示 Root、保留 Cell 与裁剪 Cell。当前选择模式为 `all-observable`，为下一步显式 root 选择保留元数据；不新增 Python/Jupyter runtime、第二套类型系统、Unit、Presenter 或 workflow backend。

> **v3.71.127 Release — Phase F 多 Cell dependency DAG / SDK 1.51.84**：Python/Jupyter Source Workflow 从“仅记录前序 Cell 边”推进为真实的静态依赖 DAG。分析器区分立即执行的顶层读取与函数/lambda 延迟读取，按源码顺序绑定最近的前序 producer；仅在没有前序定义时解析唯一的后续 producer，并生成稳定拓扑顺序；Table Transform 按该拓扑顺序 lowering，因此 Notebook 展示顺序可以与真实依赖顺序不同。多 producer、未解析符号、同 Cell 前向引用和循环依赖全部 fail-closed，不猜测 Jupyter 内核历史状态。生成插件仍只进入现有 JavaScript Core Task + Host effect + Unit 路径，不新增 Python/Jupyter runtime、Unit、Presenter 或第二套 workflow engine。

> **v3.71.126 Release — project-tab shell silhouette closure**：修复桌面端普通项目标签仍继承通用四角圆角的问题。普通 `.project-tab` 现在由 Component Appearance 统一使用 `7px 7px 0 0`，与项目工作区下边缘连续；通用 Tab、Unit Tabs、移动端和既有标签栏高度合同不变。同步将应用、桌面端与移动端版本推进到 3.71.126，Android versionCode 提升到 266。SDK 仍为 1.51.83，Plugin API 与 Unit Templates 不变。

> **v3.71.125 Release — clean SDK 1.51.83 baseline**：应用、桌面端与移动端版本身份统一到 3.71.125；Git tag、Windows Portable 与 Android APK 均由当前 SDK 1.51.83 基线重新发布。Android versionCode 提升到 265，以保证可正常覆盖安装 3.71.124。此发布仅做版本与发布链对齐，不改变 SDK 科学语义、Unit Templates、Plugin API、插件算法或 Presenter 所有权。

> **SDK 1.51.83 — Table Transform 热修复 / CI 门禁补齐**：恢复 `dkds_table_transform_task.py` 中被误删的公共 `_diag` 与 `_js` helper。前者统一生成带 cell/line/operation 元数据的 fail-closed blocker，后者统一负责生成 JavaScript 时的紧凑 JSON 序列化；同时修正纯 Host-effect 工作流的终端结果兜底，`to_csv()` 等只依赖 Host 输出的流程不再伪造源 DataFrame 为 terminal result。`npm run check` 现在显式包含完整 `sdk:generator:test`，避免后续 SDK lowering 测试因未进入 release gate 而被漏检。不新增 runtime、Unit、Presenter、Host 权限或插件特化。

> **SDK 1.51.82 — bounded `scipy.optimize.curve_fit`**：Python/Jupyter 工作流现在可静态识别真实 SciPy import/alias，并将一维数值 Series/Array 上的 `curve_fit` 拟合编译进既有 JavaScript Core Task。首版只暴露最优参数 `popt`，支持 `curve_fit(...)[0]` 与 `popt, _ = curve_fit(...)`，模型必须是可证明的纯表达式函数/inline lambda，可使用已真实导入的 `np.exp` 等有界标量数学调用；支持 1–6 个参数与字面量有限 `p0`。运行时使用有界数值 Jacobian + LM 风格求解器，不引入 Python/NumPy/SciPy runtime。二维 `pcov`、`bounds/sigma/jac/method/nan_policy` 等复杂语义继续 fail-closed，不新增 UI、Unit 或 Presenter。

> **SDK 1.51.81 — bounded `Series.apply()`**：Python/Jupyter Table Transform 现在支持有界数值 Series 的逐元素纯函数映射。回调仅允许唯一顶层同步函数或无闭包 inline lambda，并必须能由既有 portable expression lowerer 静态证明为“单一 return 纯表达式”；支持标量默认参数、白名单纯 builtin / `math.*` 与字面量 `args=(...)`。回调在 authoring 时编译成 JavaScript，Core Task 内无 Python runtime。DataFrame.apply、GroupBy.apply、闭包/自由变量、多语句回调和任意 callable 继续 fail-closed；不新增 UI、Unit 或 Presenter。

> **SDK 1.51.80 — `to_csv()` Host Export**：Python/Jupyter 工作流现在可将有界 `DataFrame.to_csv(path, ...)` 映射到 Task 外的宿主导出。源码路径仅保留 basename 作为保存文件名建议，实际写盘始终由显式导出按钮授权并通过 `ctx.io.saveText()` 完成；Core Task 继续保持纯计算、无文件系统权限。支持 `sep / na_rep / header / index / columns`、UTF-8/UTF-8-SIG 与 LF/CRLF；无路径 `to_csv()`、`to_excel()`、压缩/追加/自定义 formatter 继续 fail-closed。不新增 UI、Unit、Presenter 或第二套 I/O 路径。

> **SDK 1.51.79 — NumPy bounded Array IR**：Python/Jupyter 主线新增一维数值 `array.vector`，上限 65,536 项。支持 Series→Array、`np.array/asarray`、`linspace/arange`、基础逐元素运算、`diff` 和 NumPy `mean/median/std`；只允许标量广播或等长 1D Array。Array 终值继续复用既有 Table Unit 的 Index/Value 投影，不新增 UI、Unit、Presenter、Python/NumPy runtime。2D、高级 broadcasting/mask/ufunc 与 SciPy 留待后续。

> **SDK 1.51.78 — GroupBy + aggregate**：Python/Jupyter Table Transform 主线新增有界 DataFrameGroupBy / SeriesGroupBy。支持字面量单列/多列分组键与 `sort / dropna / as_index`，支持 `mean / median / std` 以及 `agg()/aggregate()` 的单 reducer 或“列 → reducer”映射。GroupBy 仍只存在于 Core Task 内部；终端 DataFrame/Series 继续走既有 canonical DataTable / Table Unit 投影。复杂 MultiIndex 聚合列、named aggregation、自定义函数仍 fail-closed；不新增 UI、Unit、Presenter 或 Python runtime。

> **SDK 1.51.77 — Series / mean / median / std**：Python/Jupyter Table Transform 主线新增有界 Series 语义。字面量单列选择（如 `df["signal"]`）进入内部 `table.series`；`Series.mean()/median()/std()` 返回标量，`DataFrame.mean()/median()/std()` 在 `axis=0/1` 下返回 Series，并对 `skipna`、`numeric_only` 与 `std(ddof=...)` 做静态有界校验。直接链式 `df["signal"].mean()` 复用同一 Series 选择 IR。终端 Series/标量仅复用既有 Table/Metric Unit 投影，不新增 UI、Unit、Presenter 或 Python/Pandas runtime；GroupBy、NumPy Array IR 与文件导出仍留给后续版本。

> **v3.71.124 WIP — Pulse Project-Level Data Center Visibility**：继续修复 Pulse 参数面板仍显示 0 个文件的问题。根因不是 dedicated window 同步，而是现有 Data Center 数据可合法处于“仅数据中心”状态（`metadata.dataAssignments: []`）；此前 Pulse 作为普通 Workbench 会在进入 data.adapter 前被 Core assignment scope 正确过滤。Pulse 2.12.16 现在使用既有通用 manifest 合同 `data.visibility="project"`：主工作台与独立窗口都可读取当前项目 Data Center 中的 DataTable，再由只读 `data-adapter` 筛选/投影可分析数值表；canonical Artifact、Data Center 的数据用途和冻结的 Pulse analysis-service/window-runtime 均不修改。这样现有项目里的“仅数据中心”数据无需重新导入或重新分配即可出现在 Pulse 参数面板。Desktop ScientificPlot 悬浮按钮宽度继续保持 22.176 px（v3.71.121 基线 +10%），Mobile 不变。SDK 仍为 1.51.76，Unit Templates 2.5.38 不变。

> **v3.71.123 WIP — Dedicated Workbench Live Artifact Default**：修复 Pulse 独立窗口仍显示 0 个文件的真正根因。Dedicated Workbench 只要声明了 `data.accepts`，且没有显式覆盖 `window.artifactHydration`，Main Process 现在默认解析为 `live` Artifact hydration；因此主窗口打开 Pulse 时会真实携带当前 Artifact snapshot 和 revision，而不是以空 Artifact Store 启动。独立窗口随后继续走统一的 dataAssignments scope → manifest data.adapter → 冻结 window-runtime / analysis-service 链路。新增运行级门禁验证 Pulse 解析为 live，并验证 openActivityWindow payload 中实际包含数据对象。Desktop ScientificPlot 悬浮按钮仍保持 v3.71.122 的 22.176 px 宽度（比 v3.71.121 增加 10%），Mobile 不变。SDK 仍为 1.51.76，Unit Templates 2.5.38 不变。

> **v3.71.122 WIP — Dedicated Pulse Data Routing / Desktop Plot Chrome Width**：修复 Pulse 独立窗口仍显示 0 个文件的问题。Dedicated Plugin Host 现在对所有 Workbench 统一建立与主宿主一致的 dataAssignments 只读 Artifact 视图，并在进入插件 window runtime 前应用 manifest 声明的 `data.adapter`；Pulse 2.12.15 仅声明 `data.adapter="data-adapter"`，冻结的 pulse `window-runtime.js` 与 `analysis-service.js` 不变。这样 Data Center 分配给 Pulse 的普通数值 DataTable 在主工作台和独立窗口都走同一只读投影并显示在参数面板。Desktop ScientificPlot 悬浮按钮组在 v3.71.121 紧凑基线基础上横向增加 10%：按钮宽 20.16→22.176 px、横向 padding 1.6→1.76 px，高度保持 25.2 px；Mobile 不变。SDK 仍为 1.51.76，Unit Templates 2.5.38 不变。

> **v3.71.121 WIP — Desktop Shell Density / Pulse Data Center Routing & Batch**：Desktop 项目标签栏按 Host 合同整体压缩 20%：层高 40→32 px、标签高度 34→27.2 px、关闭按钮 20→16 px、新建按钮高度 33→26.4 px，并同步将 Desktop shell top 占用从 92→84 px；Shared/Core 与 Native Mobile 基线不变。Desktop 所有共享 ScientificPlot 悬浮导航按钮保持 25.2 px 高度，但横向尺寸从 25.2 px 再缩小 20% 至 20.16 px，整组横向 padding 同步缩小。Pulse Analysis 2.12.14 保持冻结的 analysis-service 不变，在插件数据边界新增只读 DataTable→Pulse 输入投影：Core 仍先按 dataAssignments 完成可见性隔离，Data Center 通过“数据用途”分配给 Pulse 的普通数值表再由插件领域适配器投影为 Pulse 可读输入，canonical Artifact 不被改写；参数面板只负责显示和配置数据；顶部既有主操作“分析勾选”本身即对所有勾选文件调用 analyzeChecked 批处理链，不在参数面板复制第二套主操作。SDK 仍为 1.51.76，Unit Templates 2.5.38 不变。

> **v3.71.120 WIP — Primary Titlebar Close Direct Shutdown**：针对真实用户通过桌面端自绘标题栏 × 关闭应用的路径，主窗口 `windows:closeCurrent` 不再先调用 `BrowserWindow.close()` 再依赖 `close` 事件间接触发退出，而是直接进入 Main Process 的 shutdown coordinator；插件/独立窗口仍保持原有 close/hide 语义。Windows CI 新增 renderer/preload 驱动的 `closeCurrentWindow()` 打包退出门禁，验证与用户点击 × 相同的 IPC 路径后完整进程树必须归零。SDK 仍为 1.51.76，Unit Templates 2.5.38 不变。

> **v3.71.119 WIP — Packaged Windows Process-Tree Exit Gate**：针对 3.71.118 在真实机器上仍可能残留进程的问题，Desktop shutdown 增加统一有界 drain deadline，任何单一窗口/socket/服务 Promise 都不能无限阻塞最终退出；LAN updater 与 SSDP/mDNS discovery 增加 shutdown epoch/状态门禁，禁止 stop 之后由异步探测或网络变化任务重新创建 WebSocket/UDP socket。Windows Action 新增真实打包程序退出门禁：分别启动 win-unpacked 与 Portable EXE，发送正常主窗口关闭请求，并检查整个进程树是否在限定时间内归零；若失败，CI 输出残留 PID、父 PID、路径与命令行。SDK 仍为 1.51.76，Unit Templates 2.5.38 不变。

> **v3.71.118 WIP — Deterministic Desktop Process Exit**：修正 3.71.117 仍可能出现“窗口已关闭但任务管理器仍有进程”的退出缺口。Desktop shutdown 现在等待所有辅助 BrowserWindow 真正触发 closed、等待 LAN Web/MCP/SSDP/mDNS/更新发现 socket 完整释放，并终止仍在运行的 SMB 子进程；所有应用资源排空后由 Main Process 通过 app.exit(0) 提交最终退出，不再重新进入可被隐藏窗口/renderer 生命周期拦截的 app.quit() 关闭链。SDK 仍为 1.51.76，Unit Templates 2.5.38 不变。

> **v3.71.117 WIP — Desktop Plugin Manager Single Row / Coordinated Shutdown**：桌面端插件管理工具栏恢复为固定单行合同，搜索、状态、类型、安装插件、从 Python / Jupyter 创建、插件目录共六个槽位，不因新增操作按钮自动换到第二行；Native Mobile 的独立响应式布局保持不变。桌面主进程新增统一 shutdown coordinator：退出前先停止更新发现、等待 LAN Web / MCP HTTP 服务真正关闭、终止仍在运行的 SMB PowerShell/nbtstat 子进程、清理 pending host 请求并关闭辅助窗口，再允许 Electron quit，避免窗口关闭后任务管理器仍残留后台进程。SDK 仍为 1.51.76，Unit Templates 2.5.38 不变。

> **v3.71.116 WIP — Desktop Plot Chrome / Resonance Default Companions**：桌面端所有共享科学数据图的悬浮导航按钮从 28×28 px 等比缩小 10% 至 25.2×25.2 px，Native Mobile 的 22.5×20.4 px 触控几何保持不变。共振插件在 Desktop 默认打开“曲线检查器”和“组图”，Mobile 默认状态不变；PRIME autoOpen 同时改为尊重 PortableView 已保存的用户停靠位置，不再用 defaultPlacement 覆盖。SDK 仍为 1.51.76，Unit Templates 2.5.38 不变；CHANGELOG 当前补丁标识同步为 3.71.116。

> **v3.71.115 WIP — Notebook Host Effects / SDK 1.51.76**：`DataFrame.plot()` 与 `to_clipboard()` 不再阻塞已闭合的 Table Transform compute。计算仍由纯 JavaScript Core Task 完成；Task 结束后，宿主只把所需 DataTable snapshot 投影到公共 ScientificPlot，或通过 `ctx.io.clipboard.writeText` 写入剪贴板。为 Host effect 所需的中间表只作为 Task 输出保留，不改变真正的 terminal result；Worker 内不允许 UI、剪贴板、Store、Electron、Python/Pandas 访问。`to_csv/to_excel`、未映射 plot 参数、`loc` 与 `mean/median/std` 仍保留精确 Cell/行号 blocker。

> **v3.71.115 WIP — Explicit Multi-source Workflow Binding / SDK 1.51.75**：多 `read_csv/read_excel` 工作流不再因为数据源数量大于 1 而整体拒绝构建。现有 Field Unit 增加通用 `setOptions()` handle；每个 Workflow source symbol 自动生成普通 select Field，并通过 `artifact-table/sourceField` 绑定真实 `artifactId`。源码中的文件名只作为 hint：只有 scoped source 唯一或文件名唯一匹配时自动选择，其余情况保持“请选择数据源”，禁止按 source 0/1 顺序猜测。未新增 Unit、Presenter 分支、私有 `<option>` DOM 或 Python/Pandas runtime。

> **v3.71.115 WIP — No-function Workflow Packaging / SDK 1.51.74**：没有顶层函数的单源 Python/Jupyter 工作流现在也可作为 `workflow:table-transform` 候选直接 Build。前提是 Table Transform IR 与 Core Task execution 均闭合；生成包继续复用同一个 `PluginBuilder.add_compiled_task()`、bounded `artifact-table`、Core Task Runner 和生产 Plugin Manager 验证/安装事务。运行时未知的结果列结构通过动态 DataTable 发布合同验证后进入 canonical Artifact Store 并保留 lineage。多 `read_csv/read_excel` 工作流仍 fail closed，等待动态 Source Picker 明确绑定，禁止按数据源列表顺序猜测。

> **v3.71.115 WIP — Executable Table Transform Task / SDK 1.51.73**：`dkds.table-transform-plan.v1` 的第一批闭合计算语义现在可以直接 lower 为普通 `DKDSTaskDefinition`。Task 只消费 1.51.71 的 bounded `artifact-table` detached snapshot，内部不访问 Store/Host，也不携带 Python/Pandas runtime。首批可执行算子包括位置型 `iloc`、`abs`、`copy`、`reset_index`、`diff(axis=0)`、`dropna(axis=0)`、`sort_index(axis=0)`、`concat(axis=0/1)`；`loc`、`mean/median/std` 的 Series 语义以及 `plot/clipboard/export` 继续保留精确 Cell/行号 blocker，不静默丢弃。

> **v3.71.115 WIP — Table Transform IR v1 / SDK 1.51.72**：真实 Notebook 的 Pandas-shaped workflow 开始进入结构化转换层。首批 IR 覆盖 `read_csv/read_excel → DKDS DataTable source`、静态 `iloc/loc`、`abs/copy/reset_index/diff/dropna/sort_index/mean/median/std`、静态 `pd.concat`，以及 `plot/to_clipboard/to_csv/to_excel` 的 Host 映射；所有未覆盖语句继续保留 Cell/行号 blocker。此阶段 IR 仍是 authoring plan，不执行 Pandas，也不新增运行时；下一步会把已闭合 IR 编译到 1.51.71 的 bounded `artifact-table` + Core Task Runner。

> **v3.71.115 WIP — Bounded Artifact Table Input / SDK 1.51.71**：为真实 Pandas/DataFrame workflow lowering 增加通用 `artifact-table` 任务输入合同。生成任务只通过 `ctx.data.sources` 选择作用域 DataTable，先读取 `columnMetadata()`，再在显式 `maxRows/maxColumns` 边界内逐列 `readColumnRange()`，构造 detached table snapshot 交给既有 Core Task Runner；禁止通过 `artifacts.get()` 整表水合，不新增 Python/Pandas runtime、第二数据后端或插件特化路径。

> **v3.71.115 WIP — Python/Jupyter Source Workflow / SDK 1.51.70**：真实科研 Notebook 导入从“只发现顶层函数”升级为 `dkds.python-source-model.v2`。每个 code cell 静态记录定义/读取符号、跨 Cell 依赖、imports、执行角色与调用分类；`read_csv/read_excel`、`plot`、`to_clipboard`、`to_csv/to_excel` 被识别为应由 DKDS DataTable / ScientificPlot / Host I/O 接管的宿主行为，Pandas/NumPy/SciPy 计算语义则单独列为后续 Table/Array/Scientific Transform lowering blocker。分析过程不执行用户源码，也不会因为识别出宿主行为就错误宣称整个 Notebook 已可构建；纯 Portable 函数仍沿用既有 Blueprint → JS Task → Plugin Manager 生产安装链。

> **v3.71.115 WIP — Phase F Resonance Inspector Domain-bound Actions / SDK 1.51.68**：共振 declarative Inspector 的 5 个固定操作按钮已接入通用 Surface `domainAction`：采纳状态切换、锁定状态切换、FWHM 自动窗口、删除峰、选中所属曲线。所有按钮只从生产 Domain Adapter snapshot 的 `selectedPeak.id` 获取 enablement，并经 dependency-scoped `liveDomain.invoke(...)` 调用既有 production Inspector mutation owner；不新增领域状态、selection bus、Unit、Presenter 分支或 Resonance 专用 generator 路径。动态类别调色板与类别标签编辑仍由 production Inspector runtime 持有。SDK 1.51.68；Plugin API 1.19.0；Unit Templates 2.5.38（41 Units / 73 recipes）不变。

> **v3.71.115 WIP — Phase F Resonance Inspector Read-only Reconstruction**：生产曲线检查器与 Domain Adapter 共享唯一 `inspector-detail-projection.js`，选中曲线/峰的只读详情不再在 declarative 壳中重复计算。生成样例直接使用现有公共 Status/Table live binding 显示 `inspector.title` 与 `inspector.rows`；类别编辑、FWHM 编辑、辅助 transform 图仍由生产 Inspector runtime 单独拥有。未新增 Unit、未新增 Presenter 分支、未复制领域 selection/metric owner。SDK 1.51.67；Plugin API 1.19.0；Unit Templates 2.5.38（41 Units / 73 recipes）不变。

> **v3.71.115 WIP — Phase F Live Marker Projection**：声明式 ScientificPlot 新增 bounded marker-array binding。共振的 marker 可见性、accepted/rejected、shape 规则已经抽成唯一 `main-marker-projection.js`，旧生产主图和 Domain Adapter 共用；生成器只映射 adapter 给出的 marker 字段，并通过公共 `getSelectedMarkerIds()` 回显生产选中峰。marker 点击仅把 `id/additive` 与声明的固定标量参数交给 Domain Adapter；共振 `openInspector:true` 最终仍由生产 `selectPeak` owner 执行。SDK 1.51.66；Plugin API 1.19.0；Unit Templates 2.5.38（41 Units / 73 recipes）不变。

> **v3.71.115 WIP — Phase F Selected-Curve Focus Projection**：live curve-array ScientificPlot 新增 `selectedIdPath`。生成壳从生产 Domain Adapter snapshot 读取 authoritative 选中曲线 id，并通过 Core ScientificCurveSurface 已有 `getSelectedCurveId()` 合同绘制焦点；不创建新的 Selection bus，不持有 selectedSweep/selectedCurve 领域状态，不加插件私有 focus CSS。共振样例使用 `selectedSweep.id`，仍由生产 owner 决定真正选择语义。SDK 升至 1.51.65；Plugin API 1.19.0；Unit Templates 2.5.38（41 Units / 73 recipes）保持冻结。

> **v3.71.115 WIP — Phase F Live Curve Selection**：live curve-array ScientificPlot binding 新增可选 `selectAction`。公共 ScientificPlot 的曲线点击只把 `curve.id` 作为 `{id}` 传给声明的 Domain Adapter action；生成壳不保存 selectedSweep/selectedCurve、不判断 Inspector 打开策略、不复制选择语义。共振样例将主图曲线点击直接交给生产 owner 的 `selectSweep`。SDK 升至 1.51.64；Plugin API 保持 1.19.0；Unit Templates 保持 2.5.38（41 Units / 73 recipes）。

> **v3.71.115 WIP — Phase F Live ScientificPlot Projection**：声明式/Python 生成器新增 Unit-owned curve plot 的 live curve-array binding。声明只提供 Domain Adapter `statePath`、点数组路径和 x/y/id 等字段键；生成壳只构造 detached render projection 并请求公共 ScientificPlot 重绘，不自行判断可见 sweep、不计算峰/TER/物理量、不保存第二份科学状态。共振生产 adapter 仅投影现有 `visibleSweepIds()` 选中的 sweep，生产 service/算法 owner 不变。SDK 升至 1.51.63；Plugin API 保持 1.19.0；Unit Templates 仍冻结 2.5.38（41 Units / 73 recipes）。

> **v3.71.115 WIP — Phase F Writable Live Parameter Binding**：声明式/Python 生成器将 canonical 参数 PRIME 接入双向 Domain Adapter binding。Number/Text/Select/Checkbox 只声明 `statePath + domainAction`，可附一个动态值与最多 8 个固定标量参数；状态回读复用同一 authoritative snapshot refresh，用户修改只通过公共 Unit `onChange` 调用生产 owner 白名单 action，不保存第二份领域状态、不写私有 DOM listener、不增加 Unit/Presenter/plugin-id 特化。SDK 升至 1.51.62；Plugin API 仍为 1.19.0；Unit Templates 仍冻结 2.5.38（41 Units / 73 recipes）。

> **v3.71.115 WIP — Phase F Live Snapshot Projection**：声明式/Python 生成器新增只读 Domain Adapter snapshot 绑定：Status、Metric、Field/Check、Table 通过同一次 authoritative snapshot 刷新各自公开 Unit handle；Table 使用 `setData()`，Metric 使用公开 `value`，Field/Check 使用公开 `control/input`，不使用私有 selector，也不保存第二份领域状态。Summary 暂不绑定，因为当前公开 Unit handle 没有更新接口。SDK 升至 1.51.61；Plugin API 仍为 1.19.0；Unit Templates 仍冻结 2.5.38（41 Units / 73 recipes）。

> **v3.71.115 WIP — Phase F Live Domain Consumer**：声明式/Python 生成器现在可通过 `domainAdapter` 声明依赖受限的生产领域 owner；PRIME `choice-menu` 可用 `domainAction + statePath` 直接从 adapter snapshot 读取状态并调用白名单 action，不再需要任何插件局部状态镜像。原有 `commandId` + Core command history 路径继续保留。SDK 升至 1.51.60；Plugin API 仍为 1.19.0；Unit Templates 仍冻结 2.5.38（41 Units / 73 recipes）。

> **v3.71.115 WIP — Phase F Resonance Local Action Closure**：声明式/Python 生成器补齐共振组图 PRIME 的动态本地 ActionGroup 菜单表达。新的 `choice-menu` 仍复用既有 canonical Header action host 与 Core ActionGroup；当前选项从 Core domain-command history 投影，修改仅调用声明的 domain command 并在完成后刷新 ActionGroup，不新增插件局部偏好状态、菜单 runtime、专用 Unit、Presenter 分支或私有 CSS。SDK 升至 1.51.59；Plugin API 保持 1.19.0；Unit Templates 保持 2.5.38（41 Units / 73 Layout recipes）。

> **v3.71.115 WIP — Phase F Third Production Scientific Blueprint Parity**：声明式/Python 生成器完成第三个独立生产形态重建门禁。新增均为已有公共 Unit 的作者侧声明：Summary、retained List、EmptyState 和 portable PlotView；PlotView 继续由 Core 持有移动/停靠/导出生命周期，ScientificPlot 继续持有科学渲染与交互。验收使用 Pulse Analysis 的 Unit blueprint 作为独立结构证据，但生成器不读取 Pulse 插件 ID 做分支，也不复制批处理状态、分段/读取算法、生产 DOM/CSS、feature runtime 或 Presenter 路径。SDK 升至 1.51.54；Plugin API 保持 1.19.0；Unit Templates 保持 2.5.38（41 Units / 73 Layout recipes）。

> **v3.71.115 WIP — Phase F Second Production Tool Blueprint Parity**：声明式/Python 生成器完成第二个独立生产形态重建门禁，不再只以 Vth 类工作台验证通用性。新增的均为公共作者侧声明：Workspace `leftWidth/leftMin/leftReserve` 与 content end inset、参数 PRIME 的 priority/embedded/autoOpen、compact Tabs、独立 Field Grid、Action Grid、segment Toolbar 和参数内 Table。验收使用 Pulse Sampler 的 Unit blueprint 与生产 Unit presentation 作为独立结构证据，但生成器不读取 Pulse 插件 ID 做分支，也不复制 live-domain/state、波形算法、稳态提取 Task、私有 DOM/CSS 或 Presenter 路径。SDK 升至 1.51.53；Plugin API 保持 1.19.0；Unit Templates 保持 2.5.38（41 Units / 73 Layout recipes）。

> **v3.71.115 WIP — Phase F Grouped Control Surface Generation**：声明式/Python 生成器继续向第一方插件完整可重建推进。`data-control` PRIME 现在可声明多组 headed/plain Panel，并组合现有 Header、Chip、Field、Check、Note、Toolbar Unit；PageHeader 与组内 Toolbar 从同一 action catalog 投影，不增加第二套命令系统。`page.close` 仅允许 TOP/Tool hosted 生命周期，standalone 生成物不再携带任何 workspace-only close 代码。Transfer Vth 仍只作为独立 Unit blueprint 验收样本，生产 Vth 源码、Core、Presenter 与 Unit 合同均未特化。SDK 升至 1.51.52；Plugin API 保持 1.19.0；Unit Templates 保持 2.5.38（41 Units / 73 Layout recipes）。

> **v3.71.115 WIP — Phase F Production-shaped Unit Blueprint Parity**：声明式/Python 生成器开始进入生产插件可重建性阶段。新增通用 `fill-rows` PRIMARY、Metric Grid 与 canonical `result-split` 组合；同一个 lowered JavaScript Task 可同时驱动 ScientificPlot、结果 Table 和多个 Metric。首个门禁仅把已验收的 Transfer Vth Unit blueprint 作为独立结构证据，验证生成器能用现有 Page/Header/Workspace、titleless data-control PRIME、Metric、ScientificPlot、SplitPane、Table 重建相同的公共 Unit 骨架；生成代码不包含 `transfer-vth-lab` 分支，不复制生产 CSS、状态库、算法或 Presenter 路径。SDK 升至 1.51.51；Unit Templates 继续冻结为 2.5.38（41 Units / 73 Layout recipes）。

> **v3.71.115 WIP — Phase F Hosted TOP / Tool Generation**：声明式/Python 生成器扩展到现有宿主生命周期。生成插件可保持 standalone，也可通过受限 `host` 声明生成 TOP Workbench 或 Tool Workspace；hosted 输出只复用既有 `workspace/window` manifest、`ctx.ui.activities`、`ctx.ui.pages`、`ctx.ui.topWorkspace` 与同一份 Unit Workspace 组合。ScientificPlot 存在时 dedicated window 的 `scientific-renderer` 依赖由生成器自动推导；参数 PRIME 同步以标准 `data-control / parameters` 元数据进入 TopWorkspace。没有新增私有窗口 runtime、Presenter 分支、host fork 或专用 Unit。SDK 升至 1.51.50；Plugin API 仍为 1.19.0，Unit Templates 继续冻结为 2.5.38（41 Units / 73 Layout recipes）。

> **v3.71.115 WIP — Phase F Scientific Interaction / Replay Command Generation**：声明式/Python 生成器继续复用现有 Core Interaction 与 validated domain-command registry。生成 Plot 可声明稳定 series identity、reference-only selection、带维度/单位语义的 viewport linking，以及有界 legend visibility linking；portable Task 可同时生成可重放 domain command 元数据，并依赖现有 replay/stale-input 校验，不另建 Interaction Hub、command bus、Worker、Data Store、Python runtime 或 Presenter 分支。SDK 升至 1.51.49；Plugin API 仍为 1.19.0，Unit Templates 继续冻结为 2.5.38（41 Units / 73 Layout recipes）。

> **v3.71.115 WIP — Phase F Multi-source Scientific Workbench Generation**：声明式/Python 生成器扩展到多源、多结果科学分析工作台。一个 lowered JavaScript `DKDSTaskDefinition` 现在可以同时消费多个独立 scoped DataTable 源，在同一次 Core Task Runner 执行后刷新多个 Unit PlotGroup / PlotView / ScientificPlot 子图与多个结果表，并发布多个声明在 `data.produces` 中的 canonical DataTable Artifact；每个派生对象保留全部真实输入 Artifact lineage，参数 provenance 仍只记录参数而不复制源列。整个能力复用现有 Plugin API 1.19、Artifact Store、Task Runner 与 Unit 科学图体系，不新增 Python runtime、私有 Worker、第二 Data Store、私有科学图渲染器或 Presenter 分支。SDK 升至 1.51.48；Unit Templates 继续冻结为 2.5.38（41 Units / 73 Layout recipes）。

> **v3.71.115 WIP — Phase F Bounded Artifact/DataTable Pipeline Generation**：声明式/Python 生成插件扩展到真实科学数据链路。Python 仍只存在于作者侧/构建侧；生成运行时通过当前插件的 scoped `ctx.data.sources` 选择输入，只用 `columnMetadata()` 枚举列并以作者声明的 `maxRows ≤ 65536` 调用 `readColumnRange()` 做显式有界读取，再由既有 Core Task Runner 执行已 lowering 的 JavaScript `DKDSTaskDefinition`。结果可进入 Unit ScientificPlot / Table，也可通过 `ctx.data.model.createTable()` + `ctx.data.artifacts.publish()` 发布声明在 `data.produces` 中的 canonical DataTable，并记录真实 source lineage 与参数快照。禁止整表 `get()` 输入、Python fallback/provider、第二 Data Store 或第二 Worker 路径。SDK 升至 1.51.47；Unit Templates 继续冻结为 2.5.38（41 Units / 73 Layout recipes）。

> **v3.71.115 WIP — Phase F Portable Python Authoring → JavaScript Task**：新增声明式/Python 生成插件第二阶段。Python 仅作为作者侧/构建侧输入，不进入 DK Data Studio 默认后端；受控 Python 函数经 fail-closed AST lowering 完整转换为标准 JavaScript `DKDSTaskDefinition`，运行时仍只走现有 Plugin API 1.19 + Core Task Runner。无法静态证明等价的 import、自由全局、异步/状态型结构及未支持语法直接构建失败，不提供 Python fallback/provider。生成插件包不包含 `.py/.pyc`。SDK 升至 1.51.46；Unit Templates 继续冻结为 2.5.38（41 Units / 73 Layout recipes），Presenter/Core/现有第一方插件不因该能力增加第二运行时。

> **v3.71.115 WIP — Unit Maturity Freeze / Production CSS Dependency Closure**：完成生产 Unit 最终纯度审计。Unit Templates 继续冻结为 2.5.38（41 Units / 73 Layout recipes），不增加第 42 个 Unit。删除 Vth production cutover 后未被 manifest 加载的死 `plugin.css`；Resonance 组图改用 canonical `accepted-group-grid`，删除与 Unit PlotGroup 重复的 grid token；TER 由 Unit PlotGroup / PlotView `detailGeometry` 独占 group gap 与 scientific content minimum，删除重复 CSS token。新增 `unit:css-dependency` 全局门禁：禁止生产目录残留未加载 CSS、禁止插件 CSS 抢占 Presenter 外框或 Unit 内部 selector、禁止再次写回由 Unit runtime 持有的 managed Grid / Plot content token。SDK 升至 1.51.45；Windows `dev` CI 同步执行完整 `npm run check`，用于架构冻结验证。

> **v3.71.113 WIP — Unit-first SDK Authoring Closure / Declarative Generation Readiness**：官方新插件作者入口统一切换为 Unit-first：`src/plugins/_template` 与 SDK Workspace / TOP / Tool 模板均由 `ctx.ui.unitTemplates` 创建 Page、Layout、Workspace 与 PRIMARY/PRIME 组合，TOP/Tool 默认私有 `plugin.css` 删除，模板不再手写页面 HTML、`workspaceSurface.create` 或细节 geometry。低层 Workspace facade 继续作为 Plugin API 1.19 高级原语保留。新增 `unit:sdk-authoring` 长期审计并接入 `architecture:hygiene` 与 Android CI；Unit Templates 仍冻结为 2.5.38、41 Units / 73 recipes，生产插件 UI 不变。SDK 升至 1.51.44。

> **v3.71.112 WIP — Production Unit Cutover Closure / Generability Gate**：六个生产 UI 插件（Resonance / TER / Pulse Analysis / Pulse Sampler / Vth / Data Center）现已统一进入 production Unit presentation inventory。新增全局 cutover audit，要求生产 manifest 显式依赖 `ui.unit-templates`、加载 `unit-presentation.js`、机器可读 Unit blueprint 与当前 Unit Templates 版本同步，并禁止其它生产 JS 重新创建 Workspace / PRIME / composition 第二 owner。本轮不修改 Presenter、Unit runtime 或已验收界面，只把“生产 Unit 已完成切换、可作为声明式/Python 生成插件的稳定参照”变成长期架构门禁。

> **v3.71.111 WIP — Parameter Unit Responsive/Density Ownership Closure**：完成五个生产参数 PRIME（Resonance / TER / Pulse Analysis / Pulse Sampler / Vth）的响应式密度所有权审计。Resonance 的扫描按钮、寻峰按钮与移动端显示参数网格迁回 Unit Layout；Pulse Analysis 主参数表改用 canonical `form-grid-2`。TER、Pulse Sampler、Vth 已有 Unit-owned 结构保持不动。`unit:density` 现在同时审计生产参数 PRIME，禁止把已迁移的列数/单列降级重新写回插件 Mobile CSS。插件仍可声明领域内容和允许的 Unit geometry，Presenter 继续只消费通用 intrinsic constraint。

> **v3.71.110 WIP — Resonance parameter Unit density closure**：修复共振参数 Drawer 在移动端竖屏被压得过窄的问题。没有恢复 25%/固定 px 最小宽度，也没有在 Presenter 中加入共振插件分支；共振的“标签 + 控件”响应式结构改为通过 Unit Layout 的 accepted geometry / responsiveGeometry 声明，Unit 自动发布 avoid-last-resort intrinsic constraint，Presenter 继续只消费通用 Unit 约束。宽度足够时保持紧凑的标签/控件同行，只有真实内容宽度不足时才退回单列。其他已验收移动端布局保持不变。

> **v3.71.109 WIP — Mobile orientation / reflow contract**：移动端 Presenter 改用 live visualViewport 尺寸并在 orientation/viewport settle 后统一重投影；Drawer 用户宽度按 portrait/landscape 分域持久化，删除 25% 页面机械硬下限，最小合理宽度完全由 Unit intrinsic/density constraint 与真实 overflow 求解。Core Unit Action 强制原子单行文字。SplitPane 在用户调整后以保存的 ratio 作为跨 viewport 的首选意图，横竖屏切换时自动按新的可见 block extent 重算，避免 Vth 结果区和拖拽手柄停留在旧像素轨道。

> **v3.71.109 WIP — Mobile Presenter orientation / reflow contract**：旋转与 WebView viewport 变化统一经过 settled viewport publication，优先使用 `visualViewport` 并在布局稳定后再次发布 Presenter 快照；Unit Direct Action 统一消费 Core `dkds-action-button` 单行操作几何，使 Drawer 最小宽度由真实不可换行控件参与求解。Vth 数据控制 PRIME 显式声明 `sizing:fill`，并移除已退休的私有 920px 响应式覆盖；Data Center 移除 419px 强制单列阈值，移动端继续保持 source 全宽、tool/chart 并排。

> **v3.71.108 WIP — Mobile Drawer fill-sizing 合同修复**：修复 PRIME 经 Mobile Presenter 重投影后丢失 `sizing=fill` 的通用问题。此前 Presenter 会把非参数 Drawer 根强制写成 `height:auto`，导致需要占满剩余空间的列表/表格在真实移动端被压缩；现在 Unit 的 fill sizing 会传递到 Drawer frame，并由 Core 提供确定的 block-size containing block。Data Center 仅通过标准 PRIME 参数声明 `sizing:'fill'`，不再用插件私有 `height:100%` 抢占 Presenter 几何所有权。

> **v3.71.107 WIP — Data Center 初始 Catalog Seed 生命周期修复**：Data Center 挂载完成后立即从当前 canonical Artifact Store 建立首个 Unit/Presentation 快照，不再依赖后续 `analysis:opened` 或 `data:artifacts-changed` 才让已有工程数据出现；事件只负责 mount 后的增量同步。新增 executable mount 回归：预载 DataTable 后不发送任何刷新事件，列表必须立即出现条目。Data Center 1.15.39，Android versionCode 247。

> **v3.71.105 WIP — Data Center retained Unit List / Presenter reparent 闭环**：Unit List 新增 retained handle、原子 `setItems()` 与 Core-owned `leading/title/meta` anatomy；Data Center 持有 Unit 创建的同一列表实例，不再在 PRIME 被 Mobile Presenter reparent 后通过 page/global ID 重新寻找列表。项目恢复后的 86 个 metadata 现在直接作为 item descriptors 提交到 retained List Unit。SDK 1.51.43 / Unit Templates 2.5.38。Android 实机仍是最终验收。

> **v3.71.104 WIP — Data Center 动态 Unit 列表 / Mobile Drawer 弹出菜单逻辑归属修复**：Data Center 数据对象列表改为先在离屏容器中通过 canonical Unit ListItem 完整物化，再原子提交到可见列表；单条恢复 metadata 异常只降级该行，不再清空整份 catalog。Selectable ListItem 同步获得 Core `menuItem` component identity，避免等待异步语义 hydration 才获得正常可见/选中外观。Mobile Drawer 的 outside-tap 判定新增 transient popup 的逻辑归属：由 Drawer 内 select/menu 锚点打开、实际挂载在 `document.body` 的 ContextMenu 仍被视为 Drawer 内部交互，点击下拉条目不再关闭参数面板。无插件 ID 分支。SDK 1.51.42 / Unit Templates 2.5.37 不变。Android 实机仍是最终验收。

> **v3.71.103 WIP — Mobile 横竖屏重布局与 Data Center 恢复闭环**：参数 Drawer 在 orientation/viewport 变化后的重新投影会再次执行 Unit 最小合理宽度拟合；纵向 SplitPane 不再因窄屏误触发横向 reflow，从而保留 Vth 拖拽手柄与结果区 fill；Data Center 在正常手机竖屏继续保持“公式/派生列 + 通用图形预览”双列，仅在 ≤419 CSS px 时单列；Mobile auto-flow PRIMARY host 不再作为第二层 Material/shadow owner；项目恢复/Artifact Store 替换会显式失效 Data Center catalog cache，列表直接消费 bounded metadata，避免“对象计数正确但条目为空”。SDK 1.51.42 / Unit Templates 2.5.37 不变。Android 实机仍是最终视觉验收。

> **v3.71.98 WIP — Mobile scientific companion 回归恢复**：TER 关闭参数 Drawer 不再触发 scientific companion 的 Grid/Unit/Chart resize；`accepted-scientific-v1` 删除 3.71.97 的 JS shadow allocator，恢复 3.71.60 的 viewport-bounded (`46vw / 58vh`) 与 scroll-safe companion shell 合同，并通过 `accepted-scientific-v2` Mobile split generation 一次性失效过去坏版本遗留的共振 right/bottom 尺寸。其他插件参数 Drawer、Pulse 单行 Header、最后数据表 fill、6 px safe inset 与 Material flattening 不变。Android 实机仍是最终验收。

> **v3.71.96 WIP — Mobile 投影生命周期完整性修复**：针对 3.71.95 Android 实机仍存在的两项问题继续收敛。Mobile Presenter 不再只在首次投影时规范 Surface 外部几何：右/底 scientific companion 的真实 projected root 现在明确 `height:100%` 填满 Presenter frame，并由通用 projection integrity guard 在后续 Unit/Portable 生命周期改写根 style 时重新确立 Presenter 的外部几何所有权。参数 PRIME 一旦被 close/park 移出 Drawer frame，旧 frame 会在同一 MutationObserver microtask 内立即回收，不再等待下一次 Presentation snapshot，因此避免 TER 关闭参数时约 0.5 s 的白色空壳。该 guard 只响应 projected root 自身 style 或真正 detach，不响应普通图表内部 DOM 更新。其余已验收参数 Drawer 的表格填充、安全留白、单行 Header、Material flattening 均未改动。Chromium 使用当前生成 runtime 验证：260 px companion frame/root 始终等高，即使强制写回 `height:auto` 也会恢复；节点移入 parking 后 frame 立即从 DOM 删除。仍以 Android 实机为最终验收。

> **v3.71.90 WIP — Mobile companion live-fit / 参数 Drawer 滚动与拖拽闭环**：移动端参数 Drawer 保留触摸/滚轮纵向滚动但取消整体右侧滚动条；parameter PRIME 仍是唯一四边 6 px content inset owner，投影内容恢复自然高度，因此列表滚到底部时底部 6 px 留白可见。参数宽度拖拽改为 RAF 合并，拖动过程中只写宽度与 Presenter occupancy，不再每个 pointer move 重排全部 Unit/科学图，结束时再统一 reflow。右侧/底部 companion 的 Presenter shell 不再成为第二层滚动 owner，进入 companion 时清零旧 shell scroll offset；通用 block resolver 同时读取 Unit hard minimum 与内部 canonical scroll owner 的 live preferred height，并通过 ResizeObserver + MutationObserver 在换行、Grid/Plot resize 后重新求解，避免共振曲线检查器/组图冻结在首次打开尺寸。

> **v3.71.89 WIP — Mobile companion safe-area / 参数右侧留白闭环**：修复 3.71.88 仍未解决的两个实机问题。参数 Drawer 的滚动条现在占用 Presenter 自己的 3 px trailing chrome lane，不再覆盖 parameter PRIME 统一的 6 px 右侧 outer inset，因此四边留白仍由 PRIME 单一 owner 决定且右侧可见。右侧/底部 companion 通过 Unit geometry registry 发布真实 intrinsic minimum：共振曲线检查器声明 320 px inline / 220 px block 内容下限，GroupArea 由通用 `minItemWidth` 发布一列最小宽度并声明 220 px block 下限；Presenter 用这些约束限制已打开 Drawer 的最大宽度、保护右侧 inspector 的顶行高度，并把底部 companion 从“全宽 + 左 padding”改成真实缩窄的 uncovered viewport。Drawer occupancy 改变后统一触发 managed Grid / scientific plot reflow，插件仍不拥有最终 Mobile 宽高。

> **v3.71.88 WIP — 移动端参数 Surface 几何闭环**：参数 Drawer 增加统一的 **页面宽度 25% 硬下限**，但 25% 只是下限而不是默认目标；超过该下限后仍由真实 Unit intrinsic constraint 决定最小合理宽度。共振参数 PRIME 删除 361 px 私有最小宽度，参数面板中的图例永远不再参与 Drawer 宽度求解，而是反向适配当前面板：横向排布最多三行，面板更宽时自动收为两行/一行，三行仍不足时横向滑动且不显示滚动条。Pulse Analysis 不再用 310/260 px 之类插件私有阈值决定参数面板宽度：表单在窄面板下保持可压缩的双列 Unit 布局，文件操作条保持横向，由真实按钮行的 intrinsic overflow 反向抬高最小宽度，因此只为实际内容多占空间。Pulse Designer 参数 header/tabs 允许在真实内容宽度下换行且 Drawer 滚动区预留 scrollbar gutter，避免 Vg 被右侧裁切。Presenter 同时发布唯一 Drawer occupancy token，右侧 Inspector 与底部 Group companion 都据此避开固定参数 Drawer，不再被覆盖。

> **v3.71.87 WIP — 参数 PRIME 四边留白统一 / TER 过大 inset 修正**：参数列表的四边 outer inset 现在由 Core 的 parameter-purpose PRIME 统一拥有，Desktop/Mobile 均为 **6 px**。TER 原先私有的 12 px、Pulse Sampler 的 14 px、Resonance 的 10 px outer inset 声明全部移除；Pulse Analysis、Vth 等此前没有私有 inset 的参数 PRIME 也自动获得同一 6 px 默认。插件仍可修改参数 Surface 内部的 Unit 组合/Panel padding/布局参数和 `minContentInlinePx`，但不得再覆盖参数 PRIME 的最外层四边留白；非参数 PRIME 的 `detailGeometry.contentInsetPx` 仍保留为有界 tunable。TER 的最外层留白由 12 px 降至 6 px，正好减少 50%。

> **v3.71.86 WIP — Unit Geometry Constraint Registry / Bounded Configuration**：将 3.71.84/85 已验证的 inline/block 单 owner 模型收口到一个通用 Unit geometry constraint registry。Layout、PRIME、PlotGroup/GroupArea 只发布固有约束，Mobile Presenter 只消费通用 resolver 并独占最终 Surface 分配；插件只能通过 Unit 已接受的 variant / detailGeometry / responsiveGeometry 等参数进行有界配置，不能成为第二个 geometry writer。`units.geometryOwnershipPolicy` 公开这一边界供 SDK 作者读取。

> **v3.71.85 WIP — Mobile Geometry Single Owner Phase 2**：将 v3.71.84 的 inline-axis 约束链扩展到 block axis。PlotGroup/GroupArea 由 PlotView accepted detailGeometry 实时汇总最小/首选高度，Mobile Presenter 作为唯一 companion lane owner 结合真实 viewport 与 PRIMARY 保留区求解最终高度；用户拖拽只写 preference，不再拥有 58vh/680px 等独立上限。移动端同时恢复 Workspace `primaryScroll` 的单一滚动 owner，`contained` PRIMARY 不再被平台层额外包一层 `overflow:auto`，用于消除 Vth 等页面的右侧冗余 scrollbar/gutter。

> **v3.71.84 WIP — Mobile Geometry Single Owner Phase 1**：移动端参数 Surface 开始从“Presenter 猜宽度 + Unit/插件各自响应”收口为单一约束链。Layout/PRIME Unit 发布真实 intrinsic inline constraints，Mobile Presenter 只负责最终 Drawer frame 分配；Unit 始终使用真实宽度，不再伪造宽度阻止降列；Drawer scroll viewport 不再叠加第二层 outer inset，PRIME 成为唯一外层内容 inset owner；持久化宽度只作为 preference。同步修复 ContextMenu/Select popup 的 toggle 与 Presenter 生命周期统一关闭，并将 Resonance 参数 Drawer 的 360 px accepted minimum/inset 迁入 PRIME detailGeometry。

> **v3.71.82 WIP — TER 首开真实热路径 / 关闭隔离二次修正**：移除 TER 首次点击和 runtime-only 预热路径中的整项目 `captureActiveProjectTab()` / `makeProject()` 同步序列化，独立窗口只接收目标插件切片与 live Artifact snapshot；Artifact revision 作为轻量变化令牌，避免主进程再次对完整 snapshot 做 JSON+SHA1。可复用 TOP 关闭/隐藏只刷新插件切片，不携带 Artifact、不生成完整 project，也不再触发主窗口整项目 capture；旧 `prewarm.v1` 状态被隔离为 v2，避免历史错误的 `false` 继续阻止 TER 预热。

# DK Data Studio

> **v3.71.115 WIP — Export / Desktop Lifetime / Brand Closure**：数据图复制与 CSV 导出改为读取 Scientific Chart 的逻辑 source snapshot，不再依赖 renderer DOM 的 `plot.data`；空值/NaN gap 与不配对尾项不再生成空白 CSV 行。PlotView 的保存/复制统一经 Host I/O，Desktop 与 Android 共用同一入口。Desktop 主窗口成为应用 lifetime owner，关闭主窗口会进入真实 app quit 并强制回收所有可复用 TOP 窗口；Windows process title 与打包元数据加入品牌校验。Windows/Android raster icon 统一由同一 canonical renderer 生成，Android adaptive 背景与品牌底色一致。SDK 仍为 1.51.68。

> **v3.71.80 WIP — TER 首开预热恢复 / 关闭隔离**：恢复 TER 已接受的 runtime-only dedicated-window 预热默认值，避免首次点击重新承担独立渲染器与科学图运行时冷启动；修正独立 TER 窗口关闭时 final snapshot 重放已实时同步 Artifact、误触发全局 `data:artifacts-changed` 与全局重绘的问题。相同 Artifact 的 final recovery delta 现在幂等，final snapshot 不再天然等价于全局视觉失效；嵌入分析页关闭也只恢复 SUPER 可见性，不重新调用 SUPER `onActivate`。


> **v3.71.75 WIP — 移动端参数 Drawer 硬约束修正**：实机证明 v3.71.74 仍会把参数面板撑到接近整页。进一步定位到宽度判定把普通字段/勾选标签当成必须单行完整显示的硬约束，长标签会迫使求解器一直扩大到可用页面宽度。现在普通标签允许换行且不拥有 Drawer 宽度；控件可缩、Unit 可重排，但固定 gap/padding 不缩，真正的结构越界和实际 Action/Fill 按钮文字仍是硬约束。失败的 v11 宽度状态通过 v12 namespace 失效。

> **v3.71.72 WIP — Mobile 最小合理宽度 / 层级根因修正**：修复 3.71.70 实机仍未生效的关键竞态：Presenter 二分探测宽度时，Unit 响应式重排过去要等待 `ResizeObserver`，导致探测读取旧多列布局并错误放大面板。现在每个候选宽度都会先同步执行 Unit reflow，再测真实溢出；输入框/选择框等可缩控件不得贪婪占宽，主要 Action 文字仍必须完整显示。同步隔离旧 Mobile Drawer、右侧 Split 和 PortableView 持久化状态；Pulse Sampler 正常宽度固定 3+3 排布，Pulse Analysis 结果区恢复单一顺序流 owner。Android 编译路径继续保持 3.71.71 的规则，编译前不自动运行任何 test/typecheck/Gradle help preflight。

> **v3.71.71 WIP — Android 直接编译路径**：`DKDS.cmd android-build` 与 `android-run` 不再在编译前自动执行 `mobile:test`、`typecheck` 或额外的 Gradle `help` 预检；完成必要的工具链/依赖/签名与离线资源准备后直接进入 `assembleRelease`。这些验证命令仍可手动运行，但不再阻塞 APK 编译。

> **v3.71.66 WIP — Pulse Unit 几何验证修复**：修复 3.71.65 在 Pulse 结果表响应式 Unit Layout 中声明未被当前 Unit 几何词汇接受的 `max-height:360px` 所导致的运行时失败。保持严格 Unit 验证，不放宽合同，不回退到插件 CSS；改用已接受的 `330px` 详细几何参数。

> **v3.71.65 WIP — 脉冲分析结果流 Unit ownership 修正**：结果双图、PlotView 固有高度与批量结果表的几何统一由既有 Unit Layout / PlotView detailGeometry / SplitPane 合同负责；Desktop/Mobile Presenter 只决定平台摆放。宽 PRIMARY 保持双列，仅 PRIMARY 实际宽度 `<=520px` 时由 Unit Layout 降为单列；插件与 Mobile CSS 不再拥有结果流几何。

> **v3.69.4 Final Archive 保持不变**：Phase E 的正式互操作合同仍冻结于 3.69.0；3.69.4 继续作为完成 Phase A–E 与真实 Android 验收后的长期归档基线。

当前版本：**v3.72.128**  ·  状态：**WIP**  ·  Plugin API：**1.19.0**  ·  SDK：**1.51.90**  ·  Unit Templates：**2.5.38**  ·  Theme Contract：**3.10.0**

DK Data Studio 是面向科学数据分析的插件化桌面工作台。Electron、LAN Web 与移动端共享数据、算法与插件契约；Core 负责宿主无关的数据生命周期、科学绘图基础设施、Material/Theme 语义和插件运行时，具体领域分析由插件提供。

## 当前架构原则

- **Core 保持领域中立。** 共振、TER、Pulse、Vth 等领域逻辑不得进入 Core selector、Material role 判定或通用布局 fallback。
- **Core 按职责组织。** `src/core/` 根目录不放实现文件，代码进入 `data / project / scientific / plugins / ui / theme / services / host / performance / workflow / recipes`。
- **插件声明语义，Core 提供基础设施。** PlotView、ScientificPlot、Table、ActionGroup、Selection、History、Theme Material 等由 Core/SDK 统一实现。
- **Mobile 参数 Drawer 完全由 Unit intrinsic / density constraint 求最小合理宽度。** Presenter 只从最小 canonical control footprint 开始探测，并由真实 Unit 双列密度、固定 gap/padding、必要结构及主要 Action 完整文字反向抬高宽度；不再设置页面百分比或固定 px 硬下限。横竖屏分别保存用户宽度偏好，避免旧方向的窄宽度污染新方向。参数图例不拥有 Drawer 宽度，只跟随面板宽度重排/横向滚动。
- **参数 PRIME 的最小宽度是受约束的 Workspace/Unit 几何参数。** Desktop 必须尊重插件通过公共合同声明的克制 `leftMin`，不能把面板压过最小可用宽度后再依靠子控件异常换行兜底；同时用 `leftReserve` 保护主工作区，禁止贪婪占宽。
- **Domain migration 共享唯一业务 owner。** `ctx.services.domain` 只投影 production service 的可序列化 snapshot、白名单 action 与订阅事件；并行 Unit shell 不得复制 controller、state store、算法或计算 pipeline，跨插件消费必须显式声明 `pluginDependencies`。
- **科学显示投影与科学数据分离。** 超大曲线允许按可视区做有界显示采样，但 Artifact、计算、复制与导出始终保持全分辨率；显示采样必须保留端点、极值、NaN gap、scan segment 与原始 source row identity。
- **大矩阵显示采用独立 Raster owner。** Heatmap 单元格由 Canvas 2D 绘制，SVG 只负责坐标轴、标签、colorbar、annotation 与轻量交互层；Theme/geometry 变化应复用未变化的 matrix/colorscale raster，不得重新创建逐单元格 DOM。
- **算法可替换。** 峰检测、FWHM/基线、TER、transport transform 等通过 Algorithm Provider 注册、版本化并记录 provenance。
- **领域命令只有一条执行路径。** UI、脚本与 MCP 对可外部调用的分析/数据处理操作统一进入 Core validated domain-command registry；可重放命令记录输入 Artifact revision/fingerprint、精确算法/插件版本、参数、执行状态和输出引用，默认在输入 revision 改变后拒绝静默 replay。
- **跨视图 Interaction 使用项目级事务。** Selection 继续走唯一 `dkds:selection-changed` 桥；link group 携带 project/scope/runtime transaction metadata，远端应用在 Core 内按 transaction 去重且不再广播，避免 A→B→A 回环与跨项目泄漏。
- **跨视图科学轴必须先证明维度/单位兼容。** `ctx.science.units` 是唯一 Scientific Units owner；联动不能靠轴标题或显示字符串猜测，未知单位与维度冲突均 fail closed，合法 SI/复合/仿射单位通过显式转换关系进入 Interaction。
- **Legend 联动使用稳定 series reference。** 跨视图图例可见性只接受 `artifactId + seriesId`，状态与 Selection/viewport 独立；标签、颜色、trace index 仅是本地 presentation，不能成为联动身份。
- **CSS 依靠所有权而不是 specificity。** 已删除 `base/modern` 双层结构和 authored CSS 中的 `!important`，统一使用 Cascade Layers。
- **Core-managed Grid 的最终几何只允许 Core 持有。** 插件可通过 GridController 的列偏好与 `--dkds-grid-*` 配置 token 声明需求，但不得再用插件选择器写 `grid-template-columns / gap / align-items` 等最终网格属性；语义所有权审计会把这种别名覆写直接判为失败。
- **Theme 采用 Role → Recipe → Tokens。** Core 决定 `chrome/sidebar/surface/elevated/popover/control/floating` 语义角色，主题决定 `clear/thin-glass/soft-glass/liquid-glass` recipe 与 token。
- **Theme revision 只服务 Raster/Computed Style。** 普通 DOM 组件依赖 CSS variables 与一次同步 Core composition 自然更新，不得订阅 Theme revision 做全页面 repaint；Canvas/ScientificPlot 等必须读取计算样式或重绘 raster 的消费者才使用选择性 revision。
- **语义 Surface 只有一个 base-paint owner。** Workbench 的 Sidebar/Elevated/Surface slot 由 Core 决定 Material Role 与基础 token；插件放入 slot 的直接内容默认透明，不得再用 `surfaceSoft` 覆盖父级语义 Surface。
- **插件运行时只支持当前正式合同。** 插件包必须精确满足当前 Plugin API / manifest / Theme Contract；不提供旧 SDK、旧宿主或旧插件包的转换、降级或兼容执行路径。
- **生成文件不是源码。** `src/generated/` 中的 runtime、Plugin Index、SDK Authoring Reference 和派生图标均可重建，不应手工编辑或提交 Git。
- **自动化测试不等同于实机视觉验收。** Windows Electron 的最终布局、字体与 GPU backdrop-filter 仍需实机确认。

## 项目结构

```text
DK-Data-Studio/
├─ desktop/                    Electron Host、窗口、LAN/更新宿主逻辑
├─ src/
│  ├─ app/                     Application composition source
│  ├─ core/
│  │  ├─ data/                 数据、实体、flow、schema、state
│  │  ├─ project/              项目格式与历史
│  │  ├─ scientific/           ScientificPlot/transform/pipeline/algorithm
│  │  ├─ plugins/              Plugin contract/module/kernel/manager/devtools
│  │  ├─ ui/                   通用 UI infrastructure
│  │  ├─ theme/                Theme runtime / Material renderer
│  │  ├─ host/ services/       Host-neutral bridges
│  │  └─ performance/ workflow/ recipes/
│  ├─ styles/
│  │  ├─ foundation/
│  │  ├─ structure/
│  │  ├─ presentation/
│  │  ├─ theme/
│  │  └─ platform/
│  ├─ plugins/                 第一方插件及 manifest-owned plugin.css
│  ├─ science/                 与 UI 无关的科学基础代码
│  ├─ diagnostics/             跨层集成诊断，不属于 Core
│  ├─ project-importers/       旧工程 → Schema v3 的单一兼容入口，不参与当前运行时
│  └─ generated/               可重建运行时产物/索引
├─ sdk/                        外部插件 SDK、契约与模板
├─ tests/                      回归、契约、边界与性能测试
├─ scripts/                    生成、验证、打包、版本维护
├─ mobile/                     移动端 Shell
├─ services/                   服务实现
├─ tools/windows/              Windows 开发工具箱
└─ docs/                       架构、SDK 与维护文档
```

详细所有权见 `docs/ARCHITECTURE.md`，当前技术债见 `docs/CODE_QUALITY_AUDIT.md`，历史版本统一记录在 `CHANGELOG.md`。

## CSS Cascade

`src/core.css` 明确声明：

```text
foundation < plugin < structure < presentation < theme < platform < window
```

禁止重新建立 `src/styles/base/`、`src/styles/modern/`，禁止在 authored renderer CSS 中使用 `!important`。

## 启动

Node.js 22.12+：

```bash
npm install
npm start
```

`npm start` 会校验 CSS 架构、生成运行时 composition、品牌派生资源、SDK Authoring Reference 与第一方插件索引。

Windows 开发工具箱：

```text
DKDS_GUI.cmd
```

## 验证

```bash
npm run check
```

常用专项：

```bash
npm run sdk:test
npm run performance:test
npm run scientific-plot:test
npm run algorithms:test
npm run plugin-manager:test
npm run mobile:test
```

`mobile:test` 可直接在干净源码/新 clone 上运行：它会先由 canonical composition source 重建被忽略的 `src/generated/runtime/*`，再执行 Mobile 架构回归。

## 生成文件与清理

当前生成文件包括：

```text
src/generated/runtime/app.js
src/generated/runtime/ui-infrastructure.js
src/generated/runtime/plugin-kernel.js
src/generated/plugin-index.js
src/generated/sdk-authoring-reference.js
assets/dkds-icon.png
mobile/assets/icon.png
mobile/assets/adaptive-icon.png
```

清理：

```bash
npm run clean:generated
```

`assets/dkds-icon-source.png` 是品牌源文件；`assets/dkds-icon.ico` 保留供 Windows 工具箱和打包入口直接使用。

## 关于 Core Runtime composition

Core 与 Application 的**源码组织已经不是单一文件或共享 `.inc` 闭包**。Plugin Kernel、UI Infrastructure 与 Application shell 均为真实 CommonJS 模块图，依赖通过 `require()` 与明确的 runtime entry 表达。`composition.json` 只声明可导入模块与浏览器 entry，生成器把它们确定性打包到 `src/generated/runtime/` 供当前 classic-script renderer 使用；生成物不进入 Git，也不是源码真相。单模块继续执行 48 KiB 上限，同时 Application 的跨模块调用会校验目标导出符号，避免“路径可解析但函数未导出”的重构回归。

## 插件开发

第一方与外部插件遵守同一 Plugin API/SDK 边界。静态领域布局通过 `manifest.styles` 声明，Theme/Material paint 由 Core 统一控制。

```bash
npm run plugin:validate
npm run sdk:harness
node sdk/tools/dkds-plugin.js validate <plugin-directory>
```

## Windows 构建

```bash
npm run dist
```

## 维护规则

新功能或修复进入 Core 前先确认是否属于跨插件基础设施。若只服务某个领域插件，应留在插件；若多个插件需要同一能力，应先抽象为 Core/SDK semantic contract。禁止通过增加 specificity、`!important` 或版本号 hotfix block 继续叠补丁。
