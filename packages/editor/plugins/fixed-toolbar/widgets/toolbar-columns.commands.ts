import {
  IColumnCountPickedEvent
} from "../../../components";
import type { ToolbarCommandContext } from "./toolbar-command-context";
interface IToolbarPopupController {
  close(restoreFocus?: boolean): void;
}
/** @internal 分栏结构命令；保存现有搬移、撤销和选区恢复语义。 */
export class ToolbarColumnsCommands {
  private get doc(): BlockCraft.Doc { return this.getDoc(); }
  constructor(private readonly getDoc: () => BlockCraft.Doc, private readonly context: Omit<ToolbarCommandContext, 'isDestroyed'>) { }

  async insertColumnsBlock(
    evt: IColumnCountPickedEvent,
    trigger: IToolbarPopupController,
  ) {
    if (this.context.isReadonly() || !this.context.getSelectionJSON()) return;
    this.context.restoreSelection();
    const selection = this.doc.selection.value;
    if (
      !this.context.isLiveSelection(selection) ||
      !this.canUseColumnPicker(selection)
    ) {
      trigger.close();
      this.context.syncToolbarState(selection);
      return;
    }

    const changed = await this.insertColumns(evt.count, selection);
    trigger.close();
    if (!changed) return;
    this.context.syncToolbarState(this.doc.selection.value);
    this.context.markForCheck();
  }

  private async insertColumns(count: number, selection: BlockCraft.Selection) {
    const safeCount = Math.max(1, Math.min(8, Math.floor(count) || 0));

    // 选区在分栏内：调整当前分栏的栏数（目标 1 栏 = 取消分栏）
    const columnsBlock = this.findColumnsAncestor(selection.firstBlock);
    if (columnsBlock) {
      return this.applyColumnCount(columnsBlock, safeCount, selection);
    }

    // 选区在分栏外：选 1 栏视为维持单栏、不处理；≥2 栏把当前选区（单块或多块）就地转成分栏
    if (safeCount < 2) return null;
    return this.convertSelectedBlocksToColumns(safeCount, selection);
  }

  /** 从给定块向上查找最近的分栏（columns）祖先块；找不到返回 null。 */
  findColumnsAncestor(
    block: BlockCraft.BlockComponent | null | undefined,
  ): BlockCraft.BlockComponent | null {
    let cur: BlockCraft.BlockComponent | null | undefined = block;
    while (cur) {
      if (cur.flavour === "columns") return cur;
      cur = cur.parentBlock;
    }
    return null;
  }

  /**
     * 调整已有分栏块的栏数：
     * - 目标 1 栏 → 取消分栏（解散为上下布局）。
     * - 目标 > 当前 → 末尾追加空栏。
     * - 目标 < 当前 → 把多余栏的内容并入最后保留的栏，再删除多余栏。
     * 列宽由分栏块的 onChildrenChange 自动按等分重算。
     */
  private applyColumnCount(
    columnsBlock: BlockCraft.BlockComponent,
    targetCount: number,
    selection: BlockCraft.Selection,
  ) {
    const current = columnsBlock.childrenLength;
    if (targetCount <= 1) return this.dissolveColumns(columnsBlock);
    if (targetCount === current) return columnsBlock;

    if (targetCount > current) {
      const newColumns = Array.from({ length: targetCount - current }, () =>
        this.doc.schemas.createSnapshot("column", []),
      );
      this.doc.crud.transact(() => {
        this.doc.crud.insertBlocks(columnsBlock.id, current, newColumns);
      });
      return columnsBlock;
    }

    // targetCount < current：把多余栏的内容并入最后保留的栏后删除；仅含空段落的栏直接丢弃
    const columnIds = [...columnsBlock.childrenIds];
    const keepLastId = columnIds[targetCount - 1];
    const removeIds = columnIds.slice(targetCount);
    this.doc.crud.transact(() => {
      for (const removeId of removeIds) {
        const removeCol = this.doc.getBlockById(removeId);
        if (removeCol && !this.isColumnEffectivelyEmpty(removeCol)) {
          const keepLen =
            this.doc.getBlockById(keepLastId)?.childrenLength ?? 0;
          this.doc.crud.moveBlocks(
            removeId,
            0,
            removeCol.childrenLength,
            keepLastId,
            keepLen,
          );
        }
        this.doc.crud.deleteBlockById(removeId);
      }
    });
    this.restoreSelectionAfterColumnShrink(selection, keepLastId);
    return columnsBlock;
  }

