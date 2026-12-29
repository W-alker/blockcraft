#!/usr/bin/env node
import assert from 'node:assert/strict';
import {copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const workspaceRoot = fileURLToPath(new URL('../', import.meta.url));
const packageRoot = path.resolve(workspaceRoot, process.argv[2] ?? 'dist/editor');
const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));

const FORBIDDEN_PREFIXES = [
  '@angular/',
  'yjs',
  'y-protocols',
  'rxjs',
  '@cses/ui',
  'konva',
  'viewerjs',
  'xlsx',
  '@visimer/',
];

/** Exact dependency allowlists for each newly split sub-package entrypoint. */
const SUBPACKAGE_BOUNDARIES = {
  'framework/block-std/primitives': {
    runtime: [
      '@ccc/blockcraft/framework/block-std/block/object-format',
      '@ccc/blockcraft/framework/block-std/typography',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/global/exceptions',
      '@ccc/blockcraft/global/utils',
      'nanoid',
    ],
    types: [
      '@ccc/blockcraft/framework/block-std/block/object-format',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/framework/ports',
      'hast',
    ],
  },
  adapters: {
    runtime: [
      '@ccc/blockcraft/framework/block-std/block/object-format',
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/block-std/typography',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/global/exceptions',
      '@ccc/blockcraft/global/utils',
      'collapse-white-space',
      'mdast-util-gfm-autolink-literal',
      'mdast-util-gfm-strikethrough',
      'mdast-util-gfm-table',
      'mdast-util-gfm-task-list-item',
      'micromark-extension-gfm-autolink-literal',
      'micromark-extension-gfm-strikethrough',
      'micromark-extension-gfm-table',
      'micromark-extension-gfm-task-list-item',
      'micromark-util-combine-extensions',
      'rehype-parse',
      'rehype-stringify',
      'remark-directive',
      'remark-math',
      'remark-parse',
      'remark-stringify',
      'unified',
    ],
    types: [
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/framework/ports',
      'hast',
      'mdast',
      'remark-directive',
      'remark-math',
    ],
  },
  'adapters/yne': {
    runtime: [
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/global/utils',
    ],
    types: [
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/framework/ports',
    ],
  },
  'adapters/docx': {
    runtime: [
      '@ccc/blockcraft/framework/block-std/block/object-format',
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/block-std/typography',
      '@ccc/blockcraft/framework/model',
    ],
    types: [
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/framework/ports',
    ],
  },
  'adapters/bundled': {
    runtime: [
      '@ccc/blockcraft/adapters',
      '@ccc/blockcraft/framework/block-std/block/object-format',
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/global/utils',
      '@ccc/blockcraft/snapshot-viewer/specs',
    ],
    types: [
      '@ccc/blockcraft/adapters',
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/model',
      'hast',
    ],
  },
  'snapshot-viewer/specs': {
    lazyOnlyRuntime: ['shiki'],
    runtime: [
      '@ccc/blockcraft/framework/block-std/block/object-format',
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/block-std/typography',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/global/exceptions',
      '@ccc/blockcraft/global/resource-placeholder',
      '@ccc/blockcraft/global/utils',
      'katex',
      'shiki',
    ],
    types: [
      '@ccc/blockcraft/framework/block-std/block/object-format',
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/framework/ports',
      '@ccc/blockcraft/global/utils',
      'shiki',
    ],
  },
  'snapshot-viewer': {
    lazyOnlyRuntime: ['mermaid'],
    runtime: [
      '@ccc/blockcraft/framework/block-std/block/object-format',
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/block-std/typography',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/global/resource-placeholder',
      '@ccc/blockcraft/global/utils',
      '@ccc/blockcraft/snapshot-viewer/specs',
      'katex',
      'mermaid',
    ],
    types: [
      '@ccc/blockcraft/framework/model',
    ],
  },
  'snapshot-diff': {
    runtime: [
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/snapshot-viewer',
    ],
    types: [
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/snapshot-viewer',
    ],
  },
  'markdown-stream': {
    runtime: [
      '@ccc/blockcraft/adapters',
      '@ccc/blockcraft/adapters/bundled',
      '@ccc/blockcraft/framework/block-std/primitives',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/snapshot-viewer',
    ],
    types: [
      '@ccc/blockcraft/adapters',
      '@ccc/blockcraft/adapters/bundled',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/snapshot-viewer',
    ],
  },
  'components/svg-icon': {
    allowUiAndAngular: true,
    runtime: [
      '@cses/ui/icon',
    ],
    types: [
      '@angular/core',
      '@cses/ui/icon',
    ],
  },
  'components/snapshot-viewer': {
    allowUiAndAngular: true,
    runtime: [
      '@angular/core',
      '@ccc/blockcraft/components/svg-icon',
      '@ccc/blockcraft/snapshot-viewer',
      '@cses/ui/icon',
    ],
    types: [
      '@angular/core',
      '@ccc/blockcraft/framework/model',
      '@ccc/blockcraft/snapshot-viewer',
      '@cses/ui/icon',
    ],
  },
};

