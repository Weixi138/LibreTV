# LibreTV 前端 UI 改版执行计划（v5 纯净白底 + 悬浮液态玻璃导航）

> **设计依据**：根目录 [`DESIGN.md`](../../DESIGN.md) 与定版视觉稿 [`docs/design/libretv-ui-v5.png`](./libretv-ui-v5.png)
> **目标**：将 LibreTV 从旧版暗色赛博风格完整升级为 v5「纯净珍珠白画廊 + 居中悬浮液态玻璃导航」设计体系，同时保持原有全部业务能力（多源聚合搜索、跨源测速/画质探测、IndexedDB 观看历史与续播、豆瓣/Bangumi/60s 影视榜单、IPTV 直播、离线下载、PWA 与暗色切换）零回归。

---

## 一、执行阶段总览

| 阶段 | 内容 | 涉及文件 |
| --- | --- | --- |
| **Phase 1** | 设计 Token、排版字体、全局样式与默认浅色主题切换 | `tailwind.config.ts`, `src/app/globals.css`, `src/app/layout.tsx`, `src/components/theme.tsx` |
| **Phase 2** | 顶部居中悬浮液态玻璃导航栏 + 内嵌搜索与 `⌘K` 快捷键 | `src/components/header.tsx`, `src/components/search-history.tsx`, `src/components/icon.tsx` |
| **Phase 3** | 首页核心三大块：非对称 Hero（含右侧光学背光）、继续观看横栏、5 列无贴纸推荐海报墙 | `src/components/hero-showcase.tsx`（新）, `src/components/continue-watching.tsx`（新）, `src/components/douban-section.tsx`, `src/components/video-card.tsx`, `src/app/page.tsx` |
| **Phase 4** | 全站其余页面与弹窗视觉统一（播放页、直播页、关于页、登录弹窗、页脚） | `src/app/watch/page.tsx`, `src/app/live/page.tsx`, `src/app/about/page.tsx`, `src/components/auth.tsx`, `src/components/site-footer.tsx` |
| **Phase 5** | 静态检查、单测、构建与亮/暗/移动端视觉验收 | `typecheck` / `lint` / `test` / `build` / 浏览器走查 |

---

## 二、逐文件改造清单

### Phase 1：主题 Token 与默认浅色基调

#### 1. `tailwind.config.ts`
- 在 `theme.extend.fontFamily` 中新增：
  - `display`: `['"Noto Serif SC"', '"Songti SC"', '"Source Han Serif SC"', '"STSong"', 'serif']`（**禁止**强依赖外网加载 Google Fonts 以免离线/代理构建卡住，直接用高质量本地中文宋体字体栈，如需 Webfont 可作非阻塞可选增强）
  - `sans`: `['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"PingFang SC"', '"Noto Sans SC"', '"Hiragino Sans GB"', '"Microsoft YaHei"', 'sans-serif']`
- 保持既有语义色映射（`page / surface / surface-raised / card / chip / hover / line / content / muted / faint / accent / on-accent / rating` 等），更新文件顶部注释说明已切换至 v5 设计体系。

#### 2. `src/app/globals.css`
- 更新 `:root`（默认浅色珍珠白画廊）：
  - `--c-page: 248 249 251`（`#F8F9FB`）
  - `--c-surface: 255 255 255` / `--c-surface-raised: 255 255 255` / `--c-card: 255 255 255`
  - `--c-chip: 242 244 247`（`#F2F4F7`）
  - `--c-hover: 234 237 242`（`#EAEDF2`）
  - `--c-line: 226 230 236`（`#E2E6EC`）
  - `--c-content: 17 19 21`（`#111315`）
  - `--c-muted: 100 112 130`（`#647082`）
  - `--c-faint: 122 134 150`（`#7A8696`，确保白底对比度 ≥ 4.5:1）
  - `--c-accent: 17 19 21`（`#111315`，亮色主按钮与激活胶囊均为深墨黑）
  - `--c-accent-hover: 38 42 48`（`#262A30`）
  - `--c-on-accent: 255 255 255`
  - `--c-rating: 217 119 6`（`#D97706`，克制琥珀金）
- 更新 `.dark`（配套哑光放映厅暗色，淘汰霓虹蓝 `#00b8e6`）：
  - `--c-page: 20 21 24`、`--c-surface: 28 30 35`、`--c-card: 26 28 33`、`--c-chip: 36 39 46`、`--c-hover: 45 49 58`、`--c-line: 48 52 62`
  - `--c-content: 239 236 230`、`--c-muted: 154 158 168`、`--c-faint: 122 128 140`
  - `--c-accent: 239 236 230`、`--c-accent-hover: 222 218 210`、`--c-on-accent: 17 19 21`、`--c-rating: 234 179 8`
