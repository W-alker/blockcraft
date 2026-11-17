import {BehaviorSubject, Observable, Subject, Subscription} from 'rxjs'
import type {ObjectNavigationOptions, ObjectSelectionOptions, ObjectSelectionResult, SelectableObject} from './types'

export * from './types'

const EMPTY_IDS: readonly string[] = Object.freeze([])
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i])

/** Optional, headless object queries/commands over the canonical document model. */
export class ObjectSelectionController {
  private readonly subscriptions = new Subscription()
  private readonly directoryChanges = new Subject<readonly SelectableObject[]>()
  private readonly selectedState = new BehaviorSubject<readonly string[]>(EMPTY_IDS)
  readonly selectionChanges$ = this.selectedState.asObservable()
  private entries: readonly SelectableObject[] = Object.freeze([])
  private index = new Map<string, SelectableObject>()
  private dirtyStructure = true
  private readonly dirtyProps = new Set<string>()
  private watchers = 0
  private queued = false
  private published: readonly SelectableObject[] | null = null
  private destroyed = false
  private scope: string
  private navigationSource: readonly SelectableObject[] | null = null
  private topLevel: readonly SelectableObject[] = []
  private allPositions = new Map<string, number>()
  private topPositions = new Map<string, number>()

  constructor(private readonly doc: BlockCraft.Doc, private readonly options: ObjectSelectionOptions = {}) {
    this.scope = options.scopeId ?? (doc.isInitialized ? doc.rootId : '')
    this.subscriptions.add(doc.afterInit$.subscribe(root => {
      if (root && !options.scopeId && root.id !== this.scope) this.setScope(root.id)
    }))
    this.subscriptions.add(doc.model.structureChange$.subscribe(() => {
      this.dirtyStructure = true
      this.scheduleDirectory()
      this.syncSelection()
    }))
    this.subscriptions.add(doc.model.contentChange$.subscribe(change => {
      if (!change.kinds.includes('props')) return
      // Most transactions are prose input. Never enumerate the document here.
      for (const id of change.blockIds) if (this.index.has(id)) this.dirtyProps.add(id)
      if (this.dirtyProps.size) this.scheduleDirectory()
    }))
    this.subscriptions.add(doc.selection.selectionChange$.subscribe(() => this.syncSelection()))
    this.subscriptions.add(doc.onDestroy$.subscribe(() => this.destroy()))
  }

  get scopeId(): string { return this.scope }
  get selectedIds(): readonly string[] { return this.selectedState.value }

  /** Lazy, frozen model snapshot. Reading it never mounts a view. */
  get objects(): readonly SelectableObject[] {
    if (!this.destroyed) this.flushDirectory()
    return this.entries
  }

  /** Ref-counted directory observation; no snapshot is built while nobody watches/queries. */
  watchObjects(): Observable<readonly SelectableObject[]> {
    return new Observable(observer => {
      if (this.destroyed) { observer.complete(); return }
      this.watchers++
      const sub = this.directoryChanges.subscribe(observer)
      observer.next(this.objects)
      if (this.watchers === 1) this.published = this.entries
      return () => { this.watchers--; sub.unsubscribe() }
    })
  }

  setScope(scopeId: string): boolean {
    if (this.destroyed || !this.doc.model.exists(scopeId)) return false
    if (scopeId === this.scope) return true
    this.scope = scopeId
    this.dirtyStructure = true
    this.scheduleDirectory()
    this.syncSelection()
    return true
  }

  /** Explicit invalidation for host-provided label metadata outside the document. */
  refresh(): void {
    if (this.destroyed) return
    this.dirtyStructure = true
    this.scheduleDirectory()
  }

  select(id: string): ObjectSelectionResult { return this.selectMany([id]) }

  clear(): void { if (!this.destroyed) this.doc.selection.blur() }

