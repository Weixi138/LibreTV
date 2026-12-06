# AGENTS.md — LibreTV 项目开发与协作规范

> 本文档为 LibreTV 仓库的统一 AI 代理与工程协作总则（Single Source of Truth）。
> 修改任何页面、组件、API 或配置前，请先遵循本文档及根目录 [`DESIGN.md`](./DESIGN.md)。

---

## 1. 项目概览与技术栈

LibreTV 是基于 **Next.js 15（App Router）** 的免费在线视频聚合搜索、多源点播、短剧、IPTV 直播与私人影院平台。

- **框架与语言**：Next.js 15 (`^15.1.0`)、React 19、TypeScript 5.7（`strict: true`，路径别名 `@/* -> ./src/*`）
- **样式系统**：Tailwind CSS 3.4 + CSS 语义变量（`src/app/globals.css` + `tailwind.config.ts`），亮/暗双主题（`darkMode: 'class'`，默认浅色）
- **状态与本地存储**：
  - `zustand`（`src/lib/store.ts`）：轻量客户端设置与持久化状态
  - `dexie` + `dexie-react-hooks`（`src/lib/db.ts`）：IndexedDB 持久化（历史、进度、片库、片单、书签、直播测活缓存，支持多账号 `profileId` 隔离）
  - `@tanstack/react-query` / `@tanstack/react-virtual`：数据查询与虚拟列表
- **播放引擎**：`artplayer` + `hls.js` + `mpegts.js` + `mux.js`
- **服务端与网络**：Next.js Route Handlers、`undici`（支持 `HTTPS_PROXY`/`NO_PROXY` 与 SSRF 防护）、加密 JSON 原子持久化（`src/lib/server-store.ts` -> `data/libretv-store.json`）
- **测试与检查**：`vitest`（`environment: 'node'`，匹配 `src/**/*.test.ts`）、ESLint 9（`eslint-config-next`）、`tsc --noEmit`

---

## 2. 常用命令

```bash
npm install
npm run dev          # 启动开发服务器（http://localhost:8080，需配置 PASSWORD）
npm run typecheck    # TypeScript 全量类型检查（tsc --noEmit）
npm run lint         # ESLint 检查（eslint src）
npm test             # 运行全部 Vitest 单元测试（vitest run）
npx vitest run src/lib/ssrf.test.ts   # 运行单个测试文件
npm run build        # 生产构建（Docker 构建时使用 DOCKER_BUILD=1 启用 standalone 输出）
npm start            # 启动生产服务（端口 8080）
```

> **Windows / PowerShell 注意**：本项目常在 Windows 环境下开发。在 PowerShell 中设置临时环境变量请使用 `$env:PASSWORD="dev-password"; npm run dev`，勿混用 bash 语法。

---

## 3. 目录与架构地图

```text
src/
├── app/
│   ├── page.tsx                 # 首页（非对称 Hero、继续观看、推荐画廊、聚合搜索态）
│   ├── discover/page.tsx        # 多维分类发现页
│   ├── shorts/page.tsx          # 9:16 竖屏短剧专场
│   ├── library/page.tsx         # 我的片库（在看/想看/已看/片单/影记/统计）
│   ├── live/page.tsx            # IPTV 直播与多画面同屏、EPG 节目单
│   ├── watch/page.tsx           # 播放页（跨站弹幕、多语言字幕、智能跳过、AI 伴看、换源、一起看）
│   ├── admin/page.tsx           # 独立管理员后台（影视源、AI 中转站池、弹幕/净化、用户、运维）
│   ├── login/page.tsx           # 独立登录页（兼容单密码与多账号模式）
│   ├── share/[token]/page.tsx   # 片单公开/加密分享页
│   ├── about/page.tsx           # 关于页
│   ├── globals.css              # v5 语义颜色 CSS 变量与 .floating-nav-glass 等基础组件类
│   ├── layout.tsx               # 根布局（含防首屏闪烁主题同步脚本）
│   └── api/                     # 服务端 Route Handlers
│       ├── admin/*              # 后台接口（必须 guardAdminRequest）
│       ├── ai/*                 # AI 中转站代理（chat/models/test，Key 仅存服务端）
│       ├── auth/*               # 登录、会话与设备管理
│       ├── live/*               # M3U/EPG/探活/长连接流代理（stream）
│       ├── party/*              # 一起看同步放映室（SSE + 状态 + 聊天）
│       ├── proxy/*              # 通用受控代理（SSRF 校验 + 图片防盗链）
│       ├── sync/*               # 服务端进度/片库漫游与 WebDAV 备份
│       └── search|detail|danmaku|douban|bangumi|hot-list|quality|source-list|...
├── components/                  # 前端交互组件
│   ├── header.tsx               # 全端悬浮液态玻璃导航栏
│   ├── super-island.tsx         # 应用内超级岛胶囊（配合 live-activity-bridge.ts）
│   ├── icon.tsx                 # 全站统一线性 SVG 图标集（唯一图标出口）
│   ├── player-shell.tsx         # 播放器核心外壳
│   ├── command-palette.tsx      # ⌘K / Ctrl+K 全局命令板（本地+在线+AI 选片）
│   └── ...
└── lib/                         # 核心业务逻辑、解析器、持久化与单测（*.test.ts 就近放置）
    ├── server-store.ts          # 服务端加密 JSON 持久化 + .env 向下兼容回落
    ├── auth.ts / api-guard.ts   # HMAC 会话 Cookie、单密码/多账号鉴权守卫
    ├── ssrf.ts                  # SSRF 防护（字面量/IPv6 映射/DNS 解析/代理处理）
    ├── db.ts / store.ts         # Dexie IndexedDB 与 Zustand 状态层
    ├── live-activity-bridge.ts  # 小米澎湃 OS 4 超级岛双层桥接（Media Session + 原生预留）
    ├── cms-parser.ts / m3u8.ts / quality-probe.ts / codec-parse.ts
    ├── danmaku.ts / subtitle.ts / skip-marks.ts / episode-align.ts / title-normalize.ts
    └── ai-relay.ts / alist-source.ts / tvbox-parser.ts / source-list.ts
docs/
├── design/
│   ├── libretv-ui-v5.png        # v5 视觉定版参考图
│   └── ...
└── function/
    ├── README.md                # 全功能规格矩阵与 11 张设计稿索引
    ├── ROADMAP.md               # Milestone 1 -> 6 分期路线图
    ├── v3.1-upgrade-plan-and-prompt.md  # v3.1 综合修复与升级施工蓝图
    └── 01..11-*.png             # 全功能高保真视觉设计稿
```

