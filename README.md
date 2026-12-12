# LibreTV

免费在线视频聚合搜索、多源点播、短剧与 IPTV 直播的私人影院平台。输入片名即可在多个采集站并行检索、同卡合并、测速选源；配套跨源弹幕、多语言字幕、智能跳过、追更日历、个人片库与多人一起看。前后端分离 Monorepo，一条 `docker compose` 即可自托管并多人共享。

> 导航：[架构总览](#架构总览) | [核心特性](#核心特性) | [页面与接口](#页面与接口) | [快速开始](#快速开始) | [生产部署](#生产部署) | [环境变量](#环境变量) | [使用说明](#使用说明) | [开发与测试](#开发与测试) | [文档索引](#文档索引)

## 架构总览

LibreTV v4.0 起由单体应用重构为**前后端分离 Monorepo**：

```text
LibreTV/
├─ apps/
│  ├─ web/                 纯前端：Next.js 15 + React 19 + TypeScript 5.7（strict）
│  │                       Tailwind CSS 3.4 + framer-motion 弹簧动效，零 API 路由、零密钥
│  └─ api/                 独立后端：Node.js 20 + Hono + undici（esbuild 打包为单文件 dist/index.mjs）
├─ packages/shared/        前后端共享：DTO、内容分类归一化、标题归一化、剧集对齐、
│                          弹幕与字幕解析、TVBOX / 订阅解析等纯算法库
├─ deploy/                 Dockerfile.web / Dockerfile.api / nginx.conf / 一键部署脚本
├─ docs/                   视觉规范、功能设计稿、部署指南与采集源实测交付物
├─ tests/                  全仓库守卫测试（零 Emoji 守卫、订阅交付物校验等）
└─ docker-compose.yml      四容器编排（nginx + web + api + danmu-api 全网弹幕聚合侧车）
```

生产环境由三个容器协同（详见 [`docs/DEPLOY.md`](./docs/DEPLOY.md)）：

| 容器 | 职责 | 端口 |
| --- | --- | --- |
| `libretv-nginx` | 统一入口，同域反代：`/api/*` 到后端，其余到前端；SSE/NDJSON/直播流零缓冲，图片代理带边缘缓存 | 对外 `${HOST_PORT:-8080}` |
| `libretv-web` | Next.js 15 Standalone 纯前端 | 容器内 3000 |
| `libretv-api` | Hono 后端：聚合搜索、代理、鉴权、AI 中转、弹幕、直播转发、加密持久化 | 容器内 8081 |

服务端唯一配置真相源是 `data/libretv-store.json`（AES-256-GCM 加密、原子写入），管理员后台 `/admin` 的全部修改都落在它；尚未初始化后台配置时，平滑回落到 `.env` 环境变量。

技术栈速览：

| 层 | 技术 |
| --- | --- |
| 前端 | Next.js 15（App Router）、React 19、TypeScript 5.7 strict、Tailwind CSS 3.4 语义 token、framer-motion、`zustand` + `dexie`（IndexedDB）+ `@tanstack/react-query`、自定义字体 `YeZiGongChangGuaiJiaoHei` |
| 播放内核 | ArtPlayer 5 + hls.js + mpegts.js + mux.js，支持 HLS / HTTP-FLV / MP4 |
| 后端 | Node.js 20 + Hono + `@hono/node-server` + `undici`（SSRF 校验 / 出网代理 / Keep-Alive 连接池） |
| 视觉 | [`DESIGN.md`](./DESIGN.md) v5：默认浅色珍珠白画廊 + 哑光放映厅暗色，全端悬浮液态玻璃导航 |

## 核心特性

### 发现与检索

- **多源聚合搜索**：服务端并行抓取多个采集站，NDJSON 流式逐源返回；同名影片按标题归一化合并为一张卡片，展开即可比较来源与画质；单源失败不影响整体结果。
- **搜索 2.0**：真实分辨率与编码标注（4K / 1080P / 720P、HEVC / H.264）、画质 / 速度 / 更新三种排序、智能并行选源秒播、繁简与错字容错、私有 NAS / Alist 源优先。
- **首页推荐**：豆瓣分类浏览、Bangumi 新番放送表、影视热榜（豆瓣周榜 + 百度热播，经 60s API）三选一，服务端直连 + 缓存 + 多级降级，免 key 免配置。
- **分类发现 `/discover`**：频道、地区、题材、排序组合筛选，URL 参数持久化，结合本地历史与 AI 口味关键词重排，支持「不感兴趣」负反馈。
- **本周更新 `/weekly`**：周一到周日追更日历，聚合 Bangumi 放送表与采集站近 7 天更新，全部按北京时间（UTC+8）对齐。
- **动漫专场 `/anime`**：Bangumi 当季放送日历与豆瓣全库动漫双模式，覆盖日漫 / 国漫 / 剧场版 / 连载 / 高分完结。
- **短剧专场 `/shorts`**：9:16 竖屏沉浸舞台，题材筛选、选集、自动连播、上下滑切集，支持弹幕与进度保存。
- **全局命令板**：`⌘K` / `Ctrl+K` 唤起，本地历史 / 片库 / 直播秒搜 + 在线多源直搜 + AI 自然语言选片 + 快捷命令。

### 播放体验

- **播放内核**：ArtPlayer + hls.js + mpegts.js；播放器实例跨切集 / 换源复用并保留播放秒数，分片预加载，弱网自动降级与热换源。
- **跨源弹幕**：服务端聚合可配置弹幕源（`danmu.zxz.ee` 公共库、dandan-compat 兼容接口、直连模板、B 站 XML），按片名 + 集数匹配去重，支持手动纠偏、发送、透明度 / 字号 / 速度 / 显示区域 / 屏蔽词调节与进度条高能曲线。
- **多语言字幕**：外挂 `.srt` / `.vtt` / `.ass` 拖放加载，自动识别编码防乱码，中英 / 中日双语切换、±0.5 秒时间轴微调、样式定制与 AI 实时双语翻译。
- **智能跳过**：片头 / 中段 / 片尾任意区间标记，同剧自动复用；自动跳过带「撤销」提示，命中区间在进度条上着色，侧栏非模态可边看边标。
- **精细倍速与手势**：0.5x 到 3.0x 档位，桌面长按 `→` / 移动端长按画面临时 3 倍速；移动端左亮右音、防误触锁屏，TV 遥控器方向键焦点导航。
- **观影周边**：一键唤起 PotPlayer / IINA / VLC / Infuse、多集批量下载、带字幕台词截图、AB 区间循环、深夜人声增强（DRC）、纯音频听剧与睡眠定时。
- **高光影记**：按 `B` 保存时间点 + 截帧 + 当下字幕 + 随感，在片库「影记」画册回看并一键跳回该秒。

### 个人影院与社交

- **我的片库 `/library`**：在看 / 想看 / 已看 / 自定义片单 / 影记五态管理，月度观影统计，追剧静默检查新集数并展示更新角标。
- **追更通知**：Telegram / Bark / 企业微信推送，渠道与开关可配置。
- **片单分享 `/share/[token]`**：片单生成只读链接，支持密码解锁后跳转播放。
- **一起看**：播放页创建或加入房间，SSE 同步播放状态与极简聊天。
- **跨屏接力与投屏**：扫码接力到其他设备，浏览器 Remote Playback / AirPlay 投屏。
- **AI 伴看与防剧透**：播放页 AI 助手按已看进度锁定回答，未看集数简介 / 缩略图默认模糊。
- **多端漫游与备份**：观看历史、进度、片库、片单按 `profileId` 隔离存于 IndexedDB，登录后经 `/api/sync/*` 与服务端同步；WebDAV（坚果云 / Alist / NAS）作为外部备份；另有无痕观影模式。

### 直播 / IPTV

- M3U 多源聚合、频道分组筛选与搜索、URL 深链与键盘换台。
- HLS（m3u8）与 HTTP-FLV 双协议，直连失败自动走代理通道与备用源。
- XMLTV 节目单（EPG）与预约提醒，频道收藏与 M3U 导出。
- 1 / 2 / 4 路分屏同看、主副屏切换；直播流经专用长连接代理（`/api/live/stream`）转发。

### 平台与生态

- **独立管理后台 `/admin`**：仅管理员可访问，复用同一套 v5 视觉语言，七个模块：总览仪表盘、影视与直播源、AI 中转站池、弹幕与净化、网站管理、用户与注册、待办与运维；支持 `?tab=sources` 等深链直达。
- **AI 中转站池**：集中管理多个兼容 Chat Completions 协议的中转站，API Key 仅加密存服务端（表单只展示掩码、支持一键测活），SSE 流式代理、故障转移与成员每日限额，驱动 AI 选片、AI 伴看、字幕翻译与口味报告。
- **登录 / 注册 / 多账户**：默认单密码模式（输入部署密码即为管理员），可切换多账号模式；注册支持开放 / 邀请码 / 审批三种模式（默认关闭），成员数据按账号隔离，设备会话可查看与踢下线。
- **小米澎湃 OS 4 超级岛**：完整对接 Media Session API，应用内顶部弹性超级岛胶囊联动下载、AI 思考、切源测速与追更提示，预留小米焦点通知原生桥接协议。
- **PWA 与全端适配**：可安装到桌面 / 主屏幕；PC / 平板顶部居中悬浮玻璃胶囊，手机顶部胶囊 + 底部悬浮 Dock，亮暗主题无首屏闪烁，尊重 `prefers-reduced-motion`。

## 页面与接口

### 页面路由

| 路由 | 说明 |
| --- | --- |
| `/` | 发现首页（Hero、继续观看、推荐榜单），`/?s=关键词` 为聚合搜索 |
| `/discover` | 多维分类发现 |
| `/weekly` | 本周更新追更日历 |
| `/anime` | 动漫专场 |
| `/shorts` | 短剧专场 |
| `/library` | 我的片库与观影统计 |
| `/live` | IPTV 直播与多画面同屏 |
| `/watch` | 播放页（选集、换源、弹幕、字幕、跳过、AI 伴看、一起看等） |
| `/share/[token]` | 片单只读分享页 |
| `/login` | 登录页 |
| `/register` | 注册页（注册关闭时显示说明） |
| `/admin` | 管理员后台 |
| `/about` | 关于、快捷键与免责声明 |

### API 一览（`apps/api/src/routes`）

| 分组 | 路径 | 说明 |
| --- | --- | --- |
| 基础 | `/api/health`、`/api/status` | 健康检查；站点状态、只读源视图、公告与注册策略 |
| 鉴权 | `/api/auth`、`/api/auth/register`、`/api/auth/sessions` | 登录 / 登出、注册、设备会话管理 |
| 检索与详情 | `/api/search`、`/api/detail`、`/api/quality` | 聚合搜索（`?stream=1` NDJSON 流式）、详情解析、画质探测 |
| 推荐与榜单 | `/api/douban`、`/api/bangumi/calendar`、`/api/hot-list`、`/api/weekly` | 豆瓣、Bangumi 放送表、影视热榜、本周更新 |
| 代理 | `/api/proxy`、`/api/proxy/[url]` | 图片与媒体代理（SSRF 校验，配合 Nginx 边缘缓存） |
| 弹幕 | `/api/danmaku`、`/api/danmaku/send` | 跨源弹幕聚合与发送 |
| 直播 | `/api/live/playlist`、`/api/live/epg`、`/api/live/probe`、`/api/live/stream/[url]` | M3U 解析、EPG、测活与长连接转发 |
| AI | `/api/ai/chat`、`/api/ai/models`、`/api/ai/test` | SSE 流式对话、模型列表、连通测试 |
| 个人数据 | `/api/sync`、`/api/sync/webdav` | 服务端漫游同步与 WebDAV 备份 |
| 社交 | `/api/party/*`、`/api/share`、`/api/share/[token]` | 一起看房间（SSE + 聊天）、片单分享 |
| 其他 | `/api/feedback`、`/api/notify`、`/api/source-list`、`/api/publish`、`/api/ad-blacklist` | 求片报修、推送、订阅解析、源列表发布、广告域名黑名单 |
| 后台 | `/api/admin/*` | 总览、源、AI、弹幕、站点、成员与注册、运维；全部经 `guardAdminRequest` 校验管理员角色 |

## 快速开始

### 环境要求

- Node.js 20 及以上（CI 在 22 / 24 / 26 三条线验证），随 Node 附带的 npm
- Docker 部署：Docker 24+ 与 Compose v2 插件

### 本地开发

```bash
npm install

# Windows PowerShell
$env:PASSWORD = "your-password"
# macOS / Linux
export PASSWORD=your-password

npm run dev
```

- 前端 <http://localhost:3000>（`next dev`）
- 后端 <http://localhost:8081>（`tsx watch`，健康检查 `/api/health`）
- 前端通过 `next.config.ts` 的 rewrites 把 `/api/*` 转发到 `API_INTERNAL_URL`（默认 `http://127.0.0.1:8081`）

> 根目录 `.env` 供 Docker Compose 的 `env_file` 读取；本地开发脚本不会自动加载 `.env`，请直接在 shell 导出环境变量。

常用命令：

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 并行启动后端（8081）与前端（3000） |
| `npm run typecheck` | 全工作区 TypeScript 类型检查（shared → api → web） |
| `npm run lint` | ESLint 检查三个工作区与仓库守卫测试 |
| `npm test` | 四个 Vitest 工程全量单测（shared / api / web / 仓库守卫） |
| `npm run build` | 依次构建 shared、api（esbuild 单文件 `dist/index.mjs`）、web（Next 构建） |
| `npm start` | 启动编译后的独立后端（8081）；前端另用 `npm run start -w @libretv/web` |

## 生产部署

### Docker Compose（推荐）

```bash
cp .env.example .env
# 编辑 .env：至少修改 PASSWORD，建议显式生成 PROXY_SECRET（openssl rand -hex 32）

mkdir -p data && chown -R 1001:1001 data   # Linux 宿主机：容器内为非 root 用户
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:8080/api/health
```

说明：

- 仓库根目录的 `docker-compose.yml` 即完整编排定义；三个服务均为源码构建（`deploy/Dockerfile.web` 与 `deploy/Dockerfile.api`），因此**没有 `docker compose pull` 的现成镜像**，需要固定版本时请把对应服务的 `build` 换成 `image`。
- 对外端口由 `.env` 的 `HOST_PORT`（默认 8080）控制，访问 `http://服务器IP:8080`。
- `./data` 必须挂载持久化卷：全部服务端配置（源、AI 中转站、弹幕源、账号、公告等）都加密保存在 `data/libretv-store.json`。
- 构建参数 `NPM_REGISTRY` 可换国内镜像源加速（默认 npmmirror）。

### Windows 一键上传部署

已为目标服务器配置 SSH 公钥登录时：

```powershell
.\deploy\upload-deploy.ps1 -ServerHost <服务器IP> -ServerUser root -RemoteDir /opt/libretv
```

脚本自动排除 `node_modules`、`.next`、`dist`、`.git`、`.env`、`data` 后打包上传，并在远端执行 `deploy/remote-up.sh` 完成构建、启动与 `/api/health` 健康验证；不会覆盖服务器上已有的 `.env` 与 `data/`。

### 绑定域名与 HTTPS

对外提供服务建议套上 HTTPS：登录密码在 POST body 中以明文传输，公网 HTTP 会被中间人看到。保持 `HOST_PORT=8080`，在宿主机 Nginx / 宝塔 / 1Panel 中反代到 `http://127.0.0.1:8080`，或用 Caddy / Traefik / Cloudflare 终结 TLS（示例配置见 [`docs/DEPLOY.md`](./docs/DEPLOY.md)）。配置完 HTTPS 后在 `.env` 设 `COOKIE_SECURE=true` 并重启 api。

登录本身**不依赖 HTTPS**：会话 cookie 的 `Secure` 标记按 `x-forwarded-proto` 自动推导，`http://服务器IP:端口` 也能正常登录。

### 数据、备份与升级

- 服务端全部加密配置原子持久化在 `data/libretv-store.json`。
- 备份 `data/` 与 `.env` 即可；`PROXY_SECRET` 与 `PASSWORD` 参与派生加密密钥，**迁移服务器时两者必须与 `data/` 一并迁移**，否则旧数据无法解密。
- 升级：`git pull && docker compose up -d --build`。版本号以 `package.json` 为单一来源，部署后用 `/api/status` 返回的 `version` 字段核对。

### 不用 Docker 直接运行

```bash
npm ci
npm run build

PASSWORD=your-password node apps/api/dist/index.mjs     # 后端 :8081
PASSWORD=your-password npm run start -w @libretv/web   # 前端 :3000，经 API_INTERNAL_URL 转发 /api/*
```

两个进程都要启动；对外建议仍由 Nginx 做同域反代（参考 `deploy/nginx.conf`），否则需要给浏览器配置跨域 `CORS_ORIGINS` 或 `NEXT_PUBLIC_API_BASE`。

## 环境变量

> 规则：后台 `/admin` 配置永远优先；下列变量在**尚未初始化对应后台配置时**生效（作为初始值或回落）。

### 端口与构建

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST_PORT` | `8080` | Nginx 对外端口 |
| `NPM_REGISTRY` | `https://registry.npmmirror.com` | Docker 构建阶段的 npm 镜像源 |
| `API_PORT` | `8081` | 后端监听端口 |
| `API_HOST` | `0.0.0.0` | 后端监听地址 |
| `LIBRETV_DATA_DIR` | `./data`（容器内 `/app/data`） | 加密 store 目录，务必挂载持久化卷 |
| `API_INTERNAL_URL` | `http://127.0.0.1:8081` | Next 服务端转发 `/api/*` 的目标（容器内自动为 `http://api:8081`） |
| `NEXT_PUBLIC_API_BASE` | 空 | 前后端完全分域部署时的外部 API 根地址；同域反代留空 |
| `CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | 允许跨域的前端 Origin 列表（逗号分隔），同域反代无需改动 |

### 鉴权与安全

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `PASSWORD` | 是 | 站点访问密码；单密码模式下登录即为管理员。未设置时站点会提示管理员配置 |
| `PROXY_SECRET` | 否 | 会话 / 代理签名密钥，不设置时从 PASSWORD 派生；多实例部署与跨机迁移务必显式设置 |
| `COOKIE_SECURE` | 否 | 显式覆盖会话 cookie 的 `Secure` 标记（`true` / `false`）；默认按 `x-forwarded-proto` 自动推导 |

### 上游抓取与代理

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `REQUEST_TIMEOUT` | `8000` | 上游请求超时（毫秒） |
| `MAX_RETRIES` | `1` | 上游请求重试次数 |
| `SEARCH_MAX_PAGES` | `3` | 单个搜索源最多抓取页数（1–50）；首页会读源站 `pagecount`，实际页数取两者较小值，页间并行、单页失败只丢该页 |
| `SEARCH_SOURCE_TIMEOUT_MS` | `10000` | 单源搜索总死线（3000–60000 毫秒），到点中断并标记超时；健康度自动熔断也以此为判定依据 |
| `USER_AGENT` | Chrome UA | 代理请求 UA（豆瓣封面防盗链等场景） |
| `FALLBACK_CORS_PROXY` | 空 | 豆瓣 / Bangumi 直连被拒时降级使用的 CORS 代理地址 |
| `60S_API_BASE` | `https://60s.crystelf.top` | 影视热榜推荐源（60s API）实例地址，失败自动回退官方公共实例；有限流，高频使用可[自部署](https://github.com/vikiboss/60s) |
| `BANGUMI_API_BASE` | `https://api.bgm.tv/calendar` | Bangumi 放送表镜像 / 反代地址 |
| `HTTPS_PROXY` / `HTTP_PROXY` | 空 | 出网代理地址（如 `http://127.0.0.1:7897`）。采集站被拦截或目标站不可达时使用。系统代理设置不会被 Node 继承，必须在此显式配置。**注意：走代理时连接层 SSRF / DNS 校验不再生效，仅保留应用层校验，请只配置可信代理** |
| `NO_PROXY` / `no_proxy` | 空 | 代理例外列表（逗号分隔）。建议把视频 CDN 域名加进来，避免播放流量绕行代理导致卡顿 |
| `LIVE_ALLOW_PRIVATE` | `0` | 设为 `1` 时允许直播流代理访问内网 / 保留地址（自建 IPTV 场景），默认关闭以维持 SSRF 防护 |

### 首次初始化默认值

| 变量 | 说明 |
| --- | --- |
| `DEFAULT_SOURCES` | 预置采集站 JSON 数组：`[{"name":"示例源","url":"https://example.com/api.php/provide/vod","detail":"https://example.com","isAdult":false}]`，`detail` 为可选详情页地址 |
| `DEFAULT_LIVE_SOURCES` | 预置直播源 JSON 数组：`[{"name":"源名","url":"https://.../list.m3u","epg":"https://.../epg.xml.gz"}]`，`epg` 为可选 XMLTV 地址 |
| `DEFAULT_SUBSCRIPTIONS` | 预置订阅 JSON 数组：`["https://.../sources.json", {"url":"https://.../list.json","name":"名称","refreshDays":10}]`；`refreshDays` 夹在 1–365、缺省 1 天。**刻意不内置任何默认订阅**，预置源必须由部署者显式声明 |
| `DEFAULT_RECOMMEND_SOURCE` | 首页推荐源默认值：`douban` / `bangumi` / `hot-list`（内置默认 `hot-list`）；仅对未在设置中主动选择过的用户生效 |
| `DEFAULT_IMAGE_MODE` | 封面图加载默认值：`direct`（原站直连优先，省流量）/ `proxy`（内置代理优先，更稳定）；非法值忽略 |

## 使用说明

1. **首次登录**：访问站点，用 `.env` 里的 `PASSWORD` 登录即为管理员；也可在 `/admin` 的「用户与注册」里切换多账号模式并开启开放 / 邀请码 / 审批注册。
2. **添加播放源**（v4.0 起前台不再提供加源表单）：进入 `/admin` 的「影视与直播源」，粘贴 LibreTV 源列表 / TVBOX 配置的订阅链接、或直接粘贴 JSON 批量导入，也可手动添加单个 Apple CMS 采集接口、M3U 直播订阅或 Alist / WebDAV 私有 NAS 源；支持一键全量测活、自动健康巡检（连续失败自动熔断降权、半开自愈）与 AI 自动分类。保存后全局下发，普通成员开箱即用，在设置抽屉里只做勾选偏好。
3. **搜索与播放**：顶栏输入片名（支持分类范围与 AI 聚合模式）或按 `⌘K` 打开命令板；详情弹窗选择剧集进入 `/watch`。快捷键：空格播放暂停、`←` `→` 快退快进 5 秒、`↑` `↓` 音量、`F` 全屏、`Alt+←` `Alt+→` 切集、`D` 弹幕、`C` 字幕、`B` 影记；移动端长按画面 3 倍速。自动连播、换源测速、断流自动热换源。
4. **弹幕与字幕**：播放页右侧面板开启跨源弹幕，可手动匹配弹幕源与剧集 ID、调节显示与屏蔽规则；字幕支持拖放加载、双语切换、时间轴微调与 AI 翻译。
5. **片库与进度**：在看 / 想看 / 已看 / 片单 / 影记在 `/library` 管理；观看历史与秒级进度自动保存在本机 IndexedDB，登录后按账号隔离并同步到服务端，设置中可开启 WebDAV 备份与追更推送（Telegram / Bark / 企业微信）。
6. **直播**：进入 `/live` 按分组筛选或搜索频道，点击即播，支持 1 / 2 / 4 分屏；频道带 `tvg-id` 且源配置了 EPG 时展示节目单与预约提醒。项目不内置任何频道源，仅解析与播放第三方公开播放列表。

## 数据源订阅格式

订阅由**服务端**拉取（经过 SSRF 校验），托管地址无需配置 CORS；Gist、对象存储、任意静态托管均可。支持三种格式，按内容结构自动识别：

### LibreTV-SourceList JSON

```json
{
  "name": "我的源列表",
  "version": 2,
  "sources": [
    {
      "name": "示例点播源",
      "url": "https://example.com/api.php/provide/vod",
      "detail": "https://example.com",
      "isAdult": false
    }
  ],
  "liveSources": [
    {
      "name": "示例直播源",
      "url": "https://example.com/list.m3u",
      "epg": "https://example.com/epg.xml.gz"
    }
  ]
}
```

| 字段 | 位置 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | 顶层 | 否 | 列表名称 |
| `version` | 顶层 | 否 | 格式版本，当前为 `2` |
| `sources` | 顶层 | 否 | 点播源数组（Apple CMS 采集站），最多 100 个，超出截断 |
| `sources[].url` | 项 | 是 | 采集接口地址（公网 http/https），结尾 `/` 自动去除 |
| `sources[].detail` | 项 | 否 | 详情页根地址，列表接口拿不到播放地址时爬详情页提取 |
| `sources[].isAdult` | 项 | 否 | 成人内容标记，默认 `false`；标记 `true` 的源显示 **(18+)** 徽章，且默认被成人内容过滤拦截 |
| `liveSources` | 顶层 | 否 | 直播源数组（M3U），最多 50 个，超出截断 |
| `liveSources[].url` | 项 | 是 | M3U 播放列表地址 |
| `liveSources[].epg` | 项 | 否 | XMLTV 节目单地址（`xml` / `xml.gz`），非法时只丢弃该字段 |

裸数组 `[{ "name": "...", "url": "..." }]` 视为点播源；只写 `sources` 的老订阅（纯点播）与只写 `liveSources` 的纯直播订阅均照常可用；两者都缺时提示格式不正确。

### 兼容 TVBOX 配置

订阅地址可直接填 TVBOX 配置（形如 `{"sites": [...], "lives": [...]}`）：

- **点播**：导入 `sites` 中 `type: 1` 的 JSON 接口；省略 `type` 或写 `0` 但地址命中 `api.php/provide/vod` 的同样导入，`searchable: 0` 的跳过；
- **直播**：导入 `lives` 中 `type: 0`（或省略）的 M3U 播放列表，`epg` 字段一并带上；txt 频道列表与单仓 JSON 不支持；
- **Spider 类站点跳过**（`csp_*` / `.jar` / `.js` / `.py` 及 XML 接口、外链 JSON 需要 TVBOX 自身引擎，Node 侧无法执行），被跳过的条目会计入统计并在导入结果中如实提示；TVBOX 配置以 Spider 为主，只导入个位数到十几个属正常现象；
- 配置里的 `//` 注释、尾随逗号、字符串内未转义换行会自动修正后再解析；
- Base64 / 压缩包装的分享链接与「多仓」配置（顶层 `urls` 数组）不支持。

### 兼容接口目录（source-catalog）

裸数组且元素为 `{ "name": "...", "baseUrl": "..." }` 时按接口目录解析：只导入 `baseUrl`（点播接口）；`enabled` 缺省视为启用，写 `false` 的条目跳过并计数；全部条目都带 `baseUrl` 才按此格式解析，混用 `baseUrl` 与 `url` 会直接报格式错误。

### 通用规则

- 按 `url` 去重（先到先得）；非 http(s) 地址过滤；**点播源**必须为公网地址（内网 / 回环 / 保留地址静默过滤），**直播源**在 `LIVE_ALLOW_PRIVATE=1` 时可用内网自建地址；
- 设置抽屉「数据与备份」提供 WebDAV 外部备份（上传 / 从云端恢复并合并，凭据仅随请求转发、不落服务端配置）；`/admin` 的运维模块支持一键脱敏导出服务端配置（密钥只导出「是否已配置」布尔状态）。

## 安全设计

- 密码只保存在服务端环境变量 / 加密 store 中，前端不持有任何可重放凭证；会话为 HttpOnly cookie + HMAC 签名，登录接口有 IP 速率限制。
- 所有 `/api/admin/*` 接口经 `guardAdminRequest` 校验 `admin` 角色，普通受保护接口经 `guardRequest` / `guardUserRequest`。
- AI 中转站 API Key、NAS / Alist 密码、弹幕源 AppSecret、用户密码哈希仅在服务端 AES-256-GCM 加密存储；返回客户端的接口一律脱敏（仅掩码字段），脱敏导出同样不携带密文。
- 所有服务端代发外部请求（代理、搜索 / 详情、订阅拉取、M3U / EPG、弹幕、AI 测活）均经 `apps/api/src/lib/ssrf.ts` 的 URL 与 DNS 校验，拒绝内网 / 回环 / 链路本地 / 保留地址（含 IPv4-mapped IPv6）；仅直播流在显式 `LIVE_ALLOW_PRIVATE=1` 时放行。
- 观看历史与进度仅保存定位信息（`sourceKey + vodId + episodeIndex`），不写入全集播放 URL；多账号数据按 `profileId` 隔离。
- 前端零 API 路由、零密钥，天然可部署为纯静态 + 独立后端。

## 开发与测试

```bash
npm run typecheck   # shared / api / web 三工作区 tsc --noEmit
npm run lint        # ESLint（含全仓零 Emoji 守卫的源码部分）
npm test            # 四个 Vitest 工程：shared / api / web / tests（仓库守卫）
npm run build       # shared → api（dist/index.mjs）→ web（Next 构建）
```

工程约定（详见 [`AGENTS.md`](./AGENTS.md)）：

- TypeScript `strict: true` 零错误；除播放器等缺失类型的第三方桥接点外不随意引入 `any`。
- 全项目源码严禁任何 Emoji 表情字符，图形符号统一使用 `src/components/icon.tsx` 线性 SVG（由 `tests/no-emoji.test.ts` 守卫）。
- 纯逻辑、解析器、SSRF、安全校验、Store / Sync 变更必须附带就近单测；`/api/**` 关键路径尽量编写 `route.test.ts` 覆盖边界与鉴权。
- UI 遵循 [`DESIGN.md`](./DESIGN.md) v5 视觉铁律：默认浅色珍珠白、全端悬浮液态玻璃导航、语义化 Tailwind token、数字 `tabular-nums`、尊重 `prefers-reduced-motion`。
- 修改完成后按需通过 `npm run typecheck`、`npm test`、`npm run lint`、`npm run build` 验收。

## 发布新版本

版本号以 `package.json` 为单一来源：

```bash
npm version patch       # 或 minor / major；更新 package.json 并打 git tag
git push && git push --tags
```

推送 `v*` tag 后由 GitHub Actions 自动完成：先校验 tag 与 `package.json` 版本一致，再跑类型检查与单测，通过后在 amd64 / arm64 原生 runner 上分别构建 `libretv-web` 与 `libretv-api` 两个多架构镜像并推送 GHCR（镜像名为 `<owner>/<repo>-web` / `-api`，`版本号 / 主.次 / latest` 三标签）；配置 Docker Hub 凭据时同步双发布，两个 registry 的镜像 digest 完全一致。

## 常见问题

**登录提示「服务器未设置 PASSWORD 环境变量」**
API 未拿到密码环境变量。Docker 部署确认根目录存在 `.env` 且 compose 的 `env_file` 生效；本地开发需在 shell 里导出 `$env:PASSWORD` / `export PASSWORD`（开发脚本不读取 `.env` 文件）。

**采集站 403 / 超时，浏览器能开但服务端抓不到**
Node 不继承系统代理，需显式设置 `HTTPS_PROXY`（并把视频 CDN 加入 `NO_PROXY`）。注意走代理时连接层 SSRF 校验不再生效，只配可信代理。

**封面图裂图或加载慢**
设置抽屉里切换图片代理模式；部署者可用 `DEFAULT_IMAGE_MODE=proxy` 让内置代理优先，Nginx 侧对 `/api/proxy` 的图片请求有边缘缓存。

**内网自建 IPTV 无法播放**
默认被 SSRF 防护拦截；确认自建源安全后设 `LIVE_ALLOW_PRIVATE=1` 放行（仅作用于直播流）。

**8080 端口被占用**
改 `.env` 的 `HOST_PORT`，或在宿主机 Nginx 反代 `127.0.0.1:8080`。

**本周更新 / 动漫日历日期错位**
容器已固定 `TZ=Asia/Shanghai`，后端算法也按 UTC+8 显式计算；自建镜像请保留该时区设置，并确认已包含 v4.1 批次 3b 的时区修复。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [`DESIGN.md`](./DESIGN.md) | v5 视觉与交互规范（长期铁律） |
| [`AGENTS.md`](./AGENTS.md) | 工程架构、安全不变量与协作规范 |
| [`docs/DEPLOY.md`](./docs/DEPLOY.md) | 服务器部署指南（一键脚本、反代、备份） |
| [`docs/function/README.md`](./docs/function/README.md) | 全功能规格矩阵与 17 张设计稿索引 |
| [`docs/function/ROADMAP.md`](./docs/function/ROADMAP.md) | 分阶段施工路线图（M1–M6） |
| [`docs/function/v4.0-upgrade-plan-and-prompt.md`](./docs/function/v4.0-upgrade-plan-and-prompt.md) | v4.0 前后端分离重构总册 |
| [`docs/function/v4.1-audit-fix-plan-and-prompt.md`](./docs/function/v4.1-audit-fix-plan-and-prompt.md) | v4.1 全仓审计与分阶段修复总册 |
| [`docs/sources/README.md`](./docs/sources/README.md) | 采集源实测交付物（订阅清单与验证流水线） |

## 相关项目

本项目基于 [LibreTV](https://github.com/LibreSpark/LibreTV) 二次开发，向其及社区衍生项目致谢：

| 项目 | 说明 |
| --- | --- |
| [LibreTV（上游）](https://github.com/LibreSpark/LibreTV) | 免费在线视频聚合搜索平台（本项目起点） |
| [LunaTV](https://github.com/MoonTechLab/LunaTV) | 影视聚合站（Next.js），支持 Redis / Upstash 等多存储后端 |
| [OrionTV](https://github.com/orion-lib/OrionTV) | Apple TV / Android TV 客户端（React Native TVOS + Expo） |
| [MoonCakeTV](https://github.com/MoonCakeTV/MoonCakeTV) | 影视聚合搜索站（Next.js），文件存储、一键脚本部署 |
| [OrangeTV](https://github.com/djteang/OrangeTV) | 跨平台影视聚合播放器（Next.js），多存储与多端同步 |
| [NextTV](https://github.com/SeqCrafter/NextTV) | 影视聚合站（Next.js + Zustand），支持弹幕 |
| [DpadTV](https://github.com/AresCNZJ/DpadTV) | Android TV 原生客户端（Kotlin + Media3/ExoPlayer） |
| [LibreTV-for-HarmonyOS](https://github.com/panhaichen-creator/LibreTV-for-HarmonyOS) | HarmonyOS NEXT 原生客户端（ArkTS + ArkUI + AVPlayer） |

## 许可证与免责声明

- 本项目以 [AGPL-3.0-or-later](./LICENSE) 许可发布。
- 本项目不存储、不制作任何视频内容，仅提供第三方公开接口的聚合与播放能力，内容的合法性由对应数据源负责。请尊重版权。
