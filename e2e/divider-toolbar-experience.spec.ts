import {expect, test, type Page} from '@playwright/test'

test.use({viewport: {width: 2200, height: 1000}})

async function setup(page: Page) {
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => (window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  return page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    const divider = doc.schemas.createSnapshot('divider', [])
    const paragraph = doc.schemas.createSnapshot('paragraph', [[
      {insert: '链接原有点击行为', attributes: {'a:link': 'https://example.com'}},
      {insert: ' 普通正文'},
    ]])
    doc.crud.insertBlockSnapshots(doc.rootId, 0, [divider, paragraph])
    doc.crud.undoManager.clearHistory()
    return {divider: divider.id, paragraph: paragraph.id}
  })
}
const toolbar = 'app-divider-style-popup'
const trigger = 'bc-divider-toolbar'

test('五档分割线开关生效，链接恢复原点击行为，固定工具栏保留', async ({page}) => {
  const ids = await setup(page)
  const divider = page.locator(`[data-block-id="${ids.divider}"] .bc-block-content`)
  for (const [name, state] of [
    ['图文混排', 'button'], ['专注内容', 'disabled'], ['轻量编辑', 'button'], ['布局调整', 'button'], ['精细设计', 'open'],
  ] as const) {
    await page.getByTestId('editing-experience').getByRole('button', {name, exact: true}).click()
    await divider.click()
    if (state === 'disabled') {
      await page.waitForTimeout(300)
      await expect(page.locator(toolbar)).toHaveCount(0)
      await expect(page.locator(trigger)).toHaveCount(0)
      await expect(page.locator(`[data-block-id="${ids.divider}"]`)).not.toHaveClass(/divider-toolbar-active/)
    } else {
      const button = page.locator(trigger).getByRole('button', {name: '分割线样式', exact: true})
      await expect(button).toBeVisible()
      if (state === 'button') {
        await expect(page.locator(toolbar)).toHaveCount(0)
        await expect(button).toHaveAttribute('aria-expanded', 'false')
        await button.click()
      }
      await expect(page.locator(toolbar)).toBeVisible()
      await expect(button).toHaveAttribute('aria-expanded', 'true')
    }
    await expect(page.locator('bc-fixed-toolbar')).toBeVisible()
    // Finish the divider interaction before testing a separate link; the
    // settings panel may legitimately cover the adjacent paragraph.
    await page.evaluate(id => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
      doc.getBlockById(id).setInlineRange(0, 0)
    }, ids.paragraph)
    await expect(page.locator(toolbar)).toHaveCount(0)
    await expect(page.locator(trigger)).toHaveCount(0)
    await page.locator(`[data-block-id="${ids.paragraph}"] c-element[link] c-text`).click()
    await expect(page.locator('inline-link-toolbar')).toBeVisible()
    await expect(page.locator(toolbar)).toHaveCount(0)
  }
})

test('重新启用跟随当前选区，宿主可覆盖专注开关，切只读收起两个浮层', async ({page}) => {
  const ids = await setup(page)
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.selection.selectBlock(id)
    doc.interaction.setExperience('focus')
    doc.interaction.setExperience('mixed')
  }, ids.divider)
  await page.waitForTimeout(300)
  await expect(page.locator(trigger)).toBeVisible()
  await expect(page.locator(toolbar)).toHaveCount(0)
  await page.evaluate(ids => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.configure({experience: 'focus', overrides: {plugins: {dividerToolbar: {enabled: true}}}})
    doc.getBlockById(ids.paragraph).setInlineRange(0, 0)
  }, ids)
  await page.locator(`[data-block-id="${ids.divider}"] .bc-block-content`).click()
  await page.locator(trigger).getByRole('button', {name: '分割线样式', exact: true}).click()
  await expect(page.locator(toolbar)).toBeVisible()
  await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setOverrides({plugins: {dividerToolbar: {enabled: false}}})
  })
  await expect(page.locator(toolbar)).toHaveCount(0)
  await expect(page.locator(trigger)).toHaveCount(0)
  await expect(page.locator(`[data-block-id="${ids.divider}"]`)).not.toHaveClass(/divider-toolbar-active/)
  await page.evaluate(ids => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setExperience('mixed')
    doc.getBlockById(ids.paragraph).setInlineRange(0, 0)
    doc.selection.selectBlock(ids.divider)
  }, ids)
  await expect(page.locator(trigger)).toBeVisible()
  await page.locator(trigger).getByRole('button', {name: '分割线样式', exact: true}).click()
  await expect(page.locator(toolbar)).toBeVisible()
  await page.evaluate(() => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.toggleReadonly(true))
  await expect(page.locator(toolbar)).toHaveCount(0)
  await expect(page.locator(trigger)).toHaveCount(0)
  await page.evaluate(id => (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc.selection.selectBlock(id), ids.divider)
  await page.waitForTimeout(300)
  await expect(page.locator(toolbar)).toHaveCount(0)
})