- `body` 背景：
  - 浅色：`background: linear-gradient(180deg, #F8F9FB 0%, #FFFFFF 46%, #FFFFFF 100%)`（清爽通透珍珠白渐变，零杂斑）
  - 暗色：`background: #141518`（纯哑光，去蓝黑赛博渐变）
- 组件基类更新：
  - `.card`：`rounded-2xl bg-card border border-line/80 shadow-[0_2px_10px_rgba(17,19,21,0.03)]`
  - `.btn-primary` / `.btn-ghost`：圆角升级为 `rounded-full`（或保留 `.btn` 为 `rounded-full`，小控件按需 `rounded-xl`），统一柔和过渡
  - 新增 `.floating-nav-glass` 工具类封装液态磨砂白玻璃效果（见 `DESIGN.md` 第 4 节）
  - 移除或降级 `.brand-gradient`（改纯色 `text-content`）

#### 3. `src/app/layout.tsx` & `src/components/theme.tsx`
- 默认主题由 `'dark'` 改为 `'light'`：
  - `layout.tsx` 内联防闪烁脚本中 `localStorage.getItem('libretv-theme') || 'light'`
  - `viewport.themeColor` 改为 `[{ media: '(prefers-color-scheme: light)', color: '#f8f9fb' }, { media: '(prefers-color-scheme: dark)', color: '#141518' }]`
  - `ThemeProvider` 默认 state 与 fallback 改为 `'light'`
  - `ThemeToggle` 按钮改为 `rounded-full` 圆形图标按钮，文案修正（`theme === 'system'` 时根据 `resolved` 准确显示“跟随系统（当前浅色/深色）”）。

---

### Phase 2：顶部居中悬浮液态玻璃导航栏

#### 4. `src/components/icon.tsx`
- 新增实心几何播放标图标（如 `playSolid`）供品牌 Logo、Hero 主按钮与继续观看播放标复用，保证线条和视觉权重全站统一。

#### 5. `src/components/header.tsx`
- 彻底重写外层容器为**顶部居中悬浮胶囊**：
  - 外层：`<header className="sticky top-3 sm:top-5 z-40 px-4 pointer-events-none">`
  - 内层悬浮条：`<div className="pointer-events-auto mx-auto max-w-[920px] h-[54px] px-3 sm:px-4 rounded-full floating-nav-glass flex items-center gap-2 sm:gap-3">`
- 桌面端从左到右：
  1. **品牌 Logo**：`<Link href="/">` 内置 `18px` 实心圆角播放三角 + `LibreTV`（`font-bold tracking-tight text-[15px] text-content`）。
  2. **主导航项**：
     - `发现`（`href="/"`，在 `/` 且无抽屉遮挡时激活态为 `bg-accent text-on-accent rounded-full px-3.5 py-1.5 text-sm font-medium`）
     - `直播`（`href="/live"`）
     - `历史`（`<button>`，点击打开 `HistoryPanel` 抽屉；激活态高亮）
  3. **分隔竖线**：`<span className="hidden md:block h-4 w-px bg-line mx-0.5" aria-hidden />`
  4. **内嵌搜索胶囊**（全站常驻，不再仅限 `showSearch` 时显示，但保留 `showSearch` prop 兼容现有调用方）：
     - 独立 `<form className="hidden md:block flex-1 max-w-[260px]">`
     - 圆角凹槽 `rounded-full bg-chip/80 hover:bg-chip focus-within:bg-surface focus-within:ring-1 focus-within:ring-content/15 px-3 h-9 flex items-center gap-2`
     - 左侧放大镜图标 + `<input placeholder="搜索影片、剧集..." />` + 有输入时显示清空按钮 + 无输入时右侧显示静默 `<kbd>` 键帽（macOS 显示 `⌘K`，其余显示 `Ctrl K`）
     - 监听全局 `keydown`（`(e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'`）聚焦输入框并 `preventDefault()`
     - 在首页带 `?s=` 时自动同步搜索词到导航栏输入框（注意用 `useSearchParams` 时需保持在 `<Suspense>` 内，或由页面传入 `initialQuery` 避免静态导出/预渲染告警）
  5. **右侧图标群**：`ThemeToggle`、下载管理图标（`requestShowDownloadManager`，小巧圆形按钮）、设置齿轮（打开 `SourceManagerDrawer`）。
