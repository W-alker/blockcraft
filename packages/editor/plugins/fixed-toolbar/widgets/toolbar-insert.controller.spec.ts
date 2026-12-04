import {ToolbarInsertController} from './toolbar-insert.controller';

describe('ToolbarInsertController document input', () => {
  it('resolves insertion against the current document after the host replaces its input', () => {
    const parent = {id: 'root', parentBlock: null};
    const block = {id: 'p1', parentId: 'root', parentBlock: parent};
    const selection = {
      collapsed: true,
      start: {type: 'gap', side: 'after', block},
      getTableCellSelection: () => null,
    } as unknown as BlockCraft.Selection;
    const first = {
      schemas: {get: () => ({metadata: {}})},
      canInsertChild: jasmine.createSpy('first').and.returnValue(false),
    };
    const second = {
      schemas: first.schemas,
      canInsertChild: jasmine.createSpy('second').and.returnValue(true),
    };
    let current = first;
    const controller = new ToolbarInsertController(() => current as unknown as BlockCraft.Doc, {
      isReadonly: () => false,
      isDestroyed: () => false,
      getSelectionJSON: () => null,
      restoreSelection() {},
      isLiveSelection: (value): value is BlockCraft.Selection => !!value,
      isReadonlySelection: () => false,
      syncToolbarState() {},
      markForCheck() {},
    });
    expect(controller.canInsertBlock('image', selection)).toBeFalse();
    current = second;
    expect(controller.canInsertBlock('image', selection)).toBeTrue();
    expect(second.canInsertChild).toHaveBeenCalledWith('root', 'image');
  });
});
