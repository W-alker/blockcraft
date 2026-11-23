import {expect,test,type Page} from '@playwright/test';
import {setupTableEdge,edgeMenu} from './helpers/table-edge';

const context=(page:Page)=>page.locator('bc-editor-context-menu');
async function select(page:Page,start=[1,1],end=[2,2]) {
  await page.evaluate(({start,end})=>{
    const {doc,table}=(window as any).__tableEdge;
    doc.selection.setTableCellSelection(table,table.getCellByCoordinate(...start),table.getCellByCoordinate(...end));
  },{start,end});
}
async function right(page:Page,row=2,col=2) {
  await page.locator('[data-block-id="table-edge-test"] tbody > tr').nth(row).locator('td').nth(col).click({button:'right',position:{x:24,y:24}});
  await expect(context(page)).toBeVisible();
}
const undo=(page:Page)=>page.evaluate(()=> (window as any).__tableEdge.doc.crud.undoManager.undo());

test('区域工具条的两个删除入口使用专用图标，删除覆盖列和撤销保持宽度',async({page})=>{
  const table=await setupTableEdge(page);
  await select(page);
  await expect(edgeMenu(page).getByRole('button',{name:'删除行',exact:true}).locator('.csicon-table-row-delete')).toBeVisible();
  await expect(edgeMenu(page).getByRole('button',{name:'删除列',exact:true}).locator('.csicon-table-column-delete')).toBeVisible();
  await page.locator('#table-edge-viewport').screenshot({path:test.info().outputPath('range-delete-toolbar.png')});
  await edgeMenu(page).getByRole('button',{name:'删除列',exact:true}).click();
  await expect(table.locator('tbody > tr').first().locator('td')).toHaveCount(2);
  await expect(table.locator('tbody > tr').first().locator('td').last()).toContainText('1:4');
  await undo(page);
  await expect(table.locator('tbody > tr').first().locator('td')).toHaveCount(4);
  expect(await page.evaluate(()=> (window as any).__tableEdge.table.props.colWidths)).toEqual([135,135,135,135]);
  await select(page,[0,0],[3,3]);
  await edgeMenu(page).getByRole('button',{name:'删除行',exact:true}).click();
  await expect(table).toHaveCount(0);
  await undo(page);await expect(table).toBeVisible();
});

test('区域右键保留模型选区，删除整行并支持一次撤销',async({page})=>{
  const table=await setupTableEdge(page,{contextMenu:true});
  await select(page);
  const before=await page.evaluate(()=> (window as any).__tableEdge.doc.selection.value.toJSON());
  await right(page);
  expect(await page.evaluate(()=> (window as any).__tableEdge.doc.selection.value.toJSON())).toEqual(before);
  await expect(context(page).getByRole('menuitem',{name:'删除行',exact:true}).locator('.csicon-table-row-delete')).toBeVisible();
  await expect(context(page).getByRole('menuitem',{name:'删除列',exact:true})).toBeVisible();
  await expect(context(page).getByRole('menuitem',{name:'合并单元格',exact:true})).toBeVisible();
  await page.locator('#table-edge-viewport').screenshot({path:test.info().outputPath('cell-range-context.png')});
  await context(page).getByRole('menuitem',{name:'删除行',exact:true}).click();
  await expect(table.locator('tbody > tr')).toHaveCount(2);
  await expect(table.locator('tbody > tr').first()).toContainText('1:1');
  await expect(table.locator('tbody > tr').last()).toContainText('4:1');
  await undo(page);await expect(table.locator('tbody > tr')).toHaveCount(4);
  await select(page);await right(page);
  await page.evaluate(()=>{const {doc,table}=(window as any).__tableEdge;doc.setBlockReadonly(table,true)});
  await context(page).getByRole('menuitem',{name:'删除行',exact:true}).click();
  await expect(table.locator('tbody > tr')).toHaveCount(4);
});