- 移动端（`< md`）：
  - 悬浮胶囊内保留：`Logo + 紧凑搜索框（或搜索展开按钮） + 设置 + 汉堡菜单`。
  - 展开菜单改为**悬浮在导航栏下方 8px 处的圆角磨砂卡片**（`mt-2 mx-auto max-w-md rounded-2xl floating-nav-glass p-3`），不再是贴边横条。

#### 6. `src/components/search-history.tsx`
- 适配悬浮胶囊搜索框：下拉浮层改为与输入框间距 `mt-2` 的**独立悬浮圆角面板**（`rounded-2xl border border-line bg-surface-raised/95 backdrop-blur-xl shadow-[0_16px_40px_rgba(17,19,21,0.12)]`），去掉旧版「上直角下圆角强拼边框」的硬拼接样式，保留完整的键盘上下选择、删除单条与清空撤销交互。

---

### Phase 3：首页三大核心模块（Hero / 继续观看 / 5 列海报墙）

#### 7. `src/components/hero-showcase.tsx`（新建）
- Props 设计：
  ```ts
  interface HeroShowcaseProps {
    items: DoubanItem[];          // 来自当前激活推荐源的前 4 条有效条目
    sourceLabel: string;          // 如 '影视榜单' / '豆瓣' / 'Bangumi'
    activeSourceCount: number;    // 当前已启用点播源数量，用于次按钮「切换片源 (N)」
    onPlay: (title: string) => void;
    onSwitchSource: (title: string) => void;
  }
  ```
- 布局与视觉细节：
  - 容器：`relative grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center pt-6 pb-8 sm:pt-8 sm:pb-10`
  - **左侧文字区（`lg:col-span-5`）**：纯白底、无框、无云朵杂斑
    - 片名：`font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-content leading-[1.15]`
    - 简介/副标题：若当前数据源含简介则展示 2 行，否则显示克制的语境说明（如 `当前「${sourceLabel}」高分热门影片，点击一键多源聚合搜索观看`），`text-sm text-muted leading-relaxed line-clamp-2 mt-3`
    - 元数据行（空格分隔，**不用 `·` 中点**）：`flex items-center gap-3.5 text-xs sm:text-sm text-muted mt-4`，若有评分则展示 `<span>豆瓣 <strong className="text-rating font-semibold tabular-nums">{item.rating}</strong></span>`（Bangumi 时显示 `评分`）
    - 操作按钮区（`mt-6 flex items-center gap-3`）：
      - 主按钮：`rounded-full bg-accent text-on-accent hover:bg-accent-hover px-6 h-11 text-sm font-medium inline-flex items-center gap-2 shadow-[0_8px_20px_rgba(17,19,21,0.14)] transition-all` → `▶ 立即播放`
      - 次按钮：`rounded-full bg-surface/85 backdrop-blur border border-line hover:bg-hover text-content px-5 h-11 text-sm font-medium transition-colors` → `切换片源{activeSourceCount > 0 ? ` (${activeSourceCount})` : ''}`
  - **右侧剧照舞台（`lg:col-span-7`）**：
    - 外层 `relative`：
      - **纯光学漫反射背光层**（`aria-hidden`）：位于剧照正后方 `-inset-4 sm:-inset-6 -z-10 pointer-events-none`，渲染同张 `SmartImage` 并叠加 `scale-105 blur-[64px] saturate-125 opacity-35 dark:opacity-25 transition-opacity duration-700`，再覆一层径向白遮罩确保边缘柔和衰减为 0、绝不污染左侧文字区！
      - **剧照主容器**：`relative aspect-[16/9] rounded-[20px] overflow-hidden bg-chip shadow-[0_18px_48px_rgba(17,19,21,0.12)] ring-1 ring-inset ring-white/40 dark:ring-white/10`
        - 注：豆瓣/榜单封面多为竖图（2:3），在 16:9 容器中使用 `object-cover object-[50%_22%]`（偏上取景防止切掉人物头部），同时点击整张剧照也可触发搜索。
    - **底部轮播指示器**：剧照正下方居中 `mt-4 flex items-center justify-center gap-2`，4 颗极简圆点（激活态 `w-2.5 h-2.5 bg-content`，未激活 `w-2 h-2 bg-content/20 hover:bg-content/40`）；支持点击切换、左右键切换，并在非 `prefers-reduced-motion` 且未悬停时每 8 秒柔和切换。
