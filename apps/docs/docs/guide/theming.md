# Theming, View Scale & Pagination

BlockCraft uses CSS custom properties (`--bc-*`) as the single source of visual styling across editor blocks, toolbars, overlays, and the standalone Snapshot Viewer.

## Light & Dark Theme Switching

Toggle the `blockcraft-theme` attribute on `document.body`:

```typescript
document.body.setAttribute('blockcraft-theme', 'dark'); // or 'light'
```

### Key Theme Tokens

| Token | Role | Light Default | Dark Default |
|-------|------|---------------|--------------|
| `--bc-color` | Primary text ink | `#1f2e3c` | `#dbe7f2` |
| `--bc-color-light` | Secondary text | `#5f7184` | `#9db0c2` |
| `--bc-bg-primary` | Base surface | `#ffffff` | `#171d24` |
| `--bc-bg-secondary` | Subtle chrome / inputs | `#faf9f9` | `#1e2731` |
| `--bc-bg-elevated` | Elevated paper / overlays | `#ffffff` | `#1a2129` |
| `--bc-border-color` | Structural border | `#e9e9e7` | `#33414d` |
| `--bc-active-color` | Primary accent | `#4857e2` | `#6b7aff` |
| `--bc-active-color-lighter` | Accent tint / selection | `rgba(72,87,226,0.1)` | `rgba(107,122,255,0.15)` |

## Document View Scale (`doc.viewScale`)

`DocumentViewScaleManager` supports host-controlled **50%–200%** visual scaling while normalizing pointer hit-testing, overlay positioning, and selection coordinates so toolbars and resize handles stay crisp at any zoom level.

## Live Pagination & PDF Export

`PaginationPlugin` paired with the pure layout engine (`@ccc/blockcraft/framework/modules/pagination/engine`) provides:

- Reversible switching between **continuous flow layout** and **paginated page sheets** (A4 / custom paper dimensions, margins, headers/footers)
- Explicit `page-divider` blocks (`metadata.rootOnly: true`)
- Sparse pagination view compatible with root virtualization
- Resource-prepared printing and PDF export via `DocExportManager`
