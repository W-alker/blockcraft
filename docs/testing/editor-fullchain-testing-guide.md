# BlockCraft 编辑器全链路自动化测试使用与验收手册（测试交付版）

> **适用仓库**：`blockcraft`（`@ccc/blockcraft`）  
> **参考基线**：`best@bc0e0058` · `@ccc/blockcraft@0.12.38` · Angular 20–22（支持 Zone.js 与纯 Zoneless 双模式）  
> **适用对象**：测试工程师（QA）、发版验收负责人、前端自测人员

---

## 一、这份全链路测试测什么？解决什么问题？

BlockCraft 编辑器的自动化验证已统一收敛到单入口脚本 `scripts/verify-editor-fullchain.mjs`，采用 **5 层（6 阶段）分层漏斗**，一次命令即可串联静态门禁、多包单元测试、真实浏览器交互 E2E 与结构化报告生成：

```mermaid
flowchart LR
    S1["阶段 1：包构建 + 10 项静态门禁<br/>(build:editor)"]
    S1b["阶段 1b：纯 Zoneless 构建<br/>(仅 --zoneless 开启)"]
    S2["阶段 2：编辑器内核单测<br/>(Karma · 5,234 用例)"]
    S3["阶段 3：Agent 包单测<br/>(Karma · 47 用例)"]
    S4["阶段 4：治理脚本自测<br/>(node:test · 27 用例)"]
    S5a["阶段 5a：并行 E2E<br/>(Playwright · workers=2)"]
    S5b["阶段 5b：隔离协同/压测 E2E<br/>(Playwright · workers=1)"]
    R["结构化报告<br/>report.md / report.json / trace.zip"]

    S1 --> S1b --> S2 --> S3 --> S4 --> S5a --> S5b --> R
```

### 各阶段核心职责

| 阶段 | 执行内容 | 拦截的问题类型 | 典型耗时 |
| :--- | :--- | :--- | ---: |
| **阶段 1** | `pnpm build:editor`（15 个包入口构建 + 10 项门禁） | 发包产物缺失、样式编译失败、依赖越权、DDD 跨层污染、遗留 `@angular/material` / 旧控制流 / 非 `OnPush` 回流、DTS 类型导出泄漏 | ~1 分钟 |
| **阶段 1b** | `pnpm build:playground:zoneless`（仅 `--zoneless` 模式执行） | 剥离 `zone.js` 后编译或启动失败 | ~1.5 分钟 |
| **阶段 2** | `packages/editor` Karma 单测（`ChromeHeadless`） | 选区模型、CRDT/Yjs 同步、Undo/Redo、分页引擎、剪贴板转换、虚拟滚动算法、Zoneless 组件逻辑等底层回归（当前 **5,234** 用例） | ~2.5 分钟 |
| **阶段 3** | `blockcraft-agent` Karma 单测 | 文档 Agent 工具与协议适配回归（当前 **47** 用例） | ~1 分钟 |
| **阶段 4** | `scripts/*.test.mjs` 脚本自测 | 验证脚手架、门禁规则自身防误报/漏报（当前 **27** 用例） | ~1 秒 |
| **阶段 5** | Playwright 真实浏览器 E2E（自动拆分并行批 + 协同串行批） | 真实 DOM 渲染、工具栏/弹窗/菜单交互、快捷键、中文 IME、表格/代码块/浮动对象、虚拟滚动、分页导出、修订、多端协同 | 4–18 分钟（按套件） |

### 自动化与客户端人工验收的边界

- **本手册覆盖（BlockCraft 独立编辑器全链路）**：编辑器内核、区块与插件交互、Zone.js 与纯 Zoneless 双运行时兼容性、本地 Yjs 多端协同、分页与虚拟滚动稳定性。
- **不在本仓覆盖、须在宿主（`cses-client` / Tauri 桌面端）联调验收**：
  - 真实系统输入法（macOS 原生 / 搜狗 / 微软拼音等）长句候选与上屏体验；
  - 真实后端接口、文档权限、版本历史、文件上传预览/下载、多窗口 Tauri 桌面行为；
  - 外部组件库（如 `@cses/ui`）升级联调与真实跨网弱网多人协同。

---

## 二、首次运行环境准备

### 1. 基础环境要求

