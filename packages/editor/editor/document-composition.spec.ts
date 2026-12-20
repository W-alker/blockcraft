import { ApplicationRef, Injector } from '@angular/core';
import { Overlay } from '@angular/cdk/overlay';
import * as Y from 'yjs';
import * as publicApi from '@ccc/blockcraft';
import { BlockCraftDoc as LegacyDocument } from '../framework/doc';
import { CoreBlockCraftDoc as CoreDocument, type DocConfig } from '../framework/doc/document';
import { ClipboardManager as LegacyClipboard } from '../framework/modules/clipboard';
import { CoreClipboardManager as CoreClipboard } from '../framework/modules/clipboard/clipboard-manager';
import { BlockCraftDocBuilder as LegacyBuilder } from '../framework/chain/doc-builder';
import { SchemaManager } from '../framework/block-std/schema';
import { UIEventDispatcher } from '../framework/block-std/event/dispatcher';
import { DOC_ADAPTER_SERVICE_TOKEN, DOC_MESSAGE_SERVICE_TOKEN } from '../framework/angular/host-service-tokens';
import { NoopLogger } from '@ccc/blockcraft/global/logger';
import { inlineImageEmbedConverter } from '../embeds/image';
import { inlineIconEmbedConverter } from '../embeds/icon';
import { BlockCraftDoc } from './document';
import { ClipboardManager } from './clipboard-manager';
import { BlockCraftDocBuilder } from './doc-builder';
import { BUNDLED_CLIPBOARD_SOURCE_ADAPTERS } from './clipboard-source-adapters';

