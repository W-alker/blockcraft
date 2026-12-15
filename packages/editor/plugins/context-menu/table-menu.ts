import {getTableModelProjection, resolveTableCellSelectionTarget, type TableCellSelectionIntent} from '../../framework/modules/table';
import {fixTable, mergeTableCells, unMergeTableCell} from '../../blocks/table-block/callback';
import {nextTick} from '../../global';
import type {ObjectContextMenuItem} from './object-menu';

/** @internal Table commands are independent of floating-toolbar visibility. */
export type TableContextMenuAction = 'table-merge' | 'table-split' | 'table-row-before' | 'table-row-after' |
  'table-col-before' | 'table-col-after' | 'table-delete-rows' | 'table-delete-cols' | 'table-delete' |
  'table-row-head' | 'table-col-head' | 'table-fit-width' | 'table-equal-width' | 'table-smart-width' |
  'table-auto-width' | 'table-fullscreen' | 'table-repair' |
  `table-align:${'left' | 'center' | 'right'}` | `table-valign:${'top' | 'middle' | 'bottom'}`;

/** @internal Uses the existing context-menu presentation, including hover submenus. */
export interface TableContextMenuItem extends Omit<ObjectContextMenuItem, 'action' | 'children'> {
  action?: TableContextMenuAction;
  csIcon?: string;
  children?: readonly TableContextMenuItem[];
}

/** @internal Stable model identities, never cached row/column indexes. */
export interface TableMenuContext {
  tableId: string;
  cells?: TableCellSelectionIntent;
  structureOnly?: true;
}

export class TableContextMenuController {
  constructor(private readonly doc: BlockCraft.Doc) {}

  resolve(selection: BlockCraft.Selection | null): TableMenuContext | null {
    const cells = selection?.getTableCellSelection();
    if (cells) return {tableId: cells.tableId, cells};
    if (!selection?.isInSameBlock || selection.anchor.type !== 'selected' || selection.head.type !== 'selected') return null;
    const tableId = selection.anchor.blockId;
    return this.doc.model.getFlavour(tableId) === 'table' ? {tableId} : null;
  }

  /** Keep text/clipboard selection intact; only structural commands use this cell. */
  resolveCell(selection: BlockCraft.Selection | null, pointBlockId?: string | null): TableMenuContext | null {
    if (!selection) return null;
    const text = selection.anchor.type === 'text' && selection.head.type === 'text';
    const selectedCell = selection.isInSameBlock && selection.anchor.type === 'selected' && selection.head.type === 'selected'
      && this.doc.model.getFlavour(selection.anchor.blockId) === 'table-cell';
    if (!text && !selectedCell) return null;
    const cellId = this.cellOwner(selection.collapsed && pointBlockId ? pointBlockId : selection.anchor.blockId);
    if (!cellId || (!selection.collapsed && this.cellOwner(selection.head.blockId) !== cellId)) return null;
    const rowId = this.doc.model.getParentId(cellId);
    const tableId = rowId && this.doc.model.getParentId(rowId);
    if (!tableId || this.doc.model.getFlavour(tableId) !== 'table') return null;
    return {tableId, cells: {tableId, anchorCellId: cellId, headCellId: cellId}, structureOnly: true};
  }

  private cellOwner(blockId: string): string | null {
    for (let id: string | null = blockId; id; id = this.doc.model.getParentId(id)) {
      if (this.doc.model.getFlavour(id) === 'table-cell') return id;
    }
    return null;
  }

  private live(context: TableMenuContext) {
    if (!this.doc.model.exists(context.tableId)) return null;
    const table = this.doc.vm.get(context.tableId)?.instance as BlockCraft.IBlockComponents['table'] | undefined;
    if (table?.flavour !== 'table') return null;
    const target = context.cells ? resolveTableCellSelectionTarget(this.doc, context.cells) : null;
    if (context.cells && !target) return null;
    const cells = target?.visibleCellIds.map(id => this.doc.vm.get(id)?.instance as BlockCraft.IBlockComponents['table-cell']) ?? [];
    if (cells.some(cell => !cell)) return null;
    return {table, target, cells};
  }

