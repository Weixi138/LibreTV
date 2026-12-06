# LibreTV UI Design System (v5 — Luminous Gallery & Floating Glass)

> 本文档为 LibreTV 项目的**长期视觉与交互规范**，后续所有页面新增、改版与组件开发均以此为准。
>
> 视觉定版参考图：[docs/design/libretv-ui-v5.png](./docs/design/libretv-ui-v5.png)

---

## 1. 核心美学定位

**纯净珍珠白画廊 + 悬浮液态磨砂导航（Luminous Pearl Gallery × Spatial Floating Glass）**

- **默认主题为浅色（`light`）**，同时保留克制的哑光暗色主题（`dark`）可切换；彻底淘汰旧版深蓝黑赛博霓虹风格（`#00ccff` / `#ff3c78`）。
- **把色彩还给影像**：UI 骨架坚持高度克制的中性黑白灰层级，仅用温润琥珀金作为评分点睛色；所有视觉情绪由真实影片剧照与海报自然提供。
- **全项目代码与 UI 严禁出现任何 Emoji 表情字符**：所有图形符号统一使用 `src/components/icon.tsx` 线性 SVG 图标（含错误提示、注释与按钮文案）。
- **拒绝 AI 模板装饰**：
  - 禁止霓虹发光按钮、彩色渐变大字（`.brand-gradient` 废弃）、海报角标黄星贴纸。
  - 禁止暖米黄 `#F4F1EA` + 陶土红、禁止在文字区背后铺糊状云朵/壁纸图块。
  - 禁止用中点（`·`）拼接所有元信息，禁止无意义的全大写英文 eyebrow 标签。

---

## 2. 色彩系统（Semantic Tokens）

### 浅色主题（默认 `:root`）

| Token | CSS Variable (`rgb`) | Hex | 用途 |
| --- | --- | --- | --- |
| Page Canvas | `--c-page: 248 249 251` | `#F8F9FB` | 顶部珍珠白底，向下柔和过渡至 `#FFFFFF` |
| Pure Surface | `--c-surface: 255 255 255` | `#FFFFFF` | 弹窗、抽屉、浮层实底 |
| Surface Raised | `--c-surface-raised: 255 255 255` | `#FFFFFF` | 悬浮菜单、下拉面板 |
| Card | `--c-card: 255 255 255` | `#FFFFFF` | 搜索结果卡、历史项（轻阴影或极细描边，避免大面积灰框套盒） |
| Chip / Recessed | `--c-chip: 242 244 247` | `#F2F4F7` | 搜索框凹槽、次级标签底色 |
| Hover | `--c-hover: 234 237 242` | `#EAEDF2` | 悬停态底色 |
| Line | `--c-line: 226 230 236` | `#E2E6EC` | 1px 细描边与极轻分隔线 |
| Content (Primary Ink) | `--c-content: 17 19 21` | `#111315` | 主标题、深墨黑主按钮底色、激活态胶囊底色 |
| Muted | `--c-muted: 100 112 130` | `#647082` | 简介、次级导航、辅助说明 |
| Faint | `--c-faint: 122 134 150` | `#7A8696` | 时间戳、快捷键提示、页脚（确保白底对比度 ≥ 4.5:1） |
| Accent (Primary Action) | `--c-accent: 17 19 21` | `#111315` | 亮色模式下主交互采用深墨黑胶囊/按钮，克制高级 |
| Accent Hover | `--c-accent-hover: 38 42 48` | `#262A30` | 主按钮悬停态 |
| On Accent | `--c-on-accent: 255 255 255` | `#FFFFFF` | 深墨黑底上的纯白字 |
| Rating Accent | `--c-rating: 217 119 6` | `#D97706` | 评分数字唯一点睛琥珀金（如 `8.8` / `9.1`） |

### 配套暗色主题（`.dark`）

