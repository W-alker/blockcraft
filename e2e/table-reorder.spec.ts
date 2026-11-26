import { expect, test } from '@playwright/test';
import { edgeMenu, edgeUI, hoverCell, setupTableEdge } from './helpers/table-edge';

for (const kind of ['row', 'col'] as const) {
  test(`合并${kind === 'row' ? '行' : '列'}拖排保留完整源段，取消不写入，提交可一次撤销`, async ({ page }) => {
    const table = await setupTableEdge(page);
    await page.evaluate(kind => {
      const { doc, table } = (window as any).__tableEdge;
      table.updateProps({ colWidths: [100, 110, 120, 130] });
      doc.selection.setTableCellSelection(table, table.getCellByCoordinate(0, 0),
        table.getCellByCoordinate(kind === 'row' ? 1 : 0, kind === 'col' ? 1 : 0));
    }, kind);
    await edgeMenu(page).getByRole('button', { name: '合并单元格', exact: true }).click();
    await expect(table.locator('tbody > tr').first().locator('td').first())
      .toHaveAttribute(kind === 'row' ? 'rowspan' : 'colspan', '2');
    await page.evaluate(() => {
      const { doc } = (window as any).__tableEdge;
      doc.selection.blur();
      doc.crud.undoManager.clearHistory();
    });
    const read = () => page.evaluate(() => {
      const { doc, table } = (window as any).__tableEdge;
      return {
        snapshot: JSON.stringify(doc.exportSnapshot()),
        rowIds: [...table.childrenIds],
        cellIds: table.getChildrenBlocks().map((row: any) => [...row.childrenIds]),
        widths: [...table.props.colWidths],
      };
    });
    const before = await read();
    const preview = table.locator(kind === 'row' ? '.table-row-drop-preview' : '.table-col-drop-preview');

    async function drag(commit: boolean) {
      // Start from an ordinary cell on the merged source's row/column so the
      // handle requests one item; merge closure must expand it to two.
      await hoverCell(page, kind === 'row' ? 0 : 2, kind === 'col' ? 0 : 2);
      const grip = (await edgeUI(page).getByRole('button', {
        name: kind === 'row' ? '行操作，拖动可移动行' : '列操作，拖动可移动列',
      }).boundingBox())!;
      const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
      const bounds = (await table.locator(kind === 'row' ? 'tbody > tr' : 'table').last().boundingBox())!;
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(kind === 'col' ? bounds.x + bounds.width - 3 : from.x,
        kind === 'row' ? bounds.y + bounds.height - 2 : from.y, { steps: 18 });
      await expect(preview).toBeVisible();
      if (!commit) await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect(preview).toHaveCount(0);
    }

    await drag(false);
    expect((await read()).snapshot).toBe(before.snapshot);
    await drag(true);
    const moved = await read();
    if (kind === 'row') {
      expect(moved.rowIds).toEqual([...before.rowIds.slice(2), ...before.rowIds.slice(0, 2)]);
      expect(moved.widths).toEqual(before.widths);
    } else {
      expect(moved.cellIds).toEqual(before.cellIds.map((ids: string[]) => [...ids.slice(2), ...ids.slice(0, 2)]));
      expect(moved.widths).toEqual([120, 130, 100, 110]);
    }
    await page.evaluate(() => (window as any).__tableEdge.doc.crud.undoManager.undo());
    await expect.poll(async () => (await read()).snapshot).toBe(before.snapshot);
    await expect(table.locator('tbody > tr').first().locator('td').first())
      .toHaveAttribute(kind === 'row' ? 'rowspan' : 'colspan', '2');
  });
}