  private writable(live: NonNullable<ReturnType<TableContextMenuController['live']>>) {
    const selection = this.doc.selection.value;
    return !this.doc.isReadonly && !live.table.isReadonly && !live.cells.some(cell => cell.isReadonly) &&
      !!selection && !this.doc.readonlyManager.isSelectionReadonly(selection);
  }

  items(context: TableMenuContext | null): TableContextMenuItem[] {
    const live = context && this.live(context);
    if (!live) return [];
    const {table, target, cells} = live;
    const fullscreen: TableContextMenuItem = {id:'table-fullscreen', label:table.isFullscreen ? '退出全屏' : '全屏', icon:'bc_arrow-expand', action:'table-fullscreen'};
    if (!this.writable(live)) return context!.cells ? [] : [fullscreen];
    const headers: TableContextMenuItem[] = [];
    if (target && target.rectangle.start[0] === 0 && target.rectangle.end[0] === 0 && target.rectangle.start[1] === 0 && target.rectangle.end[1] === table.colLength-1)
      headers.push({id:'table-row-head', label:table.props.rowHead ? '取消标题行' : '设为标题行', icon:'bc_biaotihang', active:!!table.props.rowHead, action:'table-row-head'});
    if (target && target.rectangle.start[1] === 0 && target.rectangle.end[1] === 0 && target.rectangle.start[0] === 0 && target.rectangle.end[0] === table.rowLength-1)
      headers.push({id:'table-col-head', label:table.props.colHead ? '取消标题列' : '设为标题列', icon:'bc_biaotilie', active:!!table.props.colHead, action:'table-col-head'});
    if (!target) return [
      {id:'table-repair',label:'修复表格',icon:'bc_xiufubiaoge',action:'table-repair'},
      {id:'table-width',label:'列宽调整',icon:'bc_zidongliekuan',children:[
        {id:'table-fit-width',label:'适应宽度',action:'table-fit-width'},
        {id:'table-equal-width',label:'均分列宽',action:'table-equal-width'},
        {id:'table-smart-width',label:'智能调整列宽',action:'table-smart-width'},
      ]},
      {id:'table-auto-width',label:table.isAutoColumnWidth ? '关闭自动列宽' : '自动列宽',icon:'bc_zidongliekuan1',active:table.isAutoColumnWidth,action:'table-auto-width'},
      ...headers, fullscreen,
      {id:'table-delete',label:'删除表格',icon:'bc_shanchu-2',danger:true,separatorBefore:true,action:'table-delete'},
    ];
    const merged = cells.length === 1 && ((cells[0].props.rowspan ?? 1) > 1 || (cells[0].props.colspan ?? 1) > 1);
    const items: TableContextMenuItem[] = [
      {id:'table-merge',label:merged ? '拆分单元格' : '合并单元格',icon:'bc_hebingdanyuange1',active:merged,disabled:!merged && cells.length < 2,action:merged ? 'table-split' : 'table-merge'},
      {id:'table-insert',label:'插入行/列',csIcon:'add-circle',children:[
        {id:'table-row-before',label:'上方插入行',icon:'bc_shangjiantou-jia',action:'table-row-before'},
        {id:'table-row-after',label:'下方插入行',icon:'bc_xiajiantou-jia',action:'table-row-after'},
        {id:'table-col-before',label:'左侧插入列',icon:'bc_zuojiantou-jia',action:'table-col-before'},
        {id:'table-col-after',label:'右侧插入列',icon:'bc_youjiantou-jia',action:'table-col-after'},
      ]},
      {id:'table-align',label:'对齐方式',icon:'bc_zuoduiqi',children:[
        {id:'table-align-left',label:'左对齐',icon:'bc_zuoduiqi',action:'table-align:left'},
        {id:'table-align-center',label:'居中对齐',icon:'bc_juzhongduiqi',action:'table-align:center'},
        {id:'table-align-right',label:'右对齐',icon:'bc_youduiqi',action:'table-align:right'},
        {id:'table-valign-top',label:'顶部对齐',icon:'bc_dingbuduiqi',separatorBefore:true,action:'table-valign:top'},
        {id:'table-valign-middle',label:'垂直居中',icon:'bc_juzhongduiqi1',action:'table-valign:middle'},
        {id:'table-valign-bottom',label:'底部对齐',icon:'bc_dibuduiqi',action:'table-valign:bottom'},
      ]}, ...headers,
      {id:'table-delete-rows',label:'删除行',csIcon:'table-row-delete',danger:true,separatorBefore:true,action:'table-delete-rows'},
      {id:'table-delete-cols',label:'删除列',csIcon:'table-column-delete',danger:true,action:'table-delete-cols'},
    ];
    return context!.structureOnly
      ? items.filter(item => item.id === 'table-insert' || item.id === 'table-delete-rows' || item.id === 'table-delete-cols')
      : items;
  }

