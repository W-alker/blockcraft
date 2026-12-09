import {expect, test, type Page} from '@playwright/test'

const editorSelector = 'block-craft-editor'
const isZonelessRun =
  (globalThis as {process?: {env?: Record<string, string | undefined>}}).process?.env?.[
    'PLAYWRIGHT_PLAYGROUND_MODE'
  ] === 'zoneless'

function collectRuntimeErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => {
    errors.push(`pageerror: ${error.message}`)
  })
  page.on('console', msg => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    if (/DocLinkPreviewerService|Failed to fetch/i.test(text)) return
    if (/NG0908|Zone|Cannot read|TypeError|ReferenceError/i.test(text)) {
      errors.push(`console.error: ${text}`)
    }
  })
  return errors
}

async function initPlayground(page: Page): Promise<void> {
  await page.routeWebSocket('**', socket => socket.close())
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(selector => {
    const editor = document.querySelector(selector)
    const debug = (window as unknown as {
      ng?: {getComponent: (target: Element) => {doc?: {isInitialized?: boolean}}}
    }).ng
    return !!editor && !!debug?.getComponent(editor)?.doc?.isInitialized
  }, editorSelector)
}

test('runtime mode matches configuration and fixed toolbar undo/redo refreshes reactively', async ({
  page,
}) => {
  const errors = collectRuntimeErrors(page)
  await initPlayground(page)

  const hasZone = await page.evaluate(() => typeof (window as unknown as {Zone?: unknown}).Zone !== 'undefined')
  if (isZonelessRun) {
    expect(hasZone).toBe(false)
  }

  const paragraphId = await page.evaluate(selector => {
    const editor = document.querySelector(selector)!
    const doc = (window as any).ng.getComponent(editor).doc
    const snapshot = doc.schemas.createSnapshot('paragraph', [''])
    doc.crud.insertBlocks(doc.rootId, 0, [snapshot])
    doc.crud.undoManager.clearHistory()
    return snapshot.id as string
  }, editorSelector)

  const undoBtn = page.locator('bc-fixed-toolbar button[aria-label="撤销"]').first()
  const redoBtn = page.locator('bc-fixed-toolbar button[aria-label="重做"]').first()
  await expect(undoBtn).toBeDisabled()
  await expect(redoBtn).toBeDisabled()

  // 1) 通过编程事务写入（无用户 DOM 焦点事件），验证 Signal/Zoneless 下撤销按钮立刻启用
  await page.evaluate(
    ({selector, id}) => {
      const editor = document.querySelector(selector)!
      const doc = (window as any).ng.getComponent(editor).doc
      const block = doc.getBlockById(id)
      block.insertText(0, 'Zoneless信号测试')
    },
    {selector: editorSelector, id: paragraphId},
  )

  await expect(undoBtn).toBeEnabled()
  await expect(redoBtn).toBeDisabled()

  // 2) 点击撤销 -> 内容清空，重做按钮启用、撤销按钮禁用
  await undoBtn.click()
  await expect(page.locator(`[data-block-id="${paragraphId}"]`)).not.toContainText('Zoneless信号测试')
  await expect(redoBtn).toBeEnabled()
  await expect(undoBtn).toBeDisabled()

  // 3) 点击重做 -> 内容恢复，撤销按钮再次启用
  await redoBtn.click()
  await expect(page.locator(`[data-block-id="${paragraphId}"]`)).toContainText('Zoneless信号测试')
  await expect(undoBtn).toBeEnabled()

  expect(errors).toEqual([])
})