- 骨架屏状态（`HeroSkeleton`）：推荐数据加载中展示与真实比例一致的左右骨架，避免布局跳动（CLS = 0）。

#### 8. `src/components/continue-watching.tsx`（新建）
- 数据层：使用 `dexie-react-hooks` 的 `useLiveQuery(() => db.history.orderBy('timestamp').reverse().limit(3).toArray(), [])` 实时读取最近 3 条观看记录。
- 无数据时直接返回 `null`（首屏清爽不留空壳）。
- 每张续播卡片（3 列 `grid-cols-1 sm:grid-cols-3 gap-5 sm:gap-6`）：
  - 外层 `<Link href={buildWatchUrl(...)}>`，点击同步刷新 `timestamp`
  - 顶部 `aspect-[16/9] rounded-[14px] overflow-hidden relative bg-chip shadow-[0_4px_16px_rgba(17,19,21,0.06)] group`
    - 封面图：`SmartImage`（`object-cover object-[50%_25%] transition-transform duration-300 group-hover:scale-[1.03]`）
    - 居中磨砂圆形播放标：`w-10 h-10 rounded-full bg-white/80 dark:bg-black/60 backdrop-blur-md text-[#111315] dark:text-white flex items-center justify-center shadow-sm`（首卡轻显 `opacity-90`，其余悬停显现）
    - **底边内嵌细进度条**：`absolute bottom-2.5 inset-x-3 h-1 rounded-full bg-white/45 backdrop-blur-sm overflow-hidden`，内层进度 `bg-[#111315]/90 dark:bg-white/90 rounded-full`（有进度时按真实百分比展示，无时长时给轻态满格/隐藏）
  - 图下方单行信息（`mt-2.5 flex items-baseline justify-between gap-3`）：
    - 左：`text-sm font-semibold text-content truncate`（片名）
    - 右：`text-xs text-muted tabular-nums shrink-0`（如多集显示 `第 ${episodeIndex + 1} 集` + 剩余分钟，单集显示 `formatTime(playbackPosition)`）

#### 9. `src/components/douban-section.tsx`
- 改造为统一的**首页发现内容协调器**，避免 Hero 与榜单重复请求同一份数据：
  - 将 `影视榜单` / `豆瓣` / `Bangumi` 三个数据源切换 Tab 直接放到推荐区标题栏左侧：
    - 点击直接调用 `useAppStore.getState().updateSettings({ recommendSource: next })`
    - 激活态：`text-base font-semibold text-content relative after:content-[''] after:absolute after:left-0 after:right-0 after:-bottom-1.5 after:h-[2px] after:bg-content after:rounded-full`
    - 未激活态：`text-base font-medium text-muted hover:text-content transition-colors`
  - 右侧放置当前源对应的分类/子榜单筛选（单行或多行可换行的轻量过滤组）：
    - 激活态：`rounded-full bg-accent text-on-accent px-3.5 py-1 text-xs font-medium`
    - 未激活态：`rounded-full px-3 py-1 text-xs text-muted hover:text-content hover:bg-hover transition-colors`
    - 豆瓣模式保留 `电影 / 剧集` 与标签筛选（及自定义栏目兼容），紧凑收拢在标题栏右侧或次行。
  - 通过回调或子结构把当前加载出的前 4 条 `items` 同步提供给 `HeroShowcase`（共享同一 React Query 数据，**零重复请求**）。
  - 网格列数从拥挤的 `lg:grid-cols-8` 升级为画廊级呼吸感 **`grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-7`**；骨架屏 `GridSkeleton` 同步匹配 5 列与 `rounded-[12px]`。

#### 10. `src/components/video-card.tsx`
- **`DoubanCard` 重做（严格对齐 v5）**：
  - 去掉外层 `.card` 灰框容器，改用无框画廊卡片结构（`group cursor-pointer focus-visible:outline-none`）
  - 海报容器：`aspect-[2/3] rounded-[12px] overflow-hidden bg-chip shadow-[0_6px_20px_rgba(17,19,21,0.07)] transition-all duration-300 group-hover:-translate-y-0.5 group-hover:shadow-[0_12px_28px_rgba(17,19,21,0.12)]`
  - **彻底移除海报右上角的黑色 `★ 评分` 贴纸**
  - 海报下方单行基线排布（`mt-2.5 flex items-baseline justify-between gap-2 px-0.5`）：
    - 左侧片名：`text-sm font-medium text-content truncate`
    - 右侧评分：`item.rating && <span className="text-sm font-medium text-rating tabular-nums shrink-0">{item.rating}</span>`
