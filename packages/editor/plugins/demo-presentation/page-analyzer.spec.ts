import { analyzePages } from "./page-analyzer";
import { BlockNodeType, IBlockSnapshot } from "../../framework";

// ─── snapshot 构造辅助（analyzePages 只读 flavour 与 props.heading）───

function block(id: string, flavour: string, props: Record<string, unknown> = {}): IBlockSnapshot {
    return {
        id,
        flavour,
        nodeType: BlockNodeType.block,
        meta: {},
        props,
        children: [],
    } as unknown as IBlockSnapshot;
}

const para = (id: string) => block(id, 'paragraph');
const heading = (id: string, level = 1) => block(id, 'paragraph', { heading: level });
const callout = (id: string) => block(id, 'callout');
const pageDivider = (id: string) => block(id, 'page-divider');

/** 把分页结果压成 id 矩阵，便于断言。 */
function ids(pages: IBlockSnapshot[][]): string[][] {
    return pages.map(page => page.map(b => b.id));
}

describe('analyzePages', () => {
    it('无分页块时所有块归为单页', () => {
        expect(ids(analyzePages([para('a'), para('b'), para('c')]))).toEqual([
            ['a', 'b', 'c'],
        ]);
    });

    it('空输入返回空页列表', () => {
        expect(analyzePages([])).toEqual([]);
    });

    it('标题作为内容型分页块，开启新页并作为新页首块', () => {
        expect(ids(analyzePages([para('a'), heading('h'), para('b')]))).toEqual([
            ['a'],
            ['h', 'b'],
        ]);
    });

    it('callout 作为内容型分页块，开启新页并保留为新页首块', () => {
        expect(ids(analyzePages([para('a'), callout('c'), para('b')]))).toEqual([
            ['a'],
            ['c', 'b'],
        ]);
    });

    for (const level of [1, 2, 3, 4, 5, 6]) {
        it(`连续的 ${level} 级标题独占一页，后续正文另起一页`, () => {
            expect(ids(analyzePages([
                para('a'), heading('h1', level), heading('h2', level), heading('h3', level), para('b'),
            ]))).toEqual([
                ['a'],
                ['h1', 'h2', 'h3'],
                ['b'],
            ]);
        });
    }

    it('级别变化时开启新页，各级内部的连续标题分别合并', () => {
        expect(ids(analyzePages([
            heading('h1a', 1), heading('h1b', 1),
            heading('h2a', 2), heading('h2b', 2), heading('h1c', 1),
        ]))).toEqual([
            ['h1a', 'h1b'],
            ['h2a', 'h2b'],
            ['h1c'],
        ]);
    });

    it('普通正文打断连续标题，后面的同级标题仍开启新页', () => {
        expect(ids(analyzePages([heading('h1'), para('a'), heading('h2'), heading('h3')]))).toEqual([
            ['h1', 'a'],
            ['h2', 'h3'],
        ]);
    });

    it('heading 为 0 的普通段落也会打断连续标题', () => {
        expect(ids(analyzePages([
            heading('h1'), block('empty', 'paragraph', { heading: 0 }), heading('h2'),
        ]))).toEqual([
            ['h1', 'empty'],
            ['h2'],
        ]);
    });

    it('显式分页符打断同级标题合并，且分页符自身不进入页面', () => {
        expect(ids(analyzePages([heading('h1'), pageDivider('d'), heading('h2'), heading('h3')]))).toEqual([
            ['h1'],
            ['h2', 'h3'],
        ]);
    });

    it('callout 与相邻标题类型不同或 heading 属性不同时仍切页', () => {
        expect(ids(analyzePages([
            heading('h1'), block('c1', 'callout', { heading: 1 }), callout('c2'), heading('h2'),
        ]))).toEqual([
            ['h1'],
            ['c1'],
            ['c2'],
            ['h2'],
        ]);
    });

    for (const flavour of ['bullet', 'ordered', 'todo', 'callout', 'custom-card']) {
        it(`连续同类型的 ${flavour} 块在 heading 一致时合页，heading 变化时切页`, () => {
            expect(ids(analyzePages([
                para('a'), block('h1', flavour, { heading: 1 }), block('h2', flavour, { heading: 1 }),
                block('h3', flavour, { heading: 2 }), block('h4', flavour, { heading: 2 }), para('b'),
            ]))).toEqual([
                ['a'],
                ['h1', 'h2'],
                ['h3', 'h4'],
                ['b'],
            ]);
        });
    }

    it('heading 相同时仍按 block 类型分别分组', () => {
        expect(ids(analyzePages([
            heading('h1'), block('b1', 'bullet', { heading: 1 }),
            block('b2', 'bullet', { heading: 1 }), block('o1', 'ordered', { heading: 1 }), heading('h2'),
        ]))).toEqual([
            ['h1'],
            ['b1', 'b2'],
            ['o1'],
            ['h2'],
        ]);
    });

    it('连续的无标题 callout 也按相同类型与相同 heading 属性合并', () => {
        expect(ids(analyzePages([para('a'), callout('c1'), callout('c2'), para('b')]))).toEqual([
            ['a'],
            ['c1', 'c2'],
            ['b'],
        ]);
    });

    it('heading 缺省与显式 0 按不同属性值分组', () => {
        expect(ids(analyzePages([
            callout('c1'), block('c2', 'callout', { heading: 0 }), block('c3', 'callout', { heading: 0 }),
        ]))).toEqual([
            ['c1'],
            ['c2', 'c3'],
        ]);
    });

    it('连续标题后的正文继续聚合，下一单个标题仍带自己的正文', () => {
        expect(ids(analyzePages([
            heading('h1'), heading('h2'), para('a'), para('b'), heading('h3'), para('c'),
        ]))).toEqual([
            ['h1', 'h2'],
            ['a', 'b'],
            ['h3', 'c'],
        ]);
    });

    it('连续标题后遇到不同级别的单个标题时，重新计算组长度', () => {
        expect(ids(analyzePages([heading('h1'), heading('h2'), heading('h3', 2), para('a')]))).toEqual([
            ['h1', 'h2'],
            ['h3', 'a'],
        ]);
    });

    it('标题组后的显式分页符不产生额外空页，也不影响下一单个标题带正文', () => {
        expect(ids(analyzePages([
            heading('h1'), heading('h2'), pageDivider('d1'), pageDivider('d2'), heading('h3'), para('a'),
        ]))).toEqual([
            ['h1', 'h2'],
            ['h3', 'a'],
        ]);
    });

    it('文档在连续标题组末尾结束时不产生尾随空页', () => {
        expect(ids(analyzePages([heading('h1'), heading('h2')]))).toEqual([
            ['h1', 'h2'],
        ]);
    });

    // ─── 回归：分页符（display:none）不得产生空白页 ───

    it('分页符紧跟标题时不产生空白页（用户报告场景）', () => {
        expect(ids(analyzePages([pageDivider('d'), heading('h'), para('b')]))).toEqual([
            ['h', 'b'],
        ]);
    });

    it('内容 → 分页符 → 标题：分页符只切页、不单独成页', () => {
        expect(ids(analyzePages([para('a'), pageDivider('d'), heading('h'), para('b')]))).toEqual([
            ['a'],
            ['h', 'b'],
        ]);
    });

    it('分页符夹在普通内容之间：纯切页，不渲染分页符本身', () => {
        expect(ids(analyzePages([para('a'), pageDivider('d'), para('b')]))).toEqual([
            ['a'],
            ['b'],
        ]);
    });

    it('末尾分页符不产生尾随空白页', () => {
        expect(ids(analyzePages([para('a'), pageDivider('d')]))).toEqual([
            ['a'],
        ]);
    });

    it('连续多个分页符不产生空白页', () => {
        expect(ids(analyzePages([para('a'), pageDivider('d1'), pageDivider('d2'), para('b')]))).toEqual([
            ['a'],
            ['b'],
        ]);
    });

    it('开头即分页符：被吸收，不产生前导空白页', () => {
        expect(ids(analyzePages([pageDivider('d'), para('a')]))).toEqual([
            ['a'],
        ]);
    });
});
