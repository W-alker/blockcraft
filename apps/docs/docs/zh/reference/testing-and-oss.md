# 测试体系、9 项门禁与开源准备清单

BlockCraft 用自动化门禁和真实浏览器 E2E 守护核心不变量，避免架构约束沦为口头约定。

## 多层质量验证体系

| 验证层级 | 命令 | 覆盖范围 |
|---------|------|---------|
| **9 项构建与边界门禁** | `pnpm build:editor` | 样式隔离、依赖声明检查（零 `@cses/ui` 根入口、公开入口零静态重依赖）、全局/纯/独立子包隔离、剪贴板与领域边界、全 Zoneless 与 `.d.ts` 检查 |
| **单元测试（Vitest）** | `pnpm test` | 650+ 单元与脚本测试，覆盖 `framework/`、`blocks/`、`plugins/`、`adapters/`、`snapshot-viewer/`、`tools/` 与 `blockcraft-agent/` |
| **Playwright E2E 套件** | `pnpm verify:editor:smoke` / `core` / `zoneless` / `collab` / `full` | 200+ 真实浏览器端到端用例，覆盖 IME、选区、表格、虚拟渲染、分页、浮动对象与多人协同 |
| **技能同源门禁** | `pnpm build:agent` | 校验 `ai-skills/document-design/` 与生成文件逐字节一致 |
| **开源就绪度巡检** | `pnpm check:oss` / `pnpm check:oss:strict` | 校验开源前置文件、CI 骨架、双语文档站入口，并实时统计对外公开前的剩余解耦项 |

## 9 项自动构建门禁脚本

每次运行 `pnpm build:editor` 会自动串联执行：

1. `check-editor-package-styles.mjs`
2. `check-editor-package-dependencies.mjs`
3. `check-editor-global-entrypoints.mjs`
4. `check-editor-pure-entrypoints.mjs`
5. `check-editor-subpackage-entrypoints.mjs`
6. `check-editor-clipboard-boundaries.mjs`
7. `check-editor-domain-boundaries.mjs`
8. `check-editor-component-dependencies.mjs`
9. `check-editor-zoneless-and-dts.mjs`

## 开源前置进度追踪

随时运行 `pnpm check:oss` 查看实时状态：

- **已完成（开源形式与基础设施）**：
  - `LICENSE`（MIT）、`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、`SECURITY.md`、`CHANGELOG.md`、`ROADMAP.md`
  - `.editorconfig`、`.prettierrc.json`、`.prettierignore`
  - `.github/` CI / E2E / Docs Pages / Security 工作流及 Issue/PR 模板、`CODEOWNERS`、`dependabot.yml`
  - 中英双语 VitePress 文档站（`apps/docs`）与高可用 Playground 调试工作台（`apps/playground`）
- **正式对外公开前待收口（`pnpm check:oss:strict` 门禁追踪）**：
  - 将 `@cses/ui` 解耦为公开 UI 原语包或公网依赖
  - 确定公网 npm Scope（如 `@blockcraft/*`）并清除内网源引用
  - 替换阿里 iconfont 混源图标与存在 CVE 的 `xlsx@0.18.5`
  - 移除硬编码第三方外链服务默认地址
  - 推进内置 UI 文案国际化（`en-US` 默认 + `zh-CN`）并锁定公网 `pnpm-lock.yaml`
