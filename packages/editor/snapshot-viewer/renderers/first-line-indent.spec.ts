import {BlockNodeType, type IBlockSnapshot} from '../../framework';
import {createSnapshotRenderer} from '../create-snapshot-renderer';

describe('快照预览首行缩进', () => {
  for (const flavour of ['paragraph', 'bullet', 'ordered', 'todo', 'blockquote', 'code'] as const) {
    it(`${flavour} 的文字缩进与编辑态一致，标记不缩进`, () => {
      const host = document.createElement('div');
      const renderer = createSnapshotRenderer({resourcePolicy: 'off'});
      const snapshot: IBlockSnapshot = {
        id: 'indent', flavour, nodeType: BlockNodeType.editable,
        props: {depth: 1, fli: 2.5, dir: 'rtl'}, meta: {}, children: [{insert: '首行缩进预览'}],
      };
      renderer.render(host, snapshot);
      const text = host.querySelector<HTMLElement>('.edit-container')!;
      expect(text.getAttribute('dir')).toBe(flavour === 'code' ? null : 'rtl');
      expect(text.style.unicodeBidi).toBe(flavour === 'code' ? '' : 'isolate');
      expect(text.style.textIndent).toBe(flavour === 'code' ? '' : '2.5em');
      expect(host.querySelector<HTMLElement>('[data-block-id]')!.style.textIndent).toBe('');
      renderer.update({...snapshot, props: {depth: 1, fli: null}});
      expect(host.querySelector<HTMLElement>('.edit-container')!.style.textIndent).toBe('');
      expect(host.querySelector<HTMLElement>('.edit-container')!.hasAttribute('dir')).toBeFalse();
      expect(snapshot.children).toEqual([{insert: '首行缩进预览'}]);
      renderer.destroy();
    });
  }
});