// 1. Validate direct runtime & type dependency boundaries of all emitted sub-packages.
const knownFiles = new Map();
for (const [name, entry] of Object.entries(manifest.exports)) {
  for (const target of [entry.types, entry.default].filter(Boolean)) {
    knownFiles.set(
      path.resolve(packageRoot, target),
      name === '.' ? '@ccc/blockcraft' : '@ccc/blockcraft/' + name.slice(2),
    );
  }
}

for (const [name, boundary] of Object.entries(SUBPACKAGE_BOUNDARIES)) {
  const entry = manifest.exports['./' + name];
  assert.ok(entry, `缺少子包入口: ./${name}`);
  for (const [kind, target] of [['runtime', entry.default], ['types', entry.types]]) {
    const filename = path.resolve(packageRoot, target);
    const source = ts.createSourceFile(filename, await readFile(filename, 'utf8'), ts.ScriptTarget.Latest, true);
    const allowed = new Set(boundary[kind]);
    const lazyOnly = new Set(kind === 'runtime' ? (boundary.lazyOnlyRuntime ?? []) : []);
    const validate = (specifier, { isStatic = true } = {}) => {
      const dependency = specifier.startsWith('.')
        ? knownFiles.get(path.resolve(path.dirname(filename), specifier)) ?? specifier
        : specifier;
      assert.notEqual(dependency, '@ccc/blockcraft', `${name} 的 ${kind} 禁止回流依赖主入口 @ccc/blockcraft`);
      assert.notEqual(dependency, '@cses/ui', `${name} 的 ${kind} 禁止从 @cses/ui 根入口导入，必须改用 @cses/ui/<subpath>`);
      const forbidden = boundary.allowUiAndAngular
        ? FORBIDDEN_PREFIXES.filter(prefix => prefix !== '@angular/' && prefix !== '@cses/ui')
        : FORBIDDEN_PREFIXES;
      assert.ok(
        !forbidden.some(prefix => dependency === prefix || dependency.startsWith(prefix)),
        `${name} 的 ${kind} 禁止依赖编辑器重运行时: ${dependency}`,
      );
      assert.ok(
        !(isStatic && lazyOnly.has(dependency)),
        `${name} 的 ${kind} 禁止顶层静态导入重型依赖 ${dependency}，请改为按需动态 import()`,
      );
      assert.ok(allowed.has(dependency), `${name} 的 ${kind} 出现未授权依赖: ${dependency}`);
    };
    const visit = node => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        assert.ok(ts.isStringLiteral(node.moduleSpecifier));
        validate(node.moduleSpecifier.text, { isStatic: true });
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        validate(node.argument.literal.text, { isStatic: true });
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        assert.ok(node.arguments[0] && ts.isStringLiteral(node.arguments[0]), `${name} 不允许无法静态检查的动态导入`);
        validate(node.arguments[0].text, { isStatic: false });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const directive of source.typeReferenceDirectives) validate(directive.fileName);
  }
}