test('右键的合并拆分和hover对齐菜单复用现有事务，关闭浮动条仍可操作',async({page})=>{
  const table=await setupTableEdge(page,{contextMenu:true});
  await page.evaluate(()=> (window as any).__tableEdge.doc.interaction.setOverrides({plugins:{tableToolbar:{enabled:false}}}));
  await select(page,[0,0],[1,1]);await right(page,1,1);
  await context(page).getByRole('menuitem',{name:'合并单元格',exact:true}).click();
  await expect(table.locator('tbody > tr').first().locator('td').first()).toHaveAttribute('colspan','2');
  await select(page,[0,0],[0,0]);await right(page,0,0);
  await context(page).getByRole('menuitem',{name:'拆分单元格',exact:true}).click();
  await expect.poll(()=>table.locator('tbody > tr').first().locator('td').first().getAttribute('colspan')).not.toBe('2');
  await select(page,[0,0],[1,1]);await right(page,1,1);
  await context(page).getByRole('menuitem',{name:'对齐方式',exact:true}).hover();
  const submenu=page.getByRole('menu',{name:'对齐方式',exact:true});
  await expect(submenu).toBeVisible();
  await submenu.getByRole('menuitem',{name:'居中对齐',exact:true}).click();
  expect(await page.evaluate(()=>{const {table}=(window as any).__tableEdge;return [0,1].flatMap(r=>[0,1].map(c=>table.getCellByCoordinate(r,c).props.textAlign))})).toEqual(['center','center','center','center']);
  await undo(page);
  expect(await page.evaluate(()=> (window as any).__tableEdge.table.getCellByCoordinate(0,0).props.textAlign)).not.toBe('center');
  await select(page,[0,0],[1,1]);await right(page,1,1);
  await context(page).getByRole('menuitem',{name:'插入行/列',exact:true}).hover();
  await page.getByRole('menu',{name:'插入行/列',exact:true}).getByRole('menuitem',{name:'下方插入行',exact:true}).click();
  await expect(table.locator('tbody > tr')).toHaveCount(5);
  await expect(table.locator('tbody > tr').nth(3)).toContainText('3:1');
  await undo(page);await expect(table.locator('tbody > tr')).toHaveCount(4);
});

test('单元格文字右键提供四向插入及删除行列，操作针对右键格且一次撤销恢复',async({page})=>{
  const table=await setupTableEdge(page,{contextMenu:true});
  const rows=table.locator('tbody > tr'),cols=rows.first().locator('td');
  for (const action of ['上方插入行','下方插入行','左侧插入列','右侧插入列','删除行','删除列']) {
    await rows.first().locator('.paragraph-block').first().click();
    const before=await page.evaluate(()=> (window as any).__tableEdge.doc.selection.value.toJSON());
    await right(page,1,1);
    expect(await page.evaluate(()=> (window as any).__tableEdge.doc.selection.value.toJSON())).toEqual(before);
    await expect(context(page).getByRole('menuitem',{name:/^复制/})).toBeDisabled();
    await expect(context(page).getByRole('menuitem',{name:'合并单元格',exact:true})).toHaveCount(0);
    if (action.includes('插入')) {
      await context(page).getByRole('menuitem',{name:'插入行/列',exact:true}).hover();
      await page.getByRole('menu',{name:'插入行/列',exact:true}).getByRole('menuitem',{name:action,exact:true}).click();
    } else await context(page).getByRole('menuitem',{name:action,exact:true}).click();
    const isRow=action.endsWith('行'),deleting=action.startsWith('删除');
    await expect(isRow?rows:cols).toHaveCount(deleting?3:5);
    // 原第一行/列保留；定位到右键格而非旧光标所在的 A1。
    await expect(rows.first().locator('td').first()).toContainText('1:1');
    if (deleting) await expect(isRow?rows.nth(1):cols.nth(1)).toContainText(isRow?'3:1':'1:3');
    else {
      const index=action.startsWith('上方')||action.startsWith('左侧')?1:2;
      await expect(isRow?rows.nth(index):cols.nth(index)).toHaveText(/^[\u200b-\u200d]*$/);
    }
    await undo(page);await expect(rows).toHaveCount(4);await expect(cols).toHaveCount(4);
    expect(await page.evaluate(()=> (window as any).__tableEdge.doc.selection.value.toJSON())).toEqual(before);
    expect(await page.evaluate(()=> (window as any).__tableEdge.table.props.colWidths)).toEqual([135,135,135,135]);
  }
});

test('没有光标时右键单元格留白也能插入行列',async({page})=>{
  const table=await setupTableEdge(page,{contextMenu:true});
  await page.evaluate(()=> (window as any).__tableEdge.doc.selection.blur());
  const cell=table.locator('tbody > tr').nth(1).locator('td').nth(1),box=(await cell.boundingBox())!;
  await cell.click({button:'right',position:{x:7,y:box.height-3}});
  await expect(context(page).getByRole('menuitem',{name:'插入行/列',exact:true})).toBeVisible();
  await context(page).getByRole('menuitem',{name:'插入行/列',exact:true}).hover();
  await page.getByRole('menu',{name:'插入行/列',exact:true}).getByRole('menuitem',{name:'下方插入行',exact:true}).click();
  await expect(table.locator('tbody > tr')).toHaveCount(5);
  await expect(table.locator('tbody > tr').nth(1)).toContainText('2:1');
  await expect(table.locator('tbody > tr').nth(3)).toContainText('3:1');
  await undo(page);await expect(table.locator('tbody > tr')).toHaveCount(4);
});

