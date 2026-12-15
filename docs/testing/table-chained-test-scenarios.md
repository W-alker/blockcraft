# BlockCraft 表格 60 场景连贯测试与验收手册

> **适用仓库**：`blockcraft`（`@ccc/blockcraft`）  
> **适用对象**：测试工程师（QA）、前端开发、发版验收负责人  
> **关联自动化套件**：
> - 内核 60 场景连贯单测（Karma）：`packages/editor/framework/modules/table/table-chained-scenarios.spec.ts`
> - 真实浏览器连贯 E2E（Playwright）：`e2e/table-chained-lifecycle.spec.ts`

---

## 一、设计目标与连贯演进主线

传统表格测试往往“单步测完即重置”，难以暴露累积性结构错位、隐藏格冗余堆积、列宽漂移、断头迁移失效、Undo 链断裂与并发发散。本手册围绕**同一张持续演进的表格**设计 **60 个首尾相接的连贯场景（`T01`–`T60`）**，每一步直接承接上一步遗留的真实合并拓扑、样式、列宽模式与 Undo 栈：

```mermaid
flowchart LR
    C1["第1章 T01-T06<br/>创建与基础编辑<br/>3×3 → 4×3"]
    C2["第2章 T07-T14<br/>二维合并与扩合拆分<br/>4×3 (4个交错合并)"]
    C3["第3章 T15-T24<br/>穿越增删与断头迁移<br/>4×3 → 6×5 → 4×3"]
    C4["第4章 T25-T31<br/>闭包复制与拖排<br/>4×3 → 5×4"]
    C5["第5章 T32-T39<br/>列宽/全屏/缩放/分页<br/>5×4 (视觉与几何)"]
    C6["第6章 T40-T46<br/>剪贴板与跨源防腐<br/>5×4 (裁剪/往返)"]
    C7["第7章 T47-T51<br/>只读锁/修订/虚拟化<br/>5×4 (安全边界)"]
    C8["第8章 T52-T56<br/>双端 CRDT 并发自愈<br/>Peer A ⇄ Peer B"]
    C9["第9章 T57-T60<br/>存量兼容/修复/孤儿GC<br/>闭环审计"]

    C1 --> C2 --> C3 --> C4 --> C5 --> C6 --> C7 --> C8 --> C9
```

---

## 二、快速执行命令（自动化回归）

在仓库根目录执行（需 Node `v22.19.0+`）：

```bash
# 1. 运行 60 场景 Karma 内核连贯测试（全量 T01–T60，含双端 CRDT 与孤儿 GC，~0.3s 执行）
pnpm exec ng test editor --watch=false --browsers=ChromeHeadless \
  --include="packages/editor/framework/modules/table/table-chained-scenarios.spec.ts"

# 2. 运行 Playwright 真实浏览器连贯 E2E（含单表全生命周期 + T38 跨页续片，~14s）
pnpm exec playwright test e2e/table-chained-lifecycle.spec.ts --project=chromium --workers=1

# 如本机未下载 Playwright 内置浏览器，可指定系统 Chrome：
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  pnpm exec playwright test e2e/table-chained-lifecycle.spec.ts --project=chromium --workers=1

# 可视化回放（观察真实鼠标拖选、拖排、浮层与跨页续片）
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  pnpm exec playwright test e2e/table-chained-lifecycle.spec.ts --project=chromium --workers=1 --headed
```

### 已实测通过基线（Chromium · macOS · 2026-12-15）

| 套件 | 命令定位 | 覆盖范围 | 实测结果 |
| :--- | :--- | :--- | :--- |
| 内核连贯单测 | `table-chained-scenarios.spec.ts` | `T01`–`T60` 全 60 步连续演进 + 每步 7 条不变量 | **1 / 1 SUCCESS（60/60 步通过，0.23s）** |
| 真实浏览器连贯 E2E | `e2e/table-chained-lifecycle.spec.ts` | 单表 DOM+模型全生命周期 + `T38` 跨页合并续片 + 合并/增删/多轮 Undo-Redo 选区映射回归 | **3 / 3 PASSED（17.8s，0 `pageerror`）** |

---

## 三、每步必查的 7 条不变量守卫（通用验收红线）

无论人工走查还是自动化执行，**每个场景完成后均须同时满足以下 7 条不变量**：

| 守卫编号 | 维度 | 具体检查标准 |
| :---: | :--- | :--- |
| **INV-1** | 投影健康 | `TableModelGrid.fromLiveDoc(doc, tableId).isValid === true`（并发自愈前瞬态窗口内 `isStructurallyUsable === true`） |
| **INV-2** | 严格矩形 | `rows.length === R`，每行物理单元格数严格等于 `C`，无锯齿行、无重复子块 ID |
| **INV-3** | 列宽同步 | `table.props.colWidths.length === C`，各项有限且 `>= 50`；`table.colLength === C` |
| **INV-4** | 合并闭环 | 可见主格覆盖矩形不越界、互不重叠；被覆盖从格 `display === 'none'` 且无 `rowspan`/`colspan`；无孤立隐藏格 |
| **INV-5** | 属性规范 | 全表不存在冗余 `rowspan === 1`、`colspan === 1`、`display === null`；新建行不自动写无用的 `height: 60` |
| **INV-6** | 子块洁净 | 所有**可见格** `children.length >= 1`（零 0-子块死格）；所有**新产生或修复后的隐藏格** `children.length === 0`（零空段落冗余） |
| **INV-7** | 守恒与同步 | 非主动删除/清空的文本 100% 留存；已挂载 DOM `tr/td`、`rowspan/colspan`、`display: none` 与模型投影一致；零未捕获异常 |

---

## 四、60 个连贯测试场景明细（`T01`–`T60`）

### 第 1 章：创建、基础富文本与键盘导航链（`T01`–`T06`）

> **状态流转**：无表 → `3×3`（`auto` 列宽）→ `4×3`（含多段落、列表、标题行列与单元格样式）

