import { computeAutoColumnPercentages, type TableAutoWidthModel } from './table-auto-width';

interface FakeNode {
  flavour: string;
  nodeType: string;
  props?: Record<string, unknown>;
  children: string[];
  text?: string;
}

function createFakeTableModel(
  rows: Array<Array<string | { text?: string; colspan?: number; display?: string; mediaWr?: number }>>,
): TableAutoWidthModel {
  const nodes = new Map<string, FakeNode>();
  const rowIds: string[] = [];

  rows.forEach((row, r) => {
    const rowId = `row-${r}`;
    rowIds.push(rowId);
    const cellIds: string[] = [];
    row.forEach((spec, c) => {
      const cellId = `cell-${r}-${c}`;
      cellIds.push(cellId);
      const item = typeof spec === 'string' ? { text: spec } : spec;
      const children: string[] = [];
      if (item.mediaWr) {
        const mediaId = `img-${r}-${c}`;
        children.push(mediaId);
        nodes.set(mediaId, { flavour: 'image', nodeType: 'void', props: { wr: item.mediaWr }, children: [] });
      }
      if (item.text) {
        const textId = `p-${r}-${c}`;
        children.push(textId);
        nodes.set(textId, { flavour: 'paragraph', nodeType: 'editable', children: [], text: item.text });
      }
      nodes.set(cellId, {
        flavour: 'table-cell',
        nodeType: 'block',
        props: {
          ...(item.colspan ? { colspan: item.colspan } : {}),
          ...(item.display ? { display: item.display } : {}),
        },
        children,
      });
    });
    nodes.set(rowId, { flavour: 'table-row', nodeType: 'block', children: cellIds });
  });

  nodes.set('table-1', { flavour: 'table', nodeType: 'block', children: rowIds });

  return {
    getChildrenIds: id => nodes.get(id)?.children ?? [],
    getFlavour: id => nodes.get(id)?.flavour,
    getNodeType: id => nodes.get(id)?.nodeType,
    getProps: id => nodes.get(id)?.props,
    getPrimitiveProp: (id, key) => nodes.get(id)?.props?.[key],
    getTextDeltas: id => {
      const text = nodes.get(id)?.text;
      return text !== undefined ? [{ insert: text }] : undefined;
    },
  };
}

describe('computeAutoColumnPercentages', () => {
  it('balances short leading columns against very long API columns', () => {
    const model = createFakeTableModel([
      ['编辑器能力/块类型', '触发动作', '接口 / 通道', '核心入参 / 备注'],
      [
        '图片/视频/音频/附件块',
        '插入上传',
        'POST /fileDrive/checkFiles_ -> OSS 上传 -> POST /fileDrive/addFiles',
        '预览走统一预览设施；下载走 FileDownloadApplicationService（HTTP GET 文件流）',
      ],
      [
        '内嵌电子表格块（组合文档）',
        '新建内嵌表格块、挂载/打开已有内嵌表格、查询内嵌文档导航路径',
        'POST /doc/embedded-document/create POST /doc/embedded-document/access GET /doc/embedded-document/:documentId/path',
        '建连后叠加 Jspreadsheet 协同 Socket；标题同步走 POST /doc/document/modify',
      ],
    ]);

    const pcts = computeAutoColumnPercentages(model, 'table-1', 4, 820);
    expect(pcts).toHaveLength(4);
    expect(pcts.reduce((sum, v) => sum + v, 0)).toBeCloseTo(100, 2);
    expect(pcts[0]).toBeGreaterThanOrEqual(14);
    expect(pcts[2]).toBeLessThanOrEqual(45);
  });

  it('gives similar URL columns balanced widths instead of starving later columns', () => {
    const model = createFakeTableModel([
      ['服务域', '环境变量 / 配置源', 'dev', 'pre', 'qa', 'prod'],
      [
        '主业务 API 网关（/doc/*、/vectra/*、/dataPilot/* 等）',
        'release.json',
        'https://api-org.jinqidongli.com',
        'https://api-pre.jinqidongli.com',
        'https://api3-qa.jinqidongli.com',
        'https://api3.jinqidongli.com',
      ],
    ]);

    const pcts = computeAutoColumnPercentages(model, 'table-1', 6, 820);
    expect(pcts).toHaveLength(6);
    expect(pcts.reduce((sum, v) => sum + v, 0)).toBeCloseTo(100, 2);
    for (const col of [2, 3, 4, 5]) {
      expect(pcts[col]).toBeGreaterThanOrEqual(13);
    }
    expect(Math.max(pcts[2], pcts[3], pcts[4], pcts[5]) - Math.min(pcts[2], pcts[3], pcts[4], pcts[5]))
      .toBeLessThan(4);
  });

  it('distributes empty tables equally', () => {
    const model = createFakeTableModel([
      ['', '', '', ''],
      ['', '', '', ''],
    ]);
    expect(computeAutoColumnPercentages(model, 'table-1', 4, 800)).toEqual([25, 25, 25, 25]);
  });

  it('respects direct media hard minimum and handles colspan/hidden cells', () => {
    const model = createFakeTableModel([
      [{ text: '跨两列汇总标题', colspan: 2 }, { display: 'none' }, { text: '状态' }],
      [{ mediaWr: 30 }, { text: '正常描述内容文本' }, { text: '完成' }],
    ]);

    const pcts = computeAutoColumnPercentages(model, 'table-1', 3, 800);
    expect(pcts).toHaveLength(3);
    expect(pcts.reduce((sum, v) => sum + v, 0)).toBeCloseTo(100, 2);
    expect(pcts[0]).toBeGreaterThanOrEqual(28);
    expect(pcts[2]).toBeGreaterThanOrEqual(10);
  });
});
