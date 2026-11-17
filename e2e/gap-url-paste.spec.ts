import {expect, test} from '@playwright/test';

test('普通光标与 gap 前后粘贴 URL 均保留链接格式和撤销选区', async ({page}) => {
  await page.routeWebSocket('**', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', {name: '初始化', exact: true}).click();
  await page.waitForFunction(() => (window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized);
  await page.evaluate(async () => {
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
    const paragraph = source.schemas.createSnapshot('paragraph', ['']);
    const divider = source.schemas.createSnapshot('divider', []);
    const snapshot = source.schemas.createSnapshot('root', [source.rootId, [paragraph, divider]]);
    const viewport = document.createElement('div');
    viewport.style.cssText = 'position:fixed;inset:40px;overflow:auto;background:white;z-index:99999';
    const mount = document.createElement('div');
    viewport.append(mount);
    document.body.append(viewport);
    const doc = new source.constructor({...source.config, docId: snapshot.id,
      yDoc: new source.yDoc.constructor(), plugins: [], virtualization: {enabled: false}, scrollContainer: viewport});
    doc.initBySnapshot(snapshot, mount);
    await doc.navigateToBlock(paragraph.id);
    (window as any).gapUrlFixture = {doc, paragraphId: paragraph.id, dividerId: divider.id};
  });

  const paste = async (side: 'text' | 'before' | 'after', url: string) => {
    await page.evaluate(({side, url}) => {
      const fixture = (window as any).gapUrlFixture;
      const {doc, paragraphId, dividerId} = fixture;
      if (side === 'text') doc.selection.setCursorAt(doc.getBlockById(paragraphId), 0);
      else doc.selection.setGapCursor(dividerId, side);
      doc.crud.undoManager.clearHistory();
      fixture.before = JSON.stringify(doc.exportSnapshot());
      const data = new DataTransfer();
      data.setData('text/plain', url);
      const event = new ClipboardEvent('paste', {bubbles: true, cancelable: true});
      Object.defineProperty(event, 'clipboardData', {value: data});
      doc.root.hostElement.dispatchEvent(event);
    }, {side, url});
  };

  const read = (side: 'text' | 'before' | 'after') => page.evaluate(side => {
    const {doc, paragraphId, dividerId} = (window as any).gapUrlFixture;
    const ids = doc.model.getChildrenIds(doc.rootId);
    const id = side === 'text' ? paragraphId : ids[ids.indexOf(dividerId) + (side === 'before' ? -1 : 1)];
    return {id, deltas: doc.model.getTextDeltas(id), selection: doc.selection.value?.toJSON(),
      dividerExists: doc.model.exists(dividerId)};
  }, side);

  const normalUrl = 'http://example.com/path?q=1#section';
  await paste('text', normalUrl);
  await expect.poll(async () => (await read('text')).deltas).toEqual([
    {insert: normalUrl, attributes: {'a:link': normalUrl}},
  ]);

  for (const side of ['before', 'after'] as const) {
    const url = side === 'before' ? normalUrl : 'https://example.com/path';
    await paste(side, url);
    await expect.poll(async () => (await read(side)).deltas).toEqual([
      {insert: url, attributes: {'a:link': url}},
    ]);
    await expect.poll(async () => {
      const result = await read(side);
      return {anchor: result.selection?.anchor, head: result.selection?.head, dividerExists: result.dividerExists};
    }).toEqual({anchor: {blockId: expect.any(String), type: 'text', offset: url.length},
      head: {blockId: expect.any(String), type: 'text', offset: url.length}, dividerExists: true});
    const {id} = await read(side);
    const link = page.locator(`[data-block-id="${id}"] c-element[link]`);
    await expect(link).toHaveAttribute('link', url);
    await expect(link).toHaveText(url);

    await page.evaluate(() => (window as any).gapUrlFixture.doc.crud.undoManager.undo());
    await expect.poll(() => page.evaluate(() => {
      const {doc, before} = (window as any).gapUrlFixture;
      return JSON.stringify(doc.exportSnapshot()) === before;
    })).toBe(true);
    await expect.poll(() => page.evaluate(() =>
      (window as any).gapUrlFixture.doc.selection.value?.toJSON().anchor,
    )).toEqual({blockId: (await page.evaluate(() => (window as any).gapUrlFixture.dividerId)), type: 'gap', side});
    await page.evaluate(() => (window as any).gapUrlFixture.doc.crud.undoManager.redo());
    await expect.poll(async () => (await read(side)).deltas).toEqual([
      {insert: url, attributes: {'a:link': url}},
    ]);
  }
});
