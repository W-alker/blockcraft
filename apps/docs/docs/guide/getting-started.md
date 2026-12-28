# Getting Started

BlockCraft is a modular, block-based collaborative editor built on **Angular (Zoneless + OnPush)** and **Yjs**. This guide walks through local development in the monorepo and host integration in an Angular 20–22 application.

## Requirements

- **Node.js**: `22.24.0` (supports `^22.22.3 || ^24.15.0 || >=26.0.0`)
- **Angular**: `>=20.2.0 <23.0.0` (with `provideZonelessChangeDetection()`)
- **Yjs**: `^13.6.18`

## Running Locally in the Monorepo

```bash
pnpm install

# Launch the interactive Playground workbench (http://localhost:8081)
pnpm playground

# Launch Playground in strict Zoneless configuration
pnpm playground:zoneless

# Launch this documentation site (http://localhost:4173)
pnpm dev:docs
```

## Functional Providers (Host Integration)

BlockCraft exports `provideBlockCraft()` (for application or route `EnvironmentProviders`) and `provideBlockCraftProviders()` (for component-scoped `Provider[]`), along with `provideBlockCraftIcons()` for built-in multi-color block icons.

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

## Loading Themes & Styles

Import the base theme and at least one color scheme (`light.scss` / `dark.scss`) in your host global stylesheet, then toggle `body[blockcraft-theme="light" | "dark"]`:

```scss
@use '@ccc/blockcraft/themes/base.scss';
@use '@ccc/blockcraft/themes/light.scss';
@use '@ccc/blockcraft/themes/dark.scss';
```

## Creating a Document with Bundled Capabilities

Always call `createBundledEditorCapabilities()` per document instance so stateful plugins and embed converters are never shared across two documents:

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

::: tip Clean Destruction Order
When unmounting a collaborative document, call `doc.destroy()` **before** closing your WebSocket provider, IndexedDB persistence, or `Y.Doc`. This lets `DocUploadManager` abort in-flight uploads and clear local upload Awareness cleanly.
:::

## Next Steps

- Explore [Blocks, Plugins & Editing Experiences](/guide/blocks-and-plugins)
- Configure [Real-Time Collaboration & Media Uploads](/guide/collaboration)
- Learn how to use [Framework-Agnostic Standalone Packages](/standalone/overview)
