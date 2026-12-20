import { resolveObjectDimensions } from '../block-object-sizing.manager';
import { BlockPlacementManager, } from '../block-placement.manager';
import { BehaviorSubject } from 'rxjs';

describe('BlockPlacement group commands', () => {
    function makeHarness() {
        const children = new Map<string, string[]>([
            ['root', ['layout']],
            ['layout', ['image', 'shape']],
            ['image', []],
            ['shape', []],
        ]);
        const flavours = new Map<string, string>([
            ['root', 'root'],
            ['layout', 'placement-layout'],
            ['image', 'image'],
            ['shape', 'shape'],
        ]);
        const props = new Map<string, Record<string, any>>([
            ['root', {}],
            ['layout', {}],
            ['image', { wr: 50, ar: 2, position: "100 100" }],
            ['shape', {
                    width: 100,
                    height: 40,
                    rotation: 90,
                    position: "520 100",
                }],
        ]);
        const parentOf = (id: string): string | null => {
            for (const [parentId, ids] of children) {
                if (ids.includes(id))
                    return parentId;
            }
            return null;
        };
        const imageCapability = { defaultWr: 100, defaultAr: 4 / 3 };
        const readonlyIds = new Set<string>();
        const blocks = new Map<string, any>();
        const getBlockById = (id: string) => {
            if (!flavours.has(id))
                return null;
            const existing = blocks.get(id);
            if (existing)
                return existing;
            const block = {
                id,
                hostElement: document.createElement('div'),
                get flavour() { return flavours.get(id); },
                get parentId() { return parentOf(id); },
                get props() { return props.get(id) ?? {}; },
                updateProps: (patch: Record<string, any>) => {
                    const target = props.get(id)!;
                    Object.entries(patch).forEach(([key, value]) => {
                        if (value === null)
                            delete target[key];
                        else
                            target[key] = value;
                    });
                },
                changeDetectorRef: { markForCheck() { } },
            };
            blocks.set(id, block);
            return block;
        };
        let manager!: BlockPlacementManager;
        const doc: any = {
            isReadonly: false,
            config: {},
            rootId: 'root',
            root: { id: 'root', childrenIds: children.get('root') },
            readonlySwitch$: new BehaviorSubject(false),
            onDestroy$: { subscribe: () => ({ unsubscribe() { } }) },
            schemas: {
                get: (flavour: string) => ({
                    metadata: {
                        ...(flavour === 'image' ? { objectSizing: imageCapability } : {}),
                        ...(['image', 'shape', 'object-group'].includes(flavour)
                            ? { placement: { modes: flavour === 'object-group'
                                        ? ['relative', 'absolute']
                                        : ['absolute'] } }
                            : {}),
                    },
                }),
                createSnapshot: (flavour: string, [groupProps]: [
                    Record<string, unknown>
                ]) => ({
                    id: 'group',
                    flavour,
                    nodeType: 'block',
                    props: { ...groupProps },
                    meta: {},
                    children: [],
                }),
            },
            model: {
                getChildrenIds: (id: string) => [...(children.get(id) ?? [])],
                getParentId: parentOf,
                getFlavour: (id: string) => flavours.get(id),
                getProps: (id: string) => props.get(id) ?? {},
            },
            getBlockById,
            readonlyManager: {
                isReadonly: (id: string | {
                    id: string;
                }) => readonlyIds.has(typeof id === 'string' ? id : id.id),
                containsReadonly: () => false,
            },
            crud: {
                getYBlock: (id: string) => ({
                    get: (key: string) => key === 'children'
                        ? { toArray: () => [...(children.get(id) ?? [])] }
                        : key === 'props'
                            ? { toJSON: () => ({ ...(props.get(id) ?? {}) }) }
                            : undefined,
                }),
                transact: (fn: () => void) => fn(),
                insertBlockSnapshots: (parentId: string, index: number, snapshots: any[]) => {
                    snapshots.forEach(snapshot => {
                        flavours.set(snapshot.id, snapshot.flavour);
                        props.set(snapshot.id, { ...snapshot.props });
                        children.set(snapshot.id, []);
                    });
                    const ids = snapshots.map(snapshot => snapshot.id);
                    children.get(parentId)!.splice(index, 0, ...ids);
                    return ids;
                },
                updateBlockProps: (id: string, patch: Record<string, any>) => {
                    const target = props.get(id)!;
                    Object.entries(patch).forEach(([key, value]) => {
                        if (value === null)
                            delete target[key];
                        else
                            target[key] = value;
                    });
                },
                moveBlocks: (parentId: string, index: number, count: number, targetId: string, targetIndex: number) => {
                    const moved = children.get(parentId)!.splice(index, count);
                    children.get(targetId)!.splice(targetIndex, 0, ...moved);
                },
                deleteBlocks: (parentId: string, index: number, count: number) => {
                    const removed = children.get(parentId)!.splice(index, count);
                    removed.forEach(id => {
                        children.delete(id);
                        props.delete(id);
                        flavours.delete(id);
                    });
                },
            },
            selection: { value: null },
            dragController: { state: 'idle' },
            ngZone: { runOutsideAngular: (fn: () => void) => fn() },
            logger: {
                info: vi.fn().mockName('logger.info'),
                warn: vi.fn().mockName('logger.warn'),
            },
        };
        doc.objectSizing = {
            rootContentWidth: 800,
            getCapability: (flavour: string) => flavour === 'image' ? imageCapability : null,
            resolve: (flavour: string, value: Record<string, unknown>) => flavour === 'image'
                ? resolveObjectDimensions(value, 800, imageCapability)
                : null,
            getReferenceWidth: (id: string) => {
                const parentId = parentOf(id);
                return parentId === 'group'
                    ? props.get('group')!['width']
                    : 800;
            },
            resolveForBlock: (id: string, flavour: string, value: Record<string, unknown>) => flavour === 'image'
                ? resolveObjectDimensions(value, parentOf(id) === 'group'
                    ? props.get('group')!['width']
                    : 800, imageCapability)
                : null,
        };
        manager = new BlockPlacementManager(doc);
        doc.placement = manager;
        return {
            doc,
            manager,
            children,
            props,
            flavours,
            readonlyIds,
            logger: doc.logger,
        };
    }

    it('settles rotated fractional group positions without repeated coordinate writes', () => {
        const h = makeHarness();
        h.props.get('shape')!['rotation'] = 33.3;
        h.props.get('shape')!['position'] = '520.12 100.98';
        expect(h.manager.group(['image', 'shape'])).toBe('group');
        h.manager.updateObjectGeometry('shape', { rotation: 37.7 });
        const before = JSON.stringify([...h.props]);
        for (let i = 0; i < 5; i++)
            h.manager.updateObjectGeometry('shape', { rotation: 37.7 });
        expect(JSON.stringify([...h.props])).toBe(before);
        for (const id of ['group', 'image', 'shape']) {
            expect(h.props.get(id)!['position']).toMatch(/^-?\d+(?:\.\d{1,2})? -?\d+(?:\.\d{1,2})?$/);
        }
        h.manager.destroy();
    });

    it('groups fixed and ratio-sized objects into one fixed local plane', () => {
        const h = makeHarness();

        expect(h.manager.canGroup(['shape', 'image'])).toBe(true);
        expect(h.manager.group(['shape', 'image'])).toBe('group');

        expect(h.children.get('layout')).toEqual(['group']);
        expect(h.children.get('group')).toEqual(['image', 'shape']);
        expect(h.props.get('group')).toEqual({
            width: 490,
            height: 230,
            position: "100 70",
        });
        expect(h.props.get('image')).toEqual(expect.objectContaining({
            wr: 81.6327,
            ar: 2,
            position: "0 30",
        }));
        expect(h.props.get('shape')!['position']).toEqual("420 30");
        expect(h.manager.isInObjectGroup('image')).toBe(true);
        expect(h.manager.getState('image').mode).toBe('absolute');
        expect(h.manager.supports('image', 'relative')).toBe(false);
        expect(h.manager.supportsObjectLayout('image', 'top-bottom')).toBe(false);
        expect(h.manager.canMoveForward('image')).toBe(false);
        expect(h.manager.canMoveBackward('image')).toBe(false);
        expect(h.manager.setLayer('image', 'under')).toBe(false);
        expect(h.props.get('image')!['placementLayer']).toBeUndefined();
    });

    for (const rotation of [33.3, -37.7]) {
        it(`keeps fractional ${rotation}deg groups at centipixel precision without reducing native image ratios`, () => {
            const h = makeHarness();
            Object.assign(h.props.get('shape')!, { width: 100.12345, height: 40.67891, rotation, position: '520.12 100.98' });
            Object.assign(h.props.get('image')!, { wr: 50.1234, ar: 1.234567 });
            const imageBefore = h.doc.objectSizing.resolveForBlock('image', 'image', h.props.get('image'))!;
            h.manager.group(['image', 'shape']);
            const expectPixelPrecision = (id: string) => {
                for (const key of ['width', 'height']) {
                    expect(String(h.props.get(id)![key])).toMatch(/^\d+(?:\.\d{1,2})?$/);
                }
            };
            expectPixelPrecision('group');
            const groupedImage = h.doc.objectSizing.resolveForBlock('image', 'image', h.props.get('image'))!;
            expect(groupedImage.width).toBeCloseTo(imageBefore.width, 2);
            expect(groupedImage.height).toBeCloseTo(imageBefore.height, 2);
            expect(h.props.get('image')!['ar']).toBe(1.234567);
            const group = h.props.get('group')!;
            expect(h.manager.updateObjectGeometry('group', { width: group['width'] * 1.137 + .0003,
                height: group['height'] * .921 + .0003 })).toBe(true);
            expectPixelPrecision('group');
            expectPixelPrecision('shape');
            const resized = JSON.stringify([...h.props]);
            for (let i = 0; i < 5; i++)
                h.manager.reflowAfterMemberDeletion('group');
            expect(JSON.stringify([...h.props])).toBe(resized);
            for (const id of ['group', 'image', 'shape']) {
                expect(h.props.get(id)!['position']).toMatch(/^-?\d+(?:\.\d{1,2})? -?\d+(?:\.\d{1,2})?$/);
            }
            const resizedImage = h.doc.objectSizing.resolveForBlock('image', 'image', h.props.get('image'))!;
            h.manager.ungroup('group');
            const ungroupedImage = h.doc.objectSizing.resolveForBlock('image', 'image', h.props.get('image'))!;
            expect(ungroupedImage.width).toBeCloseTo(resizedImage.width, 2);
            expect(ungroupedImage.height).toBeCloseTo(resizedImage.height, 2);
            expect(ungroupedImage.ar).toBe(resizedImage.ar);
            h.manager.destroy();
        });
    }

    it('scales a whole group in one model command, including responsive and rotated members', () => {
        const h = makeHarness();
        h.manager.group(['image', 'shape']);
        const before = structuredClone(h.props.get('group')!);
        const transact = vi.spyOn(h.doc.crud, 'transact');
        expect(h.manager.updateObjectGeometry('group', { width: 980, height: 460 })).toBe(true);
        expect(vi.mocked(transact).mock.calls.length).toBe(1);
        expect(h.props.get('group')!['width']).toBeCloseTo(980, 2);
        expect(h.props.get('group')!['height']).toBeCloseTo(460, 2);
        expect(h.props.get('group')!['position']).toBe(before['position']);
        expect(h.props.get('image')!['wr']).toBeCloseTo(81.6327, 4);
        expect(h.props.get('image')!['ar']).toBe(2);
        expect(h.props.get('image')!['position']).toBe('0 60');
        expect(h.props.get('shape')).toEqual(expect.objectContaining({
            width: 200, height: 80, rotation: 90, position: '840 60',
        }));
        h.manager.destroy();
    });

    it('scales the horizontal axis of a quarter-turned member and keeps flow placement', () => {
        const h = makeHarness();
        h.manager.group(['image', 'shape']);
        h.manager.setObjectLayout('group', 'top-bottom');
        expect(h.manager.updateObjectGeometry('group', { width: 980, height: 230 })).toBe(true);
        expect(h.props.get('image')!['ar']).toBe(4);
        expect(h.props.get('shape')).toEqual(expect.objectContaining({ width: 100, height: 80, rotation: 90 }));
        expect(h.props.get('group')!['position']).toBeUndefined();
        expect(h.manager.getObjectLayout('group')).toBe('top-bottom');
        h.manager.destroy();
    });

    it('resizes undersized saved members from their visible minimum, without allowing further shrinkage', () => {
        const h = makeHarness();
        const getSchema = h.doc.schemas.get;
        h.doc.schemas.get = (flavour: string) => {
            const schema = getSchema(flavour);
            if (flavour === 'shape')
                schema.metadata.objectFormat = { kind: 'shape', features: { geometry: true } };
            return schema;
        };
        Object.assign(h.props.get('shape')!, { width: 4, height: 4, rotation: 0 });
        h.manager.group(['image', 'shape']);
        const before = structuredClone(h.props.get('group')!);
        expect(h.manager.updateObjectGeometry('group', { width: before['width'] * .9, height: before['height'] * .9 })).toBe(false);
        expect(h.props.get('group')).toEqual(before);
        expect(h.manager.updateObjectGeometry('group', { width: before['width'] * 1.25, height: before['height'] * 1.25 })).toBe(true);
        expect(h.props.get('shape')!['width']).toBe(10);
        expect(h.props.get('shape')!['height']).toBe(10);
        h.manager.destroy();
    });

    for (const boundary of [
        { groupWidth: 48.79, memberWidth: 13, target: 8 },
        { groupWidth: 19567.89, memberWidth: 13000, target: 20000 },
    ]) {
        it(`accepts a member boundary at ${boundary.target}px when the group frame rounds to two decimals`, () => {
            const h = makeHarness();
            h.flavours.set('image', 'shape');
            const getSchema = h.doc.schemas.get;
            h.doc.schemas.get = (flavour: string) => {
                const schema = getSchema(flavour);
                if (flavour === 'shape')
                    schema.metadata.objectFormat = { kind: 'shape', features: { geometry: true } };
                return schema;
            };
            h.props.set('image', { width: boundary.memberWidth, height: 8, position: '0 0' });
            h.props.set('shape', { width: boundary.memberWidth, height: 8, rotation: 0,
                position: `${boundary.groupWidth - boundary.memberWidth} 0` });
            h.manager.group(['image', 'shape']);
            expect(h.props.get('group')!['width']).toBe(boundary.groupWidth);
            expect(h.manager.updateObjectGeometry('group', {
                width: boundary.groupWidth * boundary.target / boundary.memberWidth,
            })).toBe(true);
            expect(h.props.get('image')!['width']).toBe(boundary.target);
            expect(h.props.get('shape')!['width']).toBe(boundary.target);
            h.manager.destroy();
        });
    }

    it('rejects invalid dimensions and readonly members before any resize writes', () => {
        const h = makeHarness();
        h.manager.group(['image', 'shape']);
        const before = JSON.stringify([...h.props]);
        for (const width of [0, -1, Infinity, NaN]) {
            expect(h.manager.updateObjectGeometry('group', { width, height: 230 })).toBe(false);
            expect(JSON.stringify([...h.props])).toBe(before);
        }
        h.readonlyIds.add('shape');
        expect(h.manager.updateObjectGeometry('group', { width: 980, height: 460 })).toBe(false);
        expect(JSON.stringify([...h.props])).toBe(before);
        h.manager.destroy();
    });

    it('ungroups children back to root coordinates and root-relative image width', () => {
        const h = makeHarness();
        h.manager.group(['image', 'shape']);

        expect(h.manager.ungroup('group')).toEqual(['image', 'shape']);

        expect(h.children.get('layout')).toEqual(['image', 'shape']);
        expect(h.flavours.has('group')).toBe(false);
        expect(h.props.get('image')).toEqual(expect.objectContaining({
            wr: 50,
            ar: 2,
            position: "100 100",
        }));
        expect(h.props.get('shape')!['position']).toEqual("520 100");
    });

    it('rebases surviving rotated members after deletion without resolving component views', () => {
        const h = makeHarness();
        h.manager.group(['image', 'shape']);
        h.children.set('group', ['shape']);
        h.children.delete('image');
        h.props.delete('image');
        h.flavours.delete('image');
        vi.spyOn(h.doc, 'getBlockById').mockImplementation(() => {
            throw new Error('No mounted views');
        });

        h.manager.reflowAfterMemberDeletion('group');

        expect(h.props.get('group')).toEqual({
            width: 40,
            height: 100,
            position: "550 70",
        });
        expect(h.props.get('shape')).toEqual({
            width: 100,
            height: 40,
            rotation: 90,
            position: "-30 30",
        });
        expect(h.doc.getBlockById).not.toHaveBeenCalled();
    });

    it('moves the whole group to top-bottom flow without changing local members', () => {
        const h = makeHarness();
        h.manager.group(['image', 'shape']);
        const imageBefore = structuredClone(h.props.get('image'));
        const shapeBefore = structuredClone(h.props.get('shape'));

        expect(h.manager.supportsObjectLayout('group', 'top-bottom')).toBe(true);
        expect(h.manager.setObjectLayout('group', 'top-bottom')).toBe(true);

        expect(h.children.get('root')).toEqual(['group', 'layout']);
        expect(h.children.get('layout')).toEqual([]);
        expect(h.children.get('group')).toEqual(['image', 'shape']);
        expect(h.props.get('group')!['position']).toBeUndefined();
        expect(h.props.get('group')!['placementLayer']).toBeUndefined();
        expect(h.props.get('image')).toEqual(imageBefore);
        expect(h.props.get('shape')).toEqual(shapeBefore);
        expect(h.manager.getObjectLayout('group')).toBe('top-bottom');
        expect(h.manager.supportsObjectLayout('image', 'top-bottom')).toBe(false);
    });

    it('keeps a top-bottom group in flow when member geometry tightens its frame', () => {
        const h = makeHarness();
        h.manager.group(['image', 'shape']);
        h.manager.setObjectLayout('group', 'top-bottom');

        expect(h.manager.updateAbsolute('image', { x: -50, y: 30 })).toBe(true);

        expect(h.children.get('root')).toEqual(['group', 'layout']);
        expect(h.children.get('layout')).toEqual([]);
        expect(h.props.get('group')!['position']).toBeUndefined();
        expect(h.manager.getObjectLayout('group')).toBe('top-bottom');
        expect(h.props.get('image')!['position']).toEqual("0 30");
    });

    it('rejects mixed layers and non-contiguous ranges', () => {
        const h = makeHarness();
        h.props.get('shape')!['placementLayer'] = 'under';
        expect(h.manager.canGroup(['image', 'shape'])).toBe(false);

        h.props.get('shape')!['placementLayer'] = undefined;
        h.children.get('layout')!.splice(1, 0, 'gap');
        h.flavours.set('gap', 'shape');
        h.props.set('gap', { width: 10, height: 10, position: "0 0" });
        h.children.set('gap', []);
        expect(h.manager.canGroup(['image', 'shape'])).toBe(false);
    });

    it('rejects grouping before mutation when a selected object is readonly', () => {
        const h = makeHarness();
        h.readonlyIds.add('shape');

        expect(h.manager.canGroup(['image', 'shape'])).toBe(false);
        expect(h.manager.group(['image', 'shape'])).toBeNull();
        expect(h.children.get('layout')).toEqual(['image', 'shape']);
    });

    it('tightens bounds after a member move and preserves responsive image pixels', () => {
        const h = makeHarness();
        h.manager.group(['image', 'shape']);
        h.logger.info.mockClear();

        expect(h.manager.updateAbsolute('shape', { x: 600, y: 30 })).toBe(true);

        expect(h.props.get('group')).toEqual({
            width: 670,
            height: 230,
            position: "100 70",
        });
        expect(h.props.get('image')).toEqual(expect.objectContaining({
            wr: 59.7015,
            ar: 2,
            position: "0 30",
        }));
        expect(h.props.get('shape')!['position']).toEqual("600 30");

        const [message, metrics] = vi.mocked(h.logger.info).mock.lastCall;
        expect(message).toMatch(/^\[ObjectGroup\]\[performance\] reflow \d+\.\d{3}ms$/);
        expect(metrics).toEqual(expect.objectContaining({
            groupId: 'group',
            reason: 'geometry-commit',
            members: 2,
            changed: true,
        }));
    });

    it('rebases every local position when a member crosses the group origin', () => {
        const h = makeHarness();
        h.manager.group(['image', 'shape']);

        expect(h.manager.updateAbsolute('image', { x: -50, y: 30 })).toBe(true);

        expect(h.props.get('group')).toEqual({
            width: 540,
            height: 230,
            position: "50 70",
        });
        expect(h.props.get('image')).toEqual(expect.objectContaining({
            wr: 74.0741,
            position: "0 30",
        }));
        expect(h.props.get('shape')!['position']).toEqual("470 30");
    });
});
