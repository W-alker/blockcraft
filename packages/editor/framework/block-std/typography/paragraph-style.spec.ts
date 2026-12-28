import { normalizeParagraphTextDefaults, resolveNextParagraphStyle } from './paragraph-style';
import { editableBlockCreateSnapShotFn } from '../schema/block-schema';
import { native2YBlock, yBlock2Native } from '../reactive';
import * as Y from 'yjs';

describe('段落格式领域规则', () => {
    it('只保留字符外观，不传播链接、修订和业务数据', () => {
        expect(normalizeParagraphTextDefaults({
            't:px': 24, 't:ff': 'times', 'a:bold': true, 'a:italic': false,
            'a:link': 'https://example.com', 'd:revision': 'r', business: 'x', 't:fs': -1,
        })).toEqual({ 't:px': 24, 't:ff': 'times', 'a:bold': true });
        expect(normalizeParagraphTextDefaults(null)).toEqual({});
    });

    it('正文续用首行或悬挂缩进，列表续用样式时清除编号起点、完成状态与特殊缩进', () => {
        const props = { depth: 2, pfs: 1.5, lh: 2, psb: 6, psa: 12, fli: 2.5, checked: true, order: 4, start: 4 };
        expect(resolveNextParagraphStyle('paragraph', props, true)).toEqual({
            flavour: 'paragraph', props: { depth: 2, pfs: 1.5, lh: 2, psb: 6, psa: 12, fli: 2.5 }, continueTextFormat: true,
        });
        const hangingProps = { depth: 1, lh: 1.75, hi: 2, fli: 3 };
        expect(resolveNextParagraphStyle('paragraph', hangingProps, true)).toEqual({
            flavour: 'paragraph', props: { depth: 1, lh: 1.75, hi: 2 }, continueTextFormat: true,
        });
        for (const flavour of ['bullet', 'ordered', 'todo']) {
            expect(resolveNextParagraphStyle(flavour, props, true)).toEqual({
                flavour, props: { depth: 2, pfs: 1.5, lh: 2, psb: 6, psa: 12 }, continueTextFormat: true,
            });
            expect(resolveNextParagraphStyle(flavour, hangingProps, true)).toEqual({
                flavour, props: { depth: 1, lh: 1.75 }, continueTextFormat: true,
            });
        }
    });

    it('标题和引用段尾回到正文，段中拆分保留样式，并允许明确覆盖', () => {
        for (const [flavour, props] of [['paragraph', { depth: 0, heading: 1 }], ['blockquote', { depth: 0 }]] as const) {
            expect(resolveNextParagraphStyle(flavour, props, true)).toEqual({ flavour: 'paragraph', props: { depth: 0 }, continueTextFormat: false });
            expect(resolveNextParagraphStyle(flavour, props, false)).toEqual({ flavour, props, continueTextFormat: true });
            expect(resolveNextParagraphStyle(flavour, { ...props, nextParagraphStyle: 'same' }, true).continueTextFormat).toBe(true);
        }
        expect(resolveNextParagraphStyle('custom', { depth: 0, nextParagraphStyle: 'body' }, true).flavour).toBe('custom');
    });

    it('段落快照和 Yjs 重开保留排版、字符默认值及下一段策略', () => {
        const create = editableBlockCreateSnapShotFn('paragraph');
        const props = { depth: 1, fs: 20, pfs: 1.5, lh: 2, psb: 6, psa: 12, fli: 2.5, backColor: '#eeeeee', borderColor: '#333333',
            textDefaults: { 't:ff': 'times', 'a:bold': true }, nextParagraphStyle: 'same' };
        const snapshot = create([], props);
        expect(snapshot.props).toEqual(props);
        const original = new Y.Doc();
        original.getMap('blocks').set(snapshot.id, native2YBlock(snapshot as never));
        const reopened = new Y.Doc();
        Y.applyUpdate(reopened, Y.encodeStateAsUpdate(original));
        expect(yBlock2Native(reopened.getMap('blocks').get(snapshot.id) as any).props).toEqual(props);
        original.destroy();
        reopened.destroy();
    });

    it('快照工厂不再生成段落方向属性，保持 fli/hi 互斥，列表块不写入特殊缩进', () => {
        const snapshot = editableBlockCreateSnapShotFn('paragraph')('正文', { dir: 'rtl', fli: 2, textAlign: 'right' });
        expect(snapshot.props).toEqual({ depth: 0, fli: 2, textAlign: 'right' });
        const hanging = editableBlockCreateSnapShotFn('paragraph')('正文', { fli: 2, hi: 2.5 });
        expect(hanging.props).toEqual({ depth: 0, hi: 2.5 });
        for (const flavour of ['bullet', 'ordered', 'todo'] as const) {
            const list = editableBlockCreateSnapShotFn(flavour)('列表项', { depth: 1, fli: 2, hi: 2, lh: 1.5 });
            expect(list.props).toEqual({ depth: 1, lh: 1.5 });
        }
        const fixedLh = editableBlockCreateSnapShotFn('paragraph')('公文正文', { lhf: 28, lh: 1.5 });
        expect(fixedLh.props).toEqual({ depth: 0, lhf: 28 });
        const nextSame = resolveNextParagraphStyle('paragraph', { depth: 0, lhf: 28, lh: 1.5 }, true);
        expect(nextSame.props).toEqual({ depth: 0, lhf: 28 });
        const nextFromHeading = resolveNextParagraphStyle('paragraph', { depth: 0, heading: 1, lhf: 28 }, true);
        expect(nextFromHeading).toEqual({ flavour: 'paragraph', props: { depth: 0 }, continueTextFormat: false });
    });
});
