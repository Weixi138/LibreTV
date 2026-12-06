# CLAUDE.md — LibreTV Claude Code 工作指引

@AGENTS.md
@DESIGN.md

> 以上导入的 `AGENTS.md`（工程架构、安全不变量与命令）和 `DESIGN.md`（v5 视觉设计规范）为本仓库最高优先级规范。下文补充 Claude Code 执行任务时的快速守则。

---

## 快速执行守则

1. **先读再改**：修改页面、组件或 API 前，先阅读目标文件及其相邻单测；涉及 UI 时对照 `DESIGN.md` 与 `docs/function/` 对应设计稿，涉及 v3.1 迭代时先核对 `docs/function/v3.1-upgrade-plan-and-prompt.md`。
2. **视觉红线（v5）**：
   - 默认浅色纯净珍珠白画廊（`#F8F9FB -> #FFFFFF`）+ 配套哑光深灰暗色（`.dark`），全部通过 Tailwind 语义 token 驱动；
   - PC/平板/手机全端采用悬浮液态玻璃胶囊导航（`.floating-nav-glass`），手机端保留顶部胶囊 + 底部悬浮 Dock + 小米澎湃 OS 4 超级岛双层适配；
   - 推荐区 2:3 海报画面零贴纸，评分仅在图下右侧用琥珀金（`text-rating tabular-nums`）；
   - **全项目代码与 UI 严禁任何 Emoji**，所有图标统一走 `src/components/icon.tsx` 线性 SVG。
3. **安全红线**：
   - `/api/admin/*` 必须调用 `guardAdminRequest`；普通受保护路由调用 `guardRequest` / `guardUserRequest`；
   - 外部请求必须通过 `src/lib/ssrf.ts` 校验（除 `LIVE_ALLOW_PRIVATE=1` 下的直播流外禁止访问内网地址）；
   - AI Key、NAS/Alist 密钥、弹幕 AppSecret 等仅加密保存在服务端 `data/libretv-store.json`，永不下发前端；
   - 保持 `.env` 环境变量 100% 向下兼容，绝不提交 `.env` 或 `data/`。
4. **分批验证习惯**：
   - 每完成一个独立模块或批次，立即运行 `npm run typecheck` 和对应的 `npx vitest run <file>`；
   - 全部完成后运行全量校验并如实汇报结果：
     ```bash
     npm run typecheck
     npm test
     npm run lint
     npm run build
     ```
