# Blocks, Plugins & Editing Experiences

BlockCraft separates **data structure** (Block Schemas), **interactive behavior** (Plugins), and **interaction density** (Five Editing Experiences).

## Block Taxonomy

Every node in the document tree belongs to one of four `BlockNodeType` categories:

| `nodeType` | Base Component | Characteristics | Built-in Examples |
|------------|----------------|-----------------|-------------------|
| `root` | `BaseBlockComponent` | Unique document root container | `root` |
| `block` | `BaseBlockComponent` | Container with child blocks | `table`, `table-row`, `table-cell`, `callout`, `columns`, `column`, `frame`, `shape`, `text-box`, `mermaid`, `object-group`, `placement-layout`, `render-unit` |
| `editable` | `EditableBlockComponent` | Leaf with inline rich text (`Y.Text` + Blot tree) | `paragraph`, `code`, `bullet`, `ordered`, `todo`, `blockquote`, `caption`, `mermaid-textarea`, `word-art`, `shape-text` |
| `void` | `BaseBlockComponent` | Atomic leaf with no text or children | `divider`, `page-divider`, `image`, `video`, `audio`, `attachment`, `bookmark`, `embed`, `formula`, `sticker`, `weather`, `date-card`, `person-card` |

::: info Headings Are Props, Not Separate Flavours
Heading levels (`H1`–`H4`) are stored in `props.heading` on `paragraph` blocks rather than separate block flavours, keeping block transforms and selection continuity uniform.
:::

## Five Official Editing Experiences

BlockCraft defines five stable experience tiers via `EDITOR_EXPERIENCES` (`focus`, `light`, `mixed`, `layout`, `design`), mapped cleanly onto three underlying interaction presets (`immersive`, `mixed`, `design`):

| Experience ID | Underlying Preset | Intended Scenario |
|---------------|-------------------|-------------------|
| `focus` | `immersive` | Distraction-free writing; hides floating text/object toolbars while keeping flow media resizing, shortcuts, and block handle access |
| `light` | `mixed` | Clean everyday writing with subtle controls and reduced hover chrome |
| `mixed` | `mixed` | Default balanced rich-text and object editing |
| `layout` | `design` | Document layout composition with richer object/region controls |
| `design` | `design` | Full graphic/template authoring with direct resize handles and immediate style panels |

```typescript
// Configure at construction or update at runtime
doc.interaction.setExperience('light');

// Apply fine-grained overrides without losing the selected tier
doc.interaction.configure({
  experience: 'light',
  overrides: {
    native: { moveExistingBlocks: false },
    plugins: { textToolbar: { openDelay: 300 } },
  },
});
```

Interaction policies are strictly local UI state — they never write to Yjs, snapshots, or Undo history, and never override readonly/lock permissions.

## Built-in Plugin Categories

- **Formatting**: `FixedTextToolbar`, `FloatTextToolbar`, `TextMarker`, `BlockTransformer`, `ParagraphAlignment`
- **Block & Object Management**: `BlockController`, `BlockGapCreator`, `ObjectDragPlugin`, `ObjectLayoutPlugin`, `ObjectSelectionPlugin`, `ObjectFormatToolbar`, `ObjectGroupToolbar`, `ObjectAnimation`
- **Rich Blocks & Embeds**: `TableBlockBinding`, `CodeEditorBinding`, `FormulaExtension`, `ImgToolbar`, `AttachmentExtension`, `BookmarkFrameExtension`, `EmbedFrameExtension`, `InlineLinkExtension`, `MentionPlugin`
- **Document Utilities**: `PaginationPlugin`, `FindReplacePlugin`, `ContextMenuPlugin`, `PasteFormatSelector`, `RevisionReviewPlugin`, `DemoPresentationPlugin`, `BgTagNavigationPlugin`
