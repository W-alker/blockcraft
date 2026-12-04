import {expect, test, type Page} from '@playwright/test'

async function setup(page: Page) {
  await page.goto('/examples/object-selection')
  await page.waitForFunction(()=>typeof (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.model?.getPrimitiveProp === 'function')
  await expect(page.getByRole('button',{name:'选择对象',exact:true})).toBeEnabled()
  await expect(page.locator('.object-select')).toHaveCount(8)
  return page.evaluate(()=>{
    const component=(window as any).ng.getComponent(document.querySelector('playground-object-selection-example'))
    return Object.fromEntries(component.plugin.objects.objects.map((item:any)=>[item.label,item.id])) as Record<string,string>
  })
}
async function selected(page:Page){
  return page.evaluate(()=>(window as any).ng.getComponent(document.querySelector('playground-object-selection-example')).plugin.objects.selectedIds as string[])
}

test('宿主窗格选择被覆盖对象，实际抓手/模式/Tab 与组合成员共用模型',async({page})=>{
  const ids=await setup(page)
  await page.getByRole('button',{name:'正文下方的背景 正文下方',exact:true}).click()
  await expect.poll(()=>selected(page)).toEqual([ids['正文下方的背景']])
  await expect(page.locator(`[data-block-id="${ids['正文下方的背景']}"]`)).toHaveClass(/selected/)
  const before=await page.evaluate(()=>{
    const c=(window as any).ng.getComponent(document.querySelector('playground-object-selection-example'))
    const snapshot=c.editor.doc.exportSnapshot()
    return JSON.stringify(snapshot)
  })
  await page.locator('[data-blockcraft-root=true]').focus()
  await page.keyboard.press('Tab')
  await expect.poll(()=>selected(page)).toEqual([ids['观察区域']])
  await page.keyboard.press('Shift+Tab')
  await expect.poll(()=>selected(page)).toEqual([ids['正文下方的背景']])
  await page.locator(`[data-object-id="${ids['组合内圆形']}"]`).click()
  await expect.poll(()=>selected(page)).toEqual([ids['组合内圆形']])
  await expect(page.locator(`[data-block-id="${ids['组合内圆形']}"]`)).toHaveClass(/selected/)
  // The underlay's portal escapes host CSS. Also check an ordinary in-document
  // object and a group member so host button rules cannot stretch native chrome.
  for (const id of [ids['试点区域'], ids['组合内圆形'], ids['场地示意图']]) {
    await page.locator(`[data-object-id="${id}"]`).click()
    const handles=page.locator(`[data-block-id="${id}"] shape-resizer [data-handle]`)
    await expect(handles).toHaveCount(8)
    await expect(handles.first()).toBeVisible()
    expect(await handles.evaluateAll(buttons=>buttons.every(button=>{
      const box=button.getBoundingClientRect(),style=getComputedStyle(button)
      return box.width===8 && box.height===8 && style.borderRadius==='50%'
    }))).toBe(true)
    await handles.first().hover()
    await expect(handles.first()).toHaveCSS('height','8px')
    await expect(page.locator(`[data-block-id="${id}"] shape-resizer .shape-resizer__rotate`)).toHaveCSS('height','8px')
  }
  expect(await page.evaluate(()=>{
    const c=(window as any).ng.getComponent(document.querySelector('playground-object-selection-example'))
    return JSON.stringify(c.editor.doc.exportSnapshot())
  })).toBe(before)
})

test('普通文字输入不发布对象目录；窗格关闭不保留目录订阅',async({page})=>{
  await setup(page)
  await page.evaluate(()=>{
    const c=(window as any).ng.getComponent(document.querySelector('playground-object-selection-example'))
    ;(window as any).__catalogEmissions=0
    ;(window as any).__catalogSub=c.plugin.objects.watchObjects().subscribe(()=>(window as any).__catalogEmissions++)
    c.plugin.objects.clear()
  })
  const paragraph=page.locator('p.paragraph-block').filter({hasText:'从一次观察开始'}).first()
  await paragraph.click();await page.keyboard.press('End');await page.keyboard.type(' 这里记录新的想法。')
  await expect(paragraph).toContainText('这里记录新的想法')
  expect(await page.evaluate(()=>(window as any).__catalogEmissions)).toBe(1)
  await page.getByRole('button',{name:'对象窗格',exact:true}).click()
  await expect(page.getByRole('complementary',{name:'宿主自定义对象窗格'})).toHaveCount(0)
  await page.evaluate(()=>(window as any).__catalogSub.unsubscribe())
  expect(await page.evaluate(()=>(window as any).ng.getComponent(document.querySelector('playground-object-selection-example')).plugin.objects.watchers)).toBe(0)
})

test('选择模式在正文上显式拾取衬底，取消后恢复原生文字选择',async({page})=>{
  const ids=await setup(page)
  await page.getByRole('button',{name:'选择对象',exact:true}).click()
  const rect=await page.locator(`[data-block-id="${ids['正文下方的背景']}"]`).boundingBox()
  expect(rect).not.toBeNull()
  await page.mouse.click(rect!.x+rect!.width/2,rect!.y+rect!.height/2)
  await expect.poll(()=>selected(page)).toEqual([ids['正文下方的背景']])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button',{name:'选择对象',exact:true})).toHaveAttribute('aria-pressed','false')
  const paragraph=page.locator('p.paragraph-block').filter({hasText:'街角的一把座椅'}).first()
  const box=(await paragraph.boundingBox())!
  await page.mouse.move(box.x+12,box.y+12);await page.mouse.down();await page.mouse.move(box.x+190,box.y+12,{steps:8});await page.mouse.up()
  expect((await page.evaluate(()=>getSelection()?.toString()??'')).length).toBeGreaterThan(2)
  expect(await selected(page)).toEqual([])
})

test('模式矩形测量冻结，框选连续对象；非连续命令明确失败且不扩选',async({page})=>{
  const ids=await setup(page)
  await page.getByRole('button',{name:'选择对象',exact:true}).click()
  const a=(await page.locator(`[data-block-id="${ids['观察区域']}"]`).boundingBox())!
  const b=(await page.locator(`[data-block-id="${ids['试点区域']}"]`).boundingBox())!
  await page.evaluate(()=>{
    const c=(window as any).ng.getComponent(document.querySelector('playground-object-selection-example'))
    ;(window as any).__objectReads=0
    for(const item of c.plugin.objects.objects){
      if(!c.editor.doc.vm.isMounted(item.id))continue
      const host=c.editor.doc.getBlockById(item.id).hostElement,original=host.getBoundingClientRect.bind(host)
      host.getBoundingClientRect=()=>{(window as any).__objectReads++;return original()}
    }
  })
  await page.mouse.move(a.x-10,a.y-10);await page.mouse.down()
  const reads=await page.evaluate(()=>(window as any).__objectReads)
  expect(reads).toBeGreaterThan(0)
  await page.mouse.move(b.x+b.width+10,b.y+b.height+10,{steps:24})
  await expect(page.locator('.selection-preview')).toBeVisible()
  expect(await page.locator('.selection-preview').evaluate(element=>{
    const style=getComputedStyle(element)
    return {border:style.borderTopStyle,width:style.borderTopWidth,background:style.backgroundColor,pointer:style.pointerEvents}
  })).toEqual({border:'solid',width:'1px',background:expect.not.stringMatching(/^(transparent|rgba\(0, 0, 0, 0\))$/),pointer:'none'})
  expect(await page.evaluate(()=>(window as any).__objectReads)).toBe(reads)
  await page.mouse.up()
  await expect.poll(()=>selected(page)).toEqual([ids['观察区域'],ids['试点区域']])
  const rejected=await page.evaluate(({a,b})=>{
    const c=(window as any).ng.getComponent(document.querySelector('playground-object-selection-example'))
    return c.plugin.objects.selectMany([a,b])
  },{a:ids['正文下方的背景'],b:ids['共创组合']})
  expect(rejected).toEqual({ok:false,reason:'unsupported-range'})
  expect(await selected(page)).toEqual([ids['观察区域'],ids['试点区域']])
})

test('搜索/密度属于宿主；输入框 Tab 不调用对象导航，模式滚动取消手势',async({page})=>{
  await setup(page)
  await page.getByRole('button',{name:'正文下方的背景 正文下方',exact:true}).click()
  await page.getByRole('searchbox',{name:'搜索对象'}).fill('组合')
  await expect(page.locator('.object-select')).toHaveCount(3)
  const before=await selected(page)
  await page.keyboard.press('Tab');expect(await selected(page)).toEqual(before)
  await page.getByRole('searchbox',{name:'搜索对象'}).fill('不存在的对象');await expect(page.locator('.empty')).toBeVisible()
  await page.getByRole('searchbox',{name:'搜索对象'}).fill('')
  await page.getByRole('button',{name:'紧凑',exact:true}).click();await expect(page.locator('.object-pane')).toHaveClass(/compact/)
  await page.getByRole('button',{name:'选择对象',exact:true}).click()
  const root=(await page.locator('[data-blockcraft-root=true]').boundingBox())!
  await page.mouse.move(root.x+15,root.y+15);await page.mouse.down();await page.mouse.move(root.x+50,root.y+50)
  await page.locator('.editor-container').evaluate(el=>el.dispatchEvent(new Event('scroll')))
  await page.mouse.up()
  await expect(page.locator('.selection-preview')).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('窄屏宿主窗格位于可操作区域，收起后编辑器使用剩余空间',async({page})=>{
  const ids=await setup(page)
  await page.setViewportSize({width:390,height:844})
  await page.locator(`[data-object-id="${ids['观察区域']}"]`).click()
  await expect.poll(()=>selected(page)).toEqual([ids['观察区域']])
  const pane=page.getByRole('complementary',{name:'宿主自定义对象窗格'})
  const paneBox=(await pane.boundingBox())!
  expect(paneBox.y+paneBox.height).toBeLessThanOrEqual(844)
  await page.getByRole('button',{name:'对象窗格',exact:true}).click()
  await expect(pane).toHaveCount(0)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('CSS缩放后的模式拾取仍使用真实视口坐标',async({page})=>{
  const ids=await setup(page)
  for(const zoom of ['0.75','1.25']){
    await page.locator('[data-blockcraft-root=true]').evaluate((element,value)=>{(element as HTMLElement).style.zoom=value},zoom)
    await page.getByRole('button',{name:'选择对象',exact:true}).click()
    const box=(await page.locator(`[data-block-id="${ids['正文下方的背景']}"]`).boundingBox())!
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
    await expect.poll(()=>selected(page)).toEqual([ids['正文下方的背景']])
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button',{name:'选择对象',exact:true})).toHaveAttribute('aria-pressed','false')
  }
})
