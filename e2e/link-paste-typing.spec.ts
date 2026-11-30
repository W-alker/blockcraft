import {expect, test, type Page} from '@playwright/test';

const url = 'https://example.com/path?q=1#section';

test.beforeEach(async ({page}) => {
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
    viewport.setAttribute('data-link-typing-fixture', '');
    viewport.style.cssText = 'position:fixed;inset:40px;overflow:auto;background:white;z-index:99999';
    const mount = document.createElement('div');
    viewport.append(mount);
    document.body.append(viewport);
    const doc = new source.constructor({...source.config, docId: snapshot.id,
      yDoc: new source.yDoc.constructor(), plugins: [], virtualization: {enabled: false}, scrollContainer: viewport});
    doc.initBySnapshot(snapshot, mount);
    await doc.navigateToBlock(paragraph.id);
    doc.selection.setCursorAt(doc.getBlockById(paragraph.id), 0);
    doc.crud.undoManager.clearHistory();
    (window as any).linkTypingFixture = {doc, paragraphId: paragraph.id, dividerId: divider.id};
  });
});

async function paste(page: Page, text: string, html?: string) {
  await page.evaluate(({text, html}) => {
    const {doc} = (window as any).linkTypingFixture;
    const data = new DataTransfer();
    data.setData('text/plain', text);
    if (html) data.setData('text/html', html);
    const event = new ClipboardEvent('paste', {bubbles: true, cancelable: true});
    Object.defineProperty(event, 'clipboardData', {value: data});
    doc.root.hostElement.dispatchEvent(event);
  }, {text, html});
}

async function read(page: Page) {
  return page.evaluate(() => {
    const {doc, paragraphId} = (window as any).linkTypingFixture;
    return doc.model.getTextDeltas(paragraphId);
  });
}

test('mixed plain text is not converted into one link, including replacement and gap paste', async ({page}) => {
  const message = '复制链接，' + url + '，然后继续正文';
  await paste(page, message);
  await expect.poll(() => read(page)).toEqual([
    {insert: '复制链接，'}, {insert: url, attributes: {'a:link': url}}, {insert: '，然后继续正文'},
  ]);
  await page.evaluate(() => {
    const {doc, paragraphId} = (window as any).linkTypingFixture;
    doc.selection.setSelection({blockId: paragraphId, type: 'text', offset: 0},
      {blockId: paragraphId, type: 'text', offset: doc.model.getTextLength(paragraphId)});
  });
  const replacement = '前文 ' + url;
  await paste(page, replacement);
  await expect.poll(() => read(page)).toEqual([
    {insert: '前文 '}, {insert: url, attributes: {'a:link': url}},
  ]);
  await page.evaluate(() => {
    const {doc, dividerId} = (window as any).linkTypingFixture;
    doc.selection.setGapCursor(dividerId, 'after');
  });
  await paste(page, message);
  const block = page.locator('[data-link-typing-fixture] .paragraph-block').last();
  await expect(block).toContainText(message);
  await expect(block.locator('c-element[link]')).toHaveText(url);
  await expect(block.locator('c-element[link]')).toHaveAttribute('link', url);
  await expect(block.locator('c-element:not([link]) c-text')).toHaveText(['复制链接，', '，然后继续正文']);
});

test('multiline messages link each URL during cross-block replacement and undo in one step', async ({page}) => {
  await page.evaluate(() => {
    const fixture = (window as any).linkTypingFixture;
    const {doc, paragraphId} = fixture;
    const block = doc.getBlockById(paragraphId);
    block.replaceText(0, 0, '前缀旧头');
    const second = doc.schemas.createSnapshot('paragraph', ['旧尾']);
    doc.crud.insertBlocksAfter(block, [second]);
    doc.selection.setSelection({blockId: paragraphId, type: 'text', offset: 2},
      {blockId: second.id, type: 'text', offset: 2});
    doc.crud.undoManager.clearHistory();
    fixture.before = JSON.stringify(doc.exportSnapshot());
  });
  const secondUrl = 'https://example.org/wiki/Function_(math)';
  await paste(page, '说明 ' + url + '，正文\n再看（' + secondUrl + '）。');
  const readLines = () => page.evaluate(() => {
    const {doc} = (window as any).linkTypingFixture;
    return doc.model.getChildrenIds(doc.rootId)
      .map((id: string) => doc.model.getTextDeltas(id)).filter(Boolean);
  });
  const expected = [
    [{insert: '前缀说明 '}, {insert: url, attributes: {'a:link': url}}, {insert: '，正文'}],
    [{insert: '再看（'}, {insert: secondUrl, attributes: {'a:link': secondUrl}}, {insert: '）。'}],
  ];
  await expect.poll(readLines).toEqual(expected);
  const links = page.locator('[data-link-typing-fixture] c-element[link]');
  await expect(links).toHaveText([url, secondUrl]);
  await page.evaluate(() => (window as any).linkTypingFixture.doc.crud.undoManager.undo());
  await expect.poll(() => page.evaluate(() => {
    const {doc, before} = (window as any).linkTypingFixture;
    return JSON.stringify(doc.exportSnapshot()) === before;
  })).toBe(true);
  await page.evaluate(() => (window as any).linkTypingFixture.doc.crud.undoManager.redo());
  await expect.poll(readLines).toEqual(expected);
});

