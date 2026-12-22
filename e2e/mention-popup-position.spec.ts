import {expect, test, type Page} from '@playwright/test';

const editorSelector = 'block-craft-editor';

async function initialize(page: Page) {
  await page.goto('/');
  await page.getByRole('button', {name: '初始化', exact: true}).click();
  await page.waitForFunction((selector) => {
    const editor = document.querySelector(selector);
    const debug = (window as unknown as {
      ng?: {getComponent: (target: Element) => {doc?: {isInitialized?: boolean}}};
    }).ng;
    return !!editor && debug?.getComponent(editor)?.doc?.isInitialized === true;
  }, editorSelector);
}

test('mention popup after inline embed stays outside input line in a short editor', async ({page}) => {
  await initialize(page);

  const blockId = await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
    const scroller = doc.scrollContainer as HTMLElement;
    scroller.style.height = '360px';
    scroller.style.maxHeight = '360px';
    scroller.style.flex = 'none';

    const snapshot = doc.schemas.createSnapshot('bullet', [[
      {insert: '新版前端UI框架 '},
      {insert: {mention: '程旭'}, attributes: {mentionId: 'u-chengxu', mentionType: 'user'}},
    ]]);
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [snapshot]);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const block = doc.getBlockById(snapshot.id);
    block.hostElement.style.marginTop = '150px';
    block.hostElement.style.marginBottom = '400px';
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    doc.selection.setCursorAt(block, block.textLength);
    const caret = doc.selection.getSelectionRect();
    scroller.scrollTop += caret.top - scroller.getBoundingClientRect().top - 165;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return snapshot.id as string;
  });

  await page.keyboard.type('@');
  const dialog = page.locator('mention-dialog');
  await expect(dialog).toBeVisible();

  // Populate a tall list so neither side above nor below can fit the full 360px content.
  await page.evaluate(() => {
    const host = document.querySelector('mention-dialog')!;
    const cmp = (window as any).ng.getComponent(host);
    const list = Array.from({length: 25}, (_, i) => ({id: `u-${i}`, name: `成员${i + 1}`}));
    (cmp as any).list = () => list;
    cmp.cdr.detectChanges();
    const content = host.querySelector('.mention-dialog__content') as HTMLElement;
    if (content) {
      content.innerHTML = list.map(item => `<div class="mention-dialog__content__item" style="height:40px;line-height:40px">${item.name}</div>`).join('');
    }
  });

  await page.keyboard.type('lie');

  const geometry = () => page.evaluate((id) => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
    const block = doc.getBlockById(id);
    const atIndex = block.textContent().lastIndexOf('@');
    const rects = block.runtime.modelRangeToClientRects(atIndex, atIndex + 1);
    const target = rects.find((r: DOMRect) => r.width > 0 && r.height > 0) ?? rects[0];
    const bounds = doc.scrollContainer.getBoundingClientRect();
    const host = document.querySelector('mention-dialog') as HTMLElement;
    const list = host.querySelector('.mention-dialog__content') as HTMLElement;
    const rect = host.getBoundingClientRect();
    return {
      separate: rect.bottom <= target.top - 7 || rect.top >= target.bottom + 7,
      openedBelow: rect.top >= target.bottom + 7,
      contained: rect.top >= Math.max(0, bounds.top) + 7 &&
        rect.bottom <= Math.min(document.documentElement.clientHeight, bounds.bottom) - 7,
      listScrollable: list.scrollHeight > list.clientHeight,
    };
  }, blockId);

  await expect.poll(geometry).toEqual({
    separate: true,
    openedBelow: true,
    contained: true,
    listScrollable: true,
  });

  // Scroll the editor up so lower space shrinks and upper space becomes larger -> flips cleanly above without covering '@'.
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
    doc.scrollContainer.scrollTop += 90;
  });

  await expect.poll(async () => {
    const g = await geometry();
    return {separate: g.separate, contained: g.contained};
  }).toEqual({separate: true, contained: true});

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('colon emoji popup stays outside input line in a short editor', async ({page}) => {
  await initialize(page);

  await page.evaluate(async () => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
    const scroller = doc.scrollContainer as HTMLElement;
    scroller.style.height = '360px';
    scroller.style.maxHeight = '360px';
    scroller.style.flex = 'none';

    const snapshot = doc.schemas.createSnapshot('paragraph', [[{insert: '长段落内容 '.repeat(80)}]]);
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [snapshot]);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const block = doc.getBlockById(snapshot.id);
    block.hostElement.style.marginTop = '120px';
    block.hostElement.style.marginBottom = '400px';
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    doc.selection.setCursorAt(block, 60);
    const caret = doc.selection.getSelectionRect();
    scroller.scrollTop += caret.top - scroller.getBoundingClientRect().top - 165;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });

  await page.keyboard.type(':');
  const panel = page.locator('.cs-emoji-picker__panel');
  await expect(panel).toBeVisible();

  await expect.poll(() => page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
    const target = doc.selection.getSelectionRect();
    const bounds = doc.scrollContainer.getBoundingClientRect();
    const pane = document.querySelector('.cdk-overlay-pane:has(.cs-emoji-picker__panel)') as HTMLElement;
    const rect = pane.getBoundingClientRect();
    return {
      separate: rect.bottom <= target.top - 7 || rect.top >= target.bottom + 7,
      contained: rect.top >= Math.max(0, bounds.top) + 7 &&
        rect.bottom <= Math.min(document.documentElement.clientHeight, bounds.bottom) - 7,
    };
  })).toEqual({separate: true, contained: true});

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});
