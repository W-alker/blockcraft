import {expect, test} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync, writeFileSync} from 'node:fs'
import {setupTableEdge, hoverCell, edgeUI, edgeMenu} from './helpers/table-edge'

test.setTimeout(120_000)

for (const [rows, cols] of [[20, 8], [100, 20]]) {
  test(`表格工具层性能 ${rows}x${cols}`, async ({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'CDP layout counters are Chromium-only')
    const table=await setupTableEdge(page,{rows,cols})
    await page.evaluate(()=>document.fonts.ready)
    await hoverCell(page,0,0)
    const runtimeBatching=await page.evaluate(()=>(window as any).__tableEdge.table._refreshEdgeControls.toString().includes('_pendingColumnResizeHandle'))
    if(process.env['TABLE_TOOLBAR_EXPECT_BATCHING']!==undefined)expect(runtimeBatching).toBe(process.env['TABLE_TOOLBAR_EXPECT_BATCHING']==='1')
    const points=await table.locator('tbody > tr').evaluateAll(elements=>elements.slice(0,8).flatMap(row=>
      Array.from(row.querySelectorAll(':scope > td')).slice(0,4).map(cell=>{
        const r=cell.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}
      })))
    const frame=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    await frame()
    await page.evaluate(()=>{
      const w=window as any,table=w.__tableEdge.table
      const state=w.__tableToolbarPerf={phase:'',data:{} as Record<string,any>}
      const refresh=table._refreshEdgeControls
      table._refreshEdgeControls=function(...args:any[]){
        const start=performance.now()
        try{return refresh.apply(this,args)}finally{
          if(state.phase) state.data[state.phase].refreshMs.push(performance.now()-start)
        }
      }
      const rect=Element.prototype.getBoundingClientRect
      Element.prototype.getBoundingClientRect=function(){
        if(state.phase) state.data[state.phase].rectReads++
        return rect.call(this)
      }
      state.restore=()=>{Element.prototype.getBoundingClientRect=rect;table._refreshEdgeControls=refresh}
      const sub=table.doc.ngZone?.onUnstable?.subscribe(()=>{if(state.phase)state.data[state.phase].zoneTurns++})
      table.onDestroy$.subscribe(()=>sub?.unsubscribe())
    })
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
    const phases:Record<string,any>={}
    const run=async(name:string,action:()=>Promise<void>)=>{
      await frame()
      const before=await metrics()
      await page.evaluate(name=>{const s=(window as any).__tableToolbarPerf;s.phase=name;s.data[name]={refreshMs:[],rectReads:0,zoneTurns:0}},name)
      await action();await frame()
      const data=await page.evaluate(()=>{const s=(window as any).__tableToolbarPerf;s.phase='';return s.data})
      const after=await metrics()
      phases[name]={...data[name],layoutCount:after.LayoutCount-before.LayoutCount,
        layoutMs:(after.LayoutDuration-before.LayoutDuration)*1000,
        recalcStyleMs:(after.RecalcStyleDuration-before.RecalcStyleDuration)*1000}
    }
    // Native input: the first target is warmed before the phase is counted.
    await run('nativeSameCell',async()=>{
      for(let i=0;i<80;i++) await page.mouse.move(points[0].x+i%4,points[0].y+i%3)
    })
    await run('nativeAcrossCells',async()=>{
      for(const p of [...points,...points]) await page.mouse.move(p.x,p.y)
    })
    // Synthetic burst only checks scheduler coalescing, not native input latency.
    await run('syntheticBurst',async()=>{
      await page.evaluate(points=>{
        const host=(window as any).__tableEdge.table.hostElement
        for(let i=0;i<200;i++){
          const p=points[i%points.length]
          const cell=document.elementFromPoint(p.x,p.y)
          if(cell&&host.contains(cell))cell.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:p.x,clientY:p.y}))
        }
      },points)
    })
    await table.locator('.paragraph-block').first().click()
    await run('nativeScroll',async()=>{
      for(let i=0;i<24;i++){
        await page.locator('#table-edge-viewport').evaluate((el,i)=>{el.scrollTop=i%2?0:180},i)
        await frame()
      }
    })
    await page.locator('#table-edge-viewport').evaluate(el=>el.scrollTop=0)
    await hoverCell(page,1,1)
    await run('menuCycles',async()=>{
      for(let i=0;i<6;i++){
        await edgeUI(page).getByRole('button',{name:'行操作，拖动可移动行'}).click()
        await expect(edgeMenu(page)).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(edgeMenu(page)).toHaveCount(0)
        await hoverCell(page,1,1)
      }
    })
    await edgeUI(page).getByRole('button',{name:'行操作，拖动可移动行'}).click()
    await expect(edgeMenu(page)).toBeVisible()
    const runtimeLegacySettings=await page.evaluate(()=>{
      const toolbar=(window as any).__tableEdge.table.edgeUi.toolbarInstance
      // 全屏工具栏已合法复用列宽命令；旧面板以其已删除的订阅识别。
      return !!toolbar && ('_fullscreenSub' in toolbar || '_columnSizingSub' in toolbar)
    })
    if(process.env['TABLE_TOOLBAR_EXPECT_LEGACY_SETTINGS']==='0')expect(runtimeLegacySettings).toBe(false)
    await page.keyboard.press('Escape')
    const nodes=await page.evaluate(()=>({
      edgeRoots:document.querySelectorAll('bc-table-edge-controls').length,
      rowGrips:document.querySelectorAll('table-row-bar .handle').length,
      colGrips:document.querySelectorAll('table-col-bar .handle').length,
      oldFullscreenMenus:document.querySelectorAll('.bc-table-fullscreen-menu').length,
    }))
    await page.evaluate(()=>{(window as any).__tableToolbarPerf.restore();(window as any).__tableEdge.doc.destroy()})
    await expect(edgeUI(page)).toHaveCount(0)
    await cdp.detach()
    expect(phases.nativeSameCell.refreshMs.length).toBe(0)
    expect(phases.syntheticBurst.refreshMs.length).toBeLessThanOrEqual(2)
    expect(nodes.rowGrips).toBeLessThanOrEqual(1)
    expect(nodes.colGrips).toBeLessThanOrEqual(1)
    expect(nodes.oldFullscreenMenus).toBe(0)
    const sourceFiles=['packages/editor/blocks/table-block/table.block.ts',
      'packages/editor/blocks/table-block/widgets/table-edge-controls.component.ts']
    const result={rows,cols,runtimeBatching,runtimeLegacySettings,head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
      sourceHashes:Object.fromEntries(sourceFiles.map(path=>[path,createHash('sha256').update(readFileSync(path)).digest('hex')])),
      browser:page.context().browser()?.version(),nodes,phases}
    writeFileSync(test.info().outputPath('table-toolbar-perf.json'),JSON.stringify(result,null,2))
    console.log('TABLE_TOOLBAR_PERF',JSON.stringify({rows,cols,runtimeBatching,nodes}))
  })
}
