import type {BlockSnapshot} from '@ccc/blockcraft/framework/model';
import type {DocFilePort} from '@ccc/blockcraft/framework/ports';
import {
  createLocalImageResolver,
  detectImageMimeFromBytes,
  finalizeImportedBlockResources,
  HtmlAdapter,
  IMPORT_ALT_META_KEY,
  MarkdownAdapter,
  PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG,
  resolveLocalImportImagePaths,
} from '@ccc/blockcraft/adapters';
import {BUNDLED_ADAPTER_REGISTRY} from '@ccc/blockcraft/adapters/bundled';

const noopFilePort = {
  inputFiles: () => Promise.reject(new Error('unsupported')),
  uploadImg: () => Promise.reject(new Error('unsupported')),
  uploadVideo: () => Promise.reject(new Error('unsupported')),
  uploadAttachment: () => Promise.reject(new Error('unsupported')),
  previewAttachment: () => undefined,
  downloadAttachment: () => Promise.resolve(),
  previewImg: () => undefined,
  createObjectURL: () => '',
  getFileByObjectURL: () => undefined,
  getFilePreviewURLByObjectURL: (url: string) => url,
  removeObjectURL: () => undefined,
  isLocalObjectURL: () => false,
  isOverMaxSize: () => false,
} as DocFilePort;

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