- **Node.js**：推荐 `v22.19.0+`
- **包管理器**：`pnpm@9.12.3`（根目录执行 `pnpm install` 安装依赖）
- **浏览器**：
  - 本机已安装 Google Chrome（供 Karma `ChromeHeadless` 单测使用）；
  - 安装 Playwright 浏览器（首次运行 E2E 前执行）：
    ```bash
    # 默认仅需 Chromium
    pnpm exec playwright install chromium

    # 如需跨浏览器矩阵回归（Firefox / WebKit）
    pnpm exec playwright install chromium firefox webkit
    ```

### 2. 端口与浏览器自动探测机制（无需手工启停服务）

执行全链路脚本时会自动处理运行环境，测试同学**不需要提前手工启动 Playground 或协同服务**：

| 资源 | 默认探测与处理逻辑 | 手动覆盖环境变量 |
| :--- | :--- | :--- |
| **Karma Chrome** | 自动查找系统 Chrome / Chromium | `CHROME_BIN=/path/to/chrome` |
| **Playwright Chromium** | 优先 Playwright 内置浏览器 → 本地缓存 `chromium_headless_shell` → 系统 Chrome | `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium` |
| **Playground（默认 `8081`）** | 空闲时自动拉起并在结束后关闭；若 `8081` 已有同模式服务则直接复用；若 `8081` 跑着**相反模式**（如 `8081` 是 Zone.js，本次跑 `--zoneless`），会自动避让到 `8082`+ 启动独立实例，**不杀死原有服务** | `PLAYWRIGHT_PLAYGROUND_PORT` / `PLAYWRIGHT_BASE_URL` / `PLAYWRIGHT_PLAYGROUND_MODE` |
| **协同服务（`12345`）** | 复用已运行的本地 `y-websocket-server`，未运行时由 Playwright `webServer` 自动拉起 | — |

### 3. 首次使用前快速预检（不跑测试，2 秒完成）

```bash
# 查看全部可用套件与 10 大功能域清单
pnpm verify:editor:list

# 仅输出本次执行计划与环境预检（检查浏览器、端口、spec 完整性）
node ./scripts/verify-editor-fullchain.mjs --suite smoke --plan
```

---

## 三、日常测试场景与命令速查表

在 `blockcraft` 仓库根目录执行以下命令：

| 测试场景 | 推荐命令 | 覆盖范围 | 预计耗时 |
| :--- | :--- | :--- | ---: |
| **1. 提测快速冒烟（推荐每次提测必跑）** | `pnpm verify:editor:smoke` | 构建筑底 + 全单测 + **14** 个代表性 E2E（覆盖全部 10 大域） | ~7–8 分钟 |
| **2. 纯 Zoneless 专项回归（无 Zone.js）** | `pnpm verify:editor:zoneless` | 10 项门禁 + Zoneless 构建 + 全单测 + **25** 个 Zoneless/冒烟 E2E | ~12–13 分钟 |
| **3. 发版前标准全链路回归（核心 10 域）** | `pnpm verify:editor` | 构建筑底 + 全单测 + **62** 个核心域 E2E（不含超重长时压测） | ~21 分钟 |
| **4. 改了特定模块，只跑定向领域 E2E** | `node ./scripts/verify-editor-fullchain.mjs --domain blocks,pagination --skip-build --skip-unit` | 仅跑指定领域 E2E（支持逗号组合多个域） | ~1–4 分钟 |
| **5. 多端协同与并发压测专项** | `pnpm verify:editor:collab` | **5** 个协同/Awareness/IME 协同/并发压测 E2E（固定串行隔离） | ~2–5 分钟 |
| **6. 性能与高负载专项** | `node ./scripts/verify-editor-fullchain.mjs --suite stress --skip-build --skip-unit` | **6** 个协同压测、代码块/表格工具栏性能 E2E | ~3–6 分钟 |
| **7. 大版本/夜间全量自动化回归** | `pnpm verify:editor:full` | 构建筑底 + 全单测 + 全仓 **200** 个自动化 E2E（注意第七节已知外部阻塞） | ~45–60 分钟 |
| **8. 跨浏览器抽检（Firefox / Safari）** | `node ./scripts/verify-editor-fullchain.mjs --suite smoke --browser firefox --skip-build --skip-unit` | 切换 `firefox` / `webkit` / `all` | ~4–10 分钟 |
| **9. 仅跑静态与 Zoneless/DTS 门禁** | `pnpm test:editor:zoneless-dts` | 依赖已有 `dist/editor`，快速校验 OnPush/控制流/Material/DTS | ~2 秒 |
| **10. 单独复现某条失败 E2E（可视化界面）** | `pnpm exec playwright test e2e/object-drag.spec.ts --project=chromium --headed` | 弹出浏览器窗口实时观察操作过程；加 `--debug` 可逐步断点 | ~10–30 秒 |

