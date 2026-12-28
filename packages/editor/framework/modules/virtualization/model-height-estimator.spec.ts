import { BlockNodeType } from '../../block-std';
import { estimateModelBlockHeight, estimateModelBlockHeightDetails, modelHeightEstimateAffectedByContentChange, shouldApplyModelHeightEstimate, } from './model-height-estimator';

describe('estimateModelBlockHeight', () => {
    it('将大段前后距计入首段和前一兄弟的估算', () => {
        const plain = createDoc({ first: block('paragraph', BlockNodeType.editable, { psb: 0 }) });
        const spaced = createDoc({ first: block('paragraph', BlockNodeType.editable, { psb: 200, psa: 200 }) });
        expect(estimateModelBlockHeight(spaced as any, 'first') - estimateModelBlockHeight(plain as any, 'first'))
            .toBeCloseTo(533.334, 2);
        const next = createDoc({ root: block('root', BlockNodeType.root, {}, ['first', 'second']),
            first: block('paragraph', BlockNodeType.editable, { psb: 0 }),
            second: block('paragraph', BlockNodeType.editable, { psb: 200 }) });
        const normalNext = createDoc({ root: block('root', BlockNodeType.root, {}, ['first', 'second']),
            first: block('paragraph', BlockNodeType.editable, { psb: 0 }),
            second: block('paragraph', BlockNodeType.editable, {}) });
        expect(estimateModelBlockHeight(next as any, 'first') - estimateModelBlockHeight(normalNext as any, 'first'))
            .toBeCloseTo(266.667 - 10, 2);
    });

    it('applies model and fallback estimates according to measurement provenance', () => {
        const modelEstimate = { height: 240, modelDriven: true };
        const fallbackEstimate = { height: 48, modelDriven: false };

        expect(shouldApplyModelHeightEstimate(modelEstimate, {
            previousModelDriven: false,
            hasMeasuredHeight: true,
            measurementFresh: true,
        })).toBe(true);
        expect(shouldApplyModelHeightEstimate(fallbackEstimate, {
            previousModelDriven: false,
            hasMeasuredHeight: false,
            measurementFresh: false,
        })).toBe(true);
        expect(shouldApplyModelHeightEstimate(fallbackEstimate, {
            previousModelDriven: true,
            hasMeasuredHeight: true,
            measurementFresh: true,
        })).toBe(false);
        expect(shouldApplyModelHeightEstimate(fallbackEstimate, {
            previousModelDriven: true,
            hasMeasuredHeight: true,
            measurementFresh: false,
        })).toBe(true);
        expect(shouldApplyModelHeightEstimate(fallbackEstimate, {
            previousModelDriven: false,
            hasMeasuredHeight: true,
            measurementFresh: false,
        })).toBe(false);
    });

    it('lets a custom Schema estimate height from persisted props', () => {
        const estimator = vi.fn().mockName('estimateHeight').mockImplementation(({ props, layoutMode }) => layoutMode === 'paginated' ? 0 : props['height']);
        const doc = createDoc({
            widget: block('custom-widget', BlockNodeType.void, { height: 640 }),
        }, {
            'custom-widget': estimator,
        });

        expect(estimateModelBlockHeightDetails(doc as any, 'widget', {
            layoutMode: 'flow',
        })).toEqual({ height: 640, modelDriven: true });
        expect(estimateModelBlockHeightDetails(doc as any, 'widget', {
            layoutMode: 'paginated',
        })).toEqual({ height: 0, modelDriven: true });
        expect(vi.mocked(estimator).mock.lastCall![0]).toEqual(expect.objectContaining({
            blockId: 'widget',
            flavour: 'custom-widget',
            nodeType: BlockNodeType.void,
            props: { height: 640 },
            childIds: [],
            layoutMode: 'paginated',
            fallbackHeight: 48,
            rootContentWidth: 800,
            baseFontSize: 16,
            lineHeight: 24,
        }));
    });

    it('lets a custom container estimate only the child heights it owns', () => {
        const doc = createDoc({
            container: block('custom-container', BlockNodeType.block, {}, [
                'first',
                'second',
            ]),
            first: block('paragraph', BlockNodeType.editable),
            second: block('paragraph', BlockNodeType.editable),
        }, {
            'custom-container': ({ childIds, estimateChildHeight }: {
                childIds: readonly string[];
                estimateChildHeight: (childId: string) => number;
            }) => childIds.reduce((height: number, childId: string) => height + estimateChildHeight(childId), 12),
        });

        expect(estimateModelBlockHeightDetails(doc as any, 'container')).toEqual({
            height: 108,
            modelDriven: true,
        });
    });

    for (const nodeType of [BlockNodeType.block, BlockNodeType.editable]) {
        it(`keeps intrinsic ${nodeType} frames consistent with measured flow spacing`, () => {
            const props: Record<string, unknown> = { height: 280 };
            const nextProps: Record<string, unknown> = {};
            const doc = createDoc({
                root: block('root', BlockNodeType.root, {}, ['object', 'next']),
                object: block('object', nodeType, props),
                next: block('paragraph', BlockNodeType.editable, nextProps),
            }, { object: ({ props }) => props.height });
            Object.assign(doc.layoutMetrics, { segmentGap: 16 });

            expect(estimateModelBlockHeight(doc as any, 'object')).toBe(296);
            // Content/style changes retain the same measured stride offscreen.
            props['textPadding'] = '16 12';
            expect(estimateModelBlockHeight(doc as any, 'object')).toBe(296);
            props['height'] = 420;
            expect(estimateModelBlockHeight(doc as any, 'object')).toBe(436);
            // Authored spacing overrides the default and collapses with next.psb.
            props['psa'] = 6;
            nextProps['psb'] = 18;
            expect(estimateModelBlockHeight(doc as any, 'object')).toBe(444);
            props['psb'] = 3;
            expect(estimateModelBlockHeight(doc as any, 'object')).toBe(448);
            props['position'] = '20 30';
            expect(estimateModelBlockHeight(doc as any, 'object')).toBe(420);
        });
    }

    it('does not add a flow gap to terminal, zero-height or paginated schema frames', () => {
        const props = { height: 280 };
        const children = ['object', 'next'];
        const doc = createDoc({
            root: block('root', BlockNodeType.root, {}, children),
            object: block('object', BlockNodeType.block, props),
            next: block('paragraph', BlockNodeType.editable),
        }, { object: ({ props }) => props.height });

        expect(estimateModelBlockHeight(doc as any, 'object', { layoutMode: 'paginated' })).toBe(280);
        props.height = 0;
        expect(estimateModelBlockHeight(doc as any, 'object')).toBe(0);
        props.height = 280;
        children.pop();
        expect(estimateModelBlockHeight(doc as any, 'object')).toBe(280);
    });

    it('adds the theme gap to intrinsic media dimensions without inflating paragraph fallbacks', () => {
        const doc = createDoc({
            root: block('root', BlockNodeType.root, {}, ['image', 'paragraph', 'last']),
            image: block('image', BlockNodeType.void, { wr: 50, ar: 2 }),
            paragraph: block('paragraph', BlockNodeType.editable),
            last: block('paragraph', BlockNodeType.editable),
        });
        Object.assign(doc.layoutMetrics, { segmentGap: 16 });
        doc.objectSizing.resolve.mockImplementation((flavour: string) => flavour === 'image' ? { width: 400, height: 200 } : undefined);

        expect(estimateModelBlockHeight(doc as any, 'image')).toBe(216);
        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(48);
        expect(estimateModelBlockHeight(doc as any, 'image', { layoutMode: 'paginated' })).toBe(200);
    });

    it('falls back when a custom Schema returns an invalid height or throws', () => {
        const invalid = createDoc({
            widget: block('invalid-widget', BlockNodeType.void),
        }, {
            'invalid-widget': () => Number.NaN,
        });
        expect(estimateModelBlockHeightDetails(invalid as any, 'widget', {
            estimatedHeights: { 'invalid-widget': 72 },
        })).toEqual({ height: 72, modelDriven: false });

        const failed = createDoc({
            widget: block('failed-widget', BlockNodeType.void),
        }, {
            'failed-widget': () => {
                throw new Error('estimate failed');
            },
        });
        expect(estimateModelBlockHeight(failed as any, 'widget')).toBe(48);
        expect(failed.logger.warn).toHaveBeenCalled();
    });

    it('uses persisted wr/ar for media without reading DOM', () => {
        const doc = createDoc({
            image: {
                flavour: 'image',
                nodeType: BlockNodeType.void,
                props: { wr: 50, ar: 2 },
                children: [],
            },
        });
        doc.objectSizing.resolve.mockReturnValue({
            width: 400,
            height: 200,
            wr: 50,
            ar: 2,
            source: 'ratio',
            exact: true,
        });

        expect(estimateModelBlockHeight(doc as any, 'image')).toBe(200);
    });

    it('uses inline image dimensions and clamps them to root content width', () => {
        const doc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [{
                        insert: { image: 'image.png' },
                        attributes: { width: 1200, height: 600 },
                    }],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        doc.objectSizing.rootContentWidth = 600;

        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(300);
    });

    it('uses paragraph spacing and line height as model facts', () => {
        const doc = createDoc({
            root: block('root', BlockNodeType.root, {}, ['first', 'second']),
            first: block('paragraph', BlockNodeType.editable, {
                lh: 2,
                psa: 6,
                pis: 72,
                pti: 24,
            }),
            second: block('paragraph', BlockNodeType.editable, { psb: 12 }),
        });
        doc.model.getTextLength = (id: string) => id === 'first' ? 200 : 0;
        doc.objectSizing.rootContentWidth = 400;

        const estimate = estimateModelBlockHeightDetails(doc as any, 'first');

        expect(estimate.modelDriven).toBe(true);
        // Four 32px lines plus max(6pt after, 12pt before) = 16 CSS px.
        expect(estimate.height).toBe(144);
    });

    it('includes authored spacing around a non-editable flow block', () => {
        const doc = createDoc({
            root: block('root', BlockNodeType.root, {}, ['image', 'next']),
            image: block('image', BlockNodeType.block, { psb: 6, psa: 8 }),
            next: block('paragraph', BlockNodeType.editable, { psb: 18 }),
        }, {
            image: () => 100,
        });

        // 100px body + 6pt leading + max(8pt after, 18pt before).
        expect(estimateModelBlockHeightDetails(doc as any, 'image')).toEqual({
            height: 132,
            modelDriven: true,
        });
    });

    it('multiplies model-only line height and wrapping width by pfs', () => {
        const doc = createDoc({
            paragraph: {
                ...block('paragraph', BlockNodeType.editable, { pfs: 2 }),
                deltas: [{ insert: 'a'.repeat(200) }],
            },
        });
        doc.objectSizing.rootContentWidth = 400;

        const estimate = estimateModelBlockHeightDetails(doc as any, 'paragraph');

        // Eight wrapped lines at the doubled 48px line height.
        expect(estimate).toEqual({ height: 384, modelDriven: true });
    });

    it('estimates fixed pixels with pfs and does not add the heading size twice', () => {
        const doc = createDoc({ paragraph: {
                ...block('paragraph', BlockNodeType.editable, { fs: 16, pfs: 2, heading: 1 }),
                deltas: [{ insert: 'a'.repeat(200) }],
            } });
        doc.objectSizing.rootContentWidth = 400;
        expect(estimateModelBlockHeightDetails(doc as any, 'paragraph')).toEqual({ height: 384, modelDriven: true });
    });

    it('includes new inline pixel sizes in flow placeholders without paragraph props', () => {
        const doc = createDoc({ paragraph: {
                ...block('paragraph', BlockNodeType.editable),
                deltas: [{ insert: 'a'.repeat(40), attributes: { 't:px': 64 } }],
            } });
        doc.objectSizing.rootContentWidth = 400;
        const estimate = estimateModelBlockHeightDetails(doc as any, 'paragraph');
        expect(estimate.modelDriven).toBe(true);
        expect(estimate.height).toBeGreaterThanOrEqual(384);
    });

    it('uses empty paragraph defaults for placeholder height without affecting existing text or plain text', () => {
        const doc = createDoc({ paragraph: {
                ...block('paragraph', BlockNodeType.editable, { textDefaults: { 't:px': 64 } }), deltas: [],
            } });
        expect(estimateModelBlockHeightDetails(doc as any, 'paragraph')).toEqual({ height: 96, modelDriven: true });
        doc.model.getTextDeltas = () => [{ insert: 'existing' }];
        expect(estimateModelBlockHeightDetails(doc as any, 'paragraph').modelDriven).toBe(false);
        doc.model.getTextDeltas = () => [];
        (doc as any).isPlainTextBlock = () => true;
        expect(estimateModelBlockHeightDetails(doc as any, 'paragraph').modelDriven).toBe(false);
    });

    it('keeps explicit before and after spacing on a final paragraph', () => {
        const doc = createDoc({
            root: block('root', BlockNodeType.root, {}, ['paragraph']),
            paragraph: block('paragraph', BlockNodeType.editable, {
                psb: 6,
                psa: 12,
            }),
        });

        const estimate = estimateModelBlockHeightDetails(doc as any, 'paragraph');

        expect(estimate.modelDriven).toBe(true);
        // 38px fallback content + 8px before + 16px after.
        expect(estimate.height).toBe(62);
    });

    it('reserves model height for wrapped inline shapes and WordArt', () => {
        const shapeDoc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [{
                        insert: { shape: '{}' },
                        attributes: {
                            width: 180,
                            height: 120,
                            wrap: true,
                            side: 'right',
                            x: 0,
                            gap: 12,
                        },
                    }],
            },
        });
        const wordArtDoc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [{
                        insert: { 'word-art': '{}' },
                        attributes: { width: 260, height: 84 },
                    }],
            },
        });
        shapeDoc.objectSizing.resolve.mockReturnValue(null);
        shapeDoc.objectSizing.rootContentWidth = 600;
        wordArtDoc.objectSizing.resolve.mockReturnValue(null);
        wordArtDoc.objectSizing.rootContentWidth = 600;

        // 0300af78 收口行内浮动为仅水平避让间距（上下 0px），不再把 gap 累加进垂直高度。
        expect(estimateModelBlockHeight(shapeDoc as any, 'paragraph'))
            .toBeGreaterThanOrEqual(120);
        expect(estimateModelBlockHeight(wordArtDoc as any, 'paragraph'))
            .toBeGreaterThanOrEqual(84);
    });

    it('uses the shared 4:3 fallback for unsized inline images', () => {
        const doc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [{ insert: { image: 'image.png' } }],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);

        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(240);
    });

    it('reserves wrapped image height plus its square-wrap gap', () => {
        const doc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [{
                        insert: { image: 'image.png' },
                        attributes: {
                            width: 160,
                            height: 120,
                            wrap: true,
                            side: 'right',
                            x: 0,
                            gap: 12,
                        },
                    }],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        doc.objectSizing.rootContentWidth = 400;

        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(120);
    });

    it('accounts for extra text lines in the constrained wrapped side', () => {
        const doc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [
                    { insert: '字'.repeat(200) },
                    {
                        insert: { image: 'image.png' },
                        attributes: {
                            width: 160,
                            height: 100,
                            wrap: true,
                            side: 'right',
                            x: 0,
                            gap: 12,
                        },
                    },
                ],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        doc.objectSizing.rootContentWidth = 400;

        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(144);
    });

    it('uses the wider interval for auto side estimation', () => {
        const doc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [
                    { insert: '字'.repeat(120) },
                    {
                        insert: { image: 'image.png' },
                        attributes: {
                            width: 100,
                            height: 96,
                            wrap: true,
                            side: 'auto',
                            x: 0.6,
                            gap: 12,
                        },
                    },
                ],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        doc.objectSizing.rootContentWidth = 400;

        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(96);
    });

    it('uses both readable intervals for centered auto-wrap estimation', () => {
        const doc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [
                    { insert: '字'.repeat(120) },
                    {
                        insert: { image: 'image.png' },
                        attributes: {
                            width: 100,
                            height: 96,
                            wrap: true,
                            side: 'auto',
                            x: 0.375,
                            gap: 12,
                        },
                    },
                ],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        doc.objectSizing.rootContentWidth = 400;

        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(96);
    });

    it('ignores stale side metadata when estimating a wrapped shape', () => {
        const doc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [
                    { insert: '字'.repeat(120) },
                    {
                        insert: { shape: '{}' },
                        attributes: {
                            width: 100,
                            height: 96,
                            wrap: true,
                            side: 'left',
                            x: 0.1,
                            gap: 12,
                        },
                    },
                ],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        doc.objectSizing.rootContentWidth = 400;

        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(96);
    });

    it('clamps oversized wrapped images to the root content width', () => {
        const doc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [{
                        insert: { image: 'image.png' },
                        attributes: {
                            width: 1200,
                            height: 600,
                            wrap: true,
                            side: 'auto',
                            x: 0.5,
                            gap: 12,
                        },
                    }],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        doc.objectSizing.rootContentWidth = 600;

        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(300);
    });

    it('keeps invalid wrap flags on the ordinary inline estimate path', () => {
        const doc = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [{
                        insert: { image: 'image.png' },
                        attributes: {
                            width: 160,
                            height: 120,
                            wrap: 'square',
                            side: 'diagonal',
                            x: Number.NaN,
                            gap: -4,
                        },
                    }],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        doc.objectSizing.rootContentWidth = 400;

        expect(estimateModelBlockHeight(doc as any, 'paragraph')).toBe(120);
    });

    it('ignores legacy row height props in the dual-layout estimate', () => {
        const doc = createDoc({
            table: block('table', BlockNodeType.block, {}, ['row-1', 'row-2']),
            'row-1': block('table-row', BlockNodeType.block, { height: 720 }),
            'row-2': block('table-row', BlockNodeType.block, { height: 4 }),
        });

        expect(estimateModelBlockHeightDetails(doc as any, 'table')).toEqual({
            height: 120,
            modelDriven: true,
        });
    });

    it('uses configured row fallback and keeps the configured table estimate as a floor', () => {
        const doc = createDoc({
            table: block('table', BlockNodeType.block, {}, ['row-1', 'row-2']),
            'row-1': block('table-row', BlockNodeType.block, { height: 0 }),
            'row-2': block('table-row', BlockNodeType.block, { height: Number.NaN }),
        });

        expect(estimateModelBlockHeight(doc as any, 'table', {
            estimatedHeights: {
                table: 100,
                'table-row': 40,
            },
        })).toBe(100);
    });

    it('falls back for empty or malformed tables and ignores non-row children', () => {
        const empty = createDoc({
            table: block('table', BlockNodeType.block),
        });
        expect(estimateModelBlockHeightDetails(empty as any, 'table', {
            estimatedHeights: { table: 240 },
        })).toEqual({ height: 240, modelDriven: false });

        const malformed = createDoc({
            table: block('table', BlockNodeType.block, {}, ['paragraph', 'row']),
            paragraph: block('paragraph', BlockNodeType.editable),
            row: block('table-row', BlockNodeType.block, { height: 80 }),
        });
        expect(estimateModelBlockHeight(malformed as any, 'table')).toBe(60);
    });

    it('estimates narrow-cell wrapping from text length and column width', () => {
        const doc = createDoc({
            table: block('table', BlockNodeType.block, { colWidths: [100] }, ['row']),
            row: block('table-row', BlockNodeType.block, { height: 999 }, ['cell']),
            cell: block('table-cell', BlockNodeType.block, {}, ['paragraph']),
            paragraph: {
                ...block('paragraph', BlockNodeType.editable),
                deltas: [{ insert: '中'.repeat(30) }],
            },
        });

        expect(estimateModelBlockHeight(doc as any, 'table')).toBe(144);
    });

    it('derives glyph width and line height from document layout metrics', () => {
        const doc = createDoc({
            table: block('table', BlockNodeType.block, { colWidths: [100] }, ['row']),
            row: block('table-row', BlockNodeType.block, {}, ['cell']),
            cell: block('table-cell', BlockNodeType.block, {}, ['paragraph']),
            paragraph: {
                ...block('paragraph', BlockNodeType.editable),
                deltas: [{ insert: 'a'.repeat(30) }],
            },
        });
        doc.layoutMetrics.baseFontSize = 32;
        doc.layoutMetrics.lineHeight = 48;

        expect(estimateModelBlockHeight(doc as any, 'table')).toBe(456);
    });

    it('uses colspan width and rowspan coverage for merged-cell content', () => {
        const doc = createDoc({
            table: block('table', BlockNodeType.block, { colWidths: [100, 100] }, [
                'row-1',
                'row-2',
            ]),
            'row-1': block('table-row', BlockNodeType.block, {}, [
                'master',
                'covered-1',
            ]),
            'row-2': block('table-row', BlockNodeType.block, {}, [
                'covered-2',
                'covered-3',
            ]),
            master: block('table-cell', BlockNodeType.block, {
                colspan: 2,
                rowspan: 2,
            }, ['paragraph']),
            'covered-1': block('table-cell', BlockNodeType.block, { display: 'none' }),
            'covered-2': block('table-cell', BlockNodeType.block, { display: 'none' }),
            'covered-3': block('table-cell', BlockNodeType.block, { display: 'none' }),
            paragraph: {
                ...block('paragraph', BlockNodeType.editable),
                deltas: [{ insert: '中'.repeat(100) }],
            },
        });

        // 200px colspan - 16px horizontal padding = 184px content width. The
        // model-only path uses a conservative 12px average glyph width.
        expect(estimateModelBlockHeight(doc as any, 'table')).toBe(192);
    });

    it('uses O(1) text length for very long cell content without materializing deltas', () => {
        const doc = createDoc({
            table: block('table', BlockNodeType.block, { colWidths: [100] }, ['row']),
            row: block('table-row', BlockNodeType.block, {}, ['cell']),
            cell: block('table-cell', BlockNodeType.block, {}, ['paragraph']),
            paragraph: {
                ...block('paragraph', BlockNodeType.editable),
                deltas: [{ insert: '中'.repeat(100000) }],
            },
        });
        const lengthReads = vi.spyOn(doc.model, 'getTextLength');
        const deltaReads = vi.spyOn(doc.model, 'getTextDeltas');

        expect(estimateModelBlockHeight(doc as any, 'table'))
            .toBeGreaterThan(300000);
        expect(lengthReads).toHaveBeenCalledTimes(1);
        expect(lengthReads).toHaveBeenCalledWith('paragraph');
        expect(deltaReads).not.toHaveBeenCalled();
    });

    it('bounds nested content reads for a 3000-row table estimate', () => {
        const rowIds = Array.from({ length: 3000 }, (_, index) => `row-${index}`);
        const blocks = Object.fromEntries([
            ['table', block('table', BlockNodeType.block, {}, rowIds)],
            ...rowIds.map(id => [id, block('table-row', BlockNodeType.block, { height: 60 }, [`cell-${id}`])]),
        ]);
        const doc = createDoc(blocks);
        const childrenReads = vi.spyOn(doc.model, 'getChildrenIds');

        expect(estimateModelBlockHeight(doc as any, 'table')).toBe(180000);
        expect(vi.mocked(childrenReads).mock.calls.length).toBeLessThanOrEqual(97);
        expect(childrenReads).toHaveBeenCalledWith('table');
    });

    it('refreshes table estimates for descendant props but not nested text', () => {
        const doc = createDoc({
            table: block('table', BlockNodeType.block, {}, ['row']),
            row: block('table-row', BlockNodeType.block, { height: 60 }, ['cell']),
            cell: block('table-cell', BlockNodeType.block, {}, ['paragraph']),
            paragraph: block('paragraph', BlockNodeType.editable),
        });

        expect(modelHeightEstimateAffectedByContentChange(doc as any, 'table', {
            blockIds: ['paragraph'],
            kinds: ['text'],
            origin: null,
            local: true,
            isUndoRedo: false,
        })).toBe(false);
        expect(modelHeightEstimateAffectedByContentChange(doc as any, 'table', {
            blockIds: ['cell'],
            kinds: ['props'],
            origin: null,
            local: true,
            isUndoRedo: false,
        })).toBe(true);
        expect(modelHeightEstimateAffectedByContentChange(doc as any, 'table', {
            blockIds: ['paragraph'],
            kinds: ['props'],
            origin: null,
            local: true,
            isUndoRedo: false,
        })).toBe(true);
        expect(modelHeightEstimateAffectedByContentChange(doc as any, 'table', {
            blockIds: ['table'],
            kinds: ['props'],
            origin: null,
            local: true,
            isUndoRedo: false,
        })).toBe(true);
        expect(modelHeightEstimateAffectedByContentChange(doc as any, 'table', {
            blockIds: ['row'],
            kinds: ['props'],
            origin: null,
            local: true,
            isUndoRedo: false,
        })).toBe(true);
    });
    it('returns model-driven zero height when revision presentation hides the block', () => {
        const doc: any = createDoc({
            paragraph: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                children: [],
                deltas: [{ insert: '待删除正文' }],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        let hidden = true;
        doc.revisions = {
            getBlockPresentation: (id: string) => ({
                revisionIds: [],
                kind: null,
                state: null,
                hidden: id === 'paragraph' && hidden,
                boundaryBefore: null,
            }),
        };

        expect(estimateModelBlockHeightDetails(doc, 'paragraph')).toEqual({
            height: 0,
            modelDriven: true,
        });

        hidden = false;
        expect(estimateModelBlockHeightDetails(doc, 'paragraph').height).toBeGreaterThan(0);
    });

    it('uses exact fixed line-height pixels without scaling by heading size', () => {
        const doc: any = createDoc({
            fixedHeading: {
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: { heading: 1, lhf: 30 },
                children: [],
                deltas: [{ insert: '短标题' }],
            },
        });
        doc.objectSizing.resolve.mockReturnValue(null);
        // 30pt = 40px (no next sibling -> 0 outer spacing; NOT 40px * 2 = 80px)
        const details = estimateModelBlockHeightDetails(doc, 'fixedHeading');
        expect(details.modelDriven).toBe(true);
        expect(details.height).toBeCloseTo(40, 2);
    });
});