describe('adapters/import-resources', () => {
  it('preserves file://, cid:, Windows drive paths and alt only when PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG is enabled', async () => {
    const md = '![架构图](file:///Users/alice/docs/arch.png)\n\n![本地盘](C:\\Users\\alice\\a.png)';

    const defaultAdapter = new MarkdownAdapter(noopFilePort, new Map(), BUNDLED_ADAPTER_REGISTRY);
    const defaultRoot = await defaultAdapter.toBlockSnapshot(md);
    expect((defaultRoot.children as BlockSnapshot[]).filter(b => b.flavour === 'image')).toHaveLength(0);

    const importConfigs = new Map([[PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG, '1']]);
    const importAdapter = new MarkdownAdapter(noopFilePort, importConfigs, BUNDLED_ADAPTER_REGISTRY);
    const importRoot = await importAdapter.toBlockSnapshot(md);
    const images = (importRoot.children as BlockSnapshot[]).filter(b => b.flavour === 'image');
    expect(images.map(img => img.props['src'])).toEqual([
      'file:///Users/alice/docs/arch.png',
      'C:\\Users\\alice\\a.png',
    ]);
    expect(images.map(img => (img.meta as Record<string, unknown>)[IMPORT_ALT_META_KEY])).toEqual([
      '架构图',
      '本地盘',
    ]);

    const htmlAdapter = new HtmlAdapter(noopFilePort, importConfigs, BUNDLED_ADAPTER_REGISTRY);
    const htmlRoot = await htmlAdapter.toBlockSnapshot('<img src="cid:logo01@doc.local" alt="徽标">');
    const htmlImages = (htmlRoot.children as BlockSnapshot[]).filter(b => b.flavour === 'image');
    expect(htmlImages).toHaveLength(1);
    expect(htmlImages[0]!.props['src']).toBe('cid:logo01@doc.local');
    expect((htmlImages[0]!.meta as Record<string, unknown>)[IMPORT_ALT_META_KEY]).toBe('徽标');
  });

  it('resolves local/base64 images, deduplicates reads, degrades missing images & local video, and strips temporary alt meta', async () => {
    const pngBase64 = bytesToBase64(PNG_BYTES);
    const md = [
      '![架构图](./assets/%E6%9E%B6%E6%9E%84%E5%9B%BE%201.png)',
      '',
      '![重复引用](./assets/%E6%9E%B6%E6%9E%84%E5%9B%BE%201.png)',
      '',
      '![缺失截图](file:///Users/alice/Desktop/missing.png)',
      '',
      `![内嵌图](data:image/png;base64,${pngBase64})`,
      '',
      '段落内 ![行内命中](./icon.png) 与 ![行内缺失](./no-icon.png)',
      '',
      '<video src="./demo.mp4"></video>',
    ].join('\n');

    const importConfigs = new Map([[PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG, '1']]);
    const adapter = new MarkdownAdapter(noopFilePort, importConfigs, BUNDLED_ADAPTER_REGISTRY);
    const root = await adapter.toBlockSnapshot(md);

    const readSpy = vi.fn(async (path: string) => {
      if (path === '/Users/alice/workspace/docs/assets/架构图 1.png' || path === '/Users/alice/workspace/docs/icon.png') {
        return PNG_BYTES;
      }
      throw new Error(`ENOENT: ${path}`);
    });
    const resolver = createLocalImageResolver('/Users/alice/workspace/docs/spec.md', {read: readSpy});

    const finalized = await finalizeImportedBlockResources(root.children as BlockSnapshot[], {
      deferBlockImages: true,
      localResourceResolver: resolver,
      uploadImage: async file => `https://oss.example.com/${file.name}`,
    });

    expect(finalized.resolvedLocalImageCount).toBe(3);
    expect(finalized.missingImageCount).toBe(2);
    expect(finalized.pendingImageUploads).toHaveLength(3);
    expect(readSpy.mock.calls.map(([p]) => p).sort()).toEqual([
      '/Users/alice/workspace/docs/assets/架构图 1.png',
      '/Users/alice/workspace/docs/icon.png',
      '/Users/alice/workspace/docs/no-icon.png',
    ]);

    const images = finalized.children.filter(b => b.flavour === 'image');
    expect(images).toHaveLength(4);
    expect(images.every(img => img.props['src'] === '')).toBe(true);
    expect(images.every(img => !(IMPORT_ALT_META_KEY in (img.meta as Record<string, unknown>)))).toBe(true);

    const missingCaption = (images[2]!.children as BlockSnapshot[]).find(c => c.flavour === 'caption');
    const captionText = (missingCaption?.children as Array<{insert?: string}>).map(op => op.insert ?? '').join('');
    expect(captionText).toContain('缺失截图');
    expect(captionText).toContain('file:///Users/alice/Desktop/missing.png');

    const inlinePara = finalized.children.find(
      b => b.flavour === 'paragraph'
        && (b.children as Array<{insert?: unknown}>).some(op => typeof op.insert === 'string' && op.insert.includes('段落内')),
    );
    expect(inlinePara?.children).toEqual(expect.arrayContaining([
      expect.objectContaining({insert: {image: 'https://oss.example.com/icon.png'}}),
      expect.objectContaining({insert: '[图片缺失：行内缺失（./no-icon.png）]'}),
    ]));

    expect(finalized.children.some(b => b.flavour === 'video')).toBe(false);
    expect(finalized.children.some(
      b => b.flavour === 'paragraph'
        && (b.children as Array<{insert?: unknown}>).some(op => typeof op.insert === 'string' && op.insert.includes('本地视频未导入')),
    )).toBe(true);
  });

  it('blocks path traversal, out-of-scope file:// URIs, non-image extensions, and spoofed magic bytes', async () => {
    expect(resolveLocalImportImagePaths('/Users/alice/docs/sub/note.md', '../images/a.png')).toEqual([
      '/Users/alice/docs/images/a.png',
    ]);
    expect(resolveLocalImportImagePaths('C:\\Users\\alice\\docs\\note.md', '..\\images\\a.png')).toEqual([
      'C:\\Users\\alice\\images\\a.png',
    ]);
    expect(resolveLocalImportImagePaths('/Users/alice/a/b/c/note.md', '../../../secret.png')).toEqual([]);
    expect(resolveLocalImportImagePaths('/Users/alice/docs/note.md', 'file:///Users/bob/secret.png')).toEqual([]);
    expect(resolveLocalImportImagePaths('/Users/alice/docs/note.md', './.env')).toEqual([]);

    const fakePng = new TextEncoder().encode('root:x:0:0:root:/root:/bin/bash');
    expect(detectImageMimeFromBytes(fakePng, 'image/png', 'passwd.png')).toBeNull();
    const resolver = createLocalImageResolver('/Users/alice/docs/note.md', {read: async () => fakePng});
    expect(await resolver.resolveImage('./passwd.png')).toBeNull();
  });
});
