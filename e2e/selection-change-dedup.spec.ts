import {expect, test} from '@playwright/test';

test('复制快捷键复用模型，等价 DOM 变化静默，未同步选区仍正确复制', async ({page}) => {
  await page.routeWebSocket('**', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', {name: '初始化', exact: true}).click();
  await page.waitForFunction(() => (window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized);
  await page.locator('block-craft-editor').evaluate(async editor => {
    const doc = (window as any).ng.getComponent(editor).doc;
    const paragraph = doc.schemas.createSnapshot('paragraph', ['copy selection']);
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph]);
    await doc.navigateToBlock(paragraph.id);
    doc.selection.setSelection(
      {blockId: paragraph.id, type: 'text', offset: 0},
      {blockId: paragraph.id, type: 'text', offset: 4},
    );
    const state = {doc, id: paragraph.id, recalculations: 0, changes: 0, copies: [] as any[]};
    const recalculate = doc.selection.recalculate.bind(doc.selection);
    doc.selection.recalculate = (...args: any[]) => {
      state.recalculations++;
      return recalculate(...args);
    };
    const copy = doc.clipboard.copyFromSelection.bind(doc.clipboard);
    doc.clipboard.copyFromSelection = (selection: any, ...args: any[]) => {
      state.copies.push(selection.toJSON());
      return copy(selection, ...args);
    };
    doc.selection.changeObserve().subscribe(() => state.changes++);
    (window as any).selectionDedupFixture = state;
  });
  // Allow projection suppression and queued browser selectionchange to settle.
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const state = (window as any).selectionDedupFixture;
    state.recalculations = 0;
    state.changes = 0;
  });

  await page.keyboard.press('ControlOrMeta+c');
  const copied = await page.evaluate(() => {
    const {recalculations, changes, copies, doc} = (window as any).selectionDedupFixture;
    return {recalculations, changes, copies, nativeText: window.getSelection()!.toString(),
      model: doc.selection.value.toJSON()};
  });
  expect(copied.recalculations).toBe(0);
  expect(copied.changes).toBe(0);
  expect(copied.copies).toEqual([copied.model]);
  expect(copied.nativeText.replace(/[\u200b\u200c]/g, '')).toBe('copy');

  const equivalent = await page.evaluate(() => {
    const state = (window as any).selectionDedupFixture;
    const {doc} = state;
    const native = window.getSelection()!;
    const text = doc.getBlockById(state.id).containerElement.querySelector('c-text')!.firstChild!;
    native.setBaseAndExtent(text, 0, native.focusNode!, native.focusOffset);
    // Explicit readback bypasses the programmatic event suppression window.
    doc.selection.recalculate();
    return {changes: state.changes, offset: doc.selection.value.anchor.offset,
      text: native.toString().replace(/[\u200b\u200c]/g, '')};
  });
  expect(equivalent).toEqual({changes: 0, offset: 0, text: 'copy'});

  const stale = await page.evaluate(() => {
    const state = (window as any).selectionDedupFixture;
    const {doc} = state;
    const block = doc.getBlockById(state.id);
    const start = block.runtime.mapper.modelPointToDomPoint(block.containerElement, 5);
    const end = block.runtime.mapper.modelPointToDomPoint(block.containerElement, 14);
    // Dispatch in the same task, before the browser's selectionchange notification.
    window.getSelection()!.setBaseAndExtent(start.node, start.offset, end.node, end.offset);
    const data = new DataTransfer();
    const event = new ClipboardEvent('copy', {bubbles: true, cancelable: true});
    Object.defineProperty(event, 'clipboardData', {value: data});
    const before = state.recalculations;
    doc.root.hostElement.dispatchEvent(event);
    return {recalculations: state.recalculations - before, changes: state.changes,
      copied: state.copies.at(-1), nativeText: window.getSelection()!.toString()};
  });
  expect(stale.recalculations).toBe(1);
  expect(stale.changes).toBe(1);
  expect(stale.copied.anchor.offset).toBe(5);
  expect(stale.copied.head.offset).toBe(14);
  expect(stale.nativeText).toBe('selection');
});
