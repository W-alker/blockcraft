# 形状文字填充的选择范围

日期：2026-11-17

## 领域与边界

对象默认填充属于 Block ObjectFormat；字符覆盖属于 Inline 的 Y.Text；命令作用范围由 ObjectFormatToolbar 从现有 Selection 解析。Selection 不操作 Blot，工具栏不直接操作 Yjs，渲染和快照通过同一字符填充投影读取数据。既有 `objectFormat.updateSelection()` 仍只操作对象属性。

## 业务规则

- 选中形状边框：更新默认填充并清除可写文字的颜色/填充覆盖，保持其他格式；存在锁定后代则整对象跳过。
- 划词：只改选中文字，默认填充和其他文字保持原值；选区包含锁定文字则拒绝本次命令。
- 光标：只设置后续输入格式；沿用已有相对位置和弹窗选择会话。
- 覆盖存为单个 `t:fill` JSON 字符串，支持无填充、纯色、线性渐变和透明度；`null` 恢复继承。字体颜色命令替换已有片段填充。
- 不透明度是独立命令，逐片段更新整体 alpha，保留各片段颜色、渐变和无填充；混合颜色但共同 alpha 时面板仍显示共同不透明度。
- 轮廓、阴影、发光、变形仍是对象级效果，本轮不创建行内效果模型；WordArt 保留原路径。

## 绘制与兼容

字形填充移到 c-text，高亮背景留在 c-element。默认渐变按字符格式片段绘制；局部无填充不再露出父层渐变。编辑器、快照与 HTML 序列化共用语义，既有纯色 s:color 仍可读取。没有运行时尺寸查询或持续全局观察；工具栏内容回显仅在面板存活期间观察当前子树并合并变化。

验证覆盖真实控件、计算样式、撤销/重做、锁定/过期命令、光标输入、透明度、高亮、HTML 往返与三个浏览器。标准 Markdown 的文字外观降级能力保持原状。

## 本地验证结果

- 编辑器包构建成功：`/tmp/blockcraft-shape-word-delivery-build.log`。
- Chromium / Firefox / WebKit：范围、绘制及文本框回归 75 项通过；新增两入口回显同步 3 项通过。结果目录分别为 `/tmp/blockcraft-shape-word-final-75` 与 `/tmp/blockcraft-shape-color-read-after`。
- 定向单测 163 项通过，1 项既有失败：`Shape adapters / filters malformed HTML attributes through shape defaults` 期望最小宽度 48，当前与 HEAD 的 `geometry-limits.ts` 均为 8。本次未修改尺寸归一化或该断言。日志 `/tmp/blockcraft-shape-word-delivery-unit.log`。
- 已验证真实控件、Y.Text 数据、计算字形样式、局部渐变/无填充、高亮、混合颜色透明度、光标输入、锁定/过期命令、Undo/Redo 与 HTML 往返。未运行 Tauri 或真实多客户端协同验收，不将本地浏览器结果等同于这些环境。