> **切 Zoneless 跑单条 E2E 复现示例**（macOS / Linux）：
> ```bash
> PLAYWRIGHT_PLAYGROUND_MODE=zoneless PLAYWRIGHT_PLAYGROUND_PORT=8082 PLAYWRIGHT_BASE_URL=http://127.0.0.1:8082 \
>   pnpm exec playwright test e2e/zoneless-compat.spec.ts --project=chromium --headed
> ```

### 常用 CLI 参数速查

`node ./scripts/verify-editor-fullchain.mjs [选项]`

| 参数 | 说明 | 默认值 |
| :--- | :--- | :--- |
| `--suite <name>` | 套件：`smoke` \| `zoneless` \| `core` \| `collab` \| `stress` \| `full` | `core` |
| `--domain <d1,d2>` | 按 10 大领域筛选 E2E（覆盖 `--suite` 的 E2E 列表） | 空 |
| `--zoneless` / `--no-zoneless` | 开启/关闭纯 Zoneless Playground 模式（`--suite zoneless` 默认开启） | `false` |
| `--browser <name>` | `chromium` \| `firefox` \| `webkit` \| `all` | `chromium` |
| `--workers <n>` | 普通 E2E 并发数（协同/压测批固定 `workers=1`） | `2` |
| `--retries <n>` | Playwright 失败重试次数（排查稳定性建议保持 `0`；CI 门禁可设 `1`） | `0` |
| `--only <build\|unit\|e2e>` | 只执行单一阶段 | 全部 |
| `--skip-build` / `--skip-unit` / `--skip-agent-unit` / `--skip-e2e` | 按需跳过对应阶段 | 不跳过 |
| `--fail-fast` | 任一阶段失败立即中止（默认跑完所有阶段收集完整基线） | `false` |
| `--output <dir>` | 自定义报告输出目录 | `output/editor-verification/<runId>` |
| `--list` / `--plan` | 列出套件清单 / 仅输出执行计划 | — |

---

## 四、测试覆盖明细

### 1. 构建期 10 项静态与发包门禁（`pnpm build:editor`）

| 序号 | 门禁脚本 | 守护内容 |
| :---: | :--- | :--- |
| 1 | `check-editor-package-styles.mjs` | 校验发包主题样式与 SCSS/CSS 导出编译可用 |
| 2 | `check-editor-package-dependencies.mjs` | 校验 `packages/editor/package.json` 依赖声明与白名单合规 |
| 3 | `check-editor-global-entrypoints.mjs` | 校验全局入口打包和消费路径正确 |
| 4 | `check-editor-pure-entrypoints.mjs` | 校验纯 JS/TS 入口无 Angular/DOM 副作用泄露 |
| 5 | `check-editor-clipboard-boundaries.mjs` | 校验剪贴板适配器与核心模块边界 |
| 6 | `check-editor-domain-boundaries.mjs` | 校验编辑器 DDD 分层依赖边界（防循环/越层依赖） |
| 7 | `check-editor-component-dependencies.test.mjs` | 组件模板依赖门禁自身单测 |
| 8 | `check-editor-component-dependencies.mjs` | 校验组件模板依赖声明齐全（防发包后运行缺指令/管道报错） |
| 9 | `check-editor-zoneless-and-dts.test.mjs` | Zoneless 与 DTS 门禁自身单测 |
| 10 | `check-editor-zoneless-and-dts.mjs` | 强制 **100% `OnPush`**、0 `*ngIf/*ngFor/*ngSwitch`、0 `@angular/material`、0 `isInAngularZone()`、组件/插件层 0 `ngZone.run()`、Angular 20–22 peer 范围，以及外部消费方 `declaration: true` 编译 `dist/editor` 全部 15 个入口无未导出父类泄漏 |

### 2. 6 大测试套件一览