---

## 4. 视觉与交互铁律（严格遵循 `DESIGN.md` v5）

所有前端页面、组件与弹窗改动必须严格遵守 [`DESIGN.md`](./DESIGN.md)（参考图 `docs/design/libretv-ui-v5.png` 与 `docs/function/` 设计稿）：

1. **主题与色彩系统**：
   - 默认主题为**浅色纯净珍珠白画廊**（`#F8F9FB -> #FFFFFF`），配套**哑光放映厅深灰**暗色主题（`.dark`，`#141518`）。
   - **禁止**旧版赛博霓虹蓝/渐变大字（`.brand-gradient`）、暖米黄/陶土色、霓虹发光按钮。
   - 颜色一律使用 Tailwind 语义 token（`bg-page`、`bg-surface`、`bg-card`、`bg-chip`、`bg-hover`、`border-line`、`text-content`、`text-muted`、`text-faint`、`bg-accent`、`text-on-accent`、`text-rating`、`danger`/`success`/`warning`/`info`），**避免硬编码色值**破坏亮暗切换与对比度。
   - 评分数字唯一点睛色为**琥珀金**（`text-rating`，亮色 `#D97706` / 暗色 `#EAB308`）。
2. **全端悬浮液态玻璃导航（铁律）**：
   - PC 与平板：顶部居中悬浮液态磨砂玻璃胶囊（`.floating-nav-glass rounded-full`），四周留白。
   - 手机端：顶部紧凑悬浮胶囊 + 底部悬浮主导航 Dock（适配 `env(safe-area-inset-bottom)` 与安全滚动底距），**严禁退化为贴边通栏横条**。
3. **小米澎湃 OS 4「超级岛」双层适配**：
   - Web/PWA 层通过 `src/lib/live-activity-bridge.ts` 完整对接 Media Session API，并由 `src/components/super-island.tsx` 驱动应用内顶部弹性超级岛胶囊。
   - 保持 `NativeLiveActivityBridge`（`window.LibreTVNative.liveActivity` / 小米焦点通知 `miui.focus.param`）扩展契约兼容，不引入强绑定原生依赖。
4. **核心模块排版规范**：
   - **Hero 焦点区**：左文（仅此处主片名使用 `font-display` 现代宋体 + 空格分隔元数据 + 琥珀金评分 + 深墨黑主按钮与磨砂白描边次按钮）右画（`aspect-[16/9] rounded-[20px]` 剧照 + **仅在剧照背后溢出的纯光学漫反射背光**，左侧文字区必须保持纯净白底无云朵/图片杂斑）。
   - **继续观看**：`aspect-[16/9] rounded-[14px]` 无框剧照 + 底边内嵌细轨与深墨黑进度条（`bg-[#111315]/90`），信息放图下。
   - **推荐海报墙**：`aspect-[2/3] rounded-[12px]` 竖版海报，**严禁在海报画面上叠加黄色星标贴纸或进度条**；图下单行左片名、右琥珀金评分。
   - **管理后台 `/admin`**：复用同一套 v5 珍珠白画廊语言（悬浮圆角侧栏 + 纯白 `rounded-2xl` 细边卡片），禁止传统深灰密集表格后台。