- 取消旧版赛博霓虹蓝，升级为与白底画廊一脉相承的**哑光放映厅深灰**：
  - `--c-page: 20 21 24`（`#141518`）
  - `--c-surface: 28 30 35`（`#1C1E23`）
  - `--c-card: 26 28 33`（`#1A1C21`）
  - `--c-chip: 36 39 46`（`#24272E`）
  - `--c-hover: 45 49 58`（`#2D313A`）
  - `--c-line: 48 52 62`（`#30343E`）
  - `--c-content: 239 236 230`（`#EFECE6`）
  - `--c-muted: 154 158 168`（`#9AA0AA`）
  - `--c-faint: 122 128 140`（`#7A808C`）
  - `--c-accent: 239 236 230`（`#EFECE6`），`--c-on-accent: 17 19 21`（`#111315`）
  - `--c-rating: 234 179 8`（`#EAB308`）

---

## 3. 字体排版（Typography）

- **全站统一主字体（`--font-guaijiao`）**：采用定制字体 **叶子工厂拐角黑（`YeZiGongChangGuaiJiaoHei`）**，通过 `next/font/local`（`display: 'swap'`、`preload: true`）全站加载并注入 CSS 变量 `--font-guaijiao`。
- **展示标题体（`font-display`）**：`var(--font-guaijiao), 'Noto Serif SC', 'Songti SC', 'Source Han Serif SC', 'STSong', serif`
  - 用于 Hero 主片名（`36px–44px`，字重 `700`，紧凑字距 `-0.02em`），配合拐角黑的几何张力与电影片头重心。
- **UI 无衬线体（`font-sans`）**：`var(--font-guaijiao), -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Noto Sans SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif`
  - 用于导航栏、搜索框、分区标题（`继续观看` / `影视榜单`）、海报片名、按钮、抽屉表单与元信息；保留系统字体回落以兼容极少数生僻字。
- **数字对齐**：评分、集数、时长、延迟与统计数字一律使用 `tabular-nums`。

---

## 4. 圆角与阴影语言（Geometry & Elevation）

全站统一连续流畅的圆角梯度：
- **悬浮导航栏 & 主/次操作按钮 & 筛选胶囊**：`rounded-full`（全胶囊）
- **Hero 焦点剧照舞台**：`rounded-[20px]`
- **继续观看 16:9 剧照卡片**：`rounded-[14px]`
- **推荐区 2:3 竖版海报**：`rounded-[12px]`
- **抽屉 / 弹窗 / 搜索下拉**：`rounded-2xl`（`16px`）

阴影规范：
- **悬浮导航栏（Liquid Glass）**：
  - 亮色：`bg-white/80 backdrop-blur-xl border border-black/[0.06] shadow-[0_8px_30px_rgba(17,19,21,0.06),0_1px_2px_rgba(17,19,21,0.04),inset_0_1px_0_rgba(255,255,255,0.9)]`
  - 暗色：`bg-[#1C1E23]/80 backdrop-blur-xl border border-white/[0.08] shadow-[0_12px_36px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.08)]`
- **海报与剧照**：不加外层灰框，仅在图片容器上加极轻投影 `shadow-[0_6px_20px_rgba(17,19,21,0.08)]`（悬停微微抬起并加深阴影）。

---

## 5. 核心模块视觉规范

### 5.1 全端悬浮液态玻璃导航栏（Floating Header — PC / 平板 / 手机全端铁律）
- **铁律**：无论是桌面 PC、平板还是手机，主导航栏**一律采用四周留白的悬空液态磨砂玻璃胶囊**，严禁退化为贴顶/贴底通栏横条，页面内容滚动时应从悬浮胶囊下方透出柔和模糊折射。
- **桌面端（`>= lg`）**：`sticky top-5 z-40`，居中 `max-w-[960px] rounded-full floating-nav-glass`，从左到右：
  1. **品牌标识**：极简纯色实心圆角播放三角图标 + `LibreTV` 粗体字标（点击回首页并清空搜索）。
  2. **主导航**：`发现`（`/`，激活态实心深墨黑胶囊 `bg-accent text-on-accent rounded-full px-3.5 py-1.5`）、`分类`（`/discover`）、`短剧`（`/shorts`）、`片库`（`/library`）、`直播`（`/live`）。
  3. **极细竖线分隔**：`h-4 w-px bg-line`。
  4. **内嵌搜索胶囊**：凹槽底色 `bg-chip/80 rounded-full`，输入提示 `搜索影片、剧集...`，右侧静默展示 `⌘K`（Windows 显示 `Ctrl K`）键帽；点击或按 `⌘K / Ctrl+K` 唤起全局悬浮命令板（本地秒搜 + 在线直搜 + AI 选片）。
  5. **右侧功能图标群**：主题切换、历史/下载入口、设置齿轮（管理员额外可见「后台」入口）与个人头像圆形徽标。