| 编号 | 场景名称 | 操作步骤与触发入口 | 预期视图与模型结果 | 防回归焦点 |
| :---: | :--- | :--- | :--- | :--- |
| **T01** | 创建 3×3 表格并校验初始规范 | 通过 `/表格` 或 `TableBlockSchema.createSnapshot(3, 3)` 插入表格 | 维度 `3×3`，`columnSizing: 'auto'`，`colWidths: [100,100,100]`；3 行 `props` **不含 `height: 60`**；9 格各含 1 空段落 | 消除默认冗余 `height: 60`；`auto` 初始契约 |
| **T02** | 多类型单元格内容填充 | 写入第 0 行 `A1`/`B1`/`C1`；`(1,0)` 写 `A2-P1` + `A2-P2`（加粗）；`(1,1)` 插入无序列表 `B2-List`；`(1,2)` 写 `C2`；第 2 行写 `A3`/`B3`/`C3` | 所有文本与列表块正常落盘，普通编辑不触发结构守卫重写 | 常规编辑零额外结构扫描开销 |
| **T03** | `Tab` 顺向跨格与尾格自动加行 | 光标置 `(2,1)` 按 `Tab` 到 `(2,2)`，再按 `Tab`（或末行「下方插入行」）新增第 3 行，输入 `A4`、`B4` | 表扩为 `4×3`，`colWidths.length === 3`，新增行无 `height: 60` | 尾格加行统一经单写口落盘 |
| **T04** | `Shift+Tab` 与方向键跨格/多段穿越 | 从 `(3,1)` 逆向至 `(3,0)`，再向上穿越 `(2,0)` 与多段格 `(1,0)`，向右进 `(1,1)` | 导航流畅不越界，不跳过多段落格内首尾段 | 单元格边界导航与 `TableModelGrid` 索引一致 |
| **T05** | `Cmd/Ctrl+A` 渐进全选与 `Escape` 退出 | 多段格 `(1,0)` 连续按 `Cmd/Ctrl+A` 升级至整表选区，按 `Escape` 退出 | 选区逐级升级且回退不删内容、不丢焦点 | 单元格级与表格级选区状态转换 |
| **T06** | 标题行/列与区域颜色、对齐样式设置 | 设第 0 行为「标题行」、第 0 列为「标题列」；选中 `(1,1)~(2,2)` 设背景色 `#FFF3CD`、字色 `#333333`、水平居中与垂直居中 | `rowHead: true, colHead: true`，样式持久化且不触发结构重组 | 单元格视觉属性独立持久化（后续验证断头样式迁移） |

---

### 第 2 章：复杂二维合并、隐藏格瘦身与嵌套扩合链（`T07`–`T14`）

> **状态流转**：`4×3`（无合并）→ 四重交错合并 `M1=(0,1)[1×2]`、`M2=(1,0)[2×1]`、`M3=(1,1)[2×2]`、`M4=(3,0)[1×2]`

| 编号 | 场景名称 | 操作步骤与触发入口 | 预期视图与模型结果 | 防回归焦点 |
| :---: | :--- | :--- | :--- | :--- |
| **T07** | 横向合并表头（1×2） | 拖选 `(0,1)~(0,2)`，点击浮动工具栏「合并单元格」 | `(0,1)` 为 `colspan: 2`（无 `rowspan`），保留 `B1`/`C1`；`(0,2)` 为 `display: 'none'` 且 **`children: []`** | 决策 2 隐藏格零子块；不写 `rowspan: 1` |
| **T08** | 纵向合并首列（2×1）与跳过隐藏格 | 拖选 `(1,0)~(2,0)` 右键点「合并单元格」；导航跳过隐藏格 `(2,0)` | `(1,0)` 为 `rowspan: 2`（保留 `A2-P1`/`A2-P2`/`A3`），`(2,0)` 为 `display: 'none', children: []` | 右键与工具栏共用 `TableCommandService` |
| **T09** | 二维矩形合并（2×2）与样式继承 | 拖选 `(1,1)~(2,2)` 点击「合并单元格」 | `(1,1)` 为 `2×2` 主格，保留背景色/对齐并按序汇聚 4 格内容；3 个从格全为 `display: 'none', children: []` | 2D 合并单事务汇聚内容与瘦身 |
| **T10** | `Shift+Click` 跨越合并格矩形自动外扩 | 先选 `(3,1)` 再按 `Shift` 点 `M3=(1,1)` | 选区自动外扩为 `(1,1)~(3,2)`（完整包含 `M3` 不半截切开） | 合并矩形选区闭包外扩 |
| **T11** | 包含既有 2×2 合并格的二次扩合（→ 3×2） | 对 `(1,1)~(3,2)` 点击「合并单元格」 | `M3` 升级为 `(1,1)[3×2]` 吸纳 `B4`，5 个从格全为 `display: 'none', children: []` | 二次扩合不残留旧主格 `rowspan`/`colspan` |
| **T12** | 拆分二维大合并格（3×2 → 6 独立可见格） | 右键 `M3=(1,1)` 点「拆分单元格」；点击原隐藏格 `(2,2)` 输入真实文本 | `(1,1)` 移除 span（不写 `1`）；其余 5 格清除 `display`（不写 `null`）且**自动补齐各 1 个空段落**可直接打字 | 零子块隐藏格拆分后自动恢复可编辑段落 |
| **T13** | 重建四重交错合并拓扑 | 合并 `(1,1)~(2,2)` 重建 `M3`；合并 `(3,0)~(3,1)` 创建 `M4` | `4×3` 含 4 个合法闭合合并格 `M1`–`M4` | 交错合并基线 |
| **T14** | 区域选区按 `Backspace` 清空内容 | 选中覆盖 `M4=(3,0)[1×2]` 与 `(3,2)` 按 `Backspace`，再填入新标记 | 仅清空内容并各自保底 1 个空段落，`M4` 合并结构不塌陷、隐藏格仍为 `children: []` | `hasContent`/`clearContent` 零死格保护 |

---

### 第 3 章：穿越合并格的增删行列与“断头”迁移链（`T15`–`T24`）

> **状态流转**：`4×3` → `5×3` → `5×4` → `6×5` → `5×5` → `5×4` → `4×4` → `4×3` → `2×3` → Undo/Redo 回 `4×3`

