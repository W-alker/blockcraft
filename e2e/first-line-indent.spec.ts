import {expect, test, type Page} from '@playwright/test';

test.use({viewport: {width: 1800, height: 1000}});

async function setup(page: Page, cases: Array<{flavour?: string; props?: Record<string, unknown>}> = [{}]) {
  await page.routeWebSocket('**', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', {name: '初始化', exact: true}).click();
  await page.waitForFunction(() =>
    (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized);
  return page.locator('block-craft-editor').evaluate(async (editor, cases) => {
    const doc = (window as any).ng.getComponent(editor).doc;
    const snapshots = cases.map(item => doc.schemas.createSnapshot(item.flavour ?? 'paragraph', [
      '首行缩进验证文字用于观察自动换行后的起始位置，后续各行仍然沿用段落原有的左边界。'.repeat(2),
      {depth: 1, psb: 6, psa: 8, ...item.props},
    ]));
    doc.crud.insertBlockSnapshots(doc.rootId, 0, snapshots);
    await doc.navigateToBlock(snapshots[0].id);
    doc.crud.undoManager.clearHistory();
    return snapshots.map((snapshot: any) => snapshot.id) as string[];
  }, cases);
}

async function select(page: Page, first: string, last = first, end = 1) {
  await page.locator('block-craft-editor').evaluate((editor, range) => {
    const doc = (window as any).ng.getComponent(editor).doc;
    doc.selection.setSelection(
      {blockId: range.first, type: 'text', offset: 0},
      {blockId: range.last, type: 'text', offset: range.end},
    );
  }, {first, last, end});
}

async function state(page: Page, ids: string[]) {
  return page.locator('block-craft-editor').evaluate((editor, ids) => {
    const doc = (window as any).ng.getComponent(editor).doc;
    return ids.map(id => ({props: {...doc.model.getProps(id)}, text: doc.model.getTextDeltas(id)}));
  }, ids);
}

async function openSettings(page: Page) {
  await page.locator('bc-fixed-toolbar button[aria-haspopup="dialog"][aria-label="段落设置"]').click();
  const modal = page.getByRole('dialog', {name: '段落', exact: true});
  await expect(modal).toBeVisible();
  return modal;
}

test('Word 式首行缩进支持混合值、取消、批量应用和单次撤销', async ({page}, testInfo) => {
  const ids = await setup(page, [{props: {fli: 2}}, {props: {fli: 3}}]);
  await select(page, ids[0], ids[1]);
  const before = await state(page, ids);
  let modal = await openSettings(page);
  await expect(modal.locator('[data-setting-field="first-line-indent"]')).toContainText('多种缩进');
  await modal.getByRole('button', {name: '确定', exact: true}).click();
  expect(await state(page, ids)).toEqual(before);

  modal = await openSettings(page);
  await modal.locator('[data-setting-field="first-line-indent"] cs-select').click();
  await page.getByRole('option', {name: '首行缩进', exact: true}).click();
  const input = modal.locator('[data-setting-field="first-line-indent"] input');
  await expect(input).toHaveValue('2');
  await input.fill('2.5');
  await input.press('Tab');
  await expect(modal.locator('.bc-paragraph-text')).toHaveCSS('text-indent', '32.5px');
  if (testInfo.project.name === 'chromium') await modal.screenshot({path: testInfo.outputPath('first-line-indent.png')});
  await modal.getByRole('button', {name: '取消', exact: true}).click();
  expect(await state(page, ids)).toEqual(before);

  modal = await openSettings(page);
  await modal.locator('[data-setting-field="first-line-indent"] cs-select').click();
  await page.getByRole('option', {name: '首行缩进', exact: true}).click();
  await modal.locator('[data-setting-field="first-line-indent"] input').fill('2.5');
  await modal.getByRole('button', {name: '确定', exact: true}).click();
  await expect.poll(async () => (await state(page, ids)).map(item => item.props['fli'])).toEqual([2.5, 2.5]);
  const after = await state(page, ids);
  expect(after.map(item => item.text)).toEqual(before.map(item => item.text));
  expect(after.map(item => ({depth: item.props['depth'], psb: item.props['psb'], psa: item.props['psa']})))
    .toEqual([{depth: 1, psb: 6, psa: 8}, {depth: 1, psb: 6, psa: 8}]);
  await page.locator('block-craft-editor').evaluate(editor =>
    (window as any).ng.getComponent(editor).doc.crud.undoManager.undo());
  await expect.poll(() => state(page, ids)).toEqual(before);
  await page.locator('block-craft-editor').evaluate(editor =>
    (window as any).ng.getComponent(editor).doc.crud.undoManager.redo());
  await expect.poll(() => state(page, ids)).toEqual(after);

  await select(page, ids[0], ids[1]);
  modal = await openSettings(page);
  await modal.locator('[data-setting-field="first-line-indent"] cs-select').click();
  await page.getByRole('option', {name: '无', exact: true}).click();
  await expect(modal.locator('[data-setting-field="first-line-indent"] input')).toBeDisabled();
  await modal.getByRole('button', {name: '确定', exact: true}).click();
  await expect.poll(async () => (await state(page, ids)).map(item => item.props['fli'] ?? null)).toEqual([null, null]);
});

test('真实 DOM 仅缩进正文与引用首行，列表块与纯文本块排除（含旧数据、弹窗与混合选区）', async ({page}) => {
  const flavours = ['paragraph', 'bullet', 'ordered', 'todo', 'blockquote', 'code'] as const;
  const excluded = new Set(['bullet', 'ordered', 'todo', 'code']);
  const ids = await setup(page, flavours.map(flavour => ({flavour, props: {fli: 2}})));
  // 模拟旧文档中列表块和代码块遗留的 fli，确认渲染层同样排除且不拉裂标记与正文。
  await page.locator('block-craft-editor').evaluate((editor, targetIds) => {
    const doc = (window as any).ng.getComponent(editor).doc;
    doc.crud.transact(() => targetIds.forEach(id => doc.crud.updateBlockProps(id, {fli: 2})));
  }, ids);
  for (const [index, id] of ids.entries()) {
    const block = page.locator(`block-craft-editor [data-block-id="${id}"]`);
    const result = await block.evaluate(element => {
      const text = element.classList.contains('edit-container') ? element : element.querySelector<HTMLElement>('.edit-container')!;
      text.style.width = '240px';
      text.style.maxWidth = '240px';
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      const characters: DOMRect[] = [];
      while (walker.nextNode()) {
        for (let offset = 0; offset < (walker.currentNode.textContent?.length ?? 0); offset++) {
          const range = document.createRange();
          range.setStart(walker.currentNode, offset); range.setEnd(walker.currentNode, offset + 1);
          characters.push(range.getBoundingClientRect());
        }
      }
      const first = characters.find(rect => rect.width > 0)!;
      const secondLine = characters.find(rect => rect.top > first.top + first.height / 2);
      const prefix = element.querySelector<HTMLElement>('.bullet-block-prefix,.ordered-block-prefix,.todo-block-button');
      const style = getComputedStyle(text);
      const origin = text.getBoundingClientRect().x + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
      // InlineRuntime's leading zero-length anchor owns 1px of caret hit padding.
      const caretPadding = text.querySelector('[data-zero-space]')?.getBoundingClientRect().width ?? 0;
      return {indent: style.textIndent, font: parseFloat(style.fontSize),
        first: first.x - origin - caretPadding,
        second: secondLine ? secondLine.x - origin : null,
        prefixIndent: prefix ? parseFloat(getComputedStyle(prefix).textIndent) : 0};
    });
    if (excluded.has(flavours[index])) {
      expect(result.indent).toBe('0px');
      expect(result.first).toBeCloseTo(0, 0);
    } else {
      expect(parseFloat(result.indent)).toBeCloseTo(result.font * 2, 1);
      expect(result.first).toBeCloseTo(result.font * 2, 0);
      expect(result.second).not.toBeNull();
      expect(result.second!).toBeCloseTo(0, 0);
    }
    expect(result.prefixIndent).toBe(0);
  }

  // 纯列表选区打开段落设置不显示首行缩进；混合选区提交仅写入非列表块。
  const mixedIds = await setup(page, [
    {flavour: 'paragraph', props: {}},
    {flavour: 'ordered', props: {heading: 2}},
  ]);
  await select(page, mixedIds[1], mixedIds[1], 0);
  let modal = await openSettings(page);
  await expect(modal.locator('[data-setting-field="first-line-indent"]')).toHaveCount(0);
  await expect(modal.locator('[data-setting-field="paragraph-align"]')).toBeVisible();
  await modal.getByRole('button', {name: '取消', exact: true}).click();

  await select(page, mixedIds[0], mixedIds[1], 2);
  modal = await openSettings(page);
  await expect(modal.locator('[data-setting-field="first-line-indent"]')).toBeVisible();
  await modal.locator('[data-setting-field="first-line-indent"] cs-select').click();
  await page.getByRole('option', {name: '首行缩进', exact: true}).click();
  await modal.locator('[data-setting-field="first-line-indent"] input').fill('2.5');
  await modal.getByRole('button', {name: '确定', exact: true}).click();
  await expect.poll(async () => (await state(page, mixedIds)).map(item => item.props['fli'] ?? null))
    .toEqual([2.5, null]);
  await expect(page.locator(`block-craft-editor [data-block-id="${mixedIds[1]}"] .edit-container`))
    .toHaveCSS('text-indent', '0px');
});

test('Enter 继承首行缩进，软换行不重复缩进，格式刷复制首行格式', async ({page}) => {
  const ids = await setup(page, [{props: {fli: 2.5, depth: 0}}, {props: {depth: 0}}]);
  await select(page, ids[0]);
  const payloadIndent = await page.locator('bc-fixed-toolbar').evaluate(async toolbar => {
    const component = (window as any).ng.getComponent(toolbar);
    const payload = component.formatBrush.buildFormatBrushPayload(component.doc.selection.value);
    (window as any).__indentFormatPayload = payload;
    return payload.blockProps.fli;
  });
  expect(payloadIndent).toBe(2.5);
  await select(page, ids[1]);
  await page.locator('bc-fixed-toolbar').evaluate(async toolbar => {
    const component = (window as any).ng.getComponent(toolbar);
    await component.formatBrush.pasteCopiedFormat(component.doc.selection.value, (window as any).__indentFormatPayload);
  });
  expect((await state(page, ids))[1].props['fli']).toBe(2.5);
  await page.locator('block-craft-editor').evaluate((editor, id) => {
    const doc = (window as any).ng.getComponent(editor).doc;
    doc.selection.setSelection({blockId: id, type: 'text', offset: doc.model.getTextLength(id)});
  }, ids[0]);
  await page.keyboard.press('Enter');
  const next = await page.locator('block-craft-editor').evaluate(editor => {
    const doc = (window as any).ng.getComponent(editor).doc;
    const id = doc.selection.value.head.blockId;
    return {id, props: {...doc.model.getProps(id)}};
  });
  expect(next.id).not.toBe(ids[0]);
  expect(next.props.fli).toBe(2.5);
  await page.keyboard.type('abc');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('def');
  const text = page.locator(`block-craft-editor [data-block-id="${next.id}"] .edit-container`);
  await expect(text).toHaveCSS('text-indent', '40px');
  const lines = await text.evaluate(element => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const positions: number[] = [];
    const caretPadding = element.querySelector('[data-zero-space]')?.getBoundingClientRect().width ?? 0;
    while (walker.nextNode()) for (const match of (walker.currentNode.textContent ?? '').matchAll(/abc|def/g)) {
      const range = document.createRange();
      range.setStart(walker.currentNode, match.index); range.setEnd(walker.currentNode, match.index + 1);
      positions.push(range.getBoundingClientRect().x - element.getBoundingClientRect().x - (positions.length ? 0 : caretPadding));
    }
    return positions;
  });
  expect(lines[0]).toBeCloseTo(40, 0);
  expect(lines[1]).toBeCloseTo(0, 0);
});

test('段落设置移除方向入口，保留控件布局、对齐、行距、取消与撤销', async ({page}, testInfo) => {
  const ids = await setup(page, [
    {props: {lh: 1.25, textAlign: 'right'}}, {props: {lh: 2, textAlign: 'right'}},
  ]);
  await select(page, ids[0], ids[1]);
  const before = await state(page, ids);
  let modal = await openSettings(page);
  await expect(modal.locator('[data-setting-field="paragraph-direction"]')).toHaveCount(0);
  await expect(modal).not.toContainText('文字方向');
  await expect(modal.getByRole('radio')).toHaveCount(0);
  await modal.getByRole('button', {name: '确定', exact: true}).click();
  expect(await state(page, ids)).toEqual(before);
  modal = await openSettings(page);
  await page.setViewportSize({width: 900, height: 650});
  await expect(modal.locator('[data-setting-field="line-height-amount"]')).toBeInViewport();
  await expect(modal.locator('.bc-mini-paper')).toBeInViewport();
  const fit = await modal.evaluate(element => {
    const body = element.querySelector<HTMLElement>('.cs-modal-container__body')!;
    const form = element.querySelector<HTMLElement>('.bc-paragraph-form')!;
    return {width: element.getBoundingClientRect().width, bodyScroll: body.scrollHeight - body.clientHeight,
      formScroll: form.scrollHeight - form.clientHeight};
  });
  expect(fit.width).toBeCloseTo(560, 0);
  expect(fit.bodyScroll).toBeLessThanOrEqual(1);
  expect(fit.formScroll).toBeLessThanOrEqual(1);
  const heights = await modal.locator('#bc-paragraph-spacing-panel .cs-select-trigger, #bc-paragraph-spacing-panel cs-input-number')
    .evaluateAll(elements => elements.map(el => el.getBoundingClientRect().height));
  expect(heights).toHaveLength(7);
  for (const height of heights) expect(height).toBeCloseTo(32, 0);
  await modal.locator('[data-setting-field="line-height"] cs-select').click();
  await page.getByRole('option', {name: '2 倍行距', exact: true}).click();
  await expect(modal.locator('.bc-focus-paragraph')).toHaveCSS('line-height', '26px');
  await expect(modal.locator('.bc-focus-paragraph')).toHaveCSS('text-align', 'right');
  await modal.getByRole('tab', {name: '装饰线', exact: true}).click();
  await expect(modal.locator('#bc-paragraph-spacing-panel')).toBeHidden();
  await expect(modal.locator('#bc-paragraph-decoration-panel')).toBeVisible();
  await modal.getByRole('tab', {name: '缩进和间距', exact: true}).click();
  await expect(modal.locator('[data-setting-field="line-height"]')).toContainText('2 倍行距');
  await modal.getByRole('button', {name: '取消', exact: true}).click();
  expect(await state(page, ids)).toEqual(before);
  modal = await openSettings(page);
  await modal.locator('[data-setting-field="line-height"] cs-select').click();
  await page.getByRole('option', {name: '多倍行距', exact: true}).click();
  await modal.locator('[data-setting-field="line-height-amount"] input').fill('1.85');
  await modal.locator('[data-setting-field="line-height-amount"] input').press('Tab');
  await expect(page.getByRole('listbox')).toBeHidden();
  expect(await modal.locator('.bc-settings-field--located').count()).toBe(0);
  if (testInfo.project.name === 'chromium') await modal.screenshot({
    path: testInfo.outputPath('paragraph-settings.png'), animations: 'disabled',
  });
  await modal.getByRole('button', {name: '确定', exact: true}).click();
  await expect.poll(async () => (await state(page, ids)).map(item => item.props['lh'])).toEqual([1.85, 1.85]);
  const after = await state(page, ids);
  expect(after.map(item => item.props['textAlign'])).toEqual(['right', 'right']);
  expect(after.map(item => item.text)).toEqual(before.map(item => item.text));
  await page.locator('block-craft-editor').evaluate(editor => (window as any).ng.getComponent(editor).doc.crud.undoManager.undo());
  await expect.poll(() => state(page, ids)).toEqual(before);
  await page.locator('block-craft-editor').evaluate(editor => (window as any).ng.getComponent(editor).doc.crud.undoManager.redo());
  await expect.poll(() => state(page, ids)).toEqual(after);
});

test('旧段落方向不再投影或复制，窄窗口内容整体滚动且底部按钮可见', async ({page}) => {
  const ids = await setup(page, ['paragraph', 'bullet', 'ordered', 'todo', 'blockquote', 'code'].map(flavour => ({flavour, props: {dir: 'rtl'}})));
  expect((await state(page, ids)).every(item => item.props['dir'] === undefined)).toBe(true);
  // 模拟旧文档保留的方向数据，不依赖已经移除的快照工厂字段。
  await page.locator('block-craft-editor').evaluate((editor, ids) => {
    const doc = (window as any).ng.getComponent(editor).doc;
    doc.crud.transact(() => ids.forEach(id => doc.crud.updateBlockProps(id, {dir: 'rtl'})));
  }, ids);
  for (const id of ids) {
    const block = page.locator(`block-craft-editor [data-block-id="${id}"]`);
    const result = await block.evaluate(element => {
      const text = element.classList.contains('edit-container') ? element : element.querySelector<HTMLElement>('.edit-container')!;
      return {dir: text.getAttribute('dir'), bidi: text.style.unicodeBidi,
        direction: getComputedStyle(text).direction, hostDir: text === element ? null : element.getAttribute('dir')};
    });
    expect(result.dir).toBeNull();
    expect(result.bidi).toBe('');
    expect(result.direction).toBe('ltr');
    expect(result.hostDir).toBeNull();
  }
  await select(page, ids[0]);
  const brushProps = await page.locator('bc-fixed-toolbar').evaluate(toolbar => {
    const component = (window as any).ng.getComponent(toolbar);
    return component.formatBrush.buildFormatBrushPayload(component.doc.selection.value).blockProps;
  });
  expect(brushProps).not.toHaveProperty('dir');
  const modal = await openSettings(page);
  await page.setViewportSize({width: 360, height: 640});
  await expect(modal.getByRole('button', {name: '确定', exact: true})).toBeInViewport();
  const geometry = await modal.evaluate(element => {
    const body = element.querySelector<HTMLElement>('.cs-modal-container__body')!;
    const form = element.querySelector<HTMLElement>('.bc-paragraph-form')!;
    return {width: element.getBoundingClientRect().width, bodyScroll: body.scrollHeight - body.clientHeight, formScroll: form.scrollHeight - form.clientHeight, horizontalOverflow: body.scrollWidth - body.clientWidth};
  });
  expect(geometry.width).toBeLessThanOrEqual(360);
  expect(geometry.bodyScroll).toBeGreaterThan(0);
  expect(geometry.formScroll).toBeLessThanOrEqual(1);
  expect(geometry.horizontalOverflow).toBeLessThanOrEqual(1);
  await modal.locator('.bc-mini-paper').scrollIntoViewIfNeeded();
  await expect(modal.locator('.bc-mini-paper')).toBeInViewport();
  await expect(modal.getByRole('button', {name: '确定', exact: true})).toBeInViewport();
  await modal.getByRole('button', {name: '取消', exact: true}).click();
});