  private restoreSelectionAfterColumnShrink(
    selection: BlockCraft.Selection,
    fallbackColumnId: string,
  ) {
    try {
      this.doc.selection.setSelection(selection.anchor, selection.head);
    } catch {
      try {
        this.doc.selection.setCursorAtBlock(fallbackColumnId, true);
      } catch { }
    }
  }

  /**
     * 解散分栏：把分栏块内所有栏的内容按顺序平铺回分栏块所在的父级（上下布局），
     * 随后删除已清空的分栏块。
     */
  private dissolveColumns(columnsBlock: BlockCraft.BlockComponent) {
    const parent = columnsBlock.parentBlock;
    if (!parent) return null;
    const parentId = parent.id;
    const columnIds = [...columnsBlock.childrenIds];

    // 插入位置始终紧接在分栏块之前；每移走一栏内容，分栏块随之后移，insertAt 同步累加。
    let insertAt = columnsBlock.getIndexOfParent();
    let firstContentId: string | undefined;
    let movedAny = false;
    this.doc.crud.transact(() => {
      for (const colId of columnIds) {
        const col = this.doc.getBlockById(colId);
        // 仅含空段落的栏直接丢弃，不平铺出来
        if (!col || this.isColumnEffectivelyEmpty(col)) continue;
        // 必须在移动前取数：moveBlocks 会清空该栏，移动后 childrenLength 归零，
        // 直接复用会导致 insertAt 不前进、各栏内容被插到前一栏之前（顺序反转）。
        const childCount = col.childrenLength;
        if (!firstContentId) firstContentId = col.childrenIds[0];
        this.doc.crud.moveBlocks(colId, 0, childCount, parentId, insertAt);
        insertAt += childCount;
        movedAny = true;
      }
      // 全部栏都为空时：仅当分栏块是父级唯一子块（删除后会留空洞）才补一个空段落占位
      if (!movedAny && parent.childrenLength <= 1) {
        const placeholder = this.doc.schemas.createSnapshot("paragraph", []);
        this.doc.crud.insertBlocks(parentId, insertAt, [placeholder]);
        firstContentId = placeholder.id;
        insertAt += 1;
      }
      // 同一事务内 ModelGraph 仍保留搬移前的索引；使用累加后的实时位置，
      // 避免 deleteBlockById 按旧索引删除刚搬出的第一个内容块。
      this.doc.crud.deleteBlocks(parentId, insertAt, 1);
    });

    if (firstContentId) {
      this.doc.selection.selectOrSetCursorAtBlock(firstContentId, true);
    }
    return columnsBlock;
  }

  /** 判断某一栏是否"只有空段落"：无子块，或所有子块都是空文本段落 */
  private isColumnEffectivelyEmpty(
    columnBlock: BlockCraft.BlockComponent,
  ): boolean {
    const childIds = columnBlock.childrenIds;
    if (!childIds.length) return true;
    return childIds.every((id) => {
      const child = this.doc.getBlockById(id);
      if (!child || child.flavour !== "paragraph") return false;
      return this.doc.isEditable(child) && child.textLength === 0;
    });
  }

