# 快速开始

BlockCraft 是基于 **Angular（全 Zoneless + OnPush）** 与 **Yjs** 构建的模块化块级协同编辑器。本节介绍如何在 Monorepo 本地开发调试，以及如何在 Angular 20–22 宿主应用中快速集成。

## 环境要求

- **Node.js**：`22.24.0`（支持 `^22.22.3 || ^24.15.0 || >=26.0.0`）
- **Angular**：`>=20.2.0 <23.0.0`（启用 `provideZonelessChangeDetection()`）
- **Yjs**：`^13.6.18`

## 本地开发与预览

```bash
pnpm install

# 启动交互式调试工作台（http://localhost:8081）
pnpm playground

# 以严格 Zoneless 模式启动调试工作台
pnpm playground:zoneless

# 启动本文档站（http://localhost:4173）
pnpm dev:docs
```

## 宿主应用接入（功能性 Provider）

主入口提供 `provideBlockCraft()`（用于 `bootstrapApplication` / 路由级）与 `provideBlockCraftProviders()`（用于组件级），并配合 `provideBlockCraftIcons()` 注册内置多色块图标：

```typescript
import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import {
  provideBlockCraft,
  provideBlockCraftIcons,
} from '@ccc/blockcraft';
import { AppComponent } from './app/app.component';
import { HostFileService, HostMessageService } from './app/host-services';

bootstrapApplication(AppComponent, {
  providers: [
    provideZonelessChangeDetection(),
    provideBlockCraft({
      fileService: HostFileService,
      messageService: HostMessageService,
    }),
    provideBlockCraftIcons(),
  ],
});
```

## 引入主题样式

在宿主全局样式中引入基础样式和深浅色主题，并通过 `body[blockcraft-theme="light" | "dark"]` 控制切换：

```scss
@use '@ccc/blockcraft/themes/base.scss';
@use '@ccc/blockcraft/themes/light.scss';
@use '@ccc/blockcraft/themes/dark.scss';
```

## 装配文档实例

每个文档实例须独立调用 `createBundledEditorCapabilities()`，避免在多文档之间共享有状态插件或 Embed 转换器：

```typescript
import {
  BlockCraftDoc,
  createBundledEditorCapabilities,
} from '@ccc/blockcraft';

const capabilities = createBundledEditorCapabilities();

const doc = new BlockCraftDoc({
  yDoc,
  schemas: capabilities.schemas,
  embeds: capabilities.embeds,
  plugins: capabilities.plugins,
  injector,
  interaction: { experience: 'mixed' },
});
```

::: tip 正确的销毁顺序
协同场景下卸载文档时，务必先调用 `doc.destroy()`，再销毁 WebSocket Provider、IndexedDB 与 `Y.Doc`，以确保 `DocUploadManager` 及时中止在途上传并清理 Awareness 状态。
:::

## 下一步

- 了解 [内置块、插件与五档编辑体验](/zh/guide/blocks-and-plugins)
- 接入 [实时协同、文档级媒体上传与修订审阅](/zh/guide/collaboration)
- 查看 [零框架独立二级子包](/zh/standalone/overview)