  /** Atomic: unsupported/non-contiguous sets leave the existing model selection unchanged. */
  selectMany(blockIds: readonly string[]): ObjectSelectionResult {
    if (this.destroyed || !this.doc.isInitialized) return {ok: false, reason: 'unavailable'}
    const ids = [...new Set(blockIds)]
    if (!ids.length) return {ok: false, reason: 'empty'}
    for (const id of ids) {
      if (!this.isObject(id)) return {ok: false, reason: 'unavailable'}
      if (!this.inScope(id)) return {ok: false, reason: 'outside-scope'}
    }
    if (ids.length === 1) {
      this.doc.selection.selectBlock(ids[0]!)
    } else {
      const parentId = this.doc.model.getParentId(ids[0]!)
      if (!parentId || !['placement-layout', 'object-group'].includes(this.doc.model.getFlavour(parentId) ?? '') ||
        ids.some(id => this.doc.model.getParentId(id) !== parentId)) return {ok: false, reason: 'unsupported-range'}
      const indices = ids.map(id => this.doc.model.indexInParent(id)).sort((a, b) => a - b)
      if (indices[0]! < 0 || indices.some((index, i) => index !== indices[0]! + i)) return {ok: false, reason: 'unsupported-range'}
      this.doc.selection.replay({
        anchor: {blockId: parentId, type: 'boundary', index: indices[0]!},
        head: {blockId: parentId, type: 'boundary', index: indices.at(-1)! + 1},
        commonParent: parentId,
      })
    }
    this.syncSelection()
    return sameIds([...ids].sort(), [...this.selectedIds].sort())
      ? {ok: true, ids: this.selectedIds} : {ok: false, reason: 'unavailable'}
  }

  navigate(direction: 'next' | 'previous', options: ObjectNavigationOptions = {}): ObjectSelectionResult {
    const objects = this.objects
    if (this.navigationSource !== objects) {
      this.navigationSource = objects
      this.topLevel = objects.filter(item => !item.parentObjectId)
      this.allPositions = new Map(objects.map((item, i) => [item.id, i]))
      this.topPositions = new Map(this.topLevel.map((item, i) => [item.id, i]))
    }
    const entries = options.includeGroupMembers ? objects : this.topLevel
    if (!entries.length) return {ok: false, reason: 'empty'}
    let id = this.selectedIds.at(-1)
    if (!options.includeGroupMembers) {
      let parent = id ? this.index.get(id)?.parentObjectId : null
      while (parent) { id = parent; parent = this.index.get(parent)?.parentObjectId }
    }
    const index = id ? (options.includeGroupMembers ? this.allPositions : this.topPositions).get(id) ?? -1 : -1
    let next = index < 0 ? (direction === 'next' ? 0 : entries.length - 1) : index + (direction === 'next' ? 1 : -1)
    if (options.wrap !== false) next = (next + entries.length) % entries.length
    if (next < 0 || next >= entries.length) return {ok: false, reason: 'empty'}
    return this.select(entries[next]!.id)
  }

  /** Uses existing bounded mount/reveal ownership; never mounts the entire directory. */
  async locate(id: string): Promise<boolean> {
    if (this.destroyed || !this.isObject(id) || !this.inScope(id)) return false
    if (this.doc.virtualization.enabled && !await this.doc.virtualization.scrollToBlock(id)) return false
    if (this.destroyed || !this.select(id).ok) return false
    this.doc.selection.scrollSelectionIntoView()
    return true
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.subscriptions.unsubscribe()
    this.directoryChanges.complete()
    this.selectedState.complete()
    this.entries = Object.freeze([])
    this.published = null
    this.index.clear()
    this.navigationSource = null
    this.topLevel = []
    this.allPositions.clear()
    this.topPositions.clear()
    this.dirtyProps.clear()
  }

  private inScope(id: string): boolean {
    const path = this.doc.model.getPath(id)
    return !!path?.includes(this.scope)
  }

  private isObject(id: string): boolean {
    const flavour = this.doc.model.getFlavour(id)
    if (!flavour || flavour === 'placement-layout') return false
    const schema = this.doc.schemas.get(flavour, false)
    if (!schema) return false
    if (this.options.include) return this.options.include(flavour, this.doc)
    return !!schema.metadata.placement?.modes.length
  }

