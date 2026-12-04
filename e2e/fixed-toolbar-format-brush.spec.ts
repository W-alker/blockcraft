import {expect, test, type Page} from '@playwright/test';

test.use({viewport: {width: 1800, height: 1000}});
const editor = (page: Page) => page.locator('block-craft-editor');
const brush = (page: Page) => page.locator('bc-fixed-toolbar').getByRole('button', {name: /^格式刷/});
const text = (page: Page, id: string) => editor(page).locator(`[data-block-id="${id}"] c-text`);

async function start(page: Page, attributes: Record<string, string | boolean> = {'a:bold': true, 's:color': '#ff0000'}) {
  await page.routeWebSocket('**', socket => socket.close());
  await page.goto('/');
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc);
  return editor(page).evaluate(async (host, attributes) => {
    const component = (window as any).ng.getComponent(host);
    const doc = component.doc;
    const blocks = [
      doc.schemas.createSnapshot('paragraph', [[{insert: 'source', attributes}]]),
      ...Array.from({length: 3}, () => doc.schemas.createSnapshot('paragraph', [''])),
      ...['target', 'second', 'third!'].map(value => doc.schemas.createSnapshot('paragraph', [value])),
    ];
    // Keep the same Doc instance as the external toolbar and use a small fixture.
    const snapshot = doc.schemas.createSnapshot('root', [component.rootId, blocks]);
    doc.initBySnapshot(snapshot, component.container.nativeElement);
    await doc.navigateToBlock(blocks[0].id);
    doc.crud.undoManager.clearHistory();
    return {source: blocks[0].id as string, targets: blocks.slice(4).map((block: any) => block.id as string)};
  }, attributes);
}

async function range(page: Page, id: string) {
  await text(page, id).click();
  await editor(page).evaluate((host, id) => {
    const doc = (window as any).ng.getComponent(host).doc;
    doc.selection.setSelection({blockId: id, type: 'text', offset: 0}, {blockId: id, type: 'text', offset: 6});
  }, id);
}

async function paint(page: Page, id: string) {
  const box = (await text(page, id).boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 40, box.y + box.height / 2, {steps: 10});
  await page.mouse.up();
}

async function expectPainted(page: Page, id: string) {
  await expect(text(page, id)).toHaveCSS('font-weight', '700');
  await expect(text(page, id)).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect.poll(() => editor(page).evaluate((host, id) => {
    const doc = (window as any).ng.getComponent(host).doc;
    return doc.model.getTextDeltas(id)[0].attributes;
  }, id)).toMatchObject({'a:bold': true, 's:color': '#ff0000'});
}

test('single click paints once; double click keeps the same source until Escape', async ({page}) => {
  const {source, targets} = await start(page);
  await range(page, source);
  await brush(page).click();
  await paint(page, targets[0]);
  await expectPainted(page, targets[0]);
  await expect(brush(page)).toHaveAttribute('aria-pressed', 'false');
  await paint(page, targets[1]);
  await expect(text(page, targets[1])).not.toHaveCSS('color', 'rgb(255, 0, 0)');

  await range(page, source);
  await brush(page).dblclick();
  await expect(brush(page)).toHaveAttribute('aria-label', /连续/);
  for (const id of targets.slice(1)) {
    await paint(page, id);
    await expectPainted(page, id);
    await expect(brush(page)).toHaveAttribute('aria-pressed', 'true');
  }
  await page.keyboard.press('Escape');
  await expect(brush(page)).toHaveAttribute('aria-pressed', 'false');
  // Escape ends painting before the editor clears or moves the text selection.
  await expect.poll(() => editor(page).evaluate(host => (window as any).ng.getComponent(host).doc.selection.value?.start.blockId)).toBe(targets[2]);
  await page.locator('bc-fixed-toolbar').getByRole('button', {name: '撤销', exact: true}).click();
  await expect(text(page, targets[2])).not.toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(text(page, targets[1])).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect.poll(() => editor(page).evaluate(host => (window as any).ng.getComponent(host).doc.selection.value?.start.blockId)).toBe(targets[2]);
});

test('another click cancels locked painting; readonly also ends the session', async ({page}) => {
  const {source, targets} = await start(page);
  await range(page, source);
  await brush(page).dblclick();
  await brush(page).click();
  await expect(brush(page)).toHaveAttribute('aria-pressed', 'false');
  await paint(page, targets[0]);
  await expect(text(page, targets[0])).not.toHaveCSS('color', 'rgb(255, 0, 0)');
  await range(page, source);
  await brush(page).dblclick();
  await editor(page).evaluate(host => (window as any).ng.getComponent(host).doc.toggleReadonly(true));
  await expect(brush(page)).toBeDisabled();
  await expect(brush(page)).toHaveAttribute('aria-pressed', 'false');
});

test('continuous painting preserves numeric font weight and independent undo/redo', async ({page}) => {
  const {source, targets} = await start(page, {'s:fontWeight': '600', 's:color': '#ff0000'});
  await range(page, source);
  await brush(page).dblclick();
  for (const id of targets.slice(0, 2)) {
    await paint(page, id);
    await expect(text(page, id)).toHaveCSS('font-weight', '600');
    await expect(text(page, id)).toHaveCSS('color', 'rgb(255, 0, 0)');
  }
  await page.keyboard.press('Escape');
  await page.locator('bc-fixed-toolbar').getByRole('button', {name: '撤销', exact: true}).click();
  await expect(text(page, targets[1])).not.toHaveCSS('font-weight', '600');
  await expect(text(page, targets[0])).toHaveCSS('font-weight', '600');
  await page.locator('bc-fixed-toolbar').getByRole('button', {name: '重做', exact: true}).click();
  await expect(text(page, targets[1])).toHaveCSS('font-weight', '600');
});

for (const platform of ['MacIntel', 'Win32']) {
  test(`${platform}: Word shortcuts copy without auto-paint and repeatedly apply formatting`, async ({page}) => {
    await page.addInitScript(platform => Object.defineProperty(navigator, 'platform', {get: () => platform}), platform);
    const {source, targets} = await start(page);
    const modifier = platform === 'MacIntel' ? 'Meta' : 'Control';
    await range(page, source);
    await page.keyboard.press(`${modifier}+Alt+c`);
    await expect(brush(page)).toHaveAttribute('aria-pressed', 'false');
    await paint(page, targets[0]);
    await expect(text(page, targets[0])).not.toHaveCSS('color', 'rgb(255, 0, 0)');
    for (const id of targets.slice(0, 2)) {
      await range(page, id);
      await page.keyboard.press(`${modifier}+Alt+v`);
      await expectPainted(page, id);
    }
    // Re-copy updates the format clipboard instead of retaining the original source.
    await range(page, targets[2]);
    await page.keyboard.press(`${modifier}+Alt+c`);
    await range(page, targets[0]);
    await page.keyboard.press(`${modifier}+Alt+v`);
    await expect(text(page, targets[0])).not.toHaveCSS('color', 'rgb(255, 0, 0)');

    await range(page, source);
    await page.keyboard.press(`${modifier}+Shift+c`);
    await expect(brush(page)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(brush(page)).toHaveAttribute('aria-pressed', 'false');
  });
}