for (const prefix of ['', ' ']) {
  test(`typing ${prefix ? 'a space then text' : 'text directly'} after a pasted URL leaves the link`, async ({page}) => {
    await paste(page, url);
    await expect.poll(() => read(page)).toEqual([{insert: url, attributes: {'a:link': url}}]);
    await page.evaluate(() => (window as any).linkTypingFixture.doc.crud.undoManager.clearHistory());
    await page.keyboard.type(prefix + 'body');
    await expect.poll(() => read(page)).toEqual([
      {insert: url, attributes: {'a:link': url}}, {insert: prefix + 'body'},
    ]);
    const id = await page.evaluate(() => (window as any).linkTypingFixture.paragraphId);
    const block = page.locator(`[data-block-id="${id}"]`);
    await expect(block.locator('c-element[link]')).toHaveText(url);
    await expect(block.locator('c-element:not([link]) c-text')).toHaveText(prefix + 'body');
    const colors = await block.locator('c-text').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).color));
    expect(colors[0]).not.toBe(colors[1]);
    await page.evaluate(() => (window as any).linkTypingFixture.doc.crud.undoManager.undo());
    await expect.poll(() => read(page)).toEqual([{insert: url, attributes: {'a:link': url}}]);
    await page.evaluate(() => (window as any).linkTypingFixture.doc.crud.undoManager.redo());
    await expect.poll(() => read(page)).toEqual([
      {insert: url, attributes: {'a:link': url}}, {insert: prefix + 'body'},
    ]);
  });
}

test('HTML paste retains only its original link range and link interiors remain editable', async ({page}) => {
  await paste(page, '前文链接后文', `<p>前文<a href="${url}"><strong>链接</strong></a>后文</p>`);
  const link = {'a:link': url, 'a:bold': true};
  await expect.poll(() => read(page)).toEqual([
    {insert: '前文'}, {insert: '链接', attributes: link}, {insert: '后文'},
  ]);
  await page.evaluate(() => {
    const {doc, paragraphId} = (window as any).linkTypingFixture;
    doc.selection.setCursorAt(doc.getBlockById(paragraphId), 3);
  });
  await page.keyboard.type('X');
  await expect.poll(() => read(page)).toEqual([
    {insert: '前文'}, {insert: '链X接', attributes: link}, {insert: '后文'},
  ]);
  await page.evaluate(() => {
    const {doc, paragraphId} = (window as any).linkTypingFixture;
    doc.selection.setCursorAt(doc.getBlockById(paragraphId), 5);
    const target = doc.getBlockById(paragraphId).containerElement;
    target.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true, cancelable: true}));
    target.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true, cancelable: true, data: '正文'}));
  });
  await expect.poll(() => read(page)).toEqual([
    {insert: '前文'}, {insert: '链X接', attributes: link},
    {insert: '正文', attributes: {'a:bold': true}}, {insert: '后文'},
  ]);
  const id = await page.evaluate(() => (window as any).linkTypingFixture.paragraphId);
  const block = page.locator(`[data-block-id="${id}"]`);
  await expect(block.locator('c-element[link]')).toHaveText('链X接');
  await expect(block.locator('c-element:not([link]) c-text').filter({hasText: '正文'})).toHaveCSS('font-weight', '700');
});