describe('默认文档装配与领域实现', () => {
    const cleanups: (() => void)[] = [];
    afterEach(() => { cleanups.splice(0).reverse().forEach(cleanup => cleanup()); });

    function config(): DocConfig {
        const yDoc = new Y.Doc();
        const injector = Injector.create({ providers: [
                { provide: ApplicationRef, useValue: { injector: Injector.NULL } },
                { provide: Overlay, useValue: {} },
                { provide: DOC_ADAPTER_SERVICE_TOKEN, useValue: { supportedAdapters: [] } },
                { provide: DOC_MESSAGE_SERVICE_TOKEN, useValue: { warn() { }, info() { }, error() { }, success() { } } },
            ] });
        cleanups.push(() => { injector.destroy(); yDoc.destroy(); });
        return { docId: 'composition', yDoc, injector, schemas: new SchemaManager([]), logger: new NoopLogger() };
    }
    function own<T extends CoreDocument>(doc: T): T {
        cleanups.push(() => { doc.onDestroy$.next(undefined); doc.destroy(); });
        return doc;
    }

    it('主入口、旧路径与默认装配导出同一个构造器', () => {
        expect(publicApi.BlockCraftDoc).toBe(BlockCraftDoc);
        expect(publicApi.CoreBlockCraftDoc).toBe(CoreDocument);
        expect(LegacyDocument).toBe(BlockCraftDoc);
        expect(publicApi.ClipboardManager).toBe(ClipboardManager);
        expect(publicApi.CoreClipboardManager).toBe(CoreClipboard);
        expect(LegacyClipboard).toBe(ClipboardManager);
        expect(publicApi.BlockCraftDocBuilder).toBe(BlockCraftDocBuilder);
        expect(LegacyBuilder).toBe(BlockCraftDocBuilder);
    });

    it('旧构造器保留默认来源、Embed 覆盖规则和 config 引用', () => {
        const options = config();
        const override = { ...inlineImageEmbedConverter };
        options.embeds = [['image', override]];
        const doc = own(new LegacyDocument(options));
        expect(doc.config).toBe(options);
        expect(doc).toBeInstanceOf(CoreDocument);
        expect(doc.clipboard).toBeInstanceOf(LegacyClipboard);
        expect((doc.clipboard as any)._sourceAdapters).toBe(BUNDLED_CLIPBOARD_SOURCE_ADAPTERS);
        expect(new Map(doc.config.embeds).get('image')).toBe(override);
        expect(new Map(doc.config.embeds).get('icon')).toBe(inlineIconEmbedConverter);
    });

    it('领域文档只使用显式装配；来源列表和 Embed 可以为空', () => {
        const createClipboard = vi.fn().mockName('createClipboard').mockImplementation((doc: BlockCraft.Doc) => new CoreClipboard(doc, []));
        const resolveEmbeds = vi.fn().mockName('resolveEmbeds').mockReturnValue([]);
        const doc = own(new CoreDocument(config(), { createClipboard, resolveEmbeds }));
        expect(createClipboard).toHaveBeenCalledTimes(1);
        expect(createClipboard).toHaveBeenCalledWith(doc);
        expect(resolveEmbeds).toHaveBeenCalledTimes(1);
        expect(resolveEmbeds).toHaveBeenCalledWith(undefined);
        expect((doc.clipboard as any)._sourceAdapters).toEqual([]);
        expect(doc.clipboard).not.toBeInstanceOf(LegacyClipboard);
        expect(doc.config.embeds).toEqual([]);
    });

    it('Builder 保持默认装配，剪贴板事件每个实例只注册一次', () => {
        const options = config();
        const add = vi.spyOn(UIEventDispatcher.prototype, 'add');
        const doc = own(LegacyBuilder.create()
            .docId(options.docId).schemas(options.schemas).injector(options.injector)
            .logger(options.logger).yDoc(options.yDoc).build());
        expect(doc).toBeInstanceOf(LegacyDocument);
        expect(doc.clipboard).toBeInstanceOf(LegacyClipboard);
        expect(new Map(doc.config.embeds).get('image')).toBe(inlineImageEmbedConverter);
        // 装饰器位于核心类上；兼容子类不能再注册同一组事件。
        const clipboardEvents = vi.mocked(add).mock.calls.filter(([name]) => name === 'copy' || name === 'cut' || name === 'paste');
        expect(clipboardEvents.map(([name]) => name).sort()).toEqual(['copy', 'cut', 'paste']);
    });
    it('主入口公开组合会话，Builder 显式绑定其独立运行时', () => {
        const options = config();
        options.yDoc.getMap('blocks').set('composition-root', publicApi.native2YBlock({
            id: 'composition-root', flavour: 'root', nodeType: publicApi.BlockNodeType.root,
            props: {}, meta: {}, children: [],
        }));
        const session = new publicApi.DocumentCompositionSession({
            sharedDoc: options.yDoc, rootId: 'composition-root', regions: [],
        });
        cleanups.push(() => session.dispose());
        const doc = own(BlockCraftDocBuilder.create()
            .docId(options.docId).schemas(options.schemas).injector(options.injector)
            .logger(options.logger).contentComposition(session).clone().build());
        expect(doc.config.contentComposition).toBe(session);
        expect(doc.yDoc).toBe(session.editorDoc);
        expect(doc.yDoc).not.toBe(options.yDoc);
    });

    it('未挂载 root 直接 destroy() 时不污染 yDoc.share、不误调未注册插件并完整释放修订与子系统资源', () => {
        const unregisteredPluginDestroy = vi.fn().mockName('unregisteredPluginDestroy');
        const unregisteredPlugin = {
            name: 'unregistered-test-plugin',
            version: 1,
            interactionConfigs: [],
            register: vi.fn().mockName('register'),
            init: vi.fn().mockName('init'),
            destroy: unregisteredPluginDestroy,
        };
        const options = { ...config(), plugins: [unregisteredPlugin as any] };
        const doc = new LegacyDocument(options);
        const onDestroySpy = vi.fn().mockName('onDestroy');
        doc.onDestroy(onDestroySpy);

        expect(options.yDoc.share.has('bc:revisions')).toBe(false);
        expect(options.yDoc.share.has('bc:revision-decisions')).toBe(false);
        expect(options.yDoc.share.has('bc:revision-meta')).toBe(false);
        expect(doc.revisions.peekRevisionMap()).toBeNull();

        // 不手工触发 onDestroy$，仅调用 doc.destroy()
        doc.destroy();

        expect(onDestroySpy).toHaveBeenCalledTimes(1);
        expect(unregisteredPluginDestroy).not.toHaveBeenCalled();
        expect(doc.onDestroy$.isStopped).toBe(true);
        expect(doc.afterInit$.isStopped).toBe(true);
        expect(doc.readonlySwitch$.isStopped).toBe(true);
        expect(doc.themeChange$.isStopped).toBe(true);
        expect(doc.revisions.state$.isStopped).toBe(true);
        expect(doc.revisions.change$.isStopped).toBe(true);
        expect(doc.onChildrenUpdate$.isStopped).toBe(true);
        expect(doc.onTextUpdate$.isStopped).toBe(true);
        expect(doc.selection.selectionChange$.isStopped).toBe(true);
        expect(doc.event.hasHandler('paste')).toBe(false);

        // 销毁后即便外部向 yDoc 写入修订域，也不应触发旧 manager 的监听或异常
        expect(() => {
            options.yDoc.getMap('bc:revisions').set('r-after', { id: 'r-after' });
        }).not.toThrow();
        expect(doc.revisions.peekRevisionMap()).toBeNull();
        // 幂等重复销毁安全
        expect(() => doc.destroy()).not.toThrow();
    });

});