function block(flavour: string, nodeType: BlockNodeType, props: Record<string, unknown> = {}, children: string[] = []) {
    return { flavour, nodeType, props, children };
}

function createDoc(blocks: Record<string, {
    flavour: string;
    nodeType: BlockNodeType;
    props: Record<string, unknown>;
    children: string[];
    deltas?: any[];
}>, estimators: Record<string, (context: any) => number | undefined> = {}) {
    return {
        model: {
            getFlavour: (id: string) => blocks[id]?.flavour,
            getNodeType: (id: string) => blocks[id]?.nodeType,
            getProps: (id: string) => blocks[id]?.props,
            getChildrenIds: (id: string) => blocks[id]?.children ?? [],
            getParentId: (id: string) => Object.entries(blocks)
                .find(([, value]) => value.children.includes(id))?.[0] ?? null,
            getTextDeltas: (id: string) => blocks[id]?.deltas,
            getTextLength: (id: string) => (blocks[id]?.deltas ?? [])
                .reduce((length, delta) => length + (typeof delta.insert === 'string' ? delta.insert.length : 1), 0),
        },
        objectSizing: {
            rootContentWidth: 800,
            resolve: vi.fn().mockName('resolve'),
        },
        layoutMetrics: {
            baseFontSize: 16,
            lineHeight: 24,
        },
        schemas: {
            get: (flavour: string) => estimators[flavour]
                ? { metadata: { virtualization: { estimateHeight: estimators[flavour] } } }
                : null,
        },
        logger: {
            warn: vi.fn().mockName('warn'),
        },
    };
}
