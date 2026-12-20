import type { Mock } from "vitest";
import { BlockNodeType, ClipboardDataType, IBlockProps, IBlockSnapshot } from "../framework";
import { findFirstTableSnapshot, getPastedTableCellRows, TableBlockBinding } from "./tableBlockBinding";

const editable = (id: string, text: string): IBlockSnapshot => ({
    id,
    flavour: 'paragraph',
    nodeType: BlockNodeType.editable,
    props: {},
    meta: {},
    children: [{ insert: text }]
});

const cell = (id: string, text: string, props: IBlockProps = {}): IBlockSnapshot => ({
    id,
    flavour: 'table-cell',
    nodeType: BlockNodeType.block,
    props,
    meta: {},
    children: [editable(`${id}-p`, text)]
});

const row = (id: string, cells: IBlockSnapshot[]): IBlockSnapshot => ({
    id,
    flavour: 'table-row',
    nodeType: BlockNodeType.block,
    props: {},
    meta: {},
    children: cells
});

const table = (id: string, rows: IBlockSnapshot[]): IBlockSnapshot => ({
    id,
    flavour: 'table',
    nodeType: BlockNodeType.block,
    props: { colWidths: [] },
    meta: {},
    children: rows
});

describe('TableBlockBinding paste helpers', () => {
    for (const modelBacked of [false, true]) {
        it(`preflights all target cells before any deletion (${modelBacked ? 'model' : 'mounted'})`, () => {
            const binding = new TableBlockBinding();
            const cells = ['a', 'b'].map(id => ({ id, flavour: 'table-cell', props: {}, childrenLength: 1, getIndexOfParent: () => 0 }));
            const transact = vi.fn().mockName('transact').mockImplementation((fn: () => void) => fn());
            const insert = vi.fn().mockName('insert');
            const remove = vi.fn().mockName('delete');
            const warn = vi.fn().mockName('warn');
            (binding as any).doc = {
                config: { maxIncomingContentBytes: 1000 }, messageService: { warn },
                crud: { transact, insertBlocks: insert, insertBlockSnapshots: insert, deleteBlocks: remove },
                model: { getChildrenIds: () => ['old'] },
                getBlockById: (id: string) => cells.find(cell => cell.id === id),
            };
            vi.spyOn(binding as any, '_getTableModelGrid').mockReturnValue(modelBacked
                ? { rowCount: 1, columnCount: 2, getVisibleSourceCellIdAt: (_r: number, c: number) => cells[c]?.id }
                : undefined);
            const target = { id: 't', rowLength: 1, getChildrenByIndex: () => ({ childrenIds: ['a', 'b'] }) };
            const source = table('source', [row('r', [cell('first', 'small'), cell('second', '中'.repeat(500))])]);
            (binding as any)._fillTableFromSnapshot(target, source, [0, 0]);
            expect(transact).not.toHaveBeenCalled();
            expect(remove).not.toHaveBeenCalled();
            expect(insert).not.toHaveBeenCalled();
            expect(warn).toHaveBeenCalledTimes(1);
        });
    }

    it('finds the first table inside a pasted root snapshot', () => {
        const tableSnapshot = table('table-1', []);
        const root: IBlockSnapshot = {
            id: 'root',
            flavour: 'root',
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [
                editable('p1', 'before'),
                tableSnapshot
            ]
        };

        expect(findFirstTableSnapshot(root)).toBe(tableSnapshot);
    });

    it('returns visible pasted table cells as a row matrix', () => {
        const tableSnapshot = table('table-1', [
            row('row-1', [
                cell('cell-1', 'A1'),
                cell('cell-hidden', '', { display: 'none' }),
                cell('cell-2', 'B1')
            ]),
            row('row-2', [
                cell('cell-3', 'A2'),
                cell('cell-4', 'B2')
            ])
        ]);

        const rows = getPastedTableCellRows(tableSnapshot);

        expect(rows.map(cells => cells.map(c => c.id))).toEqual([
            ['cell-1', 'cell-2'],
            ['cell-3', 'cell-4']
        ]);
    });

    it('keeps merged source cell coordinates when filling target cells', () => {
        const sourceTable = table('table-1', [
            row('row-1', [
                cell('source-1', 'A1', { rowspan: 2 }),
                cell('source-2', 'B1')
            ]),
            row('row-2', [
                cell('source-hidden', '', { display: 'none' }),
                cell('source-3', 'B2')
            ])
        ]);
        const targetCells = new Map<string, {
            id: string;
            flavour: string;
            props: IBlockProps;
            childrenLength: number;
            getIndexOfParent: () => number;
        }>([
            ['target-1', { id: 'target-1', flavour: 'table-cell', props: {}, childrenLength: 0, getIndexOfParent: () => 0 }],
            ['target-2', { id: 'target-2', flavour: 'table-cell', props: {}, childrenLength: 0, getIndexOfParent: () => 1 }],
            ['target-3', { id: 'target-3', flavour: 'table-cell', props: {}, childrenLength: 0, getIndexOfParent: () => 0 }],
            ['target-4', { id: 'target-4', flavour: 'table-cell', props: {}, childrenLength: 0, getIndexOfParent: () => 1 }]
        ]);
        const insertions: Array<{
            parentId: string;
            children: IBlockSnapshot[];
        }> = [];
        const binding = new TableBlockBinding();
        (binding as any).doc = {
            crud: {
                transact: (callback: () => void) => callback(),
                deleteBlocks: () => { },
                insertBlocks: (parentId: string, _index: number, children: IBlockSnapshot[]) => {
                    insertions.push({ parentId, children });
                }
            },
            schemas: {
                createSnapshot: () => editable('empty', '')
            },
            logger: { warn: () => { } },
            selection: { recalculate: () => { }, setCursorAtBlock: () => { } },
            getBlockById: (id: string) => targetCells.get(id),
        };
        const rafSpy = (window.requestAnimationFrame as any).and
            ? window.requestAnimationFrame as Mock
            : vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(undefined as any);
        rafSpy.mockReturnValue(0);
        (binding as any)._fillTableFromSnapshot({
            rowLength: 2,
            getChildrenByIndex: (rowIndex: number) => ({
                childrenIds: rowIndex === 0
                    ? ['target-1', 'target-2']
                    : ['target-3', 'target-4']
            }),
            getCellByCoordinate: () => targetCells.get('target-1'),
            _clearSelectionUiState: () => { }
        }, sourceTable, [0, 0]);

        const insertedTextByCell = new Map(insertions.map(insertion => [
            insertion.parentId,
            ((insertion.children[0].children as {
                insert: string;
            }[])[0]).insert
        ]));

        expect(insertedTextByCell.get('target-1')).toBe('A1');
        expect(insertedTextByCell.get('target-2')).toBe('B1');
        expect(insertedTextByCell.has('target-3')).toBe(false);
        expect(insertedTextByCell.get('target-4')).toBe('B2');
    });

    it('skips async table paste when the original table selection is stale after parsing', async () => {
        const binding = new TableBlockBinding();
        const preventDefault = vi.fn().mockName('preventDefault');
        const tableElement = { getAttribute: () => 'table-1' };
        const sourceTable = table('source-table', [row('source-row', [cell('source-cell', 'A1')])]);
        const targetCell = {
            id: 'cell-1',
            flavour: 'table-cell',
            parentId: 'row-1',
            props: {},
            getIndexOfParent: () => 0,
            hostElement: {
                closest: (selector: string) => selector === '.table-block[data-block-id]' ? tableElement : null,
            },
        };
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            rowLength: 1,
            colLength: 1,
            childrenIds: ['row-1'],
            confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            getCellByCoordinate: vi.fn().mockName('getCellByCoordinate').mockReturnValue(targetCell),
        };
        let live = true;
        const doc = {
            isReadonly: false,
            logger: { warn: vi.fn().mockName('warn') },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => {
                if (!live)
                    throw new Error('missing');
                if (id === 'table-1')
                    return tableBlock;
                if (id === 'cell-1')
                    return targetCell;
                if (id === 'row-1')
                    return { id: 'row-1' };
                return null;
            }),
        };
        (binding as any).doc = doc;

        let resolveParse!: (value: IBlockSnapshot) => void;
        vi.spyOn(binding as any, '_parsePastedTableSnapshot').mockReturnValue(new Promise(resolve => {
            resolveParse = resolve;
        }));
        const fill = vi.spyOn(binding as any, '_fillTableFromSnapshot').mockReturnValue(undefined);
        const selection = {
            start: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            end: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            anchor: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            head: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            commonParent: 'table-1',
            firstBlock: targetCell,
            lastBlock: targetCell,
            isInSameBlock: true,
            getTableCellSelection: () => ({
                tableId: 'table-1',
                anchorCellId: 'cell-1',
                headCellId: 'cell-1',
            }),
            getBoundarySelectedChildIds: () => null,
        };
        const state = {
            selection,
            dataTypes: [ClipboardDataType.TEXT],
            getData: (type: ClipboardDataType) => type === ClipboardDataType.TEXT ? 'A\tB' : null,
        };
        const context = {
            preventDefault,
            get: () => state,
        };

        const result = binding.handlePaste(context as any);
        live = false;
        resolveParse(sourceTable);
        await Promise.resolve();

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(fill).not.toHaveBeenCalled();
        expect(doc.logger.warn).toHaveBeenCalledWith('table paste target selection is stale, abort');
    });

    it('applies async table paste for a model table-cell selection against the live table instance', async () => {
        const binding = new TableBlockBinding();
        const preventDefault = vi.fn().mockName('preventDefault');
        const tableElement = { getAttribute: () => 'table-1' };
        const sourceTable = table('source-table', [row('source-row', [cell('source-cell', 'A1')])]);
        const targetCell = {
            id: 'cell-1',
            flavour: 'table-cell',
            parentId: 'row-1',
            props: {},
            getIndexOfParent: () => 0,
            hostElement: {
                closest: (selector: string) => selector === '.table-block[data-block-id]' ? tableElement : null,
            },
        };
        const makeTableBlock = (label: string) => ({
            id: 'table-1',
            flavour: 'table',
            rowLength: 1,
            colLength: 1,
            childrenIds: ['row-1'],
            label,
            confirmSelection: vi.fn().mockName(`${label}.confirmSelection`).mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getSelectedCoordinates: vi.fn().mockName(`${label}.getSelectedCoordinates`),
            getCellByCoordinate: vi.fn().mockName(`${label}.getCellByCoordinate`).mockReturnValue(targetCell),
        });
        const staleTable = makeTableBlock('stale');
        const liveTable = makeTableBlock('live');
        let resolveLive = false;
        const doc = {
            isReadonly: false,
            logger: { warn: vi.fn().mockName('warn') },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => {
                if (id === 'table-1')
                    return resolveLive ? liveTable : staleTable;
                if (id === 'cell-1')
                    return targetCell;
                if (id === 'row-1')
                    return { id: 'row-1' };
                return null;
            }),
        };
        (binding as any).doc = doc;

        let resolveParse!: (value: IBlockSnapshot) => void;
        vi.spyOn(binding as any, '_parsePastedTableSnapshot').mockReturnValue(new Promise(resolve => {
            resolveParse = resolve;
        }));
        const fill = vi.spyOn(binding as any, '_fillTableFromSnapshot').mockReturnValue(undefined);
        const selection = {
            start: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            end: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            anchor: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            head: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            commonParent: 'table-1',
            firstBlock: targetCell,
            lastBlock: targetCell,
            isInSameBlock: true,
            getTableCellSelection: () => ({
                tableId: 'table-1',
                anchorCellId: 'cell-1',
                headCellId: 'cell-1',
            }),
            getBoundarySelectedChildIds: () => null,
        };
        const state = {
            selection,
            dataTypes: [ClipboardDataType.TEXT],
            getData: (type: ClipboardDataType) => type === ClipboardDataType.TEXT ? 'A\tB' : null,
        };
        const context = {
            preventDefault,
            get: () => state,
        };

        const result = binding.handlePaste(context as any);
        resolveLive = true;
        resolveParse(sourceTable);
        await Promise.resolve();

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(fill).toHaveBeenCalledWith(liveTable, sourceTable, [0, 0]);
        expect(doc.logger.warn).not.toHaveBeenCalled();
    });

    it('does not intercept table paste when the text selection cell is stale', () => {
        const binding = new TableBlockBinding();
        const preventDefault = vi.fn().mockName('preventDefault');
        const tableElement = { getAttribute: () => 'table-1' };
        const cellElement = { getAttribute: () => 'missing-cell' };
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            childrenIds: ['row-1'],
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates').mockReturnValue(null),
        };
        const firstBlock = {
            id: 'paragraph-1',
            flavour: 'paragraph',
            hostElement: {
                closest: (selector: string) => {
                    if (selector === '.table-block[data-block-id]')
                        return tableElement;
                    if (selector === 'td[data-block-id]')
                        return cellElement;
                    return null;
                },
            },
        };
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === 'table-1' ? tableBlock : null),
        };
        (binding as any).doc = doc;
        const parse = vi.spyOn(binding as any, '_parsePastedTableSnapshot').mockReturnValue(undefined);
        const context = {
            preventDefault,
            get: () => ({
                selection: {
                    firstBlock,
                    getTableCellSelection: () => null,
                },
                dataTypes: [ClipboardDataType.TEXT],
                getData: (type: ClipboardDataType) => type === ClipboardDataType.TEXT ? 'A\tB' : null,
            }),
        };

        const result = binding.handlePaste(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(parse).not.toHaveBeenCalled();
    });

    it('restores the table paste cursor without resampling or manually clearing selection UI', () => {
        const binding = new TableBlockBinding();
        const targetCell = { id: 'cell-1' };
        const liveTable = {
            id: 'table-1',
            flavour: 'table',
            getCellByCoordinate: vi.fn().mockName('getCellByCoordinate').mockReturnValue(targetCell),
            _clearSelectionUiState: vi.fn().mockName('_clearSelectionUiState'),
        };
        const doc = {
            logger: { warn: vi.fn().mockName('warn') },
            selection: {
                setCursorAtBlock: vi.fn().mockName('setCursorAtBlock'),
                recalculate: vi.fn().mockName('recalculate'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === liveTable.id ? liveTable : targetCell),
        };
        (binding as any).doc = doc;
        (binding as any)._restoreCursorInCell(liveTable, [1, 2]);

        expect(liveTable.getCellByCoordinate).toHaveBeenCalledWith(1, 2);
        expect(doc.selection.setCursorAtBlock).toHaveBeenCalledTimes(1);
        expect(doc.selection.setCursorAtBlock).toHaveBeenCalledWith(targetCell, false, false);
        expect(liveTable._clearSelectionUiState).not.toHaveBeenCalled();
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.logger.warn).not.toHaveBeenCalled();
    });

    it('keeps the current selection model when table paste cursor projection fails', () => {
        const binding = new TableBlockBinding();
        const targetCell = { id: 'cell-1' };
        const projectionError = new Error('projection failed');
        const liveTable = {
            id: 'table-1',
            flavour: 'table',
            getCellByCoordinate: vi.fn().mockName('getCellByCoordinate').mockReturnValue(targetCell),
            _clearSelectionUiState: vi.fn().mockName('_clearSelectionUiState'),
        };
        const doc = {
            logger: { warn: vi.fn().mockName('warn') },
            selection: {
                setCursorAtBlock: vi.fn().mockName('setCursorAtBlock').mockImplementation(() => {
                    throw projectionError;
                }),
                recalculate: vi.fn().mockName('recalculate'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === liveTable.id ? liveTable : targetCell),
        };
        (binding as any).doc = doc;
        (binding as any)._restoreCursorInCell(liveTable, [0, 0]);

        expect(liveTable._clearSelectionUiState).not.toHaveBeenCalled();
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
        expect(doc.logger.warn).toHaveBeenCalledTimes(1);
        expect(doc.logger.warn).toHaveBeenCalledWith('restoreTablePasteCursor error', projectionError);
    });

    it('skips table paste cursor restore when the table is stale before animation frame', () => {
        const binding = new TableBlockBinding();
        const doc = {
            logger: { warn: vi.fn().mockName('warn') },
            selection: {
                setCursorAtBlock: vi.fn().mockName('setCursorAtBlock'),
                recalculate: vi.fn().mockName('recalculate'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation(() => {
                throw new Error('missing');
            }),
        };
        (binding as any).doc = doc;
        (binding as any)._restoreCursorInCell({
            id: 'table-1',
            getCellByCoordinate: vi.fn().mockName('getCellByCoordinate'),
            _clearSelectionUiState: vi.fn().mockName('_clearSelectionUiState'),
        }, [0, 0]);

        expect(doc.selection.setCursorAtBlock).not.toHaveBeenCalled();
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
    });

    it('does not intercept plain text paste inside a writable cell when another block in the table is readonly', () => {
        const binding = new TableBlockBinding();
        const preventDefault = vi.fn().mockName('preventDefault');
        const tableElement = { getAttribute: () => 'table-1' };
        const cellElement = { getAttribute: () => 'cell-2' };
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            childrenIds: ['row-1'],
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates').mockReturnValue(null),
        };
        const firstBlock = {
            id: 'paragraph-2',
            flavour: 'paragraph',
            hostElement: {
                closest: (selector: string) => {
                    if (selector === '.table-block[data-block-id]')
                        return tableElement;
                    if (selector === 'td[data-block-id]')
                        return cellElement;
                    return null;
                },
            },
        };
        (binding as any).doc = {
            isReadonly: false,
            readonlyManager: {
                isReadonly: vi.fn().mockName('isReadonly').mockReturnValue(false),
                containsReadonly: vi.fn().mockName('containsReadonly').mockImplementation((target: any) => target === tableBlock || target === 'table-1'),
            },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === 'table-1' ? tableBlock : null),
        };
        const parse = vi.spyOn(binding as any, '_parsePastedTableSnapshot').mockReturnValue(undefined);
        const context = {
            preventDefault,
            get: () => ({
                selection: {
                    firstBlock,
                    getTableCellSelection: () => null,
                },
                dataTypes: [ClipboardDataType.TEXT],
                getData: (type: ClipboardDataType) => type === ClipboardDataType.TEXT ? 'plain text' : null,
            }),
        };

        const result = binding.handlePaste(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(parse).not.toHaveBeenCalled();
    });

    it('allows table paste into writable target cells while another cell in the table is readonly', async () => {
        const binding = new TableBlockBinding();
        const preventDefault = vi.fn().mockName('preventDefault');
        const tableElement = { getAttribute: () => 'table-1' };
        const cellElement = { getAttribute: () => 'cell-2' };
        const cells = new Map<string, any>([
            ['cell-1', { id: 'cell-1', flavour: 'table-cell', parentId: 'row-1', props: {}, childrenLength: 1, getIndexOfParent: () => 0 }],
            ['cell-2', { id: 'cell-2', flavour: 'table-cell', parentId: 'row-1', props: {}, childrenLength: 1, getIndexOfParent: () => 1 }],
        ]);
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            rowLength: 1,
            colLength: 2,
            childrenIds: ['row-1'],
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates').mockReturnValue(null),
            getChildrenByIndex: () => ({ childrenIds: ['cell-1', 'cell-2'] }),
            getCellByCoordinate: (_r: number, c: number) => cells.get(c === 0 ? 'cell-1' : 'cell-2'),
        };
        const firstBlock = {
            id: 'paragraph-2',
            flavour: 'paragraph',
            hostElement: {
                closest: (selector: string) => {
                    if (selector === '.table-block[data-block-id]')
                        return tableElement;
                    if (selector === 'td[data-block-id]')
                        return cellElement;
                    return null;
                },
            },
        };
        const insertions: Array<{
            parentId: string;
            children: IBlockSnapshot[];
        }> = [];
        (binding as any).doc = {
            isReadonly: false,
            logger: { warn: vi.fn().mockName('warn') },
            readonlyManager: {
                isReadonly: vi.fn().mockName('isReadonly').mockImplementation((target: any) => (typeof target === 'string' ? target : target?.id) === 'cell-1'),
                containsReadonly: vi.fn().mockName('containsReadonly').mockImplementation((target: any) => (typeof target === 'string' ? target : target?.id) === 'table-1'),
            },
            crud: {
                transact: vi.fn().mockName('transact').mockImplementation((cb: () => void) => cb()),
                deleteBlocks: vi.fn().mockName('deleteBlocks'),
                insertBlocks: vi.fn().mockName('insertBlocks').mockImplementation((parentId: string, _idx: number, children: IBlockSnapshot[]) => {
                    insertions.push({ parentId, children });
                }),
            },
            schemas: {
                createSnapshot: () => editable('empty', ''),
            },
            selection: { setCursorAtBlock: vi.fn().mockName('setCursorAtBlock') },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => {
                if (id === 'table-1')
                    return tableBlock;
                if (id === 'paragraph-2')
                    return firstBlock;
                return cells.get(id) ?? null;
            }),
        };
        const rafSpy = (window.requestAnimationFrame as any).and
            ? window.requestAnimationFrame as Mock
            : vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(undefined as any);
        rafSpy.mockReturnValue(0);
        const sourceTable = table('source', [row('r', [cell('s1', 'NEW')])]);
        vi.spyOn(binding as any, '_parsePastedTableSnapshot').mockResolvedValue(sourceTable);

        const context = {
            preventDefault,
            get: () => ({
                selection: {
                    firstBlock,
                    getTableCellSelection: () => null,
                },
                dataTypes: [ClipboardDataType.TEXT],
                getData: (type: ClipboardDataType) => type === ClipboardDataType.TEXT ? 'NEW\tEXTRA' : null,
            }),
        };

        const result = binding.handlePaste(context as any);
        await Promise.resolve();

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(insertions.map(item => item.parentId)).toEqual(['cell-2']);
    });

    for (const modelBacked of [false, true]) {
        it(`atomically aborts table paste when any target cell is readonly or contains readonly (${modelBacked ? 'model' : 'mounted'})`, () => {
            const binding = new TableBlockBinding();
            const cells = ['a', 'b'].map(id => ({ id, flavour: 'table-cell', props: {}, childrenLength: 1, getIndexOfParent: () => 0 }));
            const transact = vi.fn().mockName('transact').mockImplementation((fn: () => void) => fn());
            const insert = vi.fn().mockName('insert');
            const remove = vi.fn().mockName('delete');
            (binding as any).doc = {
                readonlyManager: {
                    isReadonly: vi.fn().mockName('isReadonly').mockReturnValue(false),
                    containsReadonly: vi.fn().mockName('containsReadonly').mockImplementation((target: any) => (typeof target === 'string' ? target : target?.id) === 'b'),
                },
                crud: { transact, insertBlocks: insert, insertBlockSnapshots: insert, deleteBlocks: remove },
                model: {
                    getFlavour: () => 'table-cell',
                    getProps: () => ({}),
                    getChildrenIds: () => ['old'],
                },
                getBlockById: (id: string) => cells.find(item => item.id === id),
            };
            vi.spyOn(binding as any, '_getTableModelGrid').mockReturnValue(modelBacked
                ? { rowCount: 1, columnCount: 2, getVisibleSourceCellIdAt: (_r: number, c: number) => cells[c]?.id }
                : undefined);
            const target = { id: 't', rowLength: 1, getChildrenByIndex: () => ({ childrenIds: ['a', 'b'] }) };
            const source = table('source', [row('r', [cell('first', 'A'), cell('second', 'B')])]);
            (binding as any)._fillTableFromSnapshot(target, source, [0, 0]);

            expect(transact).not.toHaveBeenCalled();
            expect(remove).not.toHaveBeenCalled();
            expect(insert).not.toHaveBeenCalled();
        });
    }
});

