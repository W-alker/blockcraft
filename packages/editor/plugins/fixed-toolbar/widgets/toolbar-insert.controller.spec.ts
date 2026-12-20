import { ToolbarInsertController } from './toolbar-insert.controller';

describe('ToolbarInsertController document input', () => {
    it('resolves insertion against the current document after the host replaces its input', () => {
        const parent = { id: 'root', parentBlock: null };
        const block = { id: 'p1', parentId: 'root', parentBlock: parent };
        const selection = {
            collapsed: true,
            start: { type: 'gap', side: 'after', block },
            getTableCellSelection: () => null,
        } as unknown as BlockCraft.Selection;
        const first = {
            schemas: { get: () => ({ metadata: {} }) },
            canInsertChild: vi.fn().mockName('first').mockReturnValue(false),
        };
        const second = {
            schemas: first.schemas,
            canInsertChild: vi.fn().mockName('second').mockReturnValue(true),
        };
        let current = first;
        const controller = new ToolbarInsertController(() => current as unknown as BlockCraft.Doc, {
            isReadonly: () => false,
            isDestroyed: () => false,
            getSelectionJSON: () => null,
            restoreSelection() { },
            isLiveSelection: (value): value is BlockCraft.Selection => !!value,
            isReadonlySelection: () => false,
            syncToolbarState() { },
            markForCheck() { },
        });
        expect(controller.canInsertBlock('image', selection)).toBe(false);
        current = second;
        expect(controller.canInsertBlock('image', selection)).toBe(true);
        expect(second.canInsertChild).toHaveBeenCalledWith('root', 'image');
    });
});
