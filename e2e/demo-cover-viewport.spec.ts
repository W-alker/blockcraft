import {expect, test, type Page} from '@playwright/test'

async function expectCoverFits(page: Page, hasBanner = true) {
  await expect(page.locator('demo-cover-block')).toBeVisible()
  await expect.poll(() => page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>('.presentation-stage')!
    const cover = document.querySelector<HTMLElement>('demo-cover-block')!
    const banner = stage.querySelector<HTMLElement>('.presentation-cover-background')!
    const image = banner.querySelector('img')!
    const rect = cover.getBoundingClientRect()
    const stageRect = stage.getBoundingClientRect()
    const bannerRect = banner.getBoundingClientRect()
    const imageRect = image.getBoundingClientRect()
    return {
      overflow: Math.max(0, stage.scrollHeight - stage.clientHeight),
      heightError: Math.round(Math.abs(rect.height - stage.clientHeight * 0.8)),
      topError: Math.round(Math.abs(rect.top - stage.clientHeight * 0.1)),
      bannerError: Math.round(Math.abs(bannerRect.top - stageRect.top) + Math.abs(bannerRect.left - stageRect.left)
        + Math.abs(bannerRect.width - stageRect.width) + Math.abs(bannerRect.height - stageRect.height)),
      imageError: !image.hidden
        ? Math.round(Math.abs(imageRect.top - bannerRect.top) + Math.abs(imageRect.left - bannerRect.left)
          + Math.abs(imageRect.width - bannerRect.width) + Math.abs(imageRect.height - bannerRect.height))
        : 0,
      imageReady: image.hidden || (image.complete && image.naturalWidth > 0),
      backgroundZoom: getComputedStyle(banner).zoom,
      pointerEvents: getComputedStyle(banner).pointerEvents,
      imageFit: getComputedStyle(image).objectFit,
      rootBackground: getComputedStyle(stage.querySelector('.demo-root')!).backgroundColor,
    }
  })).toEqual({overflow: 0, heightError: 0, topError: 0, bannerError: 0,
    imageError: 0, imageReady: true, backgroundZoom: '1', pointerEvents: 'none',
    imageFit: 'cover', rootBackground: 'rgba(0, 0, 0, 0)'})
  await expect(page.locator('.presentation-cover-background img')).toBeVisible({visible: hasBanner})
}

test('flow cover fits the viewport across scales and resize while body pages still scroll', async ({page}) => {
  test.setTimeout(120_000)
  await page.setViewportSize({width: 1280, height: 800})
  await page.routeWebSocket('**', socket => socket.close())
  await page.route('https://picsum.photos/**', route => {
    const aspect = new URL(route.request().url()).searchParams.get('cover')
    const [width, height] = aspect === 'portrait' ? [900, 1600]
      : aspect === 'panorama' ? [2400, 600] : [1920, 1080]
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#aabbcc"/></svg>`,
    })
  })
  await page.goto('/')
  await page.getByRole('button', {name: '初始化', exact: true}).click()
  await page.waitForFunction(() => !!(window as any).ng
    ?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized)
  const before = await page.evaluate(() => {
    const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc
    doc.plugins.find((plugin: any) => plugin.name === 'pagination')?.disable()
    doc.crud.transact(() => {
      doc.crud.updateBlockProps(doc.rootId, {background: 'rgb(31, 41, 55)'})
      doc.crud.deleteBlocks(doc.rootId, 0, doc.root.childrenLength, true)
      doc.crud.insertBlockSnapshots(doc.rootId, 0, [
        doc.schemas.createSnapshot('paragraph', ['连续标题一', {heading: 1}]),
        doc.schemas.createSnapshot('paragraph', ['连续标题二', {heading: 1}]),
        doc.schemas.createSnapshot('paragraph', [[{
          insert: Array.from({length: 70}, (_, index) => `正文第 ${index + 1} 行`).join('\n'),
        }]]),
      ])
    })
    return JSON.stringify(doc.exportSnapshot())
  })

  for (const {scale, banner} of [
    {scale: 0.5, banner: 'landscape'}, {scale: 1, banner: 'landscape'},
    {scale: 1.5, banner: 'landscape'}, {scale: 2, banner: 'landscape'},
    {scale: 1.5, banner: 'panorama'}, {scale: 1.5, banner: 'portrait'},
    {scale: 1.5, banner: null},
  ]) {
    await page.evaluate(({scale, banner}) => {
      const app = (window as any).ng.getComponent(document.querySelector('playground-home'))
      app.startDemo()
      const controller = app._demoController
      controller.destroy()
      controller.config.viewScale = scale
      if (!banner) delete controller.config.cover.banner
      else controller.config.cover.banner.url = `https://picsum.photos/1920/1080?cover=${banner}`
      // 在窗口覆盖层中验证 resize；Firefox 的自动化窗口改尺寸会退出原生全屏。
      // 原生全屏入口单独在循环之后验证。
      controller.enterFullscreen = () => {}
      controller.start()
    }, {scale, banner})
    await expectCoverFits(page, !!banner)
    await page.setViewportSize({width: 1440, height: 900})
    await expectCoverFits(page, !!banner)
    if (banner === 'panorama' || banner === null) {
      await page.screenshot({path: test.info().outputPath(banner ? 'cover-panorama.png' : 'cover-plain.png')})
    }
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('demo-cover-block')).toHaveCount(0)
    await expect(page.locator('.presentation-cover-background')).toBeHidden()
    await expect(page.locator('.demo-root')).toHaveCSS('background-color', 'rgb(31, 41, 55)')
    await expect(page.locator('.demo-root')).toContainText('连续标题一')
    await expect(page.locator('.demo-root')).toContainText('连续标题二')
    await expect(page.locator('.demo-root')).not.toContainText('正文第')
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('.demo-root')).toContainText('正文第 1 行')
    await expect(page.locator('.demo-root')).not.toContainText('连续标题')
    await expect.poll(() => page.locator('.presentation-stage').evaluate(stage =>
      stage.scrollHeight > stage.clientHeight)).toBe(true)
    await page.locator('.presentation-stage').evaluate(stage => { stage.scrollTop = 100 })
    await expect.poll(() => page.locator('.presentation-stage').evaluate(stage => stage.scrollTop)).toBe(100)
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator('.demo-root')).toContainText('连续标题一')
    await expect(page.locator('.demo-root')).not.toContainText('正文第')
    await page.keyboard.press('ArrowLeft')
    await expectCoverFits(page, !!banner)
    await page.keyboard.press('Escape')
    await expect(page.locator('.presentation-stage')).toHaveCount(0)
    await page.setViewportSize({width: 1280, height: 800})
  }
  await page.evaluate(() => (window as any).ng
    .getComponent(document.querySelector('playground-home')).startDemo())
  await expectCoverFits(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('.presentation-stage')).toHaveCount(0)
  await page.evaluate(() => {
    const controller = (window as any).ng.getComponent(document.querySelector('playground-home'))._demoController
    controller.enterFullscreen = () => {}
    if (!controller.resume()) throw new Error('presentation did not resume')
  })
  await expectCoverFits(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('.presentation-stage')).toHaveCount(0)
  expect(await page.evaluate(() => JSON.stringify((window as any).ng
    .getComponent(document.querySelector('block-craft-editor')).doc.exportSnapshot()))).toBe(before)
})