describe('TableBlockBinding delete', () => {
    const createBinding = (tableBlock: any, options: {
        readonly?: boolean;
        blockReadonly?: boolean;
        selection?: any;
    } = {}) => {
        const binding = new TableBlockBinding();
        const doc = {
            isReadonly: !!options.readonly,
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === tableBlock.id ? tableBlock : null),
            crud: {
                transact: vi.fn().mockName('transact').mockImplementation((callback: () => void) => callback()),
            },
            readonlyManager: {
                isReadonly: vi.fn().mockName('isReadonly').mockReturnValue(!!options.blockReadonly),
                containsReadonly: vi.fn().mockName('containsReadonly').mockReturnValue(false),
            },
        };
        (binding as any).doc = doc;
        const preventDefault = vi.fn().mockName('preventDefault');
        const context = {
            get: () => ({
                raw: { preventDefault },
                selection: options.selection,
            }),
        };
        return { binding, doc, context, preventDefault };
    };

    const blockInTable = (flavour = 'paragraph') => ({
        flavour,
        hostElement: {
            closest: (selector: string) => selector === '.table-block[data-block-id]'
                ? { getAttribute: () => 'table-1' }
                : null,
        },
    });

    it('clears every cell in an explicit rectangular table selection', () => {
        const cells = ['a1', 'a2', 'b1', 'b2'].map(id => ({
            id,
            clearContent: vi.fn().mockName(`clear-${id}`),
        }));
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue({
                start: [0, 0],
                end: [1, 1],
            }),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockReturnValue([
                [cells[0], cells[1]],
                [cells[2], cells[3]],
            ]),
        };
        const { binding, context, preventDefault } = createBinding(tableBlock, {
            selection: {
                isAllSelected: false,
                firstBlock: blockInTable('paragraph'),
            },
        });

        const result = binding.handleDelete(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(tableBlock.getSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getCellsMatrixByCoordinates).toHaveBeenCalledWith([0, 0], [1, 1]);
        cells.forEach(cell => expect(cell.clearContent).toHaveBeenCalled());
    });

    it('consumes Delete without clearing cells when the table is readonly', () => {
        const cell = { id: 'cell-1', clearContent: vi.fn().mockName('clearContent') };
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue({
                start: [0, 0],
                end: [0, 0],
            }),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection').mockReturnValue({ start: [0, 0], end: [0, 0] }),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockReturnValue([[cell]]),
        };
        const { binding, context, preventDefault } = createBinding(tableBlock, {
            blockReadonly: true,
            selection: {
                isAllSelected: false,
                firstBlock: blockInTable('paragraph'),
            },
        });

        const result = binding.handleDelete(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(cell.clearContent).not.toHaveBeenCalled();
        expect(tableBlock.getCellsMatrixByCoordinates).not.toHaveBeenCalled();
    });

    it('falls back to a single selected table cell when there is no explicit rectangle', () => {
        const onlyCell = { id: 'cell-1', clearContent: vi.fn().mockName('clearContent') };
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue(null),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates').mockReturnValue({
                start: [0, 0],
                end: [0, 0],
            }),
            confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockReturnValue([[onlyCell]]),
        };
        const { binding, context, preventDefault } = createBinding(tableBlock, {
            selection: {
                isAllSelected: true,
                firstBlock: blockInTable('table-cell'),
            },
        });

        const result = binding.handleDelete(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(onlyCell.clearContent).toHaveBeenCalled();
    });

    it('clears a collapsed single-cell model selection', () => {
        const binding = new TableBlockBinding();
        const preventDefault = vi.fn().mockName('preventDefault');
        const onlyCell = {
            id: 'cell-1',
            flavour: 'table-cell',
            parentId: 'row-1',
            props: {},
            getIndexOfParent: () => 0,
            clearContent: vi.fn().mockName('clearContent'),
            hostElement: {
                closest: (selector: string) => selector === '.table-block[data-block-id]'
                    ? { getAttribute: () => 'table-1' }
                    : null,
            },
        };
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            childrenIds: ['row-1'],
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates'),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockReturnValue([[onlyCell]]),
        };
        (binding as any).doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === 'table-1' ? tableBlock : onlyCell),
            crud: {
                transact: vi.fn().mockName('transact').mockImplementation((callback: () => void) => callback()),
            },
        };
        const selection = {
            isAllSelected: false,
            firstBlock: onlyCell,
            getTableCellSelection: () => ({
                tableId: 'table-1',
                anchorCellId: 'cell-1',
                headCellId: 'cell-1',
            }),
        };
        const context = {
            get: () => ({
                raw: { preventDefault },
                selection,
            }),
        };

        const result = binding.handleDelete(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(tableBlock.getExplicitSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getCellsMatrixByCoordinates).toHaveBeenCalledWith([0, 0], [0, 0]);
        expect(onlyCell.clearContent).toHaveBeenCalled();
    });

    it('clears every cell in a rectangular model selection', () => {
        const binding = new TableBlockBinding();
        const preventDefault = vi.fn().mockName('preventDefault');
        const tableElement = { getAttribute: () => 'table-1' };
        const cells = ['cell-1', 'cell-2', 'cell-3', 'cell-4'].map((id, index) => ({
            id,
            flavour: 'table-cell',
            parentId: index < 2 ? 'row-1' : 'row-2',
            props: {},
            getIndexOfParent: () => index % 2,
            clearContent: vi.fn().mockName(`${id}.clearContent`),
            hostElement: {
                closest: (selector: string) => selector === '.table-block[data-block-id]' ? tableElement : null,
            },
        }));
        const cellMap = new Map(cells.map(cell => [cell.id, cell]));
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            childrenIds: ['row-1', 'row-2'],
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates'),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockReturnValue([
                [cells[0], cells[1]],
                [cells[2], cells[3]],
            ]),
        };
        (binding as any).doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === 'table-1' ? tableBlock : cellMap.get(id)),
            crud: {
                transact: vi.fn().mockName('transact').mockImplementation((callback: () => void) => callback()),
            },
        };
        const selection = {
            isAllSelected: false,
            firstBlock: cells[0],
            getTableCellSelection: () => ({
                tableId: 'table-1',
                anchorCellId: 'cell-1',
                headCellId: 'cell-4',
            }),
        };
        const context = {
            get: () => ({
                raw: { preventDefault },
                selection,
            }),
        };

        const result = binding.handleDelete(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(tableBlock.getExplicitSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getCellsMatrixByCoordinates).toHaveBeenCalledWith([0, 0], [1, 1]);
        cells.forEach(cell => expect(cell.clearContent).toHaveBeenCalled());
    });

    it('does not fall back to explicit table delete when a model table-cell endpoint is stale', () => {
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            childrenIds: ['row-1'],
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue({
                start: [0, 0],
                end: [0, 0],
            }),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection'),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates'),
        };
        const { binding, context, preventDefault } = createBinding(tableBlock, {
            selection: {
                isAllSelected: false,
                firstBlock: blockInTable('table-cell'),
                getTableCellSelection: () => ({
                    tableId: 'table-1',
                    anchorCellId: 'missing-cell',
                    headCellId: 'missing-cell',
                }),
            },
        });

        const result = binding.handleDelete(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(tableBlock.getExplicitSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getCellsMatrixByCoordinates).not.toHaveBeenCalled();
    });

    it('does not intercept ordinary text deletion inside a table cell', () => {
        const tableBlock = {
            id: 'table-1',
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue(null),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection'),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates'),
        };
        const { binding, context, preventDefault } = createBinding(tableBlock, {
            selection: {
                isAllSelected: false,
                firstBlock: blockInTable('paragraph'),
            },
        });

        const result = binding.handleDelete(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(tableBlock.getSelectedCoordinates).not.toHaveBeenCalled();
    });

    it('does not intercept whole-table block deletion even when table cell coordinates are stale', () => {
        const tableBlock = {
            id: 'table-1',
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue({
                start: [0, 0],
                end: [1, 1],
            }),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection'),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates'),
        };
        const { binding, context, preventDefault } = createBinding(tableBlock, {
            selection: {
                isAllSelected: true,
                firstBlock: blockInTable('table'),
            },
        });

        const result = binding.handleDelete(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(tableBlock.getExplicitSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getCellsMatrixByCoordinates).not.toHaveBeenCalled();
    });

    it('does not intercept ordinary text Backspace/Delete inside a writable cell when another block in the table is readonly', () => {
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue(null),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection'),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates'),
        };
        const { binding, doc, context, preventDefault } = createBinding(tableBlock, {
            selection: {
                isAllSelected: false,
                firstBlock: blockInTable('paragraph'),
            },
        });
        doc.readonlyManager.containsReadonly.mockReturnValue(true);

        const result = binding.handleDelete(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(tableBlock.getSelectedCoordinates).not.toHaveBeenCalled();
        expect(tableBlock.getCellsMatrixByCoordinates).not.toHaveBeenCalled();
    });

    it('clears writable selected cells even when an unrelated cell in the same table is readonly', () => {
        const writableCells = ['b1', 'b2'].map(id => ({
            id,
            props: {},
            clearContent: vi.fn().mockName(`clear-${id}`),
        }));
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue({
                start: [0, 1],
                end: [1, 1],
            }),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockReturnValue([
                [writableCells[0]],
                [writableCells[1]],
            ]),
        };
        const { binding, doc, context, preventDefault } = createBinding(tableBlock, {
            selection: {
                isAllSelected: false,
                firstBlock: blockInTable('paragraph'),
            },
        });
        doc.readonlyManager.isReadonly.mockImplementation((target: any) => (typeof target === 'string' ? target : target?.id) === 'a1');
        doc.readonlyManager.containsReadonly.mockImplementation((target: any) => target === tableBlock || target === 'table-1');

        const result = binding.handleDelete(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        writableCells.forEach(item => expect(item.clearContent).toHaveBeenCalled());
    });

    it('atomically blocks clearing a selected rectangle if any visible target cell is readonly or contains readonly', () => {
        const writableCell = { id: 'a1', props: {}, clearContent: vi.fn().mockName('clear-a1') };
        const lockedChildCell = { id: 'a2', props: {}, clearContent: vi.fn().mockName('clear-a2') };
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue({
                start: [0, 0],
                end: [0, 1],
            }),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockReturnValue([
                [writableCell, lockedChildCell],
            ]),
        };
        const { binding, doc, context, preventDefault } = createBinding(tableBlock, {
            selection: {
                isAllSelected: false,
                firstBlock: blockInTable('paragraph'),
            },
        });
        doc.readonlyManager.containsReadonly.mockImplementation((target: any) => target === tableBlock || target === lockedChildCell || target === 'a2');

        const result = binding.handleDelete(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(writableCell.clearContent).not.toHaveBeenCalled();
        expect(lockedChildCell.clearContent).not.toHaveBeenCalled();
    });

    it('ignores hidden merged slave cells when checking target cell readonly protection', () => {
        const masterCell = { id: 'a1', props: { rowspan: 2 }, clearContent: vi.fn().mockName('clear-a1') };
        const hiddenSlaveCell = { id: 'a2', props: { display: 'none' }, clearContent: vi.fn().mockName('clear-a2') };
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            getExplicitSelectedCoordinates: vi.fn().mockName('getExplicitSelectedCoordinates').mockReturnValue({
                start: [0, 0],
                end: [1, 0],
            }),
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates'),
            confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockReturnValue([
                [masterCell],
                [hiddenSlaveCell],
            ]),
        };
        const { binding, doc, context, preventDefault } = createBinding(tableBlock, {
            selection: {
                isAllSelected: false,
                firstBlock: blockInTable('paragraph'),
            },
        });
        doc.readonlyManager.isReadonly.mockImplementation((target: any) => target === hiddenSlaveCell || target === 'a2');

        const result = binding.handleDelete(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(masterCell.clearContent).toHaveBeenCalled();
    });
});