- **平板端（`md ~ lg`）**：同样保持**顶部居中悬浮液态玻璃胶囊**（`sticky top-4 mx-5 rounded-full floating-nav-glass`），精简搜索框为紧凑图标/短胶囊以保证单行悬空不换行。
- **手机端（`< md`）采用「上下双悬浮胶囊 + 澎湃 OS 4 超级岛融合」**：
  - **顶部悬浮胶囊 / 应用内超级岛**（`sticky top-3 mx-3 rounded-full floating-nav-glass`）：常态为 `[▶ LibreTV]  [🔍 搜索...]  [头像/设置]`；当触发下载、AI 思考、切源测速或后台小窗播放时，居中向挖孔区平滑弹性形变为深墨黑/磨砂白「超级岛实时胶囊」，并同步通过 Media Session API（及可选 Capacitor 小米焦点通知桥接）联动小米澎湃 OS 4 系统级超级岛。
  - **底部悬浮主导航 Dock**（`fixed bottom-[max(1rem,env(safe-area-inset-bottom))] inset-x-4 mx-auto max-w-[360px] rounded-full floating-nav-glass`）：`发现 / 分类 / 短剧 / 片库 / 直播`，激活项为实心深墨黑小胶囊，页面底部预留安全滚动内边距（`pb-24`）。

### 5.6 独立管理员后台（`/admin`）视觉规范
- 仅管理员角色可访问，复用同一套 v5 珍珠白画廊语言（`#F8F9FB` 珍珠白底 + 左侧轻盈悬浮圆角侧栏导航 + 右侧纯白 `rounded-2xl` 细边卡片），**禁止做成传统深灰后台或密密麻麻的表格堆积**。
- 关键数字（在线源数、延迟、AI Token 消耗）一律使用 `tabular-nums`，状态点克制使用柔和翡翠绿 / 琥珀金 / 警示红；API Key 永不下发至客户端，表单仅展示掩码并支持服务端一键测活。

### 5.7 渐进式披露铁律（能力做重，界面做轻）
- 随着功能扩展（高光书签、防剧透、听剧模式、睡眠定时、广告一键净化、NAS 混合源、弹幕高能曲线、直播多屏、求片反馈等），**首页与播放画布必须始终维持 v5 的大留白与呼吸感，严禁将所有控件平铺堆砌到主画布**。
- 高频主路径（发现、播放、换源、弹幕/字幕开关）一步直达；低频进阶操作统一收纳入 `⌘K` 命令板、播放页「更多/侧栏 Tab」与 `/admin` 后台。

### 5.2 首页非对称 Hero 焦点区 + 光学漫反射背光
- 仅在首页未处于搜索结果态（`!urlQuery`）且推荐数据就绪时展示。
- **背景原则（关键！）**：
  - 页面整体底色为纯净珍珠白（`#F8F9FB` → `#FFFFFF`），**左侧文字区完全干净，绝不叠加任何云朵/图片杂斑**。
  - **仅在右侧 16:9 剧照舞台背后**放置一层高模糊（`blur-[72px]`）、低饱和透明度的**纯光学漫反射光晕**（优先用当前焦点影片封面图本身作为低透明高斯模糊底层或柔和天青/暖光径向光晕，严格限制溢出范围在剧照四周并平滑衰减为 0）。
