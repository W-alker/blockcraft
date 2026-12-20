import type { Mock } from "vitest";
import { Subject } from "rxjs";
import { TranslatePlugin, TranslatePluginService } from "./translate.plugin";

const createService = (): TranslatePluginService => ({
    translate: vi.fn().mockName("translate").mockResolvedValue("translated"),
    getSupportedLanguages: vi.fn().mockName("getSupportedLanguages").mockResolvedValue([]),
});

const createEditableBlock = (id = "p1") => ({
    id,
    flavour: "paragraph",
    textLength: 6,
    textContent: vi.fn().mockName("textContent").mockReturnValue("source"),
    replaceText: vi.fn().mockName("replaceText"),
    insertText: vi.fn().mockName("insertText"),
    setInlineRange: vi.fn().mockName("setInlineRange"),
    hostElement: document.createElement("paragraph-block"),
});

describe("TranslatePlugin lifecycle", () => {
    it("tears down readonly and document destroy observers on destroy", () => {
        const onDestroy$ = new Subject<void>();
        const readonlySub = {
            unsubscribe: vi.fn().mockName("unsubscribeReadonly"),
        };
        const plugin = new TranslatePlugin({ persistLastTargetLang: false });
        (plugin as any).doc = {
            onDestroy$,
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue(readonlySub),
        };
        const closePreview = vi.spyOn(plugin as any, "closePreview");

        plugin.init();
        plugin.destroy();
        onDestroy$.next();

        expect(closePreview).toHaveBeenCalledTimes(1);
        expect(readonlySub.unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("does not expose translate menu for a stale active block", () => {
        const block = createEditableBlock();
        const plugin = new TranslatePlugin({
            persistLastTargetLang: false,
            service: createService(),
        });
        (plugin as any).doc = {
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
        };

        const options = plugin.createBlockControllerOptions();
        const sections = options.blockMenuResolver!({
            activeBlock: block as any,
            doc: (plugin as any).doc,
            readonly: { readonly: false, source: null, lockUserId: null, lockKind: null },
            findClosestBlock: () => null,
        });

        expect(sections).toEqual([]);
    });

    it("does not consume translate action for a stale active block", () => {
        const block = createEditableBlock();
        const plugin = new TranslatePlugin({
            persistLastTargetLang: false,
            service: createService(),
        });
        (plugin as any).doc = {
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
        };

        const translateParagraph = vi.spyOn(plugin as any, "translateParagraph").mockReturnValue(undefined);
        const options = plugin.createBlockControllerOptions();
        const handled = options.blockMenuActionHandler!({
            item: { name: "translate-paragraph" } as any,
            source: "simple",
            path: [],
        }, {
            activeBlock: block as any,
            doc: (plugin as any).doc,
            readonly: { readonly: false, source: null, lockUserId: null, lockKind: null },
            findClosestBlock: () => null,
        });

        expect(handled).toBe(false);
        expect(translateParagraph).not.toHaveBeenCalled();
    });

    it("does not replace text when the preview block became stale", () => {
        const block = createEditableBlock();
        const plugin = new TranslatePlugin({
            persistLastTargetLang: false,
            service: createService(),
        });
        (plugin as any).doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
            messageService: {
                warn: vi.fn().mockName("warn"),
                success: vi.fn().mockName("success"),
            },
        };
        (plugin as any)._activeEditableBlock = block;
        (plugin as any)._translatedText = "translated";

        (plugin as any).replaceOriginalText();

        expect(block.replaceText).not.toHaveBeenCalled();
        expect(block.setInlineRange).not.toHaveBeenCalled();
        expect((plugin as any).doc.messageService.success).not.toHaveBeenCalled();
    });

    it("discards an awaited translation when the block becomes readonly", async () => {
        let resolveTranslation!: (value: string) => void;
        const service = createService();
        (service.translate as Mock).mockReturnValue(new Promise<string>(resolve => {
            resolveTranslation = resolve;
        }));
        const block = createEditableBlock();
        const previewRef = {
            setInput: vi.fn().mockName("setInput"),
        };
        const readonlyManager = {
            isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(false),
        };
        const plugin = new TranslatePlugin({
            persistLastTargetLang: false,
            service,
        });
        (plugin as any).doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            readonlyManager,
            messageService: {
                warn: vi.fn().mockName("warn"),
            },
        };
        (plugin as any)._activeEditableBlock = block;
        (plugin as any)._previewRef = previewRef;

        const translation = (plugin as any).translateParagraph(block, { reusePreview: true });
        readonlyManager.isReadonly.mockReturnValue(true);
        resolveTranslation("translated");
        await translation;

        expect((plugin as any)._translatedText).toBe("");
        expect(previewRef.setInput).not.toHaveBeenCalledWith("translatedText", "translated");
    });
});
