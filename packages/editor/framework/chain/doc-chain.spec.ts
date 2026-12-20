import "../../blocks";
import { BlockNodeType, IBlockSnapshot } from "../block-std";
import { DocChain } from "./doc-chain";
import { BlockReadonlyError, BlockReadonlyOperation } from "../doc";

const createSnapshot = (id: string): IBlockSnapshot => ({
    id,
    flavour: 'paragraph',
    nodeType: BlockNodeType.editable,
    props: { depth: 0 },
    meta: {},
    children: []
});

describe('DocChain', () => {
    it('runs CRUD steps before selection helpers', async () => {
        const order: string[] = [];
        const doc = {
            crud: {
                insertBlocksAfter: vi.fn().mockName('insertBlocksAfter').mockImplementation(() => {
                    order.push('insert');
                    return [];
                }),
                transact: vi.fn().mockName('transact').mockImplementation((fn: () => unknown) => fn())
            },
            selection: {
                setCursorAtBlock: vi.fn().mockName('setCursorAtBlock').mockImplementation(() => {
                    order.push('cursor');
                }),
                selectBlock: vi.fn().mockName('selectBlock'),
                setSelection: vi.fn().mockName('setSelection'),
                selectOrSetCursorAtBlock: vi.fn().mockName('selectOrSetCursorAtBlock'),
                recalculate: vi.fn().mockName('recalculate')
            }
        };

        await new DocChain(doc as unknown as BlockCraft.Doc)
            .insertAfterSnapshots('anchor', [createSnapshot('paragraph-1')])
            .setCursorAtBlock('paragraph-1', true)
            .run();

        expect(order).toEqual(['insert', 'cursor']);
    });

    it('wraps custom mutations in a CRUD transaction', async () => {
        const order: string[] = [];
        const doc = {
            crud: {
                transact: vi.fn().mockName('transact').mockImplementation((fn: () => unknown) => {
                    order.push('transact');
                    return fn();
                })
            },
            selection: {
                setCursorAtBlock: vi.fn().mockName('setCursorAtBlock'),
                selectBlock: vi.fn().mockName('selectBlock'),
                setSelection: vi.fn().mockName('setSelection'),
                selectOrSetCursorAtBlock: vi.fn().mockName('selectOrSetCursorAtBlock'),
                recalculate: vi.fn().mockName('recalculate')
            }
        };

        const result = await new DocChain(doc as unknown as BlockCraft.Doc)
            .transact(() => {
            order.push('body');
            return 'done';
        })
            .tap(({ lastResult }) => {
            order.push(`tap:${lastResult}`);
        })
            .run();

        expect(doc.crud.transact).toHaveBeenCalled();
        expect(order).toEqual(['transact', 'body', 'tap:done']);
        expect(result.lastResult).toBe('done');
    });

    it('evaluates a queued CRUD step at run time', async () => {
        let locked = false;
        const doc = {
            crud: {
                deleteBlockById: vi.fn().mockName('deleteBlockById').mockImplementation(() => {
                    if (locked) {
                        throw new BlockReadonlyError({
                            operation: BlockReadonlyOperation.Delete,
                            blockIds: ['p1'],
                            source: { kind: 'self', blockId: 'p1' },
                        });
                    }
                    return [];
                }),
            },
        };
        const chain = new DocChain(doc as unknown as BlockCraft.Doc).deleteById('p1');

        locked = true;

        await expect(chain.run()).rejects.toThrowError(BlockReadonlyError);
        expect(doc.crud.deleteBlockById).toHaveBeenCalledTimes(1);
    });
});
