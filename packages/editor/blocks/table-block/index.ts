import { NoEditableBlockNative, BlockNodeType, IBlockProps, IBlockSnapshot } from "../../framework";
import {
  createTableBlockSnapshot,
  createTableCellBlockSnapshot,
  createTableRowBlockSnapshot,
} from '@ccc/blockcraft/framework/block-std/primitives';
import { TableBlockComponent } from "./table.block";
import { IBlockSchemaOptions } from "../../framework/block-std/schema/block-schema";
import { TableRowBlockComponent } from "./table-row.block";
import { TableCellBlockComponent } from "./table-cell.block";

export * from './agent'

export interface TableBlockModel extends NoEditableBlockNative {
  flavour: 'table',
  props: {
    colHead?: boolean
    rowHead?: boolean
    colWidths: number[]
    /** 原生持续自适应；缺省/null 使用保存的手动列宽。 */
    columnSizing?: 'auto' | null
  }
}

export interface TableRowBlockModel extends NoEditableBlockNative {
  flavour: 'table-row',
  props: {
    height?: number
  }
}

export interface TableCellBlockModel extends NoEditableBlockNative {
  flavour: 'table-cell',
  props: {
    backColor?: string | null
    color?: string | null
    verticalAlign: 'top' | 'middle' | 'bottom'
    rowspan?: number | null
    colspan?: number | null
    display?: null | 'none'
  } & IBlockProps,
}

export const TableBlockSchema: IBlockSchemaOptions<TableBlockModel> = {
  flavour: 'table',
  nodeType: BlockNodeType.block,
  component: TableBlockComponent,
  createSnapshot: (rows = 3, cells = 3, values?: readonly (readonly string[])[]) =>
    createTableBlockSnapshot(rows, cells, values) as IBlockSnapshot<TableBlockModel['props'], TableBlockModel['meta']>,
  metadata: {
    version: 1.0,
    label: '表格',
    description: '使用行列结构整理数据',
    includeChildren: ['table-row'],
    icon: "bc_icn bc_column-vertical",
    svgIcon: "bc_column-vertical",
    selectionScope: 'table',
  }
}

export const TableRowBlockSchema: IBlockSchemaOptions<TableRowBlockModel> = {
  flavour: 'table-row',
  nodeType: BlockNodeType.block,
  component: TableRowBlockComponent,
  createSnapshot: (cellCount) =>
    createTableRowBlockSnapshot(cellCount) as IBlockSnapshot<TableRowBlockModel['props'], TableRowBlockModel['meta']>,
  metadata: {
    version: 1.0,
    label: '表格行',
    description: '承载一行表格单元格',
    includeChildren: ['table-cell'],
    isLeaf: true,
  }
}

export const TableCellBlockSchema: IBlockSchemaOptions<TableCellBlockModel> = {
  flavour: 'table-cell',
  nodeType: BlockNodeType.block,
  component: TableCellBlockComponent,
  createSnapshot: () =>
    createTableCellBlockSnapshot() as IBlockSnapshot<TableCellBlockModel['props'], TableCellBlockModel['meta']>,
  metadata: {
    version: 1.0,
    label: '表格单元格',
    description: '承载单元格中的块内容',
    excludeChildren: ['table*', '*-embed', 'mermaid*', 'column*'],
    isLeaf: true,
    renderUnit: true,
  }
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      table: TableBlockComponent
      'table-row': TableRowBlockComponent,
      'table-cell': TableCellBlockComponent
    }

    interface IBlockCreateParameters {
      table: [number, number, (readonly (readonly string[])[])?]
      'table-row': [number]
      'table-cell': [string?]
    }
  }
}
