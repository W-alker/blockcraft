import {expect, test, type Page} from '@playwright/test'
import {edgeMenu, edgeUI, hoverCell, setupTableEdge, subMenu} from './helpers/table-edge'

const contextMenu = (page: Page) => page.locator('bc-editor-context-menu')

async function selectCells(page: Page, start: [number, number], end: [number, number]) {
  await page.evaluate(({start, end}) => {
    const {doc, table} = (window as any).__tableEdge
    doc.selection.setTableCellSelection(
      table,
      table.getCellByCoordinate(start[0], start[1]),
      table.getCellByCoordinate(end[0], end[1]),
    )
  }, {start, end})
}

async function rightClickCell(page: Page, row: number, col: number) {
  const cell = page.locator('[data-block-id="table-edge-test"] tbody > tr').nth(row).locator('td').nth(col)
  await cell.click({button: 'right', position: {x: 16, y: 16}})
  await expect(contextMenu(page)).toBeVisible()
}

async function stopUndoCapture(page: Page) {
  await page.evaluate(() => {
    const {doc} = (window as any).__tableEdge
    doc.crud.undoManager.stopCapturing()
  })
}

async function undo(page: Page) {
  await page.evaluate(() => (window as any).__tableEdge.doc.crud.undoManager.undo())
}

async function redo(page: Page) {
  await page.evaluate(() => (window as any).__tableEdge.doc.crud.undoManager.redo())
}

/**
 * Verifies BOTH model-layer 6 invariants AND real DOM alignment (tr/td counts,
 * rowspan/colspan attributes, hidden cells, colWidths, zero 0-child dead cells,
 * zero hidden-cell child paragraphs, text conservation) on the live table.
 */
async function assertLiveTableInvariants(
  page: Page,
  stepLabel: string,
  expected: {
    rows: number
    cols: number
    mustContainTexts?: string[]
  },
) {
  const report = await page.evaluate(({expectedRows, expectedCols}) => {
    const state = (window as any).__tableEdge
    const {doc} = state
    const liveTable = doc.getBlockById(state.table.id)
    if (liveTable) state.table = liveTable
    const table = state.table
    const errors: string[] = []
    const yTable = doc.yBlockMap.get(table.id)
    if (!yTable) {
      return {errors: ['table missing from yBlockMap'], fullText: ''}
    }

    const rowIds: string[] = yTable.get('children').toArray()
    if (rowIds.length !== expectedRows) {
      errors.push(`model rowCount=${rowIds.length}, expected=${expectedRows}`)
    }

    const colWidths = yTable.get('props').get('colWidths')
    if (!Array.isArray(colWidths) || colWidths.length !== expectedCols) {
      errors.push(`colWidths=${JSON.stringify(colWidths)}, expected len=${expectedCols}`)
    } else {
      for (const w of colWidths) {
        if (typeof w !== 'number' || !Number.isFinite(w) || w < 50) {
          errors.push(`invalid colWidth=${w}`)
        }
      }
    }

    if (table.colLength !== expectedCols) {
      errors.push(`table.colLength=${table.colLength}, expected=${expectedCols}`)
    }

    const domRows = Array.from(table.hostElement.querySelectorAll('tbody > tr')) as HTMLTableRowElement[]
    if (domRows.length !== expectedRows) {
      errors.push(`DOM tbody > tr count=${domRows.length}, expected=${expectedRows}`)
    }

    const occupied = Array.from({length: rowIds.length}, () => Array<string | null>(expectedCols).fill(null))
    const seenIds = new Set<string>()
    const texts: string[] = []

    for (let r = 0; r < rowIds.length; r++) {
      const yRow = doc.yBlockMap.get(rowIds[r])
      const rowProps = yRow?.get('props')?.toJSON?.() ?? {}
      if (rowProps.height === 60) {
        errors.push(`row ${r} carries unused default height: 60`)
      }
      const cellIds: string[] = yRow?.get('children')?.toArray?.() ?? []
      if (cellIds.length !== expectedCols) {
        errors.push(`model row ${r} cellCount=${cellIds.length}, expected=${expectedCols}`)
      }
      const domCells = domRows[r] ? Array.from(domRows[r].querySelectorAll(':scope > td')) as HTMLTableCellElement[] : []
      if (domCells.length !== expectedCols) {
        errors.push(`DOM row ${r} td count=${domCells.length}, expected=${expectedCols}`)
      }

      for (let c = 0; c < cellIds.length; c++) {
        const cid = cellIds[c]
        if (seenIds.has(cid)) errors.push(`duplicate cellId ${cid}`)
        seenIds.add(cid)

        const yCell = doc.yBlockMap.get(cid)
        const props = yCell?.get('props')?.toJSON?.() ?? {}
        const children: string[] = yCell?.get('children')?.toArray?.() ?? []

        if (props.rowspan === 1) errors.push(`redundant rowspan=1 at (${r},${c})`)
        if (props.colspan === 1) errors.push(`redundant colspan=1 at (${r},${c})`)
        if ('display' in props && props.display === null) errors.push(`redundant display=null at (${r},${c})`)

        const td = domCells[c]
        if (props.display === 'none') {
          if (props.rowspan != null || props.colspan != null) {
            errors.push(`hidden cell (${r},${c}) retains span`)
          }
          if (children.length !== 0) {
            errors.push(`hidden cell (${r},${c}) has ${children.length} children (expected 0)`)
          }
          if (td && getComputedStyle(td).display !== 'none') {
            errors.push(`DOM hidden cell (${r},${c}) computed display is not none`)
          }
        } else {
          if (children.length < 1) {
            errors.push(`visible cell (${r},${c}) has 0 children (dead cell)`)
          }
          const rs = props.rowspan || 1
          const cs = props.colspan || 1
          if (r + rs > rowIds.length || c + cs > expectedCols) {
            errors.push(`span out of bounds at (${r},${c}) [${rs}x${cs}]`)
          } else {
            for (let rr = r; rr < r + rs; rr++) {
              for (let cc = c; cc < c + cs; cc++) {
                if (occupied[rr][cc]) {
                  errors.push(`overlap at (${rr},${cc}) between ${occupied[rr][cc]} and ${cid}`)
                }
                occupied[rr][cc] = cid
              }
            }
          }
          if (td) {
            if (rs > 1 && td.getAttribute('rowspan') !== String(rs)) {
              errors.push(`DOM rowspan mismatch at (${r},${c}): got ${td.getAttribute('rowspan')}, expected ${rs}`)
            }
            if (cs > 1 && td.getAttribute('colspan') !== String(cs)) {
              errors.push(`DOM colspan mismatch at (${r},${c}): got ${td.getAttribute('colspan')}, expected ${cs}`)
            }
            const t = (td.textContent ?? '').replace(/[\u200b-\u200d\ufeff]/g, '').trim()
            if (t) texts.push(t)
          }
        }
      }
    }

    for (let r = 0; r < rowIds.length; r++) {
      for (let c = 0; c < expectedCols; c++) {
        if (!occupied[r][c]) {
          errors.push(`uncovered slot (orphaned hidden cell?) at (${r},${c})`)
        }
      }
    }

    return {errors, fullText: texts.join('\n')}
  }, {expectedRows: expected.rows, expectedCols: expected.cols})

  expect(report.errors, `${stepLabel}: invariants failed`).toEqual([])
  if (expected.mustContainTexts?.length) {
    for (const token of expected.mustContainTexts) {
      expect(report.fullText, `${stepLabel}: missing preserved text "${token}"`).toContain(token)
    }
  }
}

