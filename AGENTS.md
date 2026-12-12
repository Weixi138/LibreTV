# AGENTS.md — LibreTV 项目开发与协作规范

> 本文档为 LibreTV 仓库的统一 AI 代理与工程协作总则（Single Source of Truth）。
> 修改任何页面、组件、API 或配置前，请先遵循本文档及根目录 [`DESIGN.md`](./DESIGN.md)。

---

## 1. 项目概览与技术栈

LibreTV v4.0 是基于 **前后端分离 Monorepo（`apps/web` + `apps/api` + `packages/shared`）** 的免费在线视频聚合搜索、多源点播、短剧、IPTV 直播与私人影院平台。

- **前端（`apps/web`）**：Next.js 15 (`^15.1.0`)、React 19、TypeScript 5.7（`strict: true`）、Tailwind CSS 3.4、`framer-motion` 弹簧动效引擎、自定义字体 `YeZiGongChangGuaiJiaoHei`（`next/font/local`）、亮/暗双主题（默认浅色珍珠白画廊）。纯前端无 `src/app/api` 路由。
- **独立后端（`apps/api`）**：Node.js 20 + Hono + `@hono/node-server`（端口 `8081`）、`undici`（SSRF 防护 + 代理）、AES-256-GCM 加密原子持久化（`data/libretv-store.json`）、后台统一源真相源与定时巡检器、服务端锁定 AI 系统提示词、跨站弹幕与 `danmu.zxz.ee` 双向读写。
- **共享包（`packages/shared`）**：前后端共享 DTO、内容/播放源六分类归一化、弹幕与字幕解析、标题归一化与剧集对齐等纯算法库。
- **状态与本地存储**：`zustand`（仅存个人观影与播放器/弹幕偏好）、`dexie`（IndexedDB 个人片库/历史/书签）、`@tanstack/react-query`。
- **播放引擎**：`artplayer` + `hls.js` + `mpegts.js` + `mux.js`
- **生产部署（`deploy/` + `docker-compose.yml`）**：四容器编排（`nginx` + `web` + `api` + `danmu-api` 全网弹幕聚合侧车），支持一键脚本 `deploy/upload-deploy.ps1`。
- **测试与检查**：`vitest`（分工作区运行）、ESLint 9、`tsc --noEmit`

---

## 2. 常用命令

```bash
npm install
npm run dev          # 并行启动后端（:8081）与前端（:3000）
npm run typecheck    # 全工作区 TypeScript 类型检查（shared / api / web）
npm run lint         # 全仓 ESLint 检查
npm test             # 全工作区 Vitest 单元测试（含全站零 Emoji 守卫）
npm run build        # 依次构建 shared、api（dist/index.mjs）、web（Next.js）
npm start            # 启动编译后的独立后端服务
```

> **Windows / PowerShell 注意**：本项目常在 Windows 环境下开发。在 PowerShell 中设置临时环境变量请使用 `$env:PASSWORD="dev-password"; npm run dev`，勿混用 bash 语法。

---

## 3. 目录与架构地图

```text
packages/shared/src/             # 共享类型与无副作用纯算法（media-category, danmaku, title-normalize...）
apps/
├── api/                         # 独立 Hono 后端服务（默认端口 8081）
│   └── src/
│       ├── index.ts             # 服务入口、CORS、/api/health、定时巡检挂载
│       ├── routes/              # 全量 /api/* 路由（admin/* 强制 guardAdminRequest）
│       └── lib/                 # server-store, ai-prompts（服务端锁定）, source-classifier, source-monitor, danmaku-zxz, ssrf...
└── web/                         # 纯前端 Next.js 15 应用（默认端口 3000，零 /api 路由）
    ├── next.config.ts           # 开发态 /api/* rewrites + 生产 standalone 输出
    └── src/
        ├── app/                 # 页面、globals.css、layout.tsx、fonts/YeZiGongChangGuaiJiaoHei-2.ttf
        ├── components/          # 悬浮导航、motion/ 动效原语、公告系统 2.0、自定义播放器 2.0、弹幕发射器、管理后台
        └── lib/                 # client-api.ts、db.ts、store.ts、live-activity-bridge.ts
deploy/
├── Dockerfile.api               # 独立后端非 root Alpine 镜像
├── Dockerfile.web               # 独立前端 Next.js standalone 镜像
├── nginx.conf                   # 同域反代（静态强缓存 + SSE/HLS/AI 流零缓冲）
├── upload-deploy.ps1            # Windows PowerShell 安全一键打包上传脚本
└── remote-up.sh                 # 远端解压、保留 .env/data 并执行 docker compose up -d --build
tests/                           # 全仓库级守卫测试（no-emoji.test.ts 等）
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