test('格内文字范围和键盘菜单保留文本语义，锁定目标和跨格文字范围不提供结构动作',async({page})=>{
  const table=await setupTableEdge(page,{contextMenu:true});
  await table.locator('.paragraph-block').first().click();
  await page.evaluate(()=>{
    const {doc,table}=(window as any).__tableEdge,block=table.getCellByCoordinate(1,1).firstChildren;
    doc.selection.setSelection({blockId:block.id,type:'text',offset:0},{blockId:block.id,type:'text',offset:3});
  });
  const before=await page.evaluate(()=> (window as any).__tableEdge.doc.selection.value.toJSON());
  await right(page,1,1);
  await expect(context(page).getByRole('menuitem',{name:/^复制/})).toBeEnabled();
  await expect(context(page).getByRole('menuitem',{name:'删除行',exact:true})).toBeVisible();
  expect(await page.evaluate(()=> (window as any).__tableEdge.doc.selection.value.toJSON())).toEqual(before);
  await page.locator('#table-edge-viewport').screenshot({path:test.info().outputPath('cell-text-context.png')});
  await page.keyboard.press('Escape');
  expect(await page.evaluate(()=> (window as any).__tableEdge.doc.selection.value.toJSON())).toEqual(before);
  await table.locator('tbody > tr').nth(1).locator('td').nth(1).dispatchEvent('contextmenu',{bubbles:true});
  await expect(context(page).getByRole('menuitem',{name:'插入行/列',exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{
    const {doc,table}=(window as any).__tableEdge;
    doc.selection.setSelection({blockId:table.getCellByCoordinate(0,0).firstChildren.id,type:'text',offset:0},
      {blockId:table.getCellByCoordinate(1,1).firstChildren.id,type:'text',offset:3});
  });
  await right(page,1,1);
  await expect(context(page).getByRole('menuitem',{name:'删除行',exact:true})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await table.locator('.paragraph-block').first().click();
  await page.evaluate(()=>{const {doc,table}=(window as any).__tableEdge;doc.setBlockReadonly(table.getCellByCoordinate(1,1),true)});
  await right(page,1,1);
  await expect(context(page).getByRole('menuitem',{name:'删除行',exact:true})).toHaveCount(0);
  await expect(context(page).getByRole('menuitem',{name:'插入行/列',exact:true})).toHaveCount(0);
});

test('合并单元格右键按完整跨度插入删除行列，执行时按稳定ID重定位',async({page})=>{
  const table=await setupTableEdge(page,{contextMenu:true});
  await select(page,[1,1],[2,2]);
  await edgeMenu(page).getByRole('button',{name:'合并单元格',exact:true}).click();
  await page.keyboard.press('Escape');
  const merged=table.locator('tbody > tr').nth(1).locator('td').nth(1);
  for (const action of ['下方插入行','右侧插入列','删除行','删除列']) {
    await merged.locator('.paragraph-block').first().click();await right(page,1,1);
    if (action.includes('插入')) {
      await context(page).getByRole('menuitem',{name:'插入行/列',exact:true}).hover();
      await page.getByRole('menu',{name:'插入行/列',exact:true}).getByRole('menuitem',{name:action,exact:true}).click();
    } else await context(page).getByRole('menuitem',{name:action,exact:true}).click();
    const row=action.endsWith('行');
    await expect(row?table.locator('tbody > tr'):table.locator('tbody > tr').first().locator('td')).toHaveCount(action.includes('插入')?5:2);
    if (action.includes('插入')) await expect(row?table.locator('tbody > tr').last():table.locator('tbody > tr').first().locator('td').last()).toContainText(row?'4:1':'1:4');
    await undo(page);
    await expect(merged).toHaveAttribute('rowspan','2');await expect(merged).toHaveAttribute('colspan','2');
  }
  await merged.locator('.paragraph-block').first().click();await right(page,1,1);
  await page.evaluate(()=>{const {doc,table}=(window as any).__tableEdge;doc.crud.insertBlockSnapshots(table.id,0,[doc.schemas.createSnapshot('table',[1,table.colLength]).children[0]])});
  await context(page).getByRole('menuitem',{name:'删除行',exact:true}).click();
  await expect(table.locator('tbody > tr')).toHaveCount(3);
  await expect(table.locator('tbody > tr').nth(1)).toContainText('1:1');
  await expect(table.locator('tbody > tr').last()).toContainText('4:1');
});

test('整表右键显示表格设置，格内右键仅补行列结构动作；只读仅保留阅读动作',async({page})=>{
  const table=await setupTableEdge(page,{contextMenu:true});
  await table.locator('.paragraph-block').first().click();await right(page,0,0);
  await expect(context(page).getByRole('menuitem',{name:'删除行',exact:true})).toBeVisible();
  await expect(context(page).getByRole('menuitem',{name:'列宽调整',exact:true})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{const {doc,table}=(window as any).__tableEdge;doc.selection.selectBlock(table)});
  await right(page,1,1);
  await expect(context(page).getByRole('menuitem',{name:'删除表格',exact:true})).toBeVisible();
  await expect(context(page).getByRole('menuitem',{name:'设为标题行',exact:true})).toHaveCount(0);
  await expect(context(page).getByRole('menuitem',{name:'设为标题列',exact:true})).toHaveCount(0);
  await context(page).getByRole('menuitem',{name:'列宽调整',exact:true}).hover();
  await expect(page.getByRole('menu',{name:'列宽调整',exact:true}).getByRole('menuitem',{name:'均分列宽',exact:true})).toBeVisible();
  await page.locator('#table-edge-viewport').screenshot({path:test.info().outputPath('whole-table-context.png')});
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{const {doc,table}=(window as any).__tableEdge;doc.toggleReadonly(true);doc.selection.selectBlock(table)});
  await right(page,1,1);
  await expect(context(page).getByRole('menuitem',{name:'删除表格',exact:true})).toHaveCount(0);
  await context(page).getByRole('menuitem',{name:'全屏',exact:true}).click();
  await expect(table).toHaveClass(/is-fullscreen/);
  await page.getByRole('button',{name:'退出全屏',exact:true}).click();
});

test('标题入口只接受完整单一首行或首列，部分区域和多行列隐藏',async({page})=>{
  const table=await setupTableEdge(page,{contextMenu:true});
  for(const [endRow,endCol] of [[0,1],[1,3],[3,1]]) {
    await select(page,[0,0],[endRow,endCol]);
    await expect(edgeMenu(page).getByRole('button',{name:'设为标题行',exact:true})).toHaveCount(0);
    await expect(edgeMenu(page).getByRole('button',{name:'设为标题列',exact:true})).toHaveCount(0);
    await right(page,endRow,endCol);
    await expect(context(page).getByRole('menuitem',{name:'设为标题行',exact:true})).toHaveCount(0);
    await expect(context(page).getByRole('menuitem',{name:'设为标题列',exact:true})).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
  await select(page,[0,0],[0,3]);
  await expect(edgeMenu(page).getByRole('button',{name:'设为标题行',exact:true})).toBeVisible();
  await right(page,0,2);
  await context(page).getByRole('menuitem',{name:'设为标题行',exact:true}).click();
  await expect(table).toHaveClass(/row-head/);await undo(page);
  await select(page,[0,0],[3,0]);
  await expect(edgeMenu(page).getByRole('button',{name:'设为标题列',exact:true})).toBeVisible();
  await expect(edgeMenu(page).getByRole('button',{name:'设为标题行',exact:true})).toHaveCount(0);
  await right(page,2,0);
  await context(page).getByRole('menuitem',{name:'设为标题列',exact:true}).click();
  await expect(table).toHaveClass(/col-head/);await undo(page);
});

test('右键菜单打开后结构变化按稳定单元格ID重定位，删除不误伤前面的行',async({page})=>{
  const table=await setupTableEdge(page,{contextMenu:true});
  await select(page);await right(page);
  await page.evaluate(()=>{const {doc,table}=(window as any).__tableEdge;doc.crud.insertBlockSnapshots(table.id,0,[doc.schemas.createSnapshot('table',[1,table.colLength]).children[0]])});
  await context(page).getByRole('menuitem',{name:'删除行',exact:true}).click();
  await expect(table.locator('tbody > tr')).toHaveCount(3);
  await expect(table.locator('tbody > tr').nth(1)).toContainText('1:1');
  await expect(table.locator('tbody > tr').last()).toContainText('4:1');
});