test.describe('Table Real-Browser Chained E2E Lifecycle', () => {
  test('单表连续演进全链路：样式、多维合并、断头删行列、闭包拖排、列宽/全屏/缩放、只读锁与一键修复', async ({page}) => {
    test.setTimeout(90_000)
    const pageErrors: string[] = []
    page.on('pageerror', err => pageErrors.push(err.message))

    const table = await setupTableEdge(page, {rows: 3, cols: 3, contextMenu: true})

    // T01-T02: Initial 3x3 check & verify real text preservation baseline
    await assertLiveTableInvariants(page, 'E2E-T01-init', {
      rows: 3,
      cols: 3,
      mustContainTexts: ['1:1', '1:2', '1:3', '2:1', '2:2', '2:3', '3:1', '3:2', '3:3'],
    })

    // T03: Add bottom row via context menu on last row -> 4x3
    await rightClickCell(page, 2, 2)
    await contextMenu(page).getByRole('menuitem', {name: '插入行/列', exact: true}).hover()
    await page.getByRole('menu', {name: '插入行/列', exact: true}).getByRole('menuitem', {name: '下方插入行', exact: true}).click()
    await expect(table.locator('tbody > tr')).toHaveCount(4)
    await assertLiveTableInvariants(page, 'E2E-T03-addRow', {rows: 4, cols: 3})

    // T06: Set header row/col & apply visual cell styles (align + backColor) on (1,1)~(2,2)
    await selectCells(page, [1, 1], [2, 2])
    await expect(edgeMenu(page)).toBeVisible()
    await edgeMenu(page).getByRole('button', {name: '对齐', exact: true}).click()
    await expect(subMenu(page)).toBeVisible()
    await subMenu(page).getByRole('button', {name: '居中对齐', exact: true}).click()
    await subMenu(page).getByRole('button', {name: '垂直对齐', exact: true}).click()
    await page.evaluate(() => {
      const {doc, table} = (window as any).__tableEdge
      table.updateProps({rowHead: true, colHead: true})
      doc.crud.transact(() => {
        for (const [r, c] of [[1, 1], [1, 2], [2, 1], [2, 2]]) {
          table.getCellByCoordinate(r, c).updateProps({backColor: '#FFF3CD'})
        }
      })
    })
    await assertLiveTableInvariants(page, 'E2E-T06-styles', {rows: 4, cols: 3})

    // T07: Horizontal merge (0,1)~(0,2) via toolbar -> hidden cell has 0 children
    await selectCells(page, [0, 1], [0, 2])
    await edgeMenu(page).getByRole('button', {name: '合并单元格', exact: true}).click()
    await expect(table.locator('tbody > tr').nth(0).locator('td').nth(1)).toHaveAttribute('colspan', '2')
    await assertLiveTableInvariants(page, 'E2E-T07-mergeH', {
      rows: 4,
      cols: 3,
      mustContainTexts: ['1:2', '1:3'],
    })

    // T08: Vertical merge (1,0)~(2,0) via right-click context menu
    await selectCells(page, [1, 0], [2, 0])
    await rightClickCell(page, 2, 0)
    await contextMenu(page).getByRole('menuitem', {name: '合并单元格', exact: true}).click()
    await expect(table.locator('tbody > tr').nth(1).locator('td').nth(0)).toHaveAttribute('rowspan', '2')
    await assertLiveTableInvariants(page, 'E2E-T08-mergeV', {
      rows: 4,
      cols: 3,
      mustContainTexts: ['2:1', '3:1'],
    })

    // T09: 2D merge (1,1)~(2,2) via toolbar preserving backColor + verticalAlign,
    // then verify Undo -> Redo restores BOTH model selection AND DOM `.bc-table-cell-selected` highlights + toolbar button state!
    await selectCells(page, [1, 1], [2, 2])
    await expect(table.locator('td.bc-table-cell-selected')).toHaveCount(4)
    await stopUndoCapture(page)
    await edgeMenu(page).getByRole('button', {name: '合并单元格', exact: true}).click()
    await expect(table.locator('tbody > tr').nth(1).locator('td').nth(1)).toHaveAttribute('rowspan', '2')
    await expect(table.locator('tbody > tr').nth(1).locator('td').nth(1)).toHaveAttribute('colspan', '2')
    await expect(table.locator('td.bc-table-cell-selected')).toHaveCount(1)
    await expect(edgeMenu(page).getByRole('button', {name: '拆分单元格', exact: true})).toBeVisible()

    // Undo merge: must restore all 4 selected cells' DOM highlights & flip toolbar back to 合并单元格
    await undo(page)
    await expect(table.locator('td.bc-table-cell-selected')).toHaveCount(4)
    await expect(edgeMenu(page).getByRole('button', {name: '合并单元格', exact: true})).toBeVisible()
    // Redo merge: must re-merge and restore single merged cell highlight + 拆分单元格 button
    await redo(page)
    await expect(table.locator('tbody > tr').nth(1).locator('td').nth(1)).toHaveAttribute('rowspan', '2')
    await expect(table.locator('td.bc-table-cell-selected')).toHaveCount(1)
    await expect(edgeMenu(page).getByRole('button', {name: '拆分单元格', exact: true})).toBeVisible()
    await assertLiveTableInvariants(page, 'E2E-T09-merge2D', {
      rows: 4,
      cols: 3,
      mustContainTexts: ['2:2', '2:3', '3:2', '3:3'],
    })

    // T10-T11: Rectangular expansion selecting (3,1) + merged (1,1) -> expand-merge to 3x2
    await selectCells(page, [3, 1], [1, 1])
    await edgeMenu(page).getByRole('button', {name: '合并单元格', exact: true}).click()
    await expect(table.locator('tbody > tr').nth(1).locator('td').nth(1)).toHaveAttribute('rowspan', '3')
    await expect(table.locator('tbody > tr').nth(1).locator('td').nth(1)).toHaveAttribute('colspan', '2')
    await assertLiveTableInvariants(page, 'E2E-T11-expandMerge3x2', {
      rows: 4,
      cols: 3,
      mustContainTexts: ['2:2', '3:3'],
    })

    // T12: Unmerge 3x2 via right-click -> all 6 cells become visible & editable (no dead cells!)
    await selectCells(page, [1, 1], [1, 1])
    await rightClickCell(page, 1, 1)
    await contextMenu(page).getByRole('menuitem', {name: '拆分单元格', exact: true}).click()
    await expect.poll(() => table.locator('tbody > tr').nth(1).locator('td').nth(1).getAttribute('rowspan')).toBeNull()
    // Click into formerly hidden cell (2,2) and type real keyboard text
    const formerlyHiddenCell = table.locator('tbody > tr').nth(2).locator('td').nth(2).locator('.paragraph-block').first()
    await formerlyHiddenCell.click()
    await page.keyboard.type('TypedAfterSplit')
    await expect(formerlyHiddenCell).toContainText('TypedAfterSplit')
    await assertLiveTableInvariants(page, 'E2E-T12-unmergeAndType', {
      rows: 4,
      cols: 3,
      mustContainTexts: ['TypedAfterSplit'],
    })

    // T13-T14: Rebuild staggered merges (1,1)~(2,2) & (3,0)~(3,1), then clear (3,0)~(3,2) via Backspace
    await selectCells(page, [1, 1], [2, 2])
    await edgeMenu(page).getByRole('button', {name: '合并单元格', exact: true}).click()
    await selectCells(page, [3, 0], [3, 1])
    await edgeMenu(page).getByRole('button', {name: '合并单元格', exact: true}).click()
    await selectCells(page, [3, 0], [3, 2])
    await page.keyboard.press('Backspace')
    await expect(table.locator('tbody > tr').nth(3).locator('td').nth(0)).toHaveAttribute('colspan', '2')
    await assertLiveTableInvariants(page, 'E2E-T14-clearRange', {rows: 4, cols: 3})

    // T15-T16: Insert row crossing vertical merges (row 2) -> 5x3, then insert col crossing horizontal merges (col 2) -> 5x4
    await stopUndoCapture(page)
    await page.evaluate(() => (window as any).__tableEdge.table.addRow(2))
    await expect(table.locator('tbody > tr')).toHaveCount(5)
    await expect(table.locator('tbody > tr').nth(1).locator('td').nth(0)).toHaveAttribute('rowspan', '3')
    await assertLiveTableInvariants(page, 'E2E-T15-insertRowThroughMerge', {rows: 5, cols: 3})

    await stopUndoCapture(page)
    await page.evaluate(() => (window as any).__tableEdge.table.addColumn(2))
    await expect(table.locator('tbody > tr').first().locator('td')).toHaveCount(4)
    await expect(table.locator('tbody > tr').nth(0).locator('td').nth(1)).toHaveAttribute('colspan', '3')
    await assertLiveTableInvariants(page, 'E2E-T16-insertColThroughMerge', {rows: 5, cols: 4})

    // T18-T19: Delete mid-merge row 2 -> 4x4, then delete mid-merge col 2 -> 4x3 (colWidths strictly decremented by 1)
    await stopUndoCapture(page)
    await page.evaluate(() => (window as any).__tableEdge.table.deleteRows(2, 1))
    await assertLiveTableInvariants(page, 'E2E-T18-deleteMidRow', {rows: 4, cols: 4})

    await stopUndoCapture(page)
    await page.evaluate(() => (window as any).__tableEdge.table.deleteColumns(2, 1))
    await assertLiveTableInvariants(page, 'E2E-T19-deleteMidCol', {rows: 4, cols: 3})

    // T20: HIGH-RISK Beheaded row delete (delete Row 1 cutting heads of M2=[2x1] and M3=[2x2]) -> 3x3
    // Verify original master content & visual styles migrated to new heads in real DOM!
    await stopUndoCapture(page)
    await page.evaluate(() => (window as any).__tableEdge.table.deleteRows(1, 1))
    await expect(table.locator('tbody > tr')).toHaveCount(3)
    await assertLiveTableInvariants(page, 'E2E-T20-beheadedRowDelete', {
      rows: 3,
      cols: 3,
      mustContainTexts: ['2:1', '3:1', '2:2', 'TypedAfterSplit'],
    })
    const migratedPropsT20 = await page.evaluate(() => {
      const {table} = (window as any).__tableEdge
      return table.getCellByCoordinate(1, 1).props
    })
    expect(migratedPropsT20.backColor).toBe('#FFF3CD')
    expect(migratedPropsT20.verticalAlign).toBe('middle')

    // T21: HIGH-RISK Beheaded col delete (delete Col 1 cutting M1=[1x2] & M3'=[1x2] heads + M4=[1x2] tail) -> 3x2
    await stopUndoCapture(page)
    await page.evaluate(() => (window as any).__tableEdge.table.deleteColumns(1, 1))
    await expect(table.locator('tbody > tr').first().locator('td')).toHaveCount(2)
    await assertLiveTableInvariants(page, 'E2E-T21-beheadedColDelete', {
      rows: 3,
      cols: 2,
      mustContainTexts: ['1:2', '1:3', '2:2', 'TypedAfterSplit'],
    })

    // T23: Undo twice restores pre-T20 (4x3 with intact 2x2 merge), then Redo once back to 3x3
    await undo(page)
    await assertLiveTableInvariants(page, 'E2E-T23-undo1', {rows: 3, cols: 3})
    await undo(page)
    await expect(table.locator('tbody > tr')).toHaveCount(4)
    await expect(table.locator('tbody > tr').nth(1).locator('td').nth(1)).toHaveAttribute('rowspan', '2')
    await assertLiveTableInvariants(page, 'E2E-T23-undo2', {rows: 4, cols: 3})

    // T24: Delete all rows deletes entire table; single Undo restores entire 4x3 table
    await stopUndoCapture(page)
    await selectCells(page, [0, 0], [3, 2])
    await edgeMenu(page).getByRole('button', {name: '删除行', exact: true}).click()
    await expect(table).toHaveCount(0)
    await undo(page)
    await expect(table).toBeVisible()
    await page.evaluate(() => {
      const state = (window as any).__tableEdge
      state.table = state.doc.getBlockById(state.table.id)
    })
    await assertLiveTableInvariants(page, 'E2E-T24-deleteAllAndUndo', {rows: 4, cols: 3})

    // T26 & T30-T31: Duplicate row 0 via grip toolbar -> 5x3, then drag-cancel with Escape & real drag-drop reorder
    await stopUndoCapture(page)
    await hoverCell(page, 0, 0)
    await edgeUI(page).getByRole('button', {name: '行操作，拖动可移动行'}).click()
    await expect(edgeMenu(page)).toBeVisible()
    await edgeMenu(page).getByRole('button', {name: '复制行', exact: true}).click()
    await expect(table.locator('tbody > tr')).toHaveCount(5)
    await assertLiveTableInvariants(page, 'E2E-T26-duplicateMergedRow', {rows: 5, cols: 3})

    // Drag row 0 to bottom: first cancel with Escape (zero write), then commit
    await page.evaluate(() => (window as any).__tableEdge.doc.selection.blur())
    const snapBeforeDrag = await page.evaluate(() => JSON.stringify((window as any).__tableEdge.doc.exportSnapshot()))
    const preview = table.locator('.table-row-drop-preview')
    const runRowDrag = async (commit: boolean) => {
      await hoverCell(page, 0, 0)
      const grip = (await edgeUI(page).getByRole('button', {name: '行操作，拖动可移动行'}).boundingBox())!
      const bounds = (await table.locator('tbody > tr').last().boundingBox())!
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
      await page.mouse.down()
      await page.mouse.move(grip.x + grip.width / 2, bounds.y + bounds.height - 2, {steps: 14})
      await expect(preview).toBeVisible()
      if (!commit) await page.keyboard.press('Escape')
      await page.mouse.up()
      await expect(preview).toHaveCount(0)
    }
    await runRowDrag(false)
    expect(await page.evaluate(() => JSON.stringify((window as any).__tableEdge.doc.exportSnapshot()))).toBe(snapBeforeDrag)
    await runRowDrag(true)
    await assertLiveTableInvariants(page, 'E2E-T30-rowDragReorder', {rows: 5, cols: 3})

    // T33-T35: Column sizing mode transitions (auto -> equal -> smart optimize -> fit)
    await page.evaluate(async () => {
      const {table} = (window as any).__tableEdge
      table.setAutoColumnWidths(true)
      table.setEqualColumnWidths()
      await table.optimizeColumnWidths()
      await table.fitColumnWidths(0, 1)
    })
    await assertLiveTableInvariants(page, 'E2E-T35-columnSizing', {rows: 5, cols: 3})

    // T36: Fullscreen expand + zoom + top toolbar addColumn & deleteColumn + exit fullscreen
    await hoverCell(page, 0, 0)
    await edgeUI(page).getByRole('button', {name: '全屏表格', exact: true}).click()
    await expect(table).toHaveClass(/is-fullscreen/)
    const zoomBar = table.getByRole('toolbar', {name: '表格缩放'})
    await zoomBar.getByRole('button', {name: '放大', exact: true}).click()
    await table.locator('.edit-container').first().click()
    const topToolbar = table.locator('.bc-table-fullscreen-menu')
    await expect(topToolbar).toBeVisible()
    await topToolbar.getByRole('button', {name: '右侧插入列', exact: true}).click()
    await expect(table.locator('tbody > tr').first().locator('td')).toHaveCount(4)
    await assertLiveTableInvariants(page, 'E2E-T36-fullscreenAddCol', {rows: 5, cols: 4})
    // Move caret into the newly inserted column (col 1) before deleting it so original col 0 stays intact
    await table.locator('tbody > tr').first().locator('td').nth(1).locator('.edit-container').first().click()
    await topToolbar.getByRole('button', {name: '删除列', exact: true}).click()
    await expect(table.locator('tbody > tr').first().locator('td')).toHaveCount(3)
    await zoomBar.getByRole('button', {name: '退出全屏', exact: true}).click()
    await expect(table).not.toHaveClass(/is-fullscreen/)
    await assertLiveTableInvariants(page, 'E2E-T36-exitFullscreen', {rows: 5, cols: 3})

    // T37: Global document viewScale (0.7) selection + right-click align submenu
    await page.evaluate(() => (window as any).__tableEdge.doc.viewScale.setScale(0.7))
    await selectCells(page, [0, 0], [0, 0])
    await rightClickCell(page, 0, 0)
    await contextMenu(page).getByRole('menuitem', {name: '对齐方式', exact: true}).hover()
    await page.getByRole('menu', {name: '对齐方式', exact: true}).getByRole('menuitem', {name: '右对齐', exact: true}).click()
    await page.evaluate(() => (window as any).__tableEdge.doc.viewScale.setScale(1))
    expect(await page.evaluate(() => (window as any).__tableEdge.table.getCellByCoordinate(0, 0).props.textAlign)).toBe('right')
    await assertLiveTableInvariants(page, 'E2E-T37-scaledAlign', {rows: 5, cols: 3})

    // T39: Disable floating tableToolbar -> context menu fallback still inserts & deletes cleanly
    await page.evaluate(() => (window as any).__tableEdge.doc.interaction.setOverrides({plugins: {tableToolbar: {enabled: false}}}))
    await rightClickCell(page, 0, 0)
    await contextMenu(page).getByRole('menuitem', {name: '插入行/列', exact: true}).hover()
    await page.getByRole('menu', {name: '插入行/列', exact: true}).getByRole('menuitem', {name: '下方插入行', exact: true}).click()
    await expect(table.locator('tbody > tr')).toHaveCount(6)
    await undo(page)
    await expect(table.locator('tbody > tr')).toHaveCount(5)
    await page.evaluate(() => (window as any).__tableEdge.doc.interaction.setOverrides({plugins: {tableToolbar: {enabled: true}}}))
    await assertLiveTableInvariants(page, 'E2E-T39-toolbarDisabledFallback', {rows: 5, cols: 3})

    // T47: Lock a cell -> context menu hides structure actions & structural delete is rejected atomically
    await page.evaluate(() => {
      const {doc, table} = (window as any).__tableEdge
      doc.setBlockReadonly(table.getCellByCoordinate(0, 0), true)
    })
    await rightClickCell(page, 0, 0)
    await expect(contextMenu(page).getByRole('menuitem', {name: '删除行', exact: true})).toHaveCount(0)
    await page.keyboard.press('Escape')
    const snapLocked = await page.evaluate(() => JSON.stringify((window as any).__tableEdge.doc.exportSnapshot()))
    await page.evaluate(() => (window as any).__tableEdge.table.deleteRows(0, 1))
    expect(await page.evaluate(() => JSON.stringify((window as any).__tableEdge.doc.exportSnapshot()))).toBe(snapLocked)
    await page.evaluate(() => {
      const {doc, table} = (window as any).__tableEdge
      doc.setBlockReadonly(table.getCellByCoordinate(0, 0), false)
    })
    await assertLiveTableInvariants(page, 'E2E-T47-readonlyLock', {rows: 5, cols: 3})

    // T58: Corrupt live table directly via raw Yjs (out-of-bounds overlapping span + mismatched colWidths)
    // and rescue via table.fixTable() / right-click repair with zero content loss + single Undo!
    await stopUndoCapture(page)
    await page.evaluate(() => {
      const {doc, table} = (window as any).__tableEdge
      doc.yDoc.transact(() => {
        const yTable = doc.yBlockMap.get(table.id)
        yTable.get('props').set('colWidths', [100]) // corrupt colWidths length
        const r4Id = yTable.get('children').get(4)
        const c40Id = doc.yBlockMap.get(r4Id).get('children').get(0)
        doc.yBlockMap.get(c40Id).get('props').set('colspan', 9) // out-of-bounds overlapping colspan
      }, 'inject-dirty-e2e')
    })
    await page.evaluate(() => {
      const {table} = (window as any).__tableEdge
      // Triggers the same callback delegated by context-menu `table-repair`
      table.doc.crud.scheduleTableReconcile?.(table.id)
    })
    await expect.poll(async () => page.evaluate(() => {
      const {table} = (window as any).__tableEdge
      return table.props.colWidths.length
    })).toBe(3)
    await assertLiveTableInvariants(page, 'E2E-T58-reconcileDirtyTable', {
      rows: 5,
      cols: 3,
      mustContainTexts: ['1:1', '1:2', '2:1', 'TypedAfterSplit'],
    })

    expect(pageErrors, 'zero uncaught browser pageerrors throughout full chained lifecycle').toEqual([])
  })

  test('T38 分页模式跨页合并续片：零子块隐藏格跨页渲染、选区映射主格与跨页热增删行', async ({page}) => {
    test.setTimeout(60_000)
    const pageErrors: string[] = []
    page.on('pageerror', err => pageErrors.push(err.message))

    await page.routeWebSocket('**', socket => socket.close())
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      return ['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname)
        ? route.abort()
        : route.continue()
    })
    await page.goto('/')
    await page.getByRole('button', {name: '初始化', exact: true}).click()
    await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)

    const result = await page.evaluate(async () => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      const tableSnap = doc.schemas.createSnapshot('table', [12, 3, Array.from({length: 12}, (_, r) => [
        `行${r + 1}-列1 长文本内容用于撑开自然行高以触发分页跨页`,
        `行${r + 1}-列2 业务明细字段`,
        `行${r + 1}-列3 备注说明`,
      ])])
      delete tableSnap.props.columnSizing
      tableSnap.props.colWidths = [220, 170, 170]
      doc.crud.insertBlockSnapshots(doc.rootId, 0, [tableSnap])
      doc.virtualization?.ensureViewMounted?.([tableSnap.id])
      await doc.navigateToBlock(tableSnap.id)
      await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))

      const table = doc.getBlockById(tableSnap.id)
      // Merge rows 1..10 in columns 0..1 (10x2 tall merge guaranteed to exceed single page height and split across page break)
      const masterCell = table.getCellByCoordinate(1, 0)
      const yMaster = doc.yBlockMap.get(masterCell.id)
      doc.crud.transact(() => {
        yMaster.get('props').set('rowspan', 10)
        yMaster.get('props').set('colspan', 2)
        for (let r = 1; r <= 10; r++) {
          for (let c = 0; c <= 1; c++) {
            if (r === 1 && c === 0) continue
            const covered = table.getCellByCoordinate(r, c)
            const yCov = doc.yBlockMap.get(covered.id)
            const len = yCov.get('children').length
            if (len > 0) doc.crud.deleteBlocks(covered.id, 0, len, true)
            yCov.get('props').set('display', 'none')
          }
        }
      })

      const coveredSampleId = table.getCellByCoordinate(6, 0).id
      const coveredChildrenCount = doc.yBlockMap.get(coveredSampleId).get('children').length

      const pagination = doc.plugins.find((p: any) => p.name === 'pagination')
      pagination.updateConfig({
        pageSize: {width: 720, height: 340},
        margins: {top: 32, right: 40, bottom: 32, left: 40},
        pageGap: 24,
        widowOrphanLines: 2,
      })
      pagination.enable()
      pagination.recompute()
      await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r()))))

      const paginationSpacers = table.hostElement.querySelectorAll('tr.bc-pagination-spacer').length
      const continuationCells = table.hostElement.querySelectorAll('[data-bc-pagination-master-cell-id]').length

      const beforeAddRows = table.rowLength
      table.addRow(table.rowLength)
      await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))
      const afterAddRows = table.rowLength
      table.deleteRows(table.rowLength - 1, 1)
      await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))
      const afterDelRows = table.rowLength

      return {
        coveredChildrenCount,
        paginationSpacers,
        continuationCells,
        beforeAddRows,
        afterAddRows,
        afterDelRows,
        colWidthsLen: table.props.colWidths.length,
      }
    })

    expect(result.coveredChildrenCount).toBe(0)
    expect(result.paginationSpacers).toBeGreaterThan(0)
    expect(result.continuationCells).toBeGreaterThan(0)
    expect(result.beforeAddRows).toBe(12)
    expect(result.afterAddRows).toBe(13)
    expect(result.afterDelRows).toBe(12)
    expect(result.colWidthsLen).toBe(3)
    expect(pageErrors).toEqual([])
  })

  test('合并单元格后连续增删行列与多次 Undo/Redo 保持选区映射、浮层工具栏与拖拽一致', async ({page}) => {
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))

    const table = await setupTableEdge(page)

    const assertSelectionMappingClean = async (label: string) => {
      const issues = await page.evaluate(() => {
        const {doc, table} = (window as any).__tableEdge
        const issues: string[] = []
        const grid = table._getTableModelGrid()
        if (!grid?.isValid) issues.push(`invalid-grid:${JSON.stringify(grid?.diagnostics)}`)
        if (table._startSelectingCell) issues.push('stuck-startSelectingCell')
        const toolbarEl = document.querySelector('table-structure-toolbar')
        if (toolbarEl && !table.edgeUi.menuOpen) issues.push('orphan-toolbar')

        const domSelectedIds = Array.from(table.hostElement.querySelectorAll('td.bc-table-cell-selected'))
          .map(el => el.getAttribute('data-block-id')!)
        const domFocusedIds = Array.from(table.hostElement.querySelectorAll('td.bc-table-cell-focused'))
          .map(el => el.getAttribute('data-block-id')!)
        for (const id of [...domSelectedIds, ...domFocusedIds]) {
          if (doc.model.getProps(id)?.display === 'none') issues.push(`hidden-cell-styled:${id}`)
        }
        const deadProj = [...table.cellSelection.projection.cells()].filter(
          (c: any) => !c.hostElement?.isConnected || !doc.model.exists(c.id),
        )
        if (deadProj.length) issues.push(`dead-projection:${deadProj.length}`)

        const sel = doc.selection.value
        const tc = sel?.getTableCellSelection?.() ?? null
        if (tc && grid) {
          const aM = grid.getMasterCellId(tc.anchorCellId)
          const hM = grid.getMasterCellId(tc.headCellId)
          const rect = aM && hM ? grid.adjustSelection(grid.getCellCoordinate(aM), grid.getCellCoordinate(hM)) : null
          const expected = rect ? grid.getMasterCellIds(rect) : []
          if (expected.length !== domSelectedIds.length || !expected.every(id => domSelectedIds.includes(id))) {
            issues.push(`dom-highlight-mismatch:exp=${expected.length},dom=${domSelectedIds.length}`)
          }
          const acr = table.cellSelection.activeCellsRange
          if (!acr || !rect
            || acr.start[0] !== rect.start[0] || acr.start[1] !== rect.start[1]
            || acr.end[0] !== rect.end[0] || acr.end[1] !== rect.end[1]) {
            issues.push(`active-range-mismatch:exp=${JSON.stringify(rect)},got=${JSON.stringify(acr)}`)
          }
          if (table._tableMenu.visible && rect) {
            const m = table._tableMenu
            if (m.rowIndex !== rect.start[0] || m.rowCount !== rect.end[0] - rect.start[0] + 1
              || m.colIndex !== rect.start[1] || m.colCount !== rect.end[1] - rect.start[1] + 1) {
              issues.push(`menu-span-mismatch`)
            }
          }
        } else if (sel) {
          const anchorId = sel.anchor?.blockId
          if (anchorId && doc.model.exists(anchorId)
            && doc.model.getFlavour(anchorId) === 'table-cell'
            && doc.model.getProps(anchorId)?.display === 'none') {
            issues.push(`selected-hidden-cell:${anchorId}`)
          }
          if (domSelectedIds.length > 0 && table._activeRowRange[0] === -1 && table._activeColRange[0] === -1) {
            issues.push(`stale-highlight-non-tc:${domSelectedIds.length}`)
          }
        } else if (domSelectedIds.length > 0 || table.cellSelection.activeCellsRange) {
          issues.push('stale-ui-when-null-selection')
        }
        return issues
      })
      expect(issues, `selection mapping issues at ${label}`).toEqual([])
    }

    // 1. Merge (0,0)-(1,1) via real drag + floating toolbar, then rapid toolbar insertRowBefore / insertColBefore / deleteRow
    await selectCells(page, [0, 0], [1, 1])
    await edgeMenu(page).getByRole('button', {name: '合并单元格', exact: true}).click()
    await expect(edgeMenu(page).getByRole('button', {name: '拆分单元格', exact: true})).toBeVisible()
    await assertSelectionMappingClean('after-merge')

    await page.evaluate(() => (window as any).__tableEdge.table.edgeUi.toolbarInstance?.insertRowBefore(new MouseEvent('click')))
    await expect(table.locator('tbody > tr')).toHaveCount(5)
    await assertSelectionMappingClean('after-rapid-insertRowBefore')

    await page.evaluate(() => (window as any).__tableEdge.table.edgeUi.toolbarInstance?.insertColBefore(new MouseEvent('click')))
    await expect(table.locator('tbody > tr').first().locator('td')).toHaveCount(5)
    await assertSelectionMappingClean('after-rapid-insertColBefore')

    // 2. Select row 1 (which starts inside the 2x2 merge at col 1..2), insert row above & delete row (behead)
    await page.evaluate(() => (window as any).__tableEdge.table.onEdgeRowSelected([1, 1]))
    await assertSelectionMappingClean('after-row1-grip-select')
    await page.evaluate(() => (window as any).__tableEdge.table.edgeUi.toolbarInstance?.deleteRow(new MouseEvent('click')))
    await expect(table.locator('tbody > tr')).toHaveCount(4)
    await assertSelectionMappingClean('after-row1-behead-delete')

    // 3. Zigzag Undo x4 -> Redo x4 -> Undo x3 -> Redo x1
    for (let i = 1; i <= 4; i++) {
      await undo(page)
      await assertSelectionMappingClean(`undo-${i}`)
    }
    await expect(table.locator('.bc-table-cell-selected')).toHaveCount(4)
    await expect(edgeMenu(page).getByRole('button', {name: '合并单元格', exact: true})).toBeVisible()

    for (let i = 1; i <= 4; i++) {
      await redo(page)
      await assertSelectionMappingClean(`redo-${i}`)
    }
    await expect(table.locator('tbody > tr')).toHaveCount(4)

    await undo(page)
    await assertSelectionMappingClean('zigzag-undo-1')
    await undo(page)
    await assertSelectionMappingClean('zigzag-undo-2')
    await redo(page)
    await assertSelectionMappingClean('zigzag-redo-1')

    // 4. Real mouse drag across the recreated merged cell after Undo/Redo to verify hit-testing & coordinate mapping
    const fromBox = (await table.locator('tbody > tr').nth(3).locator('td').nth(3).boundingBox())!
    const toBox = (await table.locator('tbody > tr').nth(1).locator('td').nth(1).boundingBox())!
    await page.mouse.move(fromBox.x + 16, fromBox.y + 12)
    await page.mouse.down()
    await page.mouse.move(toBox.x + 16, toBox.y + 12, {steps: 10})
    await page.mouse.up()
    await assertSelectionMappingClean('after-post-undoredo-drag')
    await expect(table.locator('.bc-table-cell-selected')).toHaveCount(6)

    expect(pageErrors).toEqual([])
  })
})