test('cs-icon renders real SVG icons in slash menu without @angular/material remnants', async ({
  page,
}) => {
  const errors = collectRuntimeErrors(page)
  await initPlayground(page)

  const paragraphId = await page.evaluate(async selector => {
    const editor = document.querySelector(selector)!
    const doc = (window as any).ng.getComponent(editor).doc
    const snapshot = doc.schemas.createSnapshot('paragraph', [''])
    doc.crud.insertBlocks(doc.rootId, 0, [snapshot])
    await new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    )
    const block = doc.getBlockById(snapshot.id)
    doc.selection.setCursorAt(block, 0)
    return snapshot.id as string
  }, editorSelector)

  await page.locator(`[data-block-id="${paragraphId}"]`).click()
  await page.keyboard.type('/')

  const menu = page.locator('block-transformer-contextmenu')
  await expect(menu).toBeVisible()

  const iconAudit = await menu.evaluate(panel => {
    const matIcons = panel.querySelectorAll('mat-icon').length
    const svgIcons = Array.from(panel.querySelectorAll('cs-icon[data-bc-svg-icon]'))
    const details = svgIcons.map(icon => {
      const name = icon.getAttribute('data-bc-svg-icon') ?? ''
      const svg = icon.querySelector('svg')
      const rect = icon.getBoundingClientRect()
      const useEl = icon.querySelector('use')
      const href = useEl?.getAttribute('href') ?? useEl?.getAttribute('xlink:href') ?? null
      const symbolExists = href?.startsWith('#') ? !!document.getElementById(href.slice(1)) : true
      return {
        name,
        hasSvg: !!svg,
        visibleBox: rect.width > 0 && rect.height > 0,
        symbolExists,
      }
    })
    return {
      matIcons,
      count: details.length,
      broken: details.filter(item => !item.name || !item.hasSvg || !item.visibleBox || !item.symbolExists),
    }
  })

  expect(iconAudit.matIcons).toBe(0)
  expect(iconAudit.count).toBeGreaterThan(0)
  expect(iconAudit.broken).toEqual([])
  expect(errors).toEqual([])
})

test('deleting an object-group preserves redo stack without empty-layout undo pollution or detached view errors', async ({
  page,
}) => {
  const errors = collectRuntimeErrors(page)
  await initPlayground(page)

  const {groupId, firstId, secondId} = await page.evaluate(async selector => {
    const editor = document.querySelector(selector)!
    const doc = (window as any).ng.getComponent(editor).doc
    const shapeA = doc.schemas.createSnapshot('shape', ['rectangle'])
    shapeA.props = {...shapeA.props, width: 180, height: 90}
    const firstId = doc.placement.insertAbsoluteSnapshot(shapeA, {anchorRect: null})
    doc.crud.updateBlockProps(firstId, {position: '80 120'})

    const shapeB = doc.schemas.createSnapshot('shape', ['rectangle'])
    shapeB.props = {...shapeB.props, width: 120, height: 80}
    const secondId = doc.placement.insertAbsoluteSnapshot(shapeB, {anchorRect: null})
    doc.crud.updateBlockProps(secondId, {position: '320 140'})

    const groupId = doc.placement.group([firstId, secondId])
    if (!groupId) throw new Error('Failed to create object-group')
    await new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    )
    doc.crud.undoManager.clearHistory()
    return {groupId: groupId as string, firstId: firstId as string, secondId: secondId as string}
  }, editorSelector)

  await expect(page.locator(`[data-block-id="${groupId}"]`)).toBeVisible()

  // 删除整个组合（会触发 root-layout 清理空 placement-layout）
  await page.evaluate(
    ({selector, id}) => {
      const editor = document.querySelector(selector)!
      const doc = (window as any).ng.getComponent(editor).doc
      doc.crud.deleteBlockById(id)
    },
    {selector: editorSelector, id: groupId},
  )

  await expect(page.locator(`[data-block-id="${groupId}"]`)).toHaveCount(0)

  // 等待一帧确保异步空布局清理也已跑完
  await page.evaluate(
    () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )

  // Undo 恢复组合及成员，且不清空 Redo 栈
  const afterUndo = await page.evaluate(
    async ({selector, groupId, firstId, secondId}) => {
      const editor = document.querySelector(selector)!
      const doc = (window as any).ng.getComponent(editor).doc
      doc.crud.undoManager.undo()
      await new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
      return {
        groupExists: doc.model.exists(groupId),
        firstExists: doc.model.exists(firstId),
        secondExists: doc.model.exists(secondId),
        canRedo: doc.crud.undoManager.isCanRedo(),
      }
    },
    {selector: editorSelector, groupId, firstId, secondId},
  )

  expect(afterUndo).toEqual({
    groupExists: true,
    firstExists: true,
    secondExists: true,
    canRedo: true,
  })
  await expect(page.locator(`[data-block-id="${groupId}"]`)).toBeVisible()

  // Redo 再次删除组合（验证卸载视图查询不抛异常）
  const afterRedo = await page.evaluate(
    async ({selector, groupId, firstId, secondId}) => {
      const editor = document.querySelector(selector)!
      const doc = (window as any).ng.getComponent(editor).doc
      doc.crud.undoManager.redo()
      await new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
      return {
        groupExists: doc.model.exists(groupId),
        firstExists: doc.model.exists(firstId),
        secondExists: doc.model.exists(secondId),
      }
    },
    {selector: editorSelector, groupId, firstId, secondId},
  )

  expect(afterRedo).toEqual({
    groupExists: false,
    firstExists: false,
    secondExists: false,
  })
  await expect(page.locator(`[data-block-id="${groupId}"]`)).toHaveCount(0)
  expect(errors).toEqual([])
})