| 编号 | 场景名称 | 操作步骤与触发入口 | 预期视图与模型结果 | 防回归焦点 |
| :---: | :--- | :--- | :--- | :--- |
| **T15** | 穿越纵向合并中段插入行（Row 2） | 在第 2 行上方插入行（位于 `M2`/`M3` 内部） | 表扩为 `5×3`；`M2`/`M3` 的 `rowspan` 自动膨胀为 `3`，新行 3 格为 `display: 'none', children: []` | 跨行合并插行自动补隐藏空格 |
| **T16** | 穿越横向合并中段插入列（Col 2） | 在第 2 列左侧插入列（穿越 `M1`/`M3`，不穿越 `M4`） | 表扩为 `5×4`，`colWidths.length === 4`；`M1`/`M3` 的 `colspan` 膨胀为 `3`，`(4,2)` 独立可见 | 实时读取 Yjs 避免滞后 `props` 错位 |
| **T17** | 表尾加行与表尾加列 | 依次末尾追加 1 行与 1 列并填标记 | 表扩为 `6×5`，`colWidths.length === 5`，4 个合并格无漂移 | 边界增删不误伤合并 |
| **T18** | 删除合并格中段行（Row 2） | 选中第 2 行执行「删除行」 | 表缩为 `5×5`；`M2`/`M3` 缩回 `rowspan=2`，内容完好 | 中段删行准确扣减 `rowspan` |
| **T19** | 删除合并格中段列（Col 2） | 选中第 2 列执行「删除列」 | 表缩为 `5×4`，**`colWidths.length` 精确减 1 为 `4`** | 根治原 `deleteColumns` 重复 `colWidths.splice` 缺陷 |
| **T20** | **高危：断头删行（Row 1）** | 删除第 1 行（切掉 `M2`/`M3` 主格首行） | 表缩为 `4×4`；新头部 `(1,0)`、`(1,1)[1×2]` **完整承接原主格非空内容与背景色/对齐样式**，无 0 子块死格 | 决策 1 断头删行无损迁移 |
| **T21** | **高危：断头删列（Col 1）+ 尾列裁切** | 删除第 1 列（切掉 `M1`/`M3'` 主格首列与 `M4` 尾列） | 表缩为 `4×3`，`colWidths.length === 3`；新头部完整迁移内容与样式，全表 12 格独立且无 `colspan: 1` | 决策 1 断头删列与去尾列原子共存 |
| **T22** | 跨多行整块删除二维合并格 | 合并 `(2,1)~(3,2)` 为 `2×2`，再整块删除第 2~3 行 | 表缩为 `2×3`，无越界或负 span 残留 | 整块合并跨多行删除 |
| **T23** | 深度连续 Undo / Redo 穿越断头删除 | 连续撤销回退至 `T20` 前（`5×4`），再重做回到 `T21` 后（`4×3`） | 每步原子恢复维度、`colWidths`、合并拓扑与原主格内容样式 | 单事务提交与 `DocUndoManager` 原子性 |
| **T24** | 删空全部行删除整表 + 立即撤销 | 全选所有行点击「删除行」→ 按 1 次 Undo | 全删移除整表不留空壳；Undo 1 步完整恢复 `4×3` 表格与 DOM | 删尽行自动删表与单步恢复 |

---

### 第 4 章：行列复制、合并闭包与拖排/菜单移动链（`T25`–`T31`）

> **状态流转**：`4×3`（构建连锁闭包 `{1,2,3}`）→ `5×3` → `8×3`（Undo回 `5×3`）→ `5×4`

| 编号 | 场景名称 | 操作步骤与触发入口 | 预期视图与模型结果 | 防回归焦点 |
| :---: | :--- | :--- | :--- | :--- |
| **T25** | 构建连锁合并闭包基线 | 合并 `H1=(0,0)[1×2]`、`V1=(1,0)[2×1]`、`B1=(2,1)[2×2]` | 行 `{1,2,3}` 形成连锁闭包，网格合法 | 复杂合并闭包基线 |
| **T26** | 复制含横向合并的独立表头行 | 点击第 0 行抓手 →「复制行」 | 扩为 `5×3`，新第 1 行克隆 `H1` 合并结构与内容，隐藏格 `children: []`，全部 ID 唯一 | `menuDuplicate` 委托单写口规范克隆 |
| **T27** | 复制连锁闭包多行组 + 单步 Undo | 选中第 2 行触发闭包 `{2,3,4}` 复制行（→ `8×3`），再按 1 次 Undo | 复制出完整闭包 `V1-Copy`/`B1-Copy`；Undo 1 步回退至 `5×3` | 闭包行复制原子性与单步撤销 |
| **T28** | 新增独立列并向左移动至列 0 | 末尾加列（`5×4`）并设差异化 `colWidths`，将该列移至列 0 | 列内容与 `colWidths` 同步前移，右侧 4 个合并格平滑右移 1 列 | `reorderColumns` 委托 `TableCommandService` |
| **T29** | 含跨列合并闭包的多列拖拽重排 | 将列闭包 `{1,2,3}` 整组移至列 0 之前 | 整组前移，`Solo` 列回列 3，`colWidths` 同步置换，仅 1 条 Undo | 多列闭包跨行同步重排 |
| **T30** | 行拖拽跨越连锁闭包 | 拖拽第 0 行跨越 `{1,2,3}` 闭包落至表尾 | 落点吸附闭包外侧，原 `H1` 移至末行，不撕裂 `V1`/`B1` | 行重排防撕裂合并闭包 |
| **T31** | 拖拽取消（`Escape`）与无操作落点 | 拖行悬停观察落点预览线后按 `Escape` 取消（或原位释放） | 零 Yjs 写入、快照逐字节不变、Undo 栈不变、预览线清空 | 拖排取消零副作用 |

---

### 第 5 章：列宽模式、自适应、缩放、全屏与跨页分页链（`T32`–`T39`）

> **状态流转**：保持 `5×4` 复杂合并结构，覆盖全部列宽模式、全屏缩放、文档缩放与跨页续片

| 编号 | 场景名称 | 操作步骤与触发入口 | 预期视图与模型结果 | 防回归焦点 |
| :---: | :--- | :--- | :--- | :--- |
| **T32** | `auto` 模式下长文本撑宽零回写 | 启用 `columnSizing: 'auto'`，写入 60 字长文本 | `columnSizing` 保持 `'auto'`，`colWidths` 不自动回写 Yjs、不增 Undo | 自动列宽不污染协同与 Undo |
| **T33** | 手动拖宽切固定列宽 + 50px 下限 + Undo | 切固定列宽并测试 `< 50px` 钳制；Undo 1 步验证恢复 `auto`，再 Redo | 最小列宽钳制 `>= 50px`；Undo 原子恢复 `auto` 与旧宽度 | `auto` ↔ 固定列宽单步原子切换 |
| **T34** | 单列/多列「适应宽度」（`fitColumnWidths`） | 双击列边界或调用 `fitColumnWidths` | 仅更新目标列宽，跨列合并格不扭曲单列宽度 | 合并格下的列宽自然测量 |
| **T35** | 「均分列宽」→「智能调整列宽」→「自动列宽」 | 依次执行均分、`optimizeColumnWidths`、`setAutoColumnWidths` 并回退一步 | 全程 `colWidths.length === C`、各项 `>= 50` | 三种列宽算法连续衔接 |
| **T36** | 全屏展开态缩放 + 顶部工具栏增删列 | 进入全屏、点击「放大」、点顶部工具栏「右侧插入列」→ 光标移入新列点「删除列」→ 退出全屏 | 局部 zoom 下坐标换算精准，退出全屏恢复普通流与全部原列内容 | 全屏坐标换算与顶部工具栏单写口 |
| **T37** | 文档视图缩放（`doc.viewScale = 0.7`）框选与右键对齐 | 文档缩至 `70%`，选中单元格右键悬停「对齐方式」点「右对齐」，恢复 `100%` | 浮层定位贴合视觉格，模型与 DOM 对齐属性同步更新 | `transform: scale()` 与表格选区/浮层兼容 |
| **T38** | 分页模式跨页合并续片与热增删行 | 启用分页使 10×2 高合并格跨越页缝（覆盖格 `children: []`）；验证跨页续片节点渲染，在分页态末尾加行再删行 | 存在 `tr.bc-pagination-spacer` 与 `[data-bc-pagination-master-cell-id]` 续片，零报错，热增删行后结构完整 | 决策 2 零子块隐藏格与分页续片完全兼容 |
| **T39** | 禁用浮动条（`tableToolbar.enabled = false`）右键兜底 | 关闭表格浮动条配置，通过右键菜单执行「下方插入行」并 Undo | 浮动条隐藏时右键结构编辑完整可用 | 工具栏开关与写口解耦 |