5. **渐进式披露与细节铁律**：
   - 能力做重，界面做轻：低频进阶能力统一收纳入 `⌘K` 命令板、播放页侧栏/更多菜单与 `/admin`，不得在首页或播放画布平铺堆砌控件。
   - **全项目严禁使用任何 Emoji 表情字符**（包括 UI 文案、错误提示与代码注释），所有图形符号统一使用 `src/components/icon.tsx` 的线性 SVG 图标。
   - 评分、集数、时长、延迟与统计数字一律使用 `tabular-nums`。
   - 禁止用中点（`·`）机械拼接所有元信息，禁止无意义的全大写英文 eyebrow 标签。
   - 严格锁死媒体容器 `aspect-ratio` 防布局抖动；所有过渡与微动效必须尊重 `prefers-reduced-motion`。

---

## 5. 安全与服务端不变量

1. **鉴权守卫**：
   - 普通受保护 API 使用 `guardRequest(req)` 或 `guardUserRequest(req)`；
   - 所有 `/api/admin/*` 接口**必须**使用 `guardAdminRequest(req)` 校验 `admin` 角色，绝不可仅做登录校验。
2. **密钥与敏感信息隔离**：
   - AI 中转站 API Key、私有 NAS/Alist 密钥、弹幕源 AppSecret、用户密码哈希等**仅在服务端加密存储在 `data/libretv-store.json`**；
   - 任何返回给客户端的 API（含 `/api/status`、`/api/admin/*`）必须经过脱敏（仅返回掩码字段），**严禁把明文密钥或加密密文下发至前端**。
   - 严禁提交 `.env` 或 `data/` 目录到 Git。
3. **SSRF 与代理防线**：
   - 任何服务端代发外部 URL 的接口（代理、采集站搜索/详情、订阅拉取、M3U/EPG、弹幕源、AI 中转站测活等）必须经过 `src/lib/ssrf.ts` 的 URL 与 DNS 解析校验，拒绝内网/回环/链路本地/保留地址（含 IPv4-mapped IPv6）。
   - 仅在直播流且显式配置 `LIVE_ALLOW_PRIVATE=1` 时放行内网直播源，不可扩大豁免范围。
4. **向下兼容 `.env`**：
   - `server-store.ts` 与鉴权模块必须保持 100% 向下兼容：未初始化后台配置时，平滑回落到 `.env`（`PASSWORD`、`PROXY_SECRET`、`DEFAULT_SOURCES`、`DEFAULT_LIVE_SOURCES`、`DEFAULT_SUBSCRIPTIONS`、`DEFAULT_RECOMMEND_SOURCE`、`HTTPS_PROXY`、`NO_PROXY` 等）。
5. **图片加载**：
   - `next.config.ts` 固定关闭图片优化（`images: { unoptimized: true }`），封面/剧照统一使用 `SmartImage` / 原生 `<img>` 配合受控图片代理与多级降级，避免使用依赖构建期域名白名单的 `next/image` 优化。

---

## 6. 工程与代码约定

- **类型安全**：保持 `tsconfig.json` `strict: true` 零错误；ESLint 对 `@typescript-eslint/no-explicit-any` 为警告，除 ArtPlayer / hls.js 等缺失类型的第三方桥接点外，不要随意引入 `any`。
- **客户端数据与隔离**：
  - IndexedDB 历史仅存定位信息（`sourceKey + vodId + episodeIndex`），严禁将全集播放 URL 列表写入历史或 `localStorage`。
  - 多账号场景下的本地表记录必须按 `profileId` 隔离。
- **播放器与换源**：
  - 切集、换源优先复用播放器实例、保留当前播放秒数，并通过 `normalizeMediaTitle` 与 `episode-align` 防止同名变体漏匹配或先导片/预告导致的错集。
- **测试规范**：
  - 纯逻辑、解析器、SSRF、安全校验、Store/Sync 变更必须补充或更新就近单测（`src/**/*.test.ts`）。
  - 修改 `src/app/api/**` 时，尽量为关键路径编写 `route.test.ts` 覆盖边界条件与鉴权/错误处理。

---

## 7. 关键文档索引

- 视觉设计规范（长期铁律）：[`DESIGN.md`](./DESIGN.md)
- 全功能规格矩阵与设计稿索引：[`docs/function/README.md`](./docs/function/README.md)
- 分阶段施工路线图（M1–M6）：[`docs/function/ROADMAP.md`](./docs/function/ROADMAP.md)
- v3.1 综合修复与升级蓝图：[`docs/function/v3.1-upgrade-plan-and-prompt.md`](./docs/function/v3.1-upgrade-plan-and-prompt.md)

---

## 8. 交付与验收清单

完成任何代码修改后，交付前请按需执行并确认通过：

1. `npm run typecheck` — 无 TypeScript 类型错误
2. `npm test` — 全部 Vitest 单元测试通过（新增核心逻辑需附带单测）
3. `npm run lint` — 无 ESLint 报错
4. `npm run build` — 涉及页面、路由、Next 配置或较大改动时验证生产构建通过
5. UI 变更自查：亮/暗双主题对比度正常、悬浮导航无贴边退化、无 Emoji 残留、无密钥泄露
