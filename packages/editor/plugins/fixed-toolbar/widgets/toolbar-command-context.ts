import type {ISelectionJSON} from "../../../framework";

/** @internal 工具栏命令需要的选区、权限和视图通知能力。 */
export interface ToolbarCommandContext {
  isReadonly(): boolean;
  isDestroyed(): boolean;
  getSelectionJSON(): ISelectionJSON | null;
  restoreSelection(): void;
  isLiveSelection(selection: BlockCraft.Selection | null | undefined): selection is BlockCraft.Selection;
  isReadonlySelection(selection: BlockCraft.Selection): boolean;
  getSelectedBlockIds(selection: BlockCraft.Selection): string[];
  syncToolbarState(selection: BlockCraft.Selection | null): void;
  markForCheck(): void;
}