---

### 第 6 章：剪贴板复制、剪切、跨源粘贴与防污防腐链（`T40`–`T46`）

> **状态流转**：保持主表 `5×4`，压测边界裁剪粘贴、剪切保底、畸形 HTML、TSV、非法嵌套子块、异步漂移锚定与多适配器往返

| 编号 | 场景名称 | 操作步骤与触发入口 | 预期视图与模型结果 | 防回归焦点 |
| :---: | :--- | :--- | :--- | :--- |
| **T40** | 区域原生复制并粘贴至底边（边界安全裁剪 + 单步 Undo） | 复制 2×2 子表粘贴于末行 `(4,2)`，校验后 Undo 1 步 | 按现有 `5×4` 边界安全裁剪填入 `(4,2)`/`(4,3)`，不越界写坏表尾；Undo 1 步恢复原内容 | 表格粘贴写前完整计划与边界安全裁剪 |
| **T41** | 区域剪切（`Cmd/Ctrl+X`）+ 原位粘回 | 剪切 `(0,2)~(1,3)` 核验后原位粘回 | 剪切清空可见格并保底各 1 空段落，粘回后内容完整还原 | 剪切清空不制造 0 子块死格 |
| **T42** | 粘贴畸形外部 HTML（稀疏 + 越界 `rowspan="99"` + `colspan="1"`） | 粘贴含 `colspan="2" rowspan="99"` 与第 2 行 3 个 `<td>` 的畸形 HTML 表格 | 经 W3C 二维占用表无损展开为严格矩形 `2×5` 合法表，越界裁剪、零字丢失、隐藏格 `children: []`、无 `1` 冗余 | 根治原 `html.ts` 缺失 Schema、乱 `splice` 与越界问题 |
| **T43** | 粘贴 Excel/TSV 制表符矩阵至角落（边界安全裁剪 + Undo） | 粘贴 `3×2` TSV 于 `(3,3)`，校验后 Undo 1 步 | 经 `createTableSnapshotFromMatrix` 规范化后安全填入 `(3,3)`/`(4,3)`，不破坏相邻 `B1` 合并格；Undo 恢复 | TSV 粘贴规范化与不越界保护 |
| **T44** | 粘贴含 Schema 禁止嵌套子块（`table` 内嵌于 `table-cell`） | 构造非法嵌套快照触发 `TableBlockBinding._fillTableFromSnapshot` | 写前经 `isValidChildrenForInstance` 预过滤非法子块（滤空兜底补空段落），绝不删空后抛错留死格 | 写前 Schema 预校验防半截写入 |
| **T45** | 异步粘贴解析期间顶部插行导致旧下标漂移 | 记录 `(2,3)` 的稳定 `startCellId`；在异步落盘前顶部插 1 行使其移至 `(3,3)` | `_resolveParsedTablePasteTarget` 按 `startCellId` 重定位至 `[3,3]`，精确写入目标格 | 异步剪贴板粘贴稳定 ID 锚定 |
| **T46** | HTML / Markdown（GFM 锯齿行）/ YNE（`height: 40`）往返校验 | 执行三路适配器导出/导入并全量校验不变量 | HTML 导出无冗余 `colspan="1"`/`rowspan="1"`；GFM 锯齿行自动对齐矩形；YNE 保留显式行高 `40` 且隐藏格 `children: []` | 决策 3 显式行高兼容 + 适配器全量防腐 |

---

### 第 7 章：权限锁、只读保护与修订追踪兼容链（`T47`–`T51`）

> **状态流转**：保持主表 `5×4`，验证持久单元格锁、副本脱锁、修订追踪旁路与虚拟化离屏 Model-First 读写

| 编号 | 场景名称 | 操作步骤与触发入口 | 预期视图与模型结果 | 防回归焦点 |
| :---: | :--- | :--- | :--- | :--- |
| **T47** | 单元格持久只读锁原子拦截全部跨格结构写操作 | 锁定 `B1=(2,1)`；依次尝试删第 2 行、删第 1 列、合并、拖排、清空该格；并核验右键菜单隐藏结构动作 | 全部写操作优雅返回 `false`/`{mutated: false}` 且快照零变更，右键隐藏破坏项 | 只读锁事务前原子拦截不留半截事务 |
| **T48** | 局部锁定时允许操作表内未锁定行 | 保持 `B1` 锁定，末尾新增第 5 行写入文本后再删除该第 5 行 | 未锁定行增删正常执行，`B1` 锁状态完整留存 | 权限拦截粒度精准不误杀 |
| **T49** | 复制含锁表格自动剥离 `meta.lock` | 复制含锁主表生成副本并编辑副本中对应单元格，随后删副本并解锁主表 | 副本全部 `meta.lock` 已剥离可编辑；主表解锁后恢复可写 | 剪贴板复制脱锁契约 |
| **T50** | 修订追踪（Track Changes）下混合改字 + 结构增删合并 | 开启 `doc.revisions` 追踪，格内改字并连续执行插列、合并、删列 | 格内文本正常记录修订；结构操作经 `runWithoutTracking()` 物理落盘，**零幽灵行/列残留** | 根治修订追踪与表格删行列冲突 |
| **T51** | 虚拟化离屏态（`vm.get() === undefined`）纯 Model 读写 | 在表格组件未挂载/已卸载状态下通过 `TableCommandService` 执行插行、合并、删行 | 纯 Model 路径与本地事务尾守卫完整生效，全部不变量通过 | Model-First 不依赖 Angular 组件实例 |