| 套件名 | E2E 文件数 | 默认模式 | 定位说明 |
| :--- | :---: | :--- | :--- |
| `smoke` | 14 | Zone.js（可加 `--zoneless`） | 10 大领域各取 1–2 个高频核心用例，用于日常提测快速冒烟 |
| `zoneless` | 25 | **纯 Zoneless（自动开启）** | `smoke`（14）+ Zoneless 改造高风险组件/工具栏/对象/SVG 图标/弹窗（11） |
| `core` | 62 | Zone.js（可加 `--zoneless`） | 10 大核心域全量精选回归，剔除 2 个超长压测，适合发版前常规验收 |
| `collab` | 5 | Zone.js | 多端协同输入、Awareness 光标、IME 协同仿真与并发压测（串行隔离） |
| `stress` | 6 | Zone.js | 协同压测 + 代码块/表格工具栏性能专项（串行隔离） |
| `full` | 200 | Zone.js | 自动扫描全仓 `e2e/*.spec.ts`（自动排除手工视觉门控 `e2e/idle-prefetch-visual.spec.ts`） |

### 3. 10 大核心功能域清单（`core` 62 specs + `collab` 压测 2 specs）

> 标注 `★` 为 `smoke` 冒烟必跑项；标注 `⚡` 为 `zoneless` 专项重点回归项；标注 `🔒` 为固定串行隔离执行项（`--workers=1`）。

| 领域 ID | 领域名称 | 核心覆盖场景与 E2E 文件 |
| :--- | :--- | :--- |
| `editing`（7） | 基础编辑、选区、格式化与快捷键 | `editing-experience`、`typing-format` ★、`delete-flow-boundary` ★、`enter-indentation`、`tab-indentation`、`markdown-heading-input`、`selection-change-dedup` |
| `interaction`（10） | 工具栏、斜杠菜单、右键菜单与查找替换 | `slash-menu`、`context-menu`、`text-toolbar-experience` ★、`fixed-toolbar-focus`、`fixed-toolbar-responsive` ⚡、`divider-toolbar-experience` ⚡、`bookmark-toolbar-experience` ⚡、`find-replace-mention` ★、`block-controller-click-selection`、`zoneless-compat` ⚡ |
| `clipboard`（4） | 剪贴板、粘贴安全与格式转换 | `paste-text-preservation`、`paste-format-switch`、`combining-marks-paste` ★、`link-paste-typing` |
| `ime`（4） | 中文 IME 与组合态输入 | `code-block-ime-history`、`code-block-line-start-ime` ★、`text-box-ime`、`ime-collaboration-simulator` |
| `blocks`（8） | 表格、代码块、富媒体与嵌入块 | `table-edge-controls`、`table-context-menu` ★、`table-toolbar-experience`、`code-block-toolbar-lifecycle`、`unified-embed`、`image-insertion-cursor` ★、`attachment-toolbar-actions`、`snapshot-mermaid` ⚡ |
| `objects`（10） | 浮动对象、文本框、形状与自由布局 | `object-selection-plugin`、`object-drag` ★、`object-group-selection` ⚡、`group-member-drag` ⚡、`object-toolbar-position` ⚡、`material-toolbar-selection` ⚡、`inline-weather` ⚡、`text-box-focus`、`text-content-auto-fit`、`shape-bounds` |
| `virtualization`（5） | 虚拟滚动与大文档渲染稳定性 | `virtualization-capabilities`、`virtual-selection-paint`、`text-fit-virtualization` ★、`text-fit-upward-scroll`、`selection-scroll-visibility` |
| `pagination`（6） | 分页布局、稀疏视图与打印/导出 | `pagination-input-scroll` ★、`long-rich-text-pagination`、`callout-pagination`、`columns-pagination` ⚡、`pagination-oversized-table-cell`、`print-video-export` |
| `readonly-revision`（6） | 只读模式与修订（Track Changes） | `block-readonly`、`readonly-selection-copy` ★、`readonly-rich-paste`、`revision-review-ui` ★、`revision-code-block`、`revision-mention` |
| `collab`（4） | 多端 Yjs 协同与 Awareness | `collaboration-input` 🔒、`awareness-cursor-performance` ★🔒、`collaboration-stress` 🔒（`collab`/`stress` 套件）、`code-block-collaboration-stress` 🔒（`collab`/`stress` 套件） |

