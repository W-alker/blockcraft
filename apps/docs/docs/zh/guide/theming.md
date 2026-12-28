# 主题定制、视图缩放与分页

BlockCraft 统一通过 CSS 自定义属性（`--bc-*`）驱动编辑器块、工具栏、浮层和独立 `SnapshotViewer` 的外观。

## 浅色 / 深色主题切换

切换 `document.body` 的 `blockcraft-theme` 属性即可实时切换整套视觉系统：

```typescript
document.body.setAttribute('blockcraft-theme', 'dark'); // 或 'light'
```

### 核心语义变量

| 变量名 | 用途 | 浅色默认值 | 深色默认值 |
|--------|------|-----------|-----------|
| `--bc-color` | 主正文色 | `#1f2e3c` | `#dbe7f2` |
| `--bc-color-light` | 次级文字色 | `#5f7184` | `#9db0c2` |
| `--bc-bg-primary` | 基础表面背景 | `#ffffff` | `#171d24` |
| `--bc-bg-secondary` | 辅助栏与控件底色 | `#faf9f9` | `#1e2731` |
| `--bc-bg-elevated` | 纸张画布与浮层底色 | `#ffffff` | `#1a2129` |
| `--bc-border-color` | 主结构边框 | `#e9e9e7` | `#33414d` |
| `--bc-active-color` | 品牌强调色 | `#4857e2` | `#6b7aff` |
| `--bc-active-color-lighter` | 选中高亮与柔Tint | `rgba(72,87,226,0.1)` | `rgba(107,122,255,0.15)` |

## 文档视图缩放（`doc.viewScale`）

`DocumentViewScaleManager` 支持宿主控制 **50%–200%** 缩放，并自动归一化选区坐标、指针命中与浮层定位，确保工具栏与缩放抓手在任意缩放倍率下不漂移。

## 实时分页与 PDF 导出

`PaginationPlugin` 结合纯排版引擎 `@ccc/blockcraft/framework/modules/pagination/engine` 提供：

- **连续流式布局 ↔ 分页纸张视图**可逆无损切换（A4/自定义尺寸、页边距、页眉页脚）
- 支持根级 `page-divider` 显式分页符（`metadata.rootOnly: true`）
- 兼容根级虚拟渲染的稀疏分页模式
- 借助 `DocExportManager` 完成资源预加载后的打印与 PDF 导出