- **双栏非对称排布（桌面 `grid-cols-12`，左 5 右 7；移动端上下堆叠）**：
  - 左栏（垂直居中，直接落在珍珠白底上，无卡片框）：
    - `font-display` 大号主片名
    - 最多 2 行简介（`text-sm text-muted leading-relaxed line-clamp-2`）
    - 空格分隔元数据：`年份  类型  来源标签  豆瓣 8.8`（评分数字使用 `text-rating font-semibold tabular-nums`）
    - 双胶囊操作按钮：主按钮 `▶ 立即播放`（实心深墨黑胶囊 `rounded-full`）、次按钮 `切换片源`（磨砂白底细描边胶囊，触发该片名的跨源聚合搜索）
  - 右栏：
    - `aspect-[16/9]` 圆角 `20px` 剧照舞台，配 1px 内高光细边与柔和落地投影
    - 剧照正下方居中展示 4 颗极简轮播圆点指示器（当前项为实心黑点/短胶囊），支持手动切换与低频自动轮播（尊重 `prefers-reduced-motion`）。

### 5.3 首页「继续观看」横栏
- 数据来源：直接订阅本地 IndexedDB `db.history`（`dexie-react-hooks` 的 `useLiveQuery`），取最近 3 条有观看记录的条目；**若无观看记录则整段不渲染**，保持首屏整洁。
- 桌面端 `grid-cols-1 sm:grid-cols-3 gap-6`：
  - 卡片顶部为 `aspect-[16/9]` 圆角 `14px` 无框封面图（`object-cover`）。
  - 画面正中叠加柔和磨砂圆形播放标（默认半隐、悬停清晰浮现，第一张可保持轻态可见）。
  - **进度条克制内嵌**：贴在画面底边内侧 `bottom-2.5 inset-x-3`，`h-1` 半透明白底轨道（`bg-white/45 backdrop-blur-sm`）+ **深墨黑进度填充（`bg-[#111315]/90`）**，禁止使用刺眼大红条。
  - 信息放在图下（不压在画面上）：左对齐粗体片名，右对齐 `tabular-nums` 灰字进度（如 `第 08 集 剩 9 分钟` 或 `01:12:40`）。

### 5.4 首页推荐区（`影视榜单 / 豆瓣 / Bangumi`）
- 顶部一行左右对齐的控制栏：
  - **左侧数据源切换 Tab**（直接调用 `useAppStore.getState().updateSettings({ recommendSource })`，无需再去设置抽屉翻找）：`影视榜单` / `豆瓣` / `Bangumi`，激活态为深墨黑粗体 + 底部 `2px` 短下划线。
  - **右侧分类/子榜单筛选**：激活态为实心深墨黑小胶囊（`bg-accent text-on-accent rounded-full`），未激活态为无边框纯文字（悬停轻灰底）。
- **海报网格**：
  - 桌面端默认 5 列（`grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7`），给每张海报充分的画廊呼吸空间（取代旧版拥挤的 8 列）。
  - **真实 2:3 竖版海报**（`aspect-[2/3] rounded-[12px]`），**绝对禁止在海报画面上叠加黄色 `★` 角标或进度条**。
  - 图下方单行同基线排布：左对齐片名（`text-sm font-medium text-content truncate`），右对齐琥珀金评分（`text-sm font-medium text-rating tabular-nums`）。

### 5.5 搜索结果页、直播页、播放页与登录弹窗一致性
- **搜索态（`/?s=...`）**：隐藏 Hero 与继续观看，顶部悬浮导航栏的搜索框同步显示当前关键词；结果区保留原有跨源同名聚合卡片能力，但将卡片视觉升级为白底细边 `rounded-2xl`、去霓虹标签、深墨黑主强调。
- **直播页（`/live`）与关于页（`/about`）**：复用同一套悬浮液态玻璃 `Header`。
- **播放页（`/watch`）**：顶栏统一升级为轻盈悬浮/贴顶磨砂玻璃风格，与全站亮/暗 token 一致。
- **登录弹窗（`auth.tsx`）**：改为柔和磨砂遮罩（`bg-black/35 backdrop-blur-sm`）+ 纯白大圆角卡片 + 深墨黑主按钮。