---

## 五、报告结构与验收判定标准

### 1. 报告产物位置

每次执行结束后，控制台会打印汇总结论，并在 `output/editor-verification/` 下落盘（同时自动刷新 `latest.md` 与 `latest.json`）：

```text
output/editor-verification/
├── latest.md                        # 最近一次执行的 Markdown 报告（直接给评审/归档）
├── latest.json                      # 最近一次执行的机器可读 JSON（可接入 CI/看板）
└── run-2026-12-08T03-45-57-215Z/
    ├── report.md                    # 本次完整报告（分阶段结果 + 10 域通过率 + Top 10 慢用例 + 失败详情）
    ├── report.json                  # 本次完整结构化指标
    ├── playwright-parallel.json     # 并行批原始 Playwright JSON
    ├── playwright-isolated.json     # 隔离批原始 Playwright JSON
    ├── logs/
    │   ├── 01-build-and-gates.log
    │   ├── 01b-build-playground-zoneless.log   # 仅 --zoneless 模式生成
    │   ├── 02-unit-editor.log
    │   ├── 03-unit-agent.log
    │   ├── 04-unit-scripts.log
    │   ├── 05-playground-server.log            # 自动拉起独立 Playground 时生成
    │   ├── 05a-e2e-parallel.log
    │   └── 05b-e2e-isolated.log
    └── playwright-artifacts/        # 仅当 E2E 失败时保留 trace.zip / 截图 / 错误上下文
```

### 2. 验收通过红线（Go / No-Go）

| 检查项 | 放行标准 | 备注 |
| :--- | :--- | :--- |
| 阶段 1 / 1b 构建与门禁 | **必须 100% PASS** | 任一门禁失败禁止发包 |
| 阶段 2 / 3 / 4 单元测试 | **0 失败、0 断连（DISCONNECTED）** | 5,234 + 47 + 27 用例全绿 |
| 阶段 5 Playwright E2E | **0 失败** | 若出现 `Flaky`（重试后通过），需记录并转开发排查时序竞态 |
| 关于报告中的 **`12 跳过`** | **属于正常设计，非漏测** | 来自 `e2e/code-block-line-start-ime.spec.ts`：Chromium 下执行 12 条原生 CDP IME 用例并自动跳过 12 条非 Chromium 模拟用例；在 Firefox/WebKit 下反之 |

### 3. 已验证参考基线（Chromium · macOS）

| 套件与模式 | 验证状态 | 构建门禁 | 单测统计 | E2E 统计 | 总耗时 |
| :--- | :---: | :--- | :--- | :--- | ---: |
| `smoke`（Zone.js） | ✅ PASS | 15 入口通过 | Editor 5,230+ · Agent 47 · Scripts 23+ | 85/97 通过 · 0 失败 · 12 跳过 | ~7m 24s |
| `zoneless`（纯 Zoneless） | ✅ PASS | 15 入口 · 10 门禁 + Zoneless 构建 | Editor 5,234 · Agent 47 · Scripts 27 | 134/146 通过 · 0 失败 · 12 跳过 | ~12m 44s |
| `core`（Zone.js，10 域精选） | ✅ PASS | 15 入口通过 | Editor 5,230+ · Agent 47 · Scripts 23+ | 452/464 通过 · 0 失败 · 12 跳过 | ~21m 09s |

> 注：`core` 基线为新增 `zoneless-compat.spec.ts` 等少量新用例前的完整实测记录（当前 `core` 套件共 62 个 spec，用例数略高于 464）。

---

## 六、失败排查与缺陷提单规范

### 1. 遇到失败怎么定位

1. **先看 `report.md` 底部“失败详情”**：快速区分是构建门禁失败、单测断言失败，还是 E2E 交互失败。
2. **构建/单测失败**：打开 `logs/01-build-and-gates.log` 或 `logs/02-unit-editor.log`，查看具体报错文件和错误栈。
3. **E2E 失败**：
   - 先看 `logs/05a-e2e-parallel.log` 或 `logs/05b-e2e-isolated.log` 的具体断言差异；
   - 到 `playwright-artifacts/<parallel|isolated>/<失败用例目录>/` 找到 `trace.zip`，执行以下命令打开图形化回放（可逐帧查看截图、DOM 快照、Console 报错与网络请求）：
     ```bash
     pnpm exec playwright show-trace output/editor-verification/<runId>/playwright-artifacts/parallel/<用例目录>/trace.zip
     ```
   - 单独加 `--headed` 复现确认是否稳定复现：
     ```bash
     pnpm exec playwright test <失败spec路径> -g "<失败用例名>" --project=chromium --headed
     ```