- **`AggregatedCard` & `VideoCard`（搜索结果卡）微调**：
  - 保持所有跨源展开、画质探测排序逻辑不变，视觉升级为 `rounded-2xl`、更轻盈的边框与中性标签配色（去掉突兀的霓虹蓝/紫/粉高饱和徽章，改用柔和中性芯片与克制状态色）。

#### 11. `src/app/page.tsx`
- 首页容器宽度设为 `max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8`（留出足够的白底画廊页边距）。
- 非搜索态（`!urlQuery`）：
  - 移除旧版居中的 `<h1>LibreTV</h1>` 渐变大字与旧版首页大搜索框（搜索功能已无缝整合进悬浮液态玻璃导航栏；在 `< md` 窄屏可保留一个紧凑胶囊搜索条方便手机单手搜索）。
  - 依次呈现：**HeroShowcase** → **ContinueWatching**（有历史时展示）→ **RecommendSection**（5 列海报墙）。
- 搜索态（`urlQuery` 非空）：
  - 隐藏 Hero 与继续观看，直接展示清晰的搜索结果标题、源状态提示与聚合结果卡片网格；提供一个轻量的「返回发现」按钮清空 `?s=`。

---

### Phase 4：其余页面与浮层视觉统一

#### 12. `src/app/watch/page.tsx`
- 播放页顶栏保持功能完整（返回、回首页、片名/当前源/集数、下载本集、切换资源），视觉对齐 v5 的浅色磨砂玻璃顶栏 + 胶囊按钮，暗色模式同步柔和。

#### 13. `src/app/live/page.tsx` & `src/app/about/page.tsx`
- 自动复用新的悬浮 `Header`；检查顶部内边距，确保内容不被悬浮导航栏遮挡且留白比例协调。
- `about/page.tsx` 补充 `⌘K / Ctrl+K 快速搜索` 快捷键说明。

#### 14. `src/components/auth.tsx` & `src/components/site-footer.tsx`
- `LoginModal`：遮罩改为 `bg-black/35 backdrop-blur-sm`，卡片为 `rounded-2xl border border-line bg-surface p-7 shadow-[0_24px_60px_rgba(17,19,21,0.14)]`，按钮为全胶囊深墨黑主按钮。
- `SiteFooter`：极简留白页脚（`py-8 border-t border-line/60`），保持原有版本检测浮层功能。

---

## 三、边界情况与兼容性要求

1. **无点播源 / 未勾选源**：点击 Hero 的「立即播放」或「切换片源」时，复用现有 `runSearch` 逻辑——未配置源时弹出原有 toast 引导去设置添加点播源，不报错不静默。
2. **无推荐数据 / 关闭推荐（`doubanEnabled === false`）**：隐藏 Hero 与推荐区，若存在观看历史则仍展示「继续观看」，否则给出简洁的空态搜索引导。
3. **无障碍与减少动画**：全部交互元素保留 `focus-visible` 焦点环、`aria-label` 与键盘导航；Hero 自动轮播遵循 `prefers-reduced-motion: reduce`。
4. **不破坏既有单元测试**：严禁更改 `src/lib/*` 下的数据契约与导出签名。

---

## 四、验收标准（Hydrogen 完工前必须逐项验证）

1. `npm run typecheck` 通过（0 错误）
2. `npm run lint` 通过（0 错误）
3. `npm test` 全部 Vitest 单测通过
4. `npm run build` 生产构建成功
5. 浏览器实测 `http://localhost:8080`（桌面端 1440px + 移动端 375px + 亮/暗主题切换）：
   - 首次打开默认为纯净珍珠白浅色主题，无暗色闪烁
   - 顶部居中悬浮液态玻璃导航栏在页面滚动时稳定悬浮，`⌘K` 可直接聚焦搜索
   - Hero 左侧文字区纯净无杂斑，仅右侧 16:9 剧照周围呈现柔和光学漫反射背光
   - 有观看记录时正确呈现 3 列「继续观看」+ 深墨黑内嵌细进度条；无记录时优雅隐藏
   - 推荐区可直接切换 `影视榜单 / 豆瓣 / Bangumi`，5 列 2:3 海报无星标贴纸、图下左片名右琥珀金评分对齐