  /**
     * 行转列：把选区覆盖的同级块（≥1 个）就地包进 `count` 个并排的栏中。
     *
     * - 单块选区（光标只在一个段落内）：该块进第一栏，其余栏保留默认空段落 →
     *   当前段落原地变成分栏，而不是在下方新增空分栏。
     * - 行数 == 栏数：一栏放一块（如选 2 行选 2 栏 → 上下两行变左右两栏）。
     * - 行数 > 栏数：按顺序连续均分，靠前的栏多放一块。
     * - 行数 < 栏数：靠前的栏每栏一块，多出来的空栏保留默认空段落。
     *
     * 仅当选中的块同属一个父块、可作为 column 子块、且父块允许放置 columns 时才生效；
     * 否则返回 null（不创建分栏）。
     */
  private convertSelectedBlocksToColumns(
    count: number,
    selection: BlockCraft.Selection,
  ) {
    const targets = this.resolveColumnConversionTargets(selection);
    if (!targets) return null;
    const { blocks, parent } = targets;

    // 计算每栏分得的块数（连续均分，余数分给靠前的栏）
    const total = blocks.length;
    const base = Math.floor(total / count);
    const remainder = total % count;
    const takes = Array.from(
      { length: count },
      (_, c) => base + (c < remainder ? 1 : 0),
    );

    const columnsSnapshot = this.doc.schemas.createSnapshot("columns", [count]);
    const columnSnapshots = (columnsSnapshot as any).children as any[];
    // 接收块的栏清空默认段落；空栏保留默认段落以满足列容器非空约束
    takes.forEach((take, c) => {
      if (take > 0 && columnSnapshots[c]) columnSnapshots[c].children = [];
    });

    const parentId = parent.id;
    const firstIndex = blocks[0].getIndexOfParent();
    const firstBlockId = blocks[0].id;

    // 插入 columns 后，源块整体后移一位，落在 [firstIndex + 1, ...) 的连续区间。
    // 预先算出每栏对应的源块起始位置。
    const starts: number[] = [];
    let acc = firstIndex + 1;
    for (let c = 0; c < count; c++) {
      starts.push(acc);
      acc += takes[c];
    }

    // 第一笔事务先插入 columns 块，待 VM 物化出 column 子块后，
    // 第二笔事务再把源块移入对应栏（与 dnd.service 的分栏创建保持一致）。
    this.doc.crud.transact(() => {
      this.doc.crud.insertBlocks(parentId, firstIndex, [columnsSnapshot]);
    });
    this.doc.crud.transact(() => {
      // 自右向左搬移：每次移走的都是当前末段，不会影响尚未搬移的靠前块的索引。
      for (let c = count - 1; c >= 0; c--) {
        const take = takes[c];
        if (take <= 0) continue;
        const colId = columnSnapshots[c]?.id;
        if (!colId) continue;
        this.doc.crud.moveBlocks(parentId, starts[c], take, colId, 0);
      }
    });

    this.doc.selection.selectOrSetCursorAtBlock(firstBlockId, true);
    return columnsSnapshot;
  }

  canUseColumnPicker(selection: BlockCraft.Selection | null) {
    if (!this.context.isLiveSelection(selection)) return false;
    if (this.context.isReadonlySelection(selection)) return false;
    if (selection.getTableCellSelection?.()) return false;
    if (selection.collapsed && selection.start.type !== "text") return false;
    if (this.findColumnsAncestor(selection.firstBlock)) return true;
    return this.resolveColumnConversionTargets(selection) !== null;
  }

  /** 分栏搬移完整块，不应复用标题/列表转换的纯文本限制。 */
  private resolveColumnConversionTargets(selection: BlockCraft.Selection) {
    const columnSchema = this.doc.schemas.get("column", false);
    if (!columnSchema || this.context.isReadonlySelection(selection)) return null;

    const ids = this.context.getSelectedBlockIds(selection);
    if (!ids.length) return null;
    const blocks: BlockCraft.BlockComponent[] = [];
    for (const id of ids) {
      let block: BlockCraft.BlockComponent;
      try {
        // Undo can restore a model range before all intermediate views mount.
        block = this.doc.getBlockById(id);
      } catch {
        return null;
      }
      if (!block) return null;
      blocks.push(block);
    }
    const parent = blocks[0]?.parentBlock;
    if (!parent || !this.doc.canInsertChild(parent.id, "columns")) return null;

    // 只读取一次同级列表，避免逐块 getIndexOfParent 重复复制和扫描父级。
    const siblings = parent.childrenIds;
    const firstIndex = siblings.indexOf(blocks[0].id);
    // 搬移算法按连续区间操作，缺失视图或跨父级时不能仅转换部分选区。
    if (
      firstIndex < 0 ||
      !blocks.every((block, index) =>
        block &&
        block.parentId === parent.id &&
        siblings[firstIndex + index] === block.id &&
        this.doc.schemas.isValidChildren(block.flavour, columnSchema),
      )
    ) return null;

    return { blocks, parent };
  }
}