describe('TableBlockBinding copy/cut', () => {
    const createBinding = (selection: any, overrides: Record<string, any> = {}) => {
        const binding = new TableBlockBinding();
        const doc = {
            selection: { value: selection },
            getBlockById: vi.fn().mockName('getBlockById'),
            clipboard: { copyBlocksModel: vi.fn().mockName('copyBlocksModel') },
            messageService: { success: vi.fn().mockName('success') },
            logger: { warn: vi.fn().mockName('warn') },
            crud: {
                transact: vi.fn().mockName('transact').mockImplementation((callback: () => void) => callback()),
            },
            schemas: {
                createSnapshot: (flavour: string) => flavour === 'table-row'
                    ? row('copied-row', [])
                    : editable('empty-paragraph', ''),
            },
            ...overrides,
        };
        (binding as any).doc = doc;
        const preventDefault = vi.fn().mockName('preventDefault');
        const context = {
            preventDefault,
        };
        return { binding, doc, context, preventDefault };
    };

    it('does not intercept whole-table block copy', () => {
        const selection = {
            isAllSelected: true,
            firstBlock: {
                flavour: 'table',
            },
        };
        const { binding, doc, context, preventDefault } = createBinding(selection);

        const result = binding.handleCopy(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.getBlockById).not.toHaveBeenCalled();
        expect(doc.clipboard.copyBlocksModel).not.toHaveBeenCalled();
    });

    const createTableCopyHarness = (options: {
        coordinates?: {
            start: number[];
            end: number[];
        } | null;
        copyResult?: Promise<void>;
    } = {}) => {
        const tableElement = { getAttribute: () => 'table-1' };
        const cells = ['cell-1', 'cell-2'].map((id, index) => ({
            id,
            flavour: 'table-cell',
            parentId: 'row-1',
            props: {},
            getIndexOfParent: () => index,
            clearContent: vi.fn().mockName(`${id}.clearContent`),
            toSnapshot: vi.fn().mockName(`${id}.toSnapshot`).mockReturnValue(cell(id, index === 0 ? 'A1' : 'B1')),
            hostElement: {
                closest: (selector: string) => selector === '.table-block[data-block-id]' ? tableElement : null,
            },
        }));
        const coordinates = options.coordinates === undefined
            ? { start: [0, 0], end: [0, 1] }
            : options.coordinates;
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            props: { colWidths: [120, 160] },
            childrenIds: ['row-1'],
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates').mockReturnValue(coordinates),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockReturnValue([cells]),
            toSnapshot: vi.fn().mockName('toSnapshot').mockReturnValue(table('table-1', [])),
        };
        const selection = {
            isAllSelected: false,
            firstBlock: cells[0],
            getTableCellSelection: () => null,
        };
        const copyResult = options.copyResult ?? Promise.resolve();
        const { binding, doc, context, preventDefault } = createBinding(selection, {
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === 'table-1' ? tableBlock : null),
            clipboard: {
                copyBlocksModel: vi.fn().mockName('copyBlocksModel').mockReturnValue(copyResult),
            },
        });

        return { binding, doc, context, preventDefault, tableBlock, cells };
    };

    it('does not prevent native copy when a table selection no longer resolves to a table', () => {
        const tableElement = { getAttribute: () => 'missing-table' };
        const selection = {
            isAllSelected: false,
            firstBlock: {
                flavour: 'table-cell',
                hostElement: {
                    closest: (selector: string) => selector === '.table-block[data-block-id]' ? tableElement : null,
                },
            },
        };
        const { binding, doc, context, preventDefault } = createBinding(selection, {
            getBlockById: vi.fn().mockName('getBlockById').mockReturnValue(null),
        });

        const result = binding.handleCopy(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.clipboard.copyBlocksModel).not.toHaveBeenCalled();
    });

    it('does not prevent native copy when table coordinates are stale', () => {
        const { binding, doc, context, preventDefault, tableBlock } = createTableCopyHarness({
            coordinates: null,
        });

        const result = binding.handleCopy(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(tableBlock.getCellsMatrixByCoordinates).not.toHaveBeenCalled();
        expect(doc.clipboard.copyBlocksModel).not.toHaveBeenCalled();
    });

    it('does not fall back to table UI copy when a model table-cell endpoint is stale', () => {
        const tableElement = { getAttribute: () => 'table-1' };
        const firstBlock = {
            id: 'cell-1',
            flavour: 'table-cell',
            hostElement: {
                closest: (selector: string) => selector === '.table-block[data-block-id]' ? tableElement : null,
            },
        };
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            props: { colWidths: [120] },
            childrenIds: ['row-1'],
            getSelectedCoordinates: vi.fn().mockName('getSelectedCoordinates').mockReturnValue({
                start: [0, 0],
                end: [0, 0],
            }),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates'),
            toSnapshot: vi.fn().mockName('toSnapshot').mockReturnValue(table('table-1', [])),
        };
        const selection = {
            isAllSelected: false,
            firstBlock,
            getTableCellSelection: () => ({
                tableId: 'table-1',
                anchorCellId: 'missing-cell',
                headCellId: 'missing-cell',
            }),
        };
        const { binding, doc, context, preventDefault } = createBinding(selection, {
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === 'table-1' ? tableBlock : null),
        });

        const result = binding.handleCopy(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(tableBlock.getSelectedCoordinates).not.toHaveBeenCalled();
        expect(doc.clipboard.copyBlocksModel).not.toHaveBeenCalled();
    });

    it('copies a resolved table rectangle and prevents the native copy event', async () => {
        const { binding, doc, context, preventDefault, tableBlock } = createTableCopyHarness();

        const result = binding.handleCopy(context as any);
        await Promise.resolve();

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(tableBlock.getCellsMatrixByCoordinates).toHaveBeenCalledWith([0, 0], [0, 1]);
        expect(doc.clipboard.copyBlocksModel).toHaveBeenCalled();
        expect(doc.messageService.success).toHaveBeenCalledWith('已复制');
    });

    it('clears copied cells only after table cut copy succeeds', async () => {
        let resolveCopy!: () => void;
        const copyResult = new Promise<void>(resolve => {
            resolveCopy = resolve;
        });
        const { binding, context, preventDefault, cells } = createTableCopyHarness({ copyResult });

        const result = binding.handleCut(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        cells.forEach(cell => expect(cell.clearContent).not.toHaveBeenCalled());

        resolveCopy();
        await Promise.resolve();
        await Promise.resolve();

        cells.forEach(cell => expect(cell.clearContent).toHaveBeenCalled());
    });

    it('logs table copy failures without clearing cells for cut', async () => {
        const error = new Error('copy failed');
        const { binding, doc, context, cells } = createTableCopyHarness({
            copyResult: Promise.reject(error),
        });

        const result = binding.handleCut(context as any);
        await Promise.resolve();
        await Promise.resolve();

        expect(result).toBe(true);
        expect(doc.logger.warn).toHaveBeenCalledWith('table cut failed', error);
        cells.forEach(cell => expect(cell.clearContent).not.toHaveBeenCalled());
    });

    it('allows table cut on writable cells when an unrelated cell in the same table is readonly', async () => {
        const { binding, doc, context, preventDefault, cells, tableBlock } = createTableCopyHarness();
        (doc as any).readonlyManager = {
            isReadonly: vi.fn().mockName('isReadonly').mockImplementation((target: any) => (typeof target === 'string' ? target : target?.id) === 'other-cell'),
            containsReadonly: vi.fn().mockName('containsReadonly').mockImplementation((target: any) => target === tableBlock || target === 'table-1'),
        };

        const result = binding.handleCut(context as any);
        await Promise.resolve();
        await Promise.resolve();

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.clipboard.copyBlocksModel).toHaveBeenCalled();
        cells.forEach(item => expect(item.clearContent).toHaveBeenCalled());
    });

    it('atomically blocks table cut when any selected target cell is readonly or contains readonly, while copy still succeeds', async () => {
        const { binding, doc, context, preventDefault, cells, tableBlock } = createTableCopyHarness();
        (doc as any).readonlyManager = {
            isReadonly: vi.fn().mockName('isReadonly').mockImplementation((target: any) => target === cells[1] || target === 'cell-2'),
            containsReadonly: vi.fn().mockName('containsReadonly').mockImplementation((target: any) => target === tableBlock || target === 'table-1'),
        };

        const cutResult = binding.handleCut(context as any);

        expect(cutResult).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.clipboard.copyBlocksModel).not.toHaveBeenCalled();
        cells.forEach(item => expect(item.clearContent).not.toHaveBeenCalled());

        const copyResult = binding.handleCopy(context as any);
        await Promise.resolve();

        expect(copyResult).toBe(true);
        expect(doc.clipboard.copyBlocksModel).toHaveBeenCalled();
    });

    it('skips clearing cells after async table cut copy if a target cell becomes readonly mid-flight', async () => {
        let resolveCopy!: () => void;
        const copyResult = new Promise<void>(resolve => {
            resolveCopy = resolve;
        });
        const { binding, doc, context, cells } = createTableCopyHarness({ copyResult });
        let lockedCell2 = false;
        (doc as any).readonlyManager = {
            isReadonly: vi.fn().mockName('isReadonly').mockImplementation((target: any) => lockedCell2 && (target === cells[1] || target === 'cell-2')),
            containsReadonly: vi.fn().mockName('containsReadonly').mockReturnValue(false),
        };

        const result = binding.handleCut(context as any);
        lockedCell2 = true;
        resolveCopy();
        await Promise.resolve();
        await Promise.resolve();

        expect(result).toBe(true);
        expect(doc.clipboard.copyBlocksModel).toHaveBeenCalled();
        cells.forEach(item => expect(item.clearContent).not.toHaveBeenCalled());
    });
});