test('混排档仍可修改线型并撤销', async ({page}) => {
  const ids = await setup(page)
  await page.getByTestId('editing-experience').getByRole('button', {name: '图文混排', exact: true}).click()
  const line = page.locator(`[data-block-id="${ids.divider}"] .divide-line`)
  await page.locator(`[data-block-id="${ids.divider}"] .bc-block-content`).click()
  await page.locator(trigger).getByRole('button', {name: '分割线样式', exact: true}).click()
  await expect(page.locator(toolbar)).toBeVisible()
  await page.locator(toolbar).getByTitle('虚线', {exact: true}).click()
  await expect(line).toHaveClass(/dashed/)
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.getBlockById(id).setInlineRange(0, 0)
    doc.root.hostElement.focus({preventScroll: true})
  }, ids.paragraph)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(line).toHaveClass(/solid/)
})

test('同一分割线切档同步展开，支持键盘开关且不会重复自动打开', async ({page}) => {
  const ids = await setup(page)
  await page.evaluate(id => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.interaction.setExperience('light')
    doc.selection.selectBlock(id)
  }, ids.divider)
  const button = page.locator(trigger).getByRole('button', {name: '分割线样式', exact: true})
  await expect(button).toBeVisible()
  await expect(page.locator(toolbar)).toHaveCount(0)
  await button.focus()
  await button.press('Enter')
  await expect(page.locator(toolbar)).toBeVisible()
  await page.locator(toolbar).getByRole('button', {name: '波浪', exact: true}).click()
  await page.locator(toolbar).getByRole('button', {name: '打开颜色选择器'}).click()
  await expect(page.locator('.cs-color-picker-panel')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cs-color-picker-panel')).toHaveCount(0)
  await expect(page.locator(toolbar)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(toolbar)).toHaveCount(0)
  await expect(button).toBeFocused()

  for (const [mode, open] of [['design', true], ['layout', false], ['mixed', false], ['focus', false], ['design', true]] as const) {
    await page.evaluate(mode => (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
      .doc.interaction.setExperience(mode), mode)
    if (mode === 'focus') await expect(page.locator(trigger)).toHaveCount(0)
    else await expect(button).toBeVisible()
    if (open) await expect(page.locator(toolbar)).toBeVisible()
    else await expect(page.locator(toolbar)).toHaveCount(0)
  }
  await button.click()
  await expect(page.locator(toolbar)).toHaveCount(0)
  await page.evaluate(id => (window as any).ng.getComponent(document.querySelector('block-craft-editor'))
    .doc.selection.selectBlock(id), ids.divider)
  await page.waitForTimeout(300)
  await expect(page.locator(toolbar)).toHaveCount(0)
  await button.press('Space')
  await expect(page.locator(toolbar)).toBeVisible()
  await expect(page.locator(toolbar).getByRole('button', {name: '波浪', exact: true})).toHaveAttribute('aria-pressed', 'true')
})