### 2. 常见环境问题速查

- **提示找不到 Chromium / Chrome**：运行 `pnpm exec playwright install chromium`，或显式设置 `CHROME_BIN` / `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`。
- **8081 端口已启动旧服务担心冲突**：脚本会自动检测 `8081` 上运行的模式（Zone.js vs Zoneless），模式不一致时自动避让到 `8082`+；但若你修改了编辑器源码而 `8081` 跑着旧编译缓存的同模式服务，建议重启 `8081` 或先关闭它让脚本自动拉起最新构建。
- **Karma 单测偶发超时/断连**：`scripts/karma.verify.conf.cjs` 已放大心跳超时；如本机同时运行大量高负载应用导致 CPU 饥饿，建议关闭重型占用后用 `--only unit` 复跑。

### 3. 测试提单必附信息清单

自动化发现真实缺陷时，提单请附上以下 5 项，开发可直接秒级复现：

1. **验证上下文**：`Run ID`、Git 分支与 Commit SHA、运行时模式（Zone.js 还是 `--zoneless`）、浏览器及操作系统；
2. **报告文件**：对应 `output/editor-verification/<runId>/report.md`；
3. **失败用例与复现命令**：具体 `.spec.ts` 文件路径、用例标题及单跑命令；
4. **现场证据**：对应阶段的 `.log` 日志；若为 E2E 失败，务必附上 `playwright-artifacts/` 下的 **`trace.zip`**；
5. **复现频率**：单跑 3 次（加 `--repeat-each=3`）确认必现还是偶现（Flaky）。

---

## 七、已知外部限制与必须人工补测清单

### 1. 当前已知外部阻塞项（非编辑器本身缺陷）

- **`e2e/material-settings-scroll.spec.ts` 中的 2 条颜色选择器「更多颜色」用例**：
  - **现象**：在 Zone.js 和纯 Zoneless 模式下均会失败，点击“更多颜色”后焦点未落入取色面板（停留在 `BODY`）。
  - **根因**：外部组件库 `@cses/ui@4.37.7` 的 `CsColorPickerPanelComponent.focusPanelTarget()` 使用 `queueMicrotask` 聚焦，早于 Angular 移除模板上的 `[attr.inert]`，导致 Chromium 拒绝聚焦。
  - **当前处理**：该文件未加入 `smoke` / `zoneless` / `core` 门禁（但运行 `full` 全量套件时仍会被扫到，请知悉）；其中属于 BlockCraft 自身的日期弹窗聚焦能力已由 `e2e/zoneless-compat.spec.ts` 独立覆盖。待 `cses-ui` 修复升级后再重新纳入核心门禁。

### 2. 自动化无法替代、发版前仍须人工/客户端补测的 6 类高风险项

1. **真实操作系统输入法（IME）**：macOS 原生、搜狗、微信输入法、Windows 微软拼音等在正文、代码块、表格、文本框中的连续拼写、选词、回删与取消上屏。
2. **跨浏览器排版与真实打印导出**：Safari（WebKit）、Firefox 的字体渲染、光标定位、分页断页与真实打印预览/PDF 导出观感。
3. **宿主集成与 Tauri 桌面端验收（`cses-client`）**：文档库目录树切换、鉴权与权限降级（只读/可评/可编）、统一预览与文件下载、多窗口切换及桌面快捷键冲突。
4. **真实服务端多人协同与弱网恢复**：多账号真机编辑、断网重连合并、刷新落库一致性、历史版本回滚。
5. **超长真实业务文档体感性能**：含大量表格/图片/浮动对象/代码块的真实业务文档快速滚动、持续输入与长时间编辑后的内存占用。
6. **手工视觉回归用例**：空闲预取视觉稳定性用例 `e2e/idle-prefetch-visual.spec.ts` 默认不进入自动化套件，涉及虚拟滚动/空闲预取改动时请单独执行：
   ```bash
   pnpm test:e2e:idle-prefetch:visual
   ```