describe('TableBlockBinding table-cell arrow navigation', () => {
    const createArrowHarness = (selectionCells: {
        anchor: string;
        head: string;
    }, key: string, shiftKey = false, options: {
        hiddenCells?: string[];
        missingTable?: boolean;
        missingCells?: string[];
        modelFirst?: boolean;
        unmountedCells?: string[];
    } = {}) => {
        const binding = new TableBlockBinding();
        const preventDefault = vi.fn().mockName('preventDefault');
        const tableElement = { getAttribute: () => 'table-1' };
        const rows = ['row-1', 'row-2'];
        const cellIds = [
            ['cell-1', 'cell-2'],
            ['cell-3', 'cell-4'],
        ];
        const cells = new Map<string, any>();
        cellIds.forEach((rowCells, rowIdx) => {
            rowCells.forEach((id, colIdx) => {
                cells.set(id, {
                    id,
                    flavour: 'table-cell',
                    parentId: rows[rowIdx],
                    props: options.hiddenCells?.includes(id) ? { display: 'none' } : {},
                    getIndexOfParent: () => colIdx,
                    hostElement: {
                        closest: (selector: string) => selector === '.table-block[data-block-id]' ? tableElement : null,
                    },
                });
            });
        });
        const tableBlock = {
            id: 'table-1',
            flavour: 'table',
            rowLength: 2,
            colLength: 2,
            childrenIds: rows,
            getCellByCoordinate: vi.fn().mockName('getCellByCoordinate').mockImplementation((rowIdx: number, colIdx: number) => cells.get(cellIds[rowIdx]?.[colIdx])),
        };
        const doc: any = {
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === tableBlock.id
                ? (options.missingTable ? null : tableBlock)
                : (options.missingCells?.includes(id) || options.unmountedCells?.includes(id) ? null : cells.get(id))),
            selection: {
                setTableCellSelection: vi.fn().mockName('setTableCellSelection'),
                setCursorAtBlock: vi.fn().mockName('setCursorAtBlock'),
                selectBlock: vi.fn().mockName('selectBlock'),
                recalculate: vi.fn().mockName('recalculate'),
            },
        };
        if (options.modelFirst) {
            const parents = new Map<string, string | null>([
                ['table-1', null],
                ['row-1', 'table-1'],
                ['row-2', 'table-1'],
                ['cell-1', 'row-1'],
                ['cell-2', 'row-1'],
                ['cell-3', 'row-2'],
                ['cell-4', 'row-2'],
            ]);
            doc.model = {
                getFlavour: (id: string) => {
                    if (id === 'table-1')
                        return 'table';
                    if (rows.includes(id))
                        return 'table-row';
                    return cells.has(id) ? 'table-cell' : undefined;
                },
                getProps: (id: string) => {
                    if (id === 'table-1')
                        return { colWidths: [100, 100] };
                    return cells.get(id)?.props ?? {};
                },
                getChildrenIds: (id: string) => {
                    if (id === 'table-1')
                        return rows;
                    const rowIndex = rows.indexOf(id);
                    return rowIndex >= 0 ? cellIds[rowIndex] : [];
                },
                getParentId: (id: string) => parents.get(id) ?? null,
            };
        }
        ;
        (binding as any).doc = doc;
        const rawPreventDefault = vi.fn().mockName('rawPreventDefault');
        const selection = {
            isAllSelected: false,
            firstBlock: cells.get(selectionCells.anchor),
            getTableCellSelection: () => ({
                tableId: 'table-1',
                anchorCellId: selectionCells.anchor,
                headCellId: selectionCells.head,
            }),
        };
        const context = {
            preventDefault,
            get: () => ({
                raw: { key, shiftKey, preventDefault: rawPreventDefault },
                selection,
            }),
        };
        return { binding, context, preventDefault, rawPreventDefault, doc, tableBlock, cells };
    };

    it('moves a table-cell selection to the adjacent cell with plain arrows', () => {
        const { binding, context, preventDefault, doc, tableBlock, cells } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'ArrowRight');

        const result = binding.handleArrow(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).toHaveBeenCalledWith(tableBlock, 'cell-2', 'cell-2', true);
    });

    it('navigates by stable ID when the target cell component is not mounted', () => {
        const { binding, context, doc, tableBlock } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'ArrowRight', false, {
            modelFirst: true,
            unmountedCells: ['cell-2'],
        });

        const result = binding.handleArrow(context as any);

        expect(result).toBe(true);
        expect(doc.selection.setTableCellSelection).toHaveBeenCalledWith(tableBlock, 'cell-2', 'cell-2', true);
        expect(tableBlock.getCellByCoordinate).not.toHaveBeenCalled();
        expect(doc.getBlockById).not.toHaveBeenCalledWith('cell-2');
    });

    it('extends the table-cell selection head with shift arrows', () => {
        const { binding, context, doc, tableBlock, cells } = createArrowHarness({ anchor: 'cell-1', head: 'cell-2' }, 'ArrowDown', true);

        const result = binding.handleArrow(context as any);

        expect(result).toBe(true);
        expect(doc.selection.setTableCellSelection).toHaveBeenCalledWith(tableBlock, 'cell-1', 'cell-4', true);
    });

    it('consumes boundary arrows without moving the model selection', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'ArrowUp');

        const result = binding.handleArrow(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
    });

    it('does not intercept ordinary text arrow navigation inside a table cell', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'ArrowRight');
        const originalGet = context.get;
        (context as any).get = () => {
            const state = originalGet();
            return {
                ...state,
                selection: {
                    firstBlock: state.selection.firstBlock,
                    getTableCellSelection: () => null,
                },
            };
        };

        const result = binding.handleArrow(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
    });

    it('does not intercept table-cell arrow navigation when the table is stale', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'ArrowRight', false, {
            missingTable: true,
        });

        const result = binding.handleArrow(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
    });

    it('does not intercept table-cell arrow navigation when an endpoint cell is stale', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'ArrowRight', false, {
            missingCells: ['cell-1'],
        });

        const result = binding.handleArrow(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
    });

    it('does not move arrow navigation into hidden table cells', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'ArrowDown', false, {
            hiddenCells: ['cell-3'],
        });

        const result = binding.handleArrow(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
    });

    it('moves a single-cell selection with Tab and wraps to the next row', () => {
        const { binding, context, preventDefault, doc, tableBlock, cells } = createArrowHarness({ anchor: 'cell-2', head: 'cell-2' }, 'Tab');

        const result = binding.handleTab(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).toHaveBeenCalledWith(tableBlock, 'cell-3', 'cell-3', true);
    });

    it('moves a single-cell selection backward with Shift+Tab', () => {
        const { binding, context, preventDefault, doc, tableBlock, cells } = createArrowHarness({ anchor: 'cell-3', head: 'cell-3' }, 'Tab', true);

        const result = binding.handleTab(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).toHaveBeenCalledWith(tableBlock, 'cell-2', 'cell-2', true);
    });

    it('skips hidden cells when moving a single-cell selection with Tab', () => {
        const { binding, context, doc, tableBlock, cells } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'Tab', false, {
            hiddenCells: ['cell-2'],
        });

        const result = binding.handleTab(context as any);

        expect(result).toBe(true);
        expect(doc.selection.setTableCellSelection).toHaveBeenCalledWith(tableBlock, 'cell-3', 'cell-3', true);
    });

    it('consumes Tab at the table edge without moving the model selection', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-4', head: 'cell-4' }, 'Tab');

        const result = binding.handleTab(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
    });

    it('does not intercept ordinary text Tab inside a table cell', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'Tab');
        const originalGet = context.get;
        (context as any).get = () => {
            const state = originalGet();
            return {
                ...state,
                selection: {
                    firstBlock: state.selection.firstBlock,
                    getTableCellSelection: () => null,
                },
            };
        };

        const result = binding.handleTab(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
    });

    it('does not intercept table-cell Tab when the table is stale', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'Tab', false, {
            missingTable: true,
        });

        const result = binding.handleTab(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
    });

    it('does not intercept table-cell Tab when an endpoint cell is stale', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'Tab', false, {
            missingCells: ['cell-1'],
        });

        const result = binding.handleTab(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.setTableCellSelection).not.toHaveBeenCalled();
    });

    it('selects the whole table from a model table-cell selection with Ctrl+A', () => {
        const { binding, context, rawPreventDefault, doc, tableBlock } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'a');

        const result = binding.handleCtrlA(context as any);

        expect(result).toBe(true);
        expect(rawPreventDefault).toHaveBeenCalled();
        expect(doc.selection.selectBlock).toHaveBeenCalledWith(tableBlock);
    });

    it('does not intercept table-cell Ctrl+A when the table is stale', () => {
        const { binding, context, rawPreventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'a', false, {
            missingTable: true,
        });

        const result = binding.handleCtrlA(context as any);

        expect(result).toBe(false);
        expect(rawPreventDefault).not.toHaveBeenCalled();
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    it('does not intercept table-cell Ctrl+A when an endpoint cell is stale', () => {
        const { binding, context, rawPreventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'a', false, {
            missingCells: ['cell-1'],
        });

        const result = binding.handleCtrlA(context as any);

        expect(result).toBe(false);
        expect(rawPreventDefault).not.toHaveBeenCalled();
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    it('restores the cursor at the anchor cell with Escape', () => {
        const { binding, context, preventDefault, doc, cells } = createArrowHarness({ anchor: 'cell-1', head: 'cell-4' }, 'Escape');

        const result = binding.handleEscape(context as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.setCursorAtBlock).toHaveBeenCalledWith('cell-1', false, false);
        expect(doc.selection.recalculate).not.toHaveBeenCalled();
    });

    it('does not intercept ordinary text Escape inside a table cell', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-1' }, 'Escape');
        const originalGet = context.get;
        (context as any).get = () => {
            const state = originalGet();
            return {
                ...state,
                selection: {
                    firstBlock: state.selection.firstBlock,
                    getTableCellSelection: () => null,
                },
            };
        };

        const result = binding.handleEscape(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.setCursorAtBlock).not.toHaveBeenCalled();
    });

    it('does not intercept table-cell Escape when the table is stale', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-4' }, 'Escape', false, {
            missingTable: true,
        });

        const result = binding.handleEscape(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.setCursorAtBlock).not.toHaveBeenCalled();
    });

    it('does not intercept table-cell Escape when an endpoint cell is stale', () => {
        const { binding, context, preventDefault, doc } = createArrowHarness({ anchor: 'cell-1', head: 'cell-4' }, 'Escape', false, {
            missingCells: ['cell-1'],
        });

        const result = binding.handleEscape(context as any);

        expect(result).toBe(false);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.setCursorAtBlock).not.toHaveBeenCalled();
    });

    it('falls back to an empty paragraph when all pasted children are disallowed in table-cell', () => {
        const binding = new TableBlockBinding();
        const inserted: IBlockSnapshot[][] = [];
        const deleted: Array<[
            string,
            number,
            number,
            boolean
        ]> = [];
        (binding as any).doc = {
            config: { maxIncomingContentBytes: 1024 * 1024 },
            crud: {
                transact: (fn: () => void) => fn(),
                deleteBlocks: (id: string, i: number, c: number, f: boolean) => deleted.push([id, i, c, f]),
                insertBlockSnapshots: (_id: string, _i: number, snaps: IBlockSnapshot[]) => inserted.push(snaps),
                getYBlock: () => undefined,
            },
            model: { getChildrenIds: () => ['old-p'] },
            schemas: {
                get: (flavour: string) => flavour === 'table-cell' ? { flavour: 'table-cell' } : null,
                isValidChildrenForInstance: (flavour: string) => flavour !== 'table',
                createSnapshot: () => editable('fallback-p', ''),
            },
            logger: { warn: () => { } },
        };
        vi.spyOn(binding as any, '_getTableModelGrid').mockReturnValue({
            rowCount: 1,
            columnCount: 1,
            getVisibleSourceCellIdAt: () => 'target-cell',
        });
        const nestedTable = table('nested', [row('nr', [cell('nc', 'inner')])]);
        const source = table('src', [row('sr', [{
                    id: 'sc',
                    flavour: 'table-cell',
                    nodeType: BlockNodeType.block,
                    props: {},
                    meta: {},
                    children: [nestedTable],
                }])]);
        (binding as any)._fillTableFromSnapshot({ id: 'target-table' }, source, [0, 0]);

        expect(deleted).toEqual([['target-cell', 0, 1, true]]);
        expect(inserted.length).toBe(1);
        expect(inserted[0].length).toBe(1);
        expect(inserted[0][0].flavour).toBe('paragraph');
    });
});