---

### 第 8 章：双端 Yjs CRDT 并发冲突与模型层自愈收敛链（`T52`–`T56`）

> **状态流转**：从 `T51` 结束态通过 `Y.encodeStateAsUpdate` 派生 Peer A 与 Peer B，连续 5 轮真实并发冲突并验证双端完全收敛

| 编号 | 场景名称 | 操作步骤与触发入口 | 预期视图与模型结果 | 防回归焦点 |
| :---: | :--- | :--- | :--- | :--- |
| **T52** | 并发 1：Peer A 插行 × Peer B 插列 | 断网下 A 插行、B 插列，随后互换 Yjs update | 双端经模型层 `TableInvariantReconciler`（`ORIGIN_SYSTEM_REPAIR`）自动补齐缺格并统一 `colWidths`，最终双端完全一致 | 模型层自愈覆盖离屏表且不入 Undo |
| **T53** | 并发 2：双端重叠合并不同区域（内容零丢失） | 断网下 A 合并含 `Alpha` 区域，B 重叠合并含 `Beta` 区域，随后同步 | 阅读序胜出主格自动吸纳让位格 `Beta`，让位格收敛为 `display: 'none', children: []`，**双端一致且零字丢失** | 决策 4 重叠冲突零丢失仲裁 |
| **T54** | 并发 3：A 删列 × B 跨该列合并 + 调该列宽 | 断网下 A 删末列，B 跨末列合并并改末列宽，随后同步 | 越界 `colspan` 自动裁剪、`colWidths` 自动对齐物理列数，双端 `isValid === true` | `colWidths` LWW 漂移与越界合并收敛 |
| **T55** | 并发 4：远端重复 cell ID + 孤立隐藏格竞态 | 远端并发注入行内重复 cell ID 与孤立 `display: 'none'` 格 | `ChildrenRepairer` 先去重 → `TableInvariantReconciler` 后恢复孤立隐藏格并补空段落 | 双修复器微任务时序严格编排 |
| **T56** | 连续 5 轮高频并发冲击校验收敛感知熔断 | 短时间内连续 5 轮交错并发插行/插列/删列/删行并同步 | 每轮健康后重置未收敛计数，5 轮全部正常收敛不误触发熔断 | 收敛感知熔断防误杀与防乒乓 |

---

### 第 9 章：存量脏数据兼容、显式修复与孤儿块安全 GC 收尾链（`T57`–`T60`）

> **状态流转**：验证旧快照零标脏加载、一键显式修复、有历史保护拒删与离线安全 GC 闭环

| 编号 | 场景名称 | 操作步骤与触发入口 | 预期视图与模型结果 | 防回归焦点 |
| :---: | :--- | :--- | :--- | :--- |
| **T57** | 存量旧版健康表格冷加载零标脏 | 加载旧版合法快照（隐藏格含 1 空段落、行含 `height: 60`） | 正常渲染与交互，**初始化期间触发 0 次 Yjs 写入** | 决策 2/3 旧文档零迁移兼容、打开不标脏 |
| **T58** | 右键「修复表格」（`repairTableNow`）一键抢救脏表 | 构造含越界重叠 `colspan: 9`、孤立隐藏格、冗余 `rowspan: 1`、`colWidths` 缺项的脏表并触发修复 | 单事务修复全部缺陷（重叠内容零丢失迁移、隐藏格瘦身 `children: []`），支持 1 步 Undo 回退 | 决策 4 显式修复入口与单步可撤销 |
| **T59** | 远端并发孤儿残留诊断与有 Undo 历史时安全拒删 | 注入远端并发解绑遗留的不可达孤儿表，在 Undo 栈非空时调用 `collectUnreachableTableBlocks` 与 `pruneUnreachableTableBlocks` | 诊断精准识别孤儿表及全部后代且零写入；无 `force` 清理返回 `{ pruned: false, skippedReason: 'history-active' }`，原有 Undo 仍可正常还原 | 决策 5 在线协同与撤销历史保护 |
| **T60** | 离线安全清理孤儿块（保护修订引用子树）+ 导出重加载终审 | 同时存在未引用孤儿表与被 `bc:revisions` 引用的孤儿表，调用 `pruneUnreachableTableBlocks(doc, { force: true })`；随后移除引用清零并 `exportSnapshot()` 重载到新 `Y.Doc` | 未引用孤儿彻底清理、修订引用子树被完整保护；二次清理后 `allOrphanIds.length === 0`；导出重载后全表通过全部 7 条不变量 | 决策 5 离线压缩闭环与导出完整性 |

---

## 五、实机结合验证指南（10 分钟高危探索 + DevTools 一键体检）

> **分工原则**：不要在实机里机械重做全部 60 步。60 步连贯结构演进与 CRDT 逻辑收敛已由 Karma / Playwright 自动化回归兜底；**实机测试（Playground / `cses-client` / Tauri macOS & Windows / 真实多端协同）聚焦自动化无法替代的 6 类真实环境风险**：系统级 IME 输入法、真实指针手速、跨内核与 DPI 缩放、真实跨应用剪贴板、真实 WebSocket 弱网并发、宿主长文档虚拟滚动与存量老文档冷打开。

### 5.1 10 分钟实机高危探索清单（`R01`–`R08`）

建议在同一张持续演进的表格上按顺序串完以下 8 个阶段，**每完成 2~3 个阶段在 DevTools 控制台执行一次 5.2 节的巡检脚本**，同时核验“肉眼视觉正常 + 底层模型零损坏”：