// 2. Verify main-entry backward-compatible exports still include key symbols.
const mainDts = await readFile(path.resolve(packageRoot, manifest.exports['.'].types), 'utf8');
for (const symbol of [
  'MarkdownAdapter',
  'HtmlAdapter',
  'AdapterRegistry',
  'BUNDLED_ADAPTER_REGISTRY',
  'createBundledAdapterRegistry',
  'createSnapshotRenderer',
  'projectBlockSnapshotDiff',
  'mergeRichDeltaWithInlineOps',
  'createSnapshotDiffBlockRenderers',
  'decorateSnapshotDiffDom',
  'attachSnapshotDiffDecorator',
  'createSnapshotDiffViewer',
  'createMarkdownStreamViewer',
  'MarkdownStreamSession',
  'createMaterialRenderers',
  'provideBlockCraftMaterialSnapshotRenderers',
  'SnapshotViewerComponent',
  'SNAPSHOT_VIEWER_EXTENSIONS',
  'SNAPSHOT_VIEWER_ASYNC_BLOCK_RENDERERS',
  'provideSnapshotViewerExtensions',
  'provideSnapshotViewerAsyncBlockRenderers',
  'resolveSnapshotSvgIcon',
  'createSnapshotSvgIconResolver',
  'mergeSnapshotViewerOptions',
  'snapshotContainsFlavour',
  'BLOCKCRAFT_MATERIAL_FLAVOURS',
  'BLOCKCRAFT_COLOR_ICONS',
  'provideBlockCraftIcons',
  'registerBlockCraftIcons',
]) {
  assert.ok(mainDts.includes(symbol), `主入口 .d.ts 缺少向后兼容导出: ${symbol}`);
}

// 3. Isolated Node.js runtime & strict TypeScript verification (NO main entry, NO Angular, NO Yjs!).
const isolatedEntries = [
  'global/exceptions',
  'global/types',
  'global/utils',
  'global/resource-placeholder',
  'framework/model',
  'framework/ports',
  'framework/block-std/typography',
  'framework/block-std/block/object-format',
  'framework/block-std/primitives',
  'adapters',
  'adapters/yne',
  'adapters/docx',
  'adapters/bundled',
  'snapshot-viewer/specs',
  'snapshot-viewer',
  'snapshot-diff',
  'markdown-stream',
];

