import {expect, test, type Locator} from '@playwright/test'

async function expectFirstLineMarkers(root: Locator, scale: number) {
  const rows = root.locator('.todo-block, .bullet-block')
  await expect(rows).toHaveCount(5)
  for (const row of await rows.all()) {
    const geometry = await row.evaluate(host => {
      const marker = host.querySelector<HTMLElement>('.todo-block-button, .bullet-block-prefix')!
      const icon = marker.firstElementChild!.getBoundingClientRect()
      const markerRect = marker.getBoundingClientRect()
      const textRect = host.querySelector('.edit-container')!.getBoundingClientRect()
      return {
        lineHeight: parseFloat(getComputedStyle(host).lineHeight),
        height: markerRect.height,
        topError: markerRect.top - textRect.top,
        center: (icon.top + icon.bottom) / 2 - textRect.top,
        textHeight: textRect.height,
        gap: textRect.left - markerRect.right,
      }
    })
    const firstLineHeight = geometry.lineHeight * scale
    expect(Math.abs(geometry.height - firstLineHeight), JSON.stringify(geometry)).toBeLessThan(1)
    expect(Math.abs(geometry.topError)).toBeLessThan(1)
    // WebKit 在 200% zoom 下会将图标盒边界舍入到物理像素，允许 1px 误差。
    expect(Math.abs(geometry.center - firstLineHeight / 2), JSON.stringify(geometry)).toBeLessThanOrEqual(1)
    expect(geometry.gap).toBeGreaterThan(0)
    if (await row.getAttribute('data-bc-block-lh') !== null) {
      expect(geometry.textHeight).toBeGreaterThan(firstLineHeight * 1.9)
    }
  }
}

test('list markers stay on the first text line in editing, snapshots and scaled presentations', async ({page}) => {
  test.setTimeout(90_000)
  await page.setViewportSize({width: 1524, height: 1000})
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => !!(window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  const before = await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.plugins.find((plugin: any) => plugin.name === 'pagination')?.disable()
    const todo = doc.schemas.createSnapshot('todo', ['为 Selection / Inline / IME 重构预留回归用例\n第二行仍保留首行前缀', {lh: 1.8, pfs: 1.25}])
    todo.props.checked = 1
    doc.crud.transact(() => {
      doc.crud.updateBlockProps(doc.rootId, {fs: 24})
      doc.crud.deleteBlocks(doc.rootId, 0, doc.root.childrenLength, true)
      doc.crud.insertBlockSnapshots(doc.rootId, 0, [
        doc.schemas.createSnapshot('todo', ['验证 block 级 schema 和 snapshot 是否都能正确渲染']),
        todo,
        ...[0, 1, 2].map(depth => doc.schemas.createSnapshot('bullet', [
          depth === 1 ? '自定义行高与字号的列表\n换行后前缀仍与首行居中' : `第 ${depth + 1} 层无序列表`,
          {depth, ...(depth === 1 ? {lh: 2.1, pfs: 1.3} : {})},
        ])),
      ])
    })
    return JSON.stringify(doc.exportSnapshot())
  })

  for (const scale of [1, 2]) {
    await page.evaluate(scale => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.viewScale.setScale(scale)
      doc.viewScale.attach(doc.root.hostElement)
    }, scale)
    await expectFirstLineMarkers(page.locator('block-craft-editor'), scale)
  }
  await page.evaluate(() => {
    const app = (window as any).ng.getComponent(document.querySelector('playground-home'))
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.viewScale.setScale(1)
    app.syncSnapshotViewerFromEditor()
  })
  await expectFirstLineMarkers(page.locator('bc-snapshot-viewer'), 1)

  for (const scale of [0.5, 1, 1.5, 2]) {
    await page.evaluate(scale => {
      const app = (window as any).ng.getComponent(document.querySelector('playground-home'))
      app.startDemo()
      const controller = app._demoController
      controller.destroy()
      delete controller.config.cover
      controller.config.viewScale = scale
      controller.enterFullscreen = () => {}
      controller.start()
    }, scale)
    await expectFirstLineMarkers(page.locator('.demo-root'), scale)
    await expect(page.locator('.demo-root .todo-block.is-checked .edit-container')).toHaveCSS('text-decoration-line', 'line-through')
    if (scale === 2) {
      await page.locator('.presentation-stage').screenshot({path: test.info().outputPath('list-alignment.png')})
    }
    await page.keyboard.press('Escape')
    await expect(page.locator('.presentation-stage')).toHaveCount(0)
  }
  expect(await page.evaluate(() => JSON.stringify((window as any).ng
    .getComponent(document.querySelector('block-craft-editor')).doc.exportSnapshot()))).toBe(before)
})