| 阶段 | 实机验证焦点 | 对应编号 | 操作步骤（真机/真宿主） | 重点肉眼观察项（易漏缺陷） |
| :---: | :--- | :---: | :--- | :--- |
| **R01** | 系统中文 IME 边界输入 | `T01`–`T04` | 新建 3×3 表，用系统中文输入法在单元格内打字；在**拼音候选未上屏状态**下分别按 `Tab`、方向键、`Enter`、`Cmd/Ctrl+Z` | 不吞字、不重复上屏、不丢焦点、跨格不把候选词带进相邻格 |
| **R02** | 交错合并 + 多入口穿越增删 + 断头迁移 | `T07`–`T21` | 拖选建 `1×2`、`2×1`、`2×2` 合并并上背景色与文本；交替用**行/列抓手、浮动工具栏、右键菜单**执行中段插行插列、断头删行（删 `2×1`/`2×2` 主格首行）、断头删列；随后直接点击迁移后的新主格用中文 IME 输入 | 原主格文字与背景色完整迁移到新主格；无点不进去的 0-子块死格；隐藏格无错位重影 |
| **R03** | 高频连点 + 连续 Undo/Redo 选区映射压测 | `T23`–`T24` | 合并后快速连点增删行列，再连续狂按 `Cmd/Ctrl+Z` 与 `Cmd/Ctrl+Shift+Z` 来回穿梭 5~10 次；中途穿插点击普通单元格、点击表外正文、重新鼠标拖选 `2×2` 区域 | 选区蓝框贴合真实可见格、无隐藏格高亮、**无悬空孤儿浮动工具栏残留**、原生文本光标落点不脱离当前格 |
| **R04** | 拖排、列宽拖拽与多级缩放叠加 | `T28`–`T37` | 拖拽单行/合并闭包行跨越合并格，拖列宽压至 `< 50px`，拖到一半按 `Escape` 取消；进入全屏放大及切换文档缩放 `70%`（叠加系统 125%/150% DPI）后框选并右键调对齐 | 闭包不被撕裂、取消拖拽零变更、缩放下蓝框/行列表抓手/右键菜单定位准确 |
| **R05** | 分页跨页合并续片与热编辑 | `T38` | 切至分页视图，将含多行纵向合并的表格推过页缝，在分页态点击合并格/续片并直接末尾增删行 | 跨页续片正常渲染且选区高亮联动、增删行零控制台报错 |
| **R06** | 真实外部应用剪贴板粘贴 | `T40`–`T46` | 从本机 Excel / WPS / 飞书 / 网页直接复制含复杂合并与样式的表格，分别粘贴到表内中部、表尾角落与文档正文，随后按 1 次 Undo | 角落粘贴安全裁剪不撑坏矩形、无丢字、单步 Undo 完整还原 |
| **R07** | 双端真实 WebSocket 并发协同 | `T52`–`T56` | 开两个真实客户端窗口（可选弱网/断网重连），同时操作同一张表：① A 插行 × B 插列；② A/B 重叠合并不同区域；③ A 删末列 × B 在末列打字 | 重连同步后双端视图与底层结构完全收敛、无丢字、无协作者选区错位卡死 |
| **R08** | 宿主长文档虚拟滚动、修订与存量老文档 | `T50`–`T51`<br/>`T57`–`T58` | 在 `cses-client` 长文档里把复杂表格滚出视口再滚回后编辑并开修订追踪；打开旧版线上老文档不编辑直接检查；对测试用脏表右键点「修复表格」并 Undo | 滚回后编辑无异常、修订下删行列零幽灵残留、老文档冷打开**不标脏**、显式修复支持单步撤销 |

### 5.2 DevTools 一键 7 项不变量巡检脚本

在实机操作任意步骤后，打开浏览器 / Tauri WebView DevTools 控制台，直接粘贴执行下方脚本：

- **开发态（Playground / `cses-client` dev，或宿主挂载 `window.__BC_DOC__`）**：自动进入 **Model + DOM + Selection + 孤儿块全量模式**，完整校核 `INV-1`–`INV-7`、选区映射和 `yBlockMap` 不可达孤儿表。
- **生产打包态（`window.ng` 被剥离时）**：自动降级为 **DOM + Selection 巡检模式**，仍可检出锯齿行、合并越界/重叠、0-子块死格、冗余 span 属性、隐藏格误高亮与孤儿浮动工具栏。

