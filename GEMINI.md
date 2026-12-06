# GEMINI.md — LibreTV Gemini / Antigravity 工作指引

@AGENTS.md
@DESIGN.md

> 仓库统一工程规范见 [`AGENTS.md`](./AGENTS.md)，长期视觉与交互规范见 [`DESIGN.md`](./DESIGN.md)。

---

## 核心约束速览

1. **视觉对齐**：
   - 严格遵循 `DESIGN.md` v5（参考图 `docs/design/libretv-ui-v5.png` 及 `docs/function/01..11-*.png`）：默认浅色纯净珍珠白画廊（`#F8F9FB -> #FFFFFF`）+ 哑光放映厅暗色（`.dark`），严禁赛博霓虹或暖米黄风格；
   - PC / 平板 / 手机全端保持四周留白的悬浮液态磨砂玻璃导航（`.floating-nav-glass`），手机端保持顶部胶囊 + 底部悬浮 Dock 与小米澎湃 OS 4「超级岛」双层适配（`src/lib/live-activity-bridge.ts` + `src/components/super-island.tsx`）；
   - `/admin` 独立管理后台复用同一套 v5 纯白画廊卡片语言；
   - **全项目严禁使用任何 Emoji 表情字符**，图标统一使用 `src/components/icon.tsx` 线性 SVG；数字使用 `tabular-nums`。
2. **安全与架构不变量**：
   - 后台接口必须经 `guardAdminRequest` 鉴权；所有外部拉取/代理必须经过 `src/lib/ssrf.ts` 防护；
   - 所有敏感密钥（AI 中转站 Key、私有源密钥、弹幕密钥等）仅在服务端加密落盘（`src/lib/server-store.ts`），前端仅展示掩码；
   - 保留 `.env` 全量向下兼容，不提交 `.env` 与 `data/`；封面与剧照继续走 `SmartImage` / `<img>`（`images.unoptimized = true`）。
3. **开发与验证**：
   - Windows 环境默认使用 PowerShell，注意环境变量与命令语法；
   - 改动完成后按需运行 `npm run typecheck`、`npm test`、`npm run lint`、`npm run build` 验证无回归。
