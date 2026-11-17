/** A model-only object directory entry. No component or geometry is retained. */
export interface SelectableObject {
  readonly id: string
  readonly flavour: BlockCraft.BlockFlavour
  readonly label: string
  readonly icon: string
  readonly parentId: string | null
  readonly parentObjectId: string | null
  readonly depth: number
  readonly isGroup: boolean
  readonly placement: 'relative' | 'absolute'
  readonly layer: 'over' | 'under'
}

export interface ObjectSelectionOptions {
  /** Model subtree. Defaults to the document root. Infrastructure nodes are omitted. */
  readonly scopeId?: string
  /** Schema-level eligibility; does not run for pointermove or text selection. */
  readonly include?: (flavour: BlockCraft.BlockFlavour, doc: BlockCraft.Doc) => boolean
  /** Called only when building/updating a directory entry. */
  readonly label?: (object: SelectableObject, props: Readonly<Record<string, unknown>>) => string
}

export type ObjectSelectionResult =
  | {readonly ok: true; readonly ids: readonly string[]}
  | {readonly ok: false; readonly reason: 'unavailable' | 'outside-scope' | 'unsupported-range' | 'empty'}

export interface ObjectNavigationOptions {
  readonly wrap?: boolean
  readonly includeGroupMembers?: boolean
}