  private syncSelection(): void {
    if (this.destroyed) return
    const selection = this.doc.selection.value
    let ids: readonly string[] = EMPTY_IDS
    if (selection?.anchor.type === 'selected' && selection.head.type === 'selected' && selection.anchor.blockId === selection.head.blockId) {
      const id = selection.anchor.blockId
      if (this.isObject(id) && this.inScope(id)) ids = [id]
    } else if (selection?.anchor.type === 'boundary' && selection.head.type === 'boundary') {
      ids = (this.doc.placement.getAbsoluteObjectSelectionIds(selection) ?? []).filter(id => this.isObject(id) && this.inScope(id))
    }
    if (!sameIds(ids, this.selectedState.value)) this.selectedState.next(Object.freeze([...ids]))
  }

  private readEntry(id: string, parentObjectId: string | null, depth: number): SelectableObject {
    const flavour = this.doc.model.getFlavour(id)!
    const metadata = this.doc.schemas.get(flavour, false)!.metadata
    const props = this.options.label ? this.doc.model.getProps(id) ?? {} : {
      name: this.doc.model.getPrimitiveProp(id, 'name'),
      title: this.doc.model.getPrimitiveProp(id, 'title'),
      placementLayer: this.doc.model.getPrimitiveProp(id, 'placementLayer'),
    }
    const parentId = this.doc.model.getParentId(id)
    const parentFlavour = parentId ? this.doc.model.getFlavour(parentId) : undefined
    const label = [props['name'], props['title']].find(value => typeof value === 'string' && value.trim())
    const entry: SelectableObject = {
      id, flavour, parentId, parentObjectId, depth,
      label: typeof label === 'string' ? label : metadata.label,
      icon: metadata.icon ?? '', isGroup: flavour === 'object-group',
      placement: parentFlavour === 'placement-layout' || parentFlavour === 'object-group' ? 'absolute' : 'relative',
      layer: props['placementLayer'] === 'under' ? 'under' : 'over',
    }
    return Object.freeze(this.options.label ? {...entry, label: this.options.label(entry, props)} : entry)
  }

  private flushDirectory(): boolean {
    let changed = false
    if (this.dirtyStructure) {
      const next: SelectableObject[] = []
      const stack: Array<{id: string; parent: string | null; depth: number}> = [{id: this.scope, parent: null, depth: 0}]
      while (stack.length) {
        const {id, parent, depth} = stack.pop()!
        if (!this.doc.model.exists(id)) continue
        const eligible = this.isObject(id)
        if (eligible) next.push(this.readEntry(id, parent, depth))
        const children = this.doc.model.getChildrenIds(id)
        for (let i = children.length - 1; i >= 0; i--) stack.push({id: children[i]!, parent: eligible ? id : parent, depth: depth + (eligible ? 1 : 0)})
      }
      this.entries = Object.freeze(next)
      this.index = new Map(next.map(item => [item.id, item]))
      this.dirtyStructure = false
      changed = true
    } else if (this.dirtyProps.size) {
      const updates = new Map<string, SelectableObject>()
      for (const id of this.dirtyProps) {
        const current = this.index.get(id)
        if (!current || !this.doc.model.exists(id)) continue
        const next = this.readEntry(id, current.parentObjectId, current.depth)
        if (next.label !== current.label || next.icon !== current.icon || next.layer !== current.layer) updates.set(id, next)
      }
      if (updates.size) {
        this.entries = Object.freeze(this.entries.map(item => updates.get(item.id) ?? item))
        for (const [id, entry] of updates) this.index.set(id, entry)
        changed = true
      }
    }
    this.dirtyProps.clear()
    return changed
  }

  private scheduleDirectory(): void {
    if (this.destroyed || !this.watchers || this.queued) return
    this.queued = true
    queueMicrotask(() => {
      this.queued = false
      if (this.destroyed || !this.watchers) return
      this.flushDirectory()
      if (this.entries !== this.published) {
        this.published = this.entries
        this.directoryChanges.next(this.entries)
      }
    })
  }
}