```js
(() => {
  const doc =
    window.__BC_DOC__ ||
    window.ng?.getComponent?.(document.querySelector('block-craft-editor'))?.doc ||
    window.ng?.getComponent?.(document.querySelector('div.table-block'))?.doc ||
    window.ng?.getComponent?.(document.querySelector('[data-block-id]'))?.doc ||
    null;

  const mode = doc?.yBlockMap ? 'FULL (Model + DOM + Selection)' : 'DOM-ONLY (Prod Fallback)';
  const summary = [];
  const details = [];
  const getText = (el) => (el?.textContent || '').replace(/[\u200b-\u200d\ufeff]/g, '').trim();
  const escapeId = (id) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : String(id).replace(/"/g, '\\"'));

  const inspectDomSelection = (tableEl, tableId, errors) => {
    const selectedTds = Array.from(tableEl.querySelectorAll('td.table-cell-block.bc-table-cell-selected'));
    for (const td of selectedTds) {
      const isCont = td.hasAttribute('data-bc-pagination-master-cell-id');
      if (!isCont && getComputedStyle(td).display === 'none') {
        errors.push(`hidden cell ${td.dataset.blockId || '?'} carries .bc-table-cell-selected`);
      }
    }
    if (doc?.selection) {
      const sel = doc.selection.value;
      const isPointInTable = (pt) => {
        if (!pt) return false;
        if (pt.tableId === tableId || pt.blockId === tableId) return true;
        const el = pt.blockId && document.querySelector(`[data-block-id="${escapeId(pt.blockId)}"]`);
        return Boolean(el && tableEl.contains(el));
      };
      const inThisTable = Boolean(sel && (isPointInTable(sel.anchor) || isPointInTable(sel.head)));
      const focusedOnTableUi = Boolean(
        document.activeElement?.closest?.('table-structure-toolbar,table-structure-submenu,bc-table-edge-controls')
      );
      if (!inThisTable && selectedTds.length > 0 && !(sel === null && focusedOnTableUi)) {
        errors.push(`stale .bc-table-cell-selected (${selectedTds.length}) while selection is outside table`);
      }
      if (sel?.anchor?.type === 'table-cell' && sel.anchor.tableId === tableId && selectedTds.length === 0) {
        errors.push(`model has table-cell selection on ${tableId} but 0 .bc-table-cell-selected in DOM`);
      }
      if (sel?.anchor?.type === 'text' && isPointInTable(sel.anchor)) {
        const domSel = document.getSelection?.();
        const anchorNode = domSel?.anchorNode;
        const anchorEl = anchorNode?.nodeType === 1 ? anchorNode : anchorNode?.parentElement;
        const domBlockId = anchorEl?.closest?.('[data-block-id]')?.getAttribute?.('data-block-id');
        if (domBlockId && domBlockId !== sel.anchor.blockId) {
          errors.push(`native DOM caret block (${domBlockId}) !== model text selection (${sel.anchor.blockId})`);
        }
      }
    }
  };

  if (doc?.yBlockMap) {
    const reachable = new Set();
    const stack = doc.rootId && doc.yBlockMap.has(doc.rootId) ? [doc.rootId] : [];
    while (stack.length) {
      const id = stack.pop();
      if (reachable.has(id)) continue;
      reachable.add(id);
      const children = doc.yBlockMap.get(id)?.get?.('children')?.toArray?.() || [];
      for (const cid of children) {
        if (!reachable.has(cid) && doc.yBlockMap.has(cid)) stack.push(cid);
      }
    }

    const reachableTables = [];
    const orphanTables = [];
    doc.yBlockMap.forEach((yBlock, id) => {
      if (yBlock?.get?.('flavour') === 'table') {
        (reachable.has(id) ? reachableTables : orphanTables).push(id);
      }
    });

    for (const tableId of reachableTables) {
      const errors = [];
      const warnings = [];
      const yTable = doc.yBlockMap.get(tableId);
      const tProps = yTable?.get?.('props')?.toJSON?.() || {};
      const rowIds = yTable?.get?.('children')?.toArray?.() || [];
      const tableEl = document.querySelector(`div.table-block[data-block-id="${escapeId(tableId)}"]`);
      const tableComp = doc.vm?.get?.(tableId)?.instance || null;
      const isPaginated = Boolean(tableEl?.querySelector('tr.bc-pagination-spacer, [data-bc-pagination-master-cell-id]'));
      const domRows = tableEl
        ? Array.from(tableEl.querySelectorAll('tbody > tr.table-row-block'))
        : [];

      const firstRowCells = rowIds[0] ? (doc.yBlockMap.get(rowIds[0])?.get?.('children')?.toArray?.() || []) : [];
      const R = rowIds.length;
      const C = firstRowCells.length;
      const colWidths = tProps.colWidths;
      if (R === 0 || C === 0) errors.push(`empty table dimensions ${R}x${C}`);
      if (!Array.isArray(colWidths) || colWidths.length !== C) {
        errors.push(`colWidths length=${Array.isArray(colWidths) ? colWidths.length : 'invalid'}, expected ${C}`);
      } else if (colWidths.some((w) => typeof w !== 'number' || !Number.isFinite(w) || w < 50)) {
        errors.push(`invalid colWidths entry: ${JSON.stringify(colWidths)}`);
      }
      if (tableComp && tableComp.colLength !== C) {
        errors.push(`tableComp.colLength=${tableComp.colLength}, expected ${C}`);
      }
      if (tableEl && domRows.length !== R) {
        errors.push(`DOM tr.table-row-block count=${domRows.length}, expected ${R}`);
      }

      const occupied = Array.from({ length: R }, () => Array(C).fill(null));
      const seen = new Set();
      let mergeCount = 0;

      for (let r = 0; r < R; r++) {
        const yRow = doc.yBlockMap.get(rowIds[r]);
        const rProps = yRow?.get?.('props')?.toJSON?.() || {};
        if (rProps.height === 60) warnings.push(`row[${r}] has legacy default height=60`);
        const cellIds = yRow?.get?.('children')?.toArray?.() || [];
        if (cellIds.length !== C) errors.push(`row[${r}] cellCount=${cellIds.length}, expected ${C}`);
        const domCells = domRows[r] ? Array.from(domRows[r].querySelectorAll(':scope > td.table-cell-block')) : [];
        if (tableEl && domRows[r] && domCells.length !== C) {
          errors.push(`DOM row[${r}] td count=${domCells.length}, expected ${C}`);
        }

        for (let c = 0; c < cellIds.length; c++) {
          const cid = cellIds[c];
          if (seen.has(cid)) errors.push(`duplicate cellId ${cid} at (${r},${c})`);
          seen.add(cid);
          const yCell = doc.yBlockMap.get(cid);
          if (!yCell) { errors.push(`missing yCell ${cid} at (${r},${c})`); continue; }
          const props = yCell.get('props')?.toJSON?.() || {};
          const children = yCell.get('children')?.toArray?.() || [];
          const td = domCells[c];
          const isCont = td?.hasAttribute?.('data-bc-pagination-master-cell-id');

          if (props.rowspan === 1) errors.push(`redundant rowspan=1 at (${r},${c})`);
          if (props.colspan === 1) errors.push(`redundant colspan=1 at (${r},${c})`);
          if ('display' in props && props.display === null) errors.push(`redundant display=null at (${r},${c})`);

          if (props.display === 'none') {
            if (props.rowspan != null || props.colspan != null) {
              errors.push(`hidden cell (${r},${c}) retains span`);
            }
            if (children.length > 0) {
              const hasNonEmpty = children.some((childId) => {
                const yc = doc.yBlockMap.get(childId);
                return yc?.get?.('flavour') !== 'paragraph' || (yc?.get?.('children')?.toString?.() || '').length > 0;
              });
              if (hasNonEmpty) errors.push(`hidden cell (${r},${c}) holds non-empty children (${children.length})`);
              else warnings.push(`hidden cell (${r},${c}) has ${children.length} legacy empty child (expected 0 after edit/repair)`);
            }
            if (td && !isCont && getComputedStyle(td).display !== 'none') {
              errors.push(`DOM hidden cell (${r},${c}) computed display !== none`);
            }
          } else {
            if (children.length < 1) errors.push(`visible cell (${r},${c}) has 0 children (dead cell)`);
            const rs = props.rowspan || 1;
            const cs = props.colspan || 1;
            if (rs > 1 || cs > 1) mergeCount++;
            if (r + rs > R || c + cs > C) {
              errors.push(`span out of bounds at (${r},${c}) [${rs}x${cs}]`);
            } else {
              for (let rr = r; rr < r + rs; rr++) {
                for (let cc = c; cc < c + cs; cc++) {
                  if (occupied[rr][cc]) errors.push(`overlap at (${rr},${cc}) between ${occupied[rr][cc]} & ${cid}`);
                  occupied[rr][cc] = cid;
                }
              }
            }
            if (td && !isCont && !isPaginated) {
              if (rs > 1 && td.getAttribute('rowspan') !== String(rs)) {
                errors.push(`DOM rowspan mismatch at (${r},${c}): got ${td.getAttribute('rowspan')}, expected ${rs}`);
              }
              if (cs > 1 && td.getAttribute('colspan') !== String(cs)) {
                errors.push(`DOM colspan mismatch at (${r},${c}): got ${td.getAttribute('colspan')}, expected ${cs}`);
              }
            }
          }
        }
      }

      for (let r = 0; r < R; r++) {
        for (let c = 0; c < C; c++) {
          if (!occupied[r][c]) errors.push(`uncovered slot (orphaned hidden cell?) at (${r},${c})`);
        }
      }
      if (tableEl) inspectDomSelection(tableEl, tableId, errors);

      summary.push({
        tableId: tableId.slice(0, 10),
        mounted: Boolean(tableEl),
        dims: `${R}x${C}`,
        colWidths: Array.isArray(colWidths) ? colWidths.length : 'bad',
        merges: mergeCount,
        errors: errors.length,
        warnings: warnings.length,
        status: errors.length ? 'FAIL' : 'PASS',
      });
      if (errors.length || warnings.length) details.push({ tableId, errors, warnings });
    }

    const undoLen = (doc.crud?.undoManager?.undoStack?.length || 0) + (doc.crud?.undoManager?.redoStack?.length || 0);
    if (orphanTables.length) {
      details.push({
        tableId: '[yBlockMap orphans]',
        errors: [],
        warnings: [
          `unreachable table blocks=${orphanTables.length} (undo+redo stack=${undoLen}; normal if table was just deleted and remains undoable)`,
        ],
      });
    }
  } else {
    const tables = Array.from(document.querySelectorAll('div.table-block'));
    for (const [idx, tableEl] of tables.entries()) {
      const tableId = tableEl.dataset.blockId || `dom-table-${idx}`;
      const errors = [];
      const warnings = [];
      const isPaginated = Boolean(tableEl.querySelector('tr.bc-pagination-spacer, [data-bc-pagination-master-cell-id]'));
      const rows = Array.from(tableEl.querySelectorAll('tbody > tr.table-row-block'));
      const R = rows.length;
      const C = rows[0] ? rows[0].querySelectorAll(':scope > td.table-cell-block').length : 0;
      const occupied = Array.from({ length: R }, () => Array(C).fill(null));
      let mergeCount = 0;

      rows.forEach((tr, r) => {
        const tds = Array.from(tr.querySelectorAll(':scope > td.table-cell-block'));
        if (tds.length !== C) errors.push(`DOM row[${r}] td count=${tds.length}, expected ${C}`);
        tds.forEach((td, c) => {
          const isCont = td.hasAttribute('data-bc-pagination-master-cell-id');
          if (isCont) return;
          const hidden = getComputedStyle(td).display === 'none';
          const rsAttr = td.getAttribute('rowspan');
          const csAttr = td.getAttribute('colspan');
          if (!isPaginated && rsAttr === '1') errors.push(`DOM redundant rowspan="1" at (${r},${c})`);
          if (csAttr === '1') errors.push(`DOM redundant colspan="1" at (${r},${c})`);
          if (hidden) {
            if (rsAttr || csAttr) errors.push(`DOM hidden cell (${r},${c}) retains span`);
            if (getText(td)) errors.push(`DOM hidden cell (${r},${c}) has non-empty text`);
            return;
          }
          if (!td.querySelector('[data-block-id]')) {
            errors.push(`DOM visible cell (${r},${c}) has 0 block children (dead cell)`);
          }
          const rs = Number(rsAttr || 1);
          const cs = Number(csAttr || 1);
          if (rs > 1 || cs > 1) mergeCount++;
          if (r + rs > R || c + cs > C) {
            errors.push(`DOM span out of bounds at (${r},${c}) [${rs}x${cs}]`);
          } else {
            for (let rr = r; rr < r + rs; rr++) {
              for (let cc = c; cc < c + cs; cc++) {
                if (occupied[rr][cc]) errors.push(`DOM overlap at (${rr},${cc})`);
                occupied[rr][cc] = `${r},${c}`;
              }
            }
          }
        });
      });

      if (!isPaginated) {
        for (let r = 0; r < R; r++) {
          for (let c = 0; c < C; c++) {
            if (!occupied[r][c]) errors.push(`DOM uncovered slot (orphaned hidden cell?) at (${r},${c})`);
          }
        }
      }

      inspectDomSelection(tableEl, tableId, errors);
      summary.push({ tableId: tableId.slice(0, 10), mounted: true, dims: `${R}x${C}`, colWidths: 'n/a', merges: mergeCount, errors: errors.length, warnings: warnings.length, status: errors.length ? 'FAIL' : 'PASS' });
      if (errors.length || warnings.length) details.push({ tableId, errors, warnings });
    }
  }

  const floatingToolbars = document.querySelectorAll('.cdk-overlay-container table-structure-toolbar').length;
  const totalSelectedCells = document.querySelectorAll('div.table-block td.bc-table-cell-selected').length;
  if (floatingToolbars > 1) {
    details.push({ tableId: '[overlay]', errors: [`multiple floating table-structure-toolbar mounted (${floatingToolbars})`], warnings: [] });
  } else if (floatingToolbars === 1 && totalSelectedCells === 0 && !document.activeElement?.closest?.('div.table-block,table-structure-toolbar,table-structure-submenu,bc-table-edge-controls')) {
    details.push({ tableId: '[overlay]', errors: ['orphan floating table-structure-toolbar mounted with no active table focus/selection'], warnings: [] });
  }

  console.group(`[BlockCraft Table Audit] ${mode}`);
  console.table(summary);
  if (details.length) console.warn('Details:', details);
  else console.log('ALL CHECKS PASSED (0 errors, 0 warnings)');
  console.groupEnd();
  return { mode, summary, details };
})();
```

### 5.3 实机发现问题的防回归闭环

1. **现场留证**：实机撞到视觉或交互异常时，先不要刷新页面，直接粘贴运行 5.2 节脚本，复制控制台 `summary` 与 `details`，同时记录操作前 3~5 步手势。
2. **分层归因**：
   - 若脚本报 `errors`（数据/DOM 不一致、选区漂移、孤儿工具栏），按报错字段直接定位至 `TableCommandService`、`TableCellSelectionController`、`TableEdgeUiController` 或 `TableInvariantReconciler`。
   - 若脚本全绿但体验异常（如 IME 吞字、WebKit 滚轮抖动、样式错位），归类为事件/IME/渲染层问题。
3. **固化回归**：修复后将复现路径沉淀为 [table-chained-lifecycle.spec.ts](file:///Users/mac11/projects/blockcraft/e2e/table-chained-lifecycle.spec.ts) 的新 Playwright 用例或 [table-chained-scenarios.spec.ts](file:///Users/mac11/projects/blockcraft/packages/editor/framework/modules/table/table-chained-scenarios.spec.ts) 的内核断言，确保同类问题永不复发。