test('date-card settings dialog focuses close button after reveal and restores trigger focus without jumping scroll', async ({
  page,
}) => {
  await page.setViewportSize({width: 1600, height: 1100})
  const errors = collectRuntimeErrors(page)
  await page.routeWebSocket('**', socket => socket.close())
  await page.route(/https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.goto('/')

  const id = await page.evaluate(async selector => {
    const editor = (window as any).ng.getComponent(document.querySelector(selector))
    const doc = editor.doc
    const paragraphs = (prefix: string, count: number) =>
      Array.from({length: count}, (_, i) => doc.schemas.createSnapshot('paragraph', [`${prefix} ${i + 1}`]))
    const block = doc.schemas.createSnapshot('date-card', [])
    block.props = {style: 'masthead', date: '2026-09-21T10:00'}
    const root = doc.schemas.createSnapshot('root', [
      editor.rootId,
      [...paragraphs('前文', 45), block, ...paragraphs('后文', 25)],
    ])
    ;(window as any).ng.getComponent(document.querySelector('playground-home')).ensureEditorInitialized(root)
    await doc.navigateToBlock(block.id)
    await new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    )
    doc.selection.selectBlock(doc.getBlockById(block.id))
    return block.id as string
  }, editorSelector)

  const block = page.locator(`${editorSelector} [data-block-id="${id}"]`)
  const button = page.locator('bc-material-toolbar').getByRole('button', {name: '日期设置', exact: true})
  const dialog = page.getByRole('dialog', {name: '日期设置', exact: true})
  const readScrollTop = () =>
    page.evaluate(async selector => {
      await new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
      const editor = document.querySelector(selector)!
      return (window as any).ng.getComponent(editor).doc.scrollContainer.scrollTop as number
    }, editorSelector)

  for (const [activation, dismissal] of [['双击', 'Escape'], ['Enter', '取消']] as const) {
    if (activation === '双击') {
      await block.locator('.card__day').dblclick()
    } else {
      await button.focus()
      await button.press(activation)
    }
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', {name: '关闭日期设置', exact: true})).toBeFocused()
    const beforeClose = await readScrollTop()
    expect(beforeClose).toBeGreaterThan(600)
    if (dismissal === 'Escape') {
      await page.keyboard.press('Escape')
    } else {
      await dialog.getByRole('button', {name: dismissal, exact: true}).click()
    }
    await expect(dialog).toHaveCount(0)
    expect(Math.abs((await readScrollTop()) - beforeClose)).toBeLessThanOrEqual(4)
    await expect(button).toBeFocused()
  }

  expect(errors).toEqual([])
})