  async execute(action: TableContextMenuAction, context: TableMenuContext): Promise<boolean> {
    const live = this.live(context);
    if (!live) return false;
    const {table, target, cells} = live;
    if (action === 'table-fullscreen' && !context.cells) {table.toggleFullscreen(); return true;}
    if (!this.writable(live)) return false;
    if (!this.items(context).some(item => item.action === action && !item.disabled || item.children?.some(child => child.action === action && !child.disabled))) return false;
    if (action === 'table-fit-width') {await table.fitColumnWidths(); return true;}
    if (action === 'table-smart-width') {await table.optimizeColumnWidths(); return true;}
    this.doc.crud.undoManager.captureUndoItem(() => {
      if (action === 'table-row-head') table.toggleHeaderRow();
      else if (action === 'table-col-head') table.toggleHeaderColumn();
      else if (action === 'table-auto-width') table.setAutoColumnWidths(!table.isAutoColumnWidth);
      else if (action === 'table-equal-width') table.setEqualColumnWidths();
      else if (action === 'table-repair') fixTable.call(table);
      else if (action === 'table-delete') this.doc.crud.deleteBlockById(table.id);
      else if (target) {
        const {start,end}=target.rectangle;
        if (action === 'table-merge') mergeTableCells.call(table,[...start],[...end]);
        else if (action === 'table-split') unMergeTableCell.call(table,cells[0]);
        else if (action === 'table-row-before') table.addRow(start[0]);
        else if (action === 'table-row-after') table.addRow(end[0]+1);
        else if (action === 'table-col-before') table.addColumn(start[1]);
        else if (action === 'table-col-after') table.addColumn(end[1]+1);
        else if (action === 'table-delete-rows') table.deleteRows(start[0],end[0]-start[0]+1);
        else if (action === 'table-delete-cols') table.deleteColumns(start[1],end[1]-start[1]+1);
        else if (action.startsWith('table-align:') || action.startsWith('table-valign:')) {
          const horizontal=action.startsWith('table-align:'),value=action.split(':')[1];
          const props=horizontal ? {textAlign:value === 'left' ? undefined : value as 'center' | 'right'}
            : {verticalAlign:value as 'top' | 'middle' | 'bottom'};
          this.doc.crud.transact(()=>cells.forEach(cell=>cell.updateProps(props)));
        }
      }
    });
    if (action === 'table-merge' || action === 'table-split') table.finishEdgeCellAction();
    if (target && (action === 'table-delete-rows' || action === 'table-delete-cols')) {
      const afterSelection=this.doc.selection.value;
      await nextTick();
      if (this.doc.model.exists(table.id) && this.doc.selection.value === afterSelection) {
        const row=Math.min(target.rectangle.start[0],table.rowLength-1),col=Math.min(target.rectangle.start[1],table.colLength-1);
        const grid=getTableModelProjection(this.doc,table.id).grid;
        const cellId=(grid.isStructurallyUsable ? grid.getMasterCellIdAt(row,col) : null)
          ?? table.getCellByCoordinate(row,col)?.id;
        if (cellId) this.doc.selection.setTableCellSelection(table.id,cellId);
      }
    }
    return true;
  }
}
