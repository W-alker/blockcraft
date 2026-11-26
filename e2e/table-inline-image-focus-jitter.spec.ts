import {expect, test, type Page} from '@playwright/test'

async function setup(page: Page, auto: boolean, wrap: boolean) {
  await page.setViewportSize({width: 1920, height: 764})
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/?example=floating-layout')
  await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  const tableId = await page.evaluate(async ({auto, wrap}) => {
    const editor = (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
    const doc = editor.doc
    const snapshot = doc.exportSnapshot()
    const original = snapshot.children.find((block: any) => block.flavour === 'table')
    const table = doc.schemas.createSnapshot('table', [4, 4, [
      ['阶段', '空间行动', '参与方式', '预期成果'],
      ['01 · 观察', '步行与行为地图', '居民访谈 / 场地记录', '明确公共需求'],
      ['02 · 试点', '临时花园与座椅', '周末共建 / 使用反馈', '验证小尺度改造'],
      ['03 · 生长', '开放庭院与慢行连接', '社区维护 / 季节活动', '形成长期运营'],
    ]])
    table.props.columnSizing = auto ? 'auto' : null
    const paragraph = table.children[1].children[1].children[0]
    paragraph.children.unshift({
      insert: {image: new URL('assets/debug/urban-renewal.svg', document.baseURI).href},
      attributes: {width: 293, height: 223, ...(wrap ? {wrap: true, side: 'auto', x: 0, gap: 18} : {})},
    })
    await doc.chain().replaceWithSnapshots(original.id, [table]).run()
    ;(window as any).__tableImageFocus = {doc, tableId: table.id}
    return table.id
  }, {auto, wrap})
  await page.evaluate(async () => {
    const {doc, tableId} = (window as any).__tableImageFocus
    await doc.virtualization.scrollToBlock(tableId)
    await document.fonts.ready
  })
  const table = page.locator(`[data-block-id="${tableId}"]`)
  await table.scrollIntoViewIfNeeded()
  await expect(table.locator('img.bc-inline-image')).toBeVisible()
  await page.waitForFunction(() => {
    const {tableId} = (window as any).__tableImageFocus
    const image = document.querySelector<HTMLImageElement>(`[data-block-id="${tableId}"] img.bc-inline-image`)
    return image?.complete && image.naturalWidth > 0
  })
  await page.evaluate(async () => {
    const {doc, tableId} = (window as any).__tableImageFocus
    doc.selection.blur()
    for (let i = 0; i < 12; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const host = document.querySelector(`[data-block-id="${tableId}"]`)!
    ;(window as any).__tableImageFocus.read = () => [
      ...Array.from(host.querySelectorAll('table, tbody>tr>td, .bc-inline-image-frame')).flatMap(element => {
        const r = element.getBoundingClientRect()
        return [r.x, r.y, r.width, r.height]
      }), doc.scrollContainer.scrollTop,
    ]
  })
  return table
}

for (const auto of [true, false]) for (const wrap of [false, true]) {
  test(`${auto ? '自动' : '固定'}列宽含${wrap ? '环绕' : '普通'}行内图片时切换单元格焦点，每帧保持列宽与图片位置`, async ({page}) => {
    const table = await setup(page, auto, wrap)
    const before = await page.evaluate(() => {
      const p = (window as any).__tableImageFocus
      p.samples = [p.read()]
      p.running = true
      const frame = () => {if (p.running) {p.samples.push(p.read()); requestAnimationFrame(frame)}}
      requestAnimationFrame(frame)
      return {geometry: p.read(), snapshot: JSON.stringify(p.doc.exportSnapshot())}
    })
    // 不直接点击图片：同表纯文字单元格聚焦也不能牵动含图列。
    for (const [row, column] of [[0, 2], [0, 1], [0, 0], [0, 3]]) {
      const cell = table.locator('tbody > tr').nth(row).locator('td').nth(column)
      const box = await cell.locator('.edit-container').first().boundingBox()
      if (!box) throw new Error('目标单元格不可见')
      await page.mouse.click(box.x + 8, box.y + 10)
      await expect(cell).toHaveClass(/bc-table-cell-focused/)
      await page.evaluate(async () => {
        for (let i = 0; i < 12; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      })
    }
    const result = await page.evaluate(() => {
      const p = (window as any).__tableImageFocus
      p.running = false
      return {samples: p.samples as number[][], snapshot: JSON.stringify(p.doc.exportSnapshot())}
    })
    const maxDeviation = Math.max(...result.samples.flatMap(sample => sample.map((value, i) => Math.abs(value - before.geometry[i]))))
    expect(maxDeviation, '点击后的中间帧也不能重新分配列宽或移动图片').toBeLessThanOrEqual(.25)
    expect(result.snapshot).toBe(before.snapshot)
    await expect(table.locator('.bc-table-cell-focused')).toHaveCount(1)
    const focused = table.locator('.bc-table-cell-focused')
    await expect(focused).toHaveCSS('outline-width', '1px')
    await expect(focused).toHaveCSS('outline-offset', '-1px')
  })

  test(`${auto ? '自动' : '固定'}列宽含${wrap ? '环绕' : '普通'}行内图片时区域多选和 Shift 扩展，每帧保持布局`, async ({page}) => {
    const table = await setup(page, auto, wrap)
    const first = table.locator('tbody > tr').first().locator('td').first()
    const end = table.locator('tbody > tr').nth(1).locator('td').nth(1)
    const startBox = await first.boundingBox(), endBox = await end.boundingBox()
    if (!startBox || !endBox) throw new Error('目标单元格不可见')
    const before = await page.evaluate(() => {
      const p = (window as any).__tableImageFocus
      p.samples = [p.read()]
      p.running = true
      const frame = () => {if (p.running) {p.samples.push(p.read()); requestAnimationFrame(frame)}}
      requestAnimationFrame(frame)
      return {geometry: p.read(), snapshot: JSON.stringify(p.doc.exportSnapshot())}
    })
    await page.mouse.move(startBox.x + 8, startBox.y + 12)
    await page.mouse.down()
    await page.mouse.move(endBox.x + 8, endBox.y + 12, {steps: 12})
    await page.mouse.up()
    await expect(table.locator('.bc-table-cell-selected')).toHaveCount(4)
    const extended = table.locator('tbody > tr').nth(1).locator('td').nth(3)
    await extended.click({modifiers: ['Shift']})
    await expect(table.locator('.bc-table-cell-selected')).toHaveCount(8)
    await page.evaluate(async () => {
      for (let i = 0; i < 12; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    })
    const painted = await first.evaluate(element => {
      return {shadow: getComputedStyle(element).boxShadow, after: getComputedStyle(element, '::after').content}
    })
    expect(painted.shadow).toContain('inset')
    expect(painted.after).toBe('none')
    await page.evaluate(() => {
      const {doc, tableId} = (window as any).__tableImageFocus
      doc.selection.selectBlock(tableId)
    })
    await expect(table).toHaveClass(/selected/)
    await page.evaluate(async () => {
      for (let i = 0; i < 12; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    })
    const result = await page.evaluate(() => {
      const p = (window as any).__tableImageFocus
      p.running = false
      return {samples: p.samples as number[][], snapshot: JSON.stringify(p.doc.exportSnapshot())}
    })
    const maxDeviation = Math.max(...result.samples.flatMap(sample => sample.map((value, i) => Math.abs(value - before.geometry[i]))))
    expect(maxDeviation, '多选、扩展和整表高亮的中间帧也不能重新分配列宽').toBeLessThanOrEqual(.25)
    expect(result.snapshot).toBe(before.snapshot)
  })
}