const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'blockcraft-subpackages-'));
try {
  const pkgDir = path.join(temporaryRoot, 'node_modules', '@ccc', 'blockcraft');
  await mkdir(pkgDir, {recursive: true});

  const isolatedExports = {};
  for (const name of isolatedEntries) {
    const entry = manifest.exports['./' + name];
    assert.ok(entry, `manifest 缺少 ./${name}`);
    isolatedExports['./' + name] = entry;
    for (const rel of [entry.default, entry.types]) {
      const src = path.resolve(packageRoot, rel);
      const dst = path.resolve(pkgDir, rel);
      await mkdir(path.dirname(dst), {recursive: true});
      await copyFile(src, dst);
    }
  }
  await writeFile(
    path.join(pkgDir, 'package.json'),
    JSON.stringify({name: '@ccc/blockcraft', type: 'module', exports: isolatedExports}, null, 2),
  );
  // Link ONLY the pure third-party runtime & type deps (explicitly omitting @angular/*, yjs, rxjs, @cses/ui, konva).
  const allowedExternalPkgs = [
    '@types',
    'collapse-white-space',
    'katex',
    'mdast-util-directive',
    'mdast-util-from-markdown',
    'mdast-util-gfm-autolink-literal',
    'mdast-util-gfm-strikethrough',
    'mdast-util-gfm-table',
    'mdast-util-gfm-task-list-item',
    'mdast-util-math',
    'mdast-util-to-markdown',
    'micromark-extension-gfm-autolink-literal',
    'micromark-extension-gfm-strikethrough',
    'micromark-extension-gfm-table',
    'micromark-extension-gfm-task-list-item',
    'micromark-util-combine-extensions',
    'nanoid',
    'rehype-parse',
    'rehype-stringify',
    'remark-directive',
    'remark-math',
    'remark-parse',
    'remark-stringify',
    'shiki',
    'unified',
  ];
  const workspaceNodeModules = path.join(workspaceRoot, 'node_modules');
  const tmpNodeModules = path.join(temporaryRoot, 'node_modules');
  for (const pkg of allowedExternalPkgs) {
    const target = path.join(workspaceNodeModules, pkg);
    const link = path.join(tmpNodeModules, pkg);
    try {
      await symlink(target, link, 'dir');
    } catch {
      // Optional transitive type packages may live under pnpm store; Node resolves via workspace symlinks.
    }
  }
  await writeFile(path.join(temporaryRoot, 'package.json'), JSON.stringify({type: 'module'}));

  // 3a. Pure Node.js runtime smoke test across adapters, adapters/yne, adapters/bundled, snapshot-viewer, markdown-stream.
  await writeFile(path.join(temporaryRoot, 'smoke.mjs'), `
import assert from 'node:assert/strict';
import {MarkdownAdapter, HtmlAdapter, AdapterRegistry} from '@ccc/blockcraft/adapters';
import {BUNDLED_ADAPTER_REGISTRY, createBundledAdapterRegistry} from '@ccc/blockcraft/adapters/bundled';
import {parseYneJson, isYoudaoHtml, collectAndStripRehostMarkers, YNE_JSON_MIME} from '@ccc/blockcraft/adapters/yne';
import {detectWordDocumentFormat, extractHtmlFromPseudoDoc, parseDocx, DocxParseError} from '@ccc/blockcraft/adapters/docx';
import {createSnapshotRenderer, SnapshotRenderEngine} from '@ccc/blockcraft/snapshot-viewer';
import {
  BC_REVISION_KIND_ATTR_KEY,
  attachSnapshotDiffDecorator,
  mergeRichDeltaWithInlineOps,
  projectBlockSnapshotDiff,
  createSnapshotDiffViewer,
} from '@ccc/blockcraft/snapshot-diff';
import {createMarkdownStreamViewer, MarkdownStreamSession} from '@ccc/blockcraft/markdown-stream';

const noopFileService = {
  uploadImg: async () => '',
  uploadVideo: async () => ({name: '', type: '', url: '', size: 0}),
  uploadAttachment: async () => ({name: '', type: '', url: '', size: 0}),
  previewAttachment: () => {},
  downloadAttachment: async () => {},
  previewImg: () => {},
  createObjectURL: () => '',
  getFileByObjectURL: () => undefined,
  getFilePreviewURLByObjectURL: () => '',
  removeObjectURL: () => {},
  isLocalObjectURL: () => false,
  isOverMaxSize: () => false,
  inputFiles: async () => { throw new Error('unused'); },
};

// adapters + adapters/bundled full Markdown & HTML round-trip in pure Node.js
const mdAdapter = new MarkdownAdapter(noopFileService, new Map(), BUNDLED_ADAPTER_REGISTRY);
const snapshot = await mdAdapter.toBlockSnapshot('# Hello\\n\\n- item 1\\n- item 2\\n\\n\`\`\`ts\\nconst x = 1\\n\`\`\`\\n');
assert.equal(snapshot.flavour, 'root');
assert.ok(snapshot.children.length >= 3);
const mdOut = await mdAdapter.toMarkdown(snapshot);
assert.ok(mdOut.includes('# Hello'));
assert.ok(mdOut.includes('const x = 1'));

const htmlAdapter = new HtmlAdapter(noopFileService, new Map(), createBundledAdapterRegistry());
const html = await htmlAdapter.toHtml(snapshot);
assert.ok(html.includes('<h1') && html.includes('Hello'));
const roundTripped = await htmlAdapter.toBlockSnapshot(html);
assert.equal(roundTripped.flavour, 'root');
assert.ok(roundTripped.children.length >= 1);

// adapters/yne pure Node.js JSON parse & marker extraction
assert.equal(YNE_JSON_MIME, 'text/yne-json');
assert.equal(isYoudaoHtml('<article data-content="[]"></article>'), true);
const yneRoot = parseYneJson(JSON.stringify([
  {blockType: 'heading', level: 2, richText: {data: [{char: 'Y'}, {char: 'N'}, {char: 'E'}]}},
  {blockType: 'paragraph', richText: {data: [{char: 'o'}, {char: 'k'}]}},
  {blockType: 'attachment', source: 'https://example.com/a.pdf', fileName: 'a.pdf', fileLength: 42},
]), {fileService: noopFileService});
assert.ok(yneRoot && yneRoot.flavour === 'root');
assert.equal(yneRoot.children.length, 3);
const markers = collectAndStripRehostMarkers(yneRoot);
assert.equal(markers.length, 1);
assert.equal(markers[0].fileName, 'a.pdf');

// adapters/docx pure Node.js format detection & error boundary smoke
assert.equal(detectWordDocumentFormat(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), 'legacy-doc');
assert.equal(detectWordDocumentFormat(new TextEncoder().encode('<html><body><p>hi</p></body></html>')), 'html');
assert.ok(extractHtmlFromPseudoDoc(new TextEncoder().encode('<html><body><p>ok</p></body></html>')).includes('ok'));
await assert.rejects(
  () => parseDocx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
  err => err instanceof DocxParseError && err.code === 'legacy-doc-unsupported',
);

// snapshot-viewer, snapshot-diff & markdown-stream import-safe in Node + pure projection
assert.equal(typeof createSnapshotRenderer, 'function');
assert.equal(typeof SnapshotRenderEngine, 'function');
assert.equal(typeof createSnapshotDiffViewer, 'function');
assert.equal(typeof attachSnapshotDiffDecorator, 'function');
const diffProjected = projectBlockSnapshotDiff(snapshot, [
  {
    blockId: snapshot.children[0].id,
    parentId: snapshot.id,
    flavour: snapshot.children[0].flavour,
    op: 'MODIFIED',
    afterBlockId: null,
    inlineOps: [{type: 'DELETE', text: 'Old '}, {type: 'INSERT', text: 'Hello'}],
    propChanges: [],
  },
], {deletedVoidStrategy: 'placeholder-paragraph'});
assert.equal(diffProjected.orderedChangeIds.length, 1);
const mergedDelta = mergeRichDeltaWithInlineOps([{insert: 'Hello'}], [
  {type: 'DELETE', text: 'Old '},
  {type: 'INSERT', text: 'Hello'},
]);
assert.ok(mergedDelta.some(item => item.attributes?.[BC_REVISION_KIND_ATTR_KEY] === 'delete'));
assert.equal(typeof createMarkdownStreamViewer, 'function');
const session = new MarkdownStreamSession();
session.append('# Hi');
session.append('\\n\\nWorld');
assert.equal(session.getText(), '# Hi\\n\\nWorld');
`);

  const runResult = spawnSync(process.execPath, ['smoke.mjs'], {
    cwd: temporaryRoot,
    encoding: 'utf8',
    env: {...process.env, NODE_PATH: workspaceNodeModules},
  });
  assert.equal(runResult.status, 0, `隔离 Node 运行失败:\n${runResult.stderr || runResult.stdout}`);

  // 3b. Strict TypeScript type-check WITHOUT loading @ccc/blockcraft global namespace!
  const typeFixture = path.join(temporaryRoot, 'types-check.mts');
  await writeFile(typeFixture, `
import {BlockNodeType, type BlockSnapshot} from '@ccc/blockcraft/framework/model';
import type {DocFilePort} from '@ccc/blockcraft/framework/ports';
import {
  MarkdownAdapter,
  HtmlAdapter,
  AdapterRegistry,
  type BlockMarkdownAdapterMatcher,
} from '@ccc/blockcraft/adapters';
import {
  BUNDLED_ADAPTER_REGISTRY,
  createBundledAdapterRegistry,
} from '@ccc/blockcraft/adapters/bundled';
import {
  parseYneJson,
  parseYoudaoHtml,
  isYoudaoHtml,
  collectAndStripRehostMarkers,
} from '@ccc/blockcraft/adapters/yne';
import {
  parseDocx,
  parseDocxBlob,
  parseDocxPageSetup,
  detectWordDocumentFormat,
  extractHtmlFromPseudoDoc,
  DocxParseError,
  type DocxPageSetup,
  type DocxParseResult,
  type WordDocumentFormat,
} from '@ccc/blockcraft/adapters/docx';
import {
  createSnapshotRenderer,
  createBlockShell,
  type SnapshotViewerOptions,
} from '@ccc/blockcraft/snapshot-viewer';
import {
  projectBlockSnapshotDiff,
  createSnapshotDiffViewer,
  type SnapshotBlockDiffEntry,
  type SnapshotDiffViewer,
} from '@ccc/blockcraft/snapshot-diff';
import {
  createMarkdownStreamViewer,
  MarkdownStreamSession,
  type MarkdownStreamViewerOptions,
} from '@ccc/blockcraft/markdown-stream';

declare const filePort: DocFilePort;
declare const host: HTMLElement;

const registry: AdapterRegistry = createBundledAdapterRegistry();
const md = new MarkdownAdapter(filePort, new Map(), BUNDLED_ADAPTER_REGISTRY);
const html = new HtmlAdapter(filePort, new Map(), registry);
const snapPromise: Promise<BlockSnapshot> = md.toBlockSnapshot('# Title');
const htmlPromise: Promise<string> = html.toHtml({
  id: 'root',
  flavour: 'root',
  nodeType: BlockNodeType.root,
  props: {},
  meta: {},
  children: [],
});
const matcher: BlockMarkdownAdapterMatcher = {
  toMatch: o => o.node.type === 'containerDirective' || o.node.type === 'math',
  fromMatch: o => o.node.flavour === 'custom',
  toBlockSnapshot: {},
  fromBlockSnapshot: {},
};
const yneSnap: BlockSnapshot | null = parseYneJson('[]', {fileService: filePort});
const yneHtmlSnap: BlockSnapshot | null = isYoudaoHtml('') ? parseYoudaoHtml('', filePort) : null;
if (yneSnap) collectAndStripRehostMarkers(yneSnap);
const wordFmt: WordDocumentFormat = detectWordDocumentFormat(new Uint8Array(4));
const pseudoHtml: string = extractHtmlFromPseudoDoc(new Uint8Array(4));
const docxResultPromise: Promise<DocxParseResult> = parseDocx(new ArrayBuffer(0), {fileService: filePort});
const docxBlobPromise: Promise<DocxParseResult> = parseDocxBlob(new Blob([]), {fileService: filePort});
const docxPageSetupTypeCheck: DocxPageSetup | undefined = undefined;
const docxErr: DocxParseError = new DocxParseError('empty-file', 'empty');
void [wordFmt, pseudoHtml, docxResultPromise, docxBlobPromise, docxPageSetupTypeCheck, parseDocxPageSetup, docxErr];

const viewerOpts: SnapshotViewerOptions = {resourcePolicy: 'visible'};
const renderer = createSnapshotRenderer(viewerOpts);
if (yneHtmlSnap) {
  const shell: HTMLElement = createBlockShell(yneHtmlSnap);
  renderer.render(shell, yneHtmlSnap);
  const diffEntries: SnapshotBlockDiffEntry[] = [];
  const diffProjected = projectBlockSnapshotDiff(yneHtmlSnap, diffEntries);
  const diffViewer: SnapshotDiffViewer = createSnapshotDiffViewer({container: host, viewerOptions: viewerOpts});
  diffViewer.render({targetSnapshot: diffProjected.snapshot, entries: diffEntries});
  diffViewer.destroy();
}
const streamOpts: MarkdownStreamViewerOptions = {container: host, adapterRegistry: registry};
const viewer = createMarkdownStreamViewer(streamOpts);
viewer.append('# Stream');
viewer.finish();
const session = new MarkdownStreamSession();
session.replace('ok');
void [snapPromise, htmlPromise, matcher];
`);

  const program = ts.createProgram([typeFixture], {
    noEmit: true,
    strict: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: file => file,
    getCurrentDirectory: () => temporaryRoot,
    getNewLine: () => '\n',
  }));

  console.log('PASS: adapters / adapters/bundled / adapters/yne / adapters/docx / snapshot-viewer / markdown-stream 8 个子包依赖隔离、纯 Node 运行、无全局命名空间严格类型检查及主入口兼容');
} finally {
  await rm(temporaryRoot, {recursive: true, force: true});
}
