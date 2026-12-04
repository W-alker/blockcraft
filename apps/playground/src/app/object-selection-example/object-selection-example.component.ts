import {AfterViewInit, ChangeDetectionStrategy, Component, NgZone, OnDestroy, TemplateRef, ViewChild, ViewContainerRef, ViewEncapsulation, computed, inject, signal} from '@angular/core'
import {Overlay, OverlayRef} from '@angular/cdk/overlay'
import {TemplatePortal} from '@angular/cdk/portal'
import {EditorComponent, ObjectSelectionPlugin, type IBlockSnapshot, type SelectableObject} from '@ccc/blockcraft'
import {Subscription} from 'rxjs'

/** Host-owned UI example. None of this panel, its buttons or styles ships in the editor. */
@Component({
  selector: 'playground-object-selection-example', standalone: true,
  imports: [EditorComponent], changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './object-selection-example.component.html',
  styleUrl: './object-selection-example.component.scss',
})
export class ObjectSelectionExampleComponent implements AfterViewInit, OnDestroy {
  @ViewChild(EditorComponent) editor!: EditorComponent
  @ViewChild('preview', {static: true}) preview!: TemplateRef<unknown>
  private readonly zone = inject(NgZone)
  private readonly overlay = inject(Overlay)
  private readonly viewContainer = inject(ViewContainerRef)
  private readonly subscriptions = new Subscription()
  private directory?: Subscription
  private previewOverlay?: OverlayRef
  private destroyed = false
  readonly plugin = new ObjectSelectionPlugin()
  readonly objects = signal<readonly SelectableObject[]>([])
  readonly selected = signal<readonly string[]>([])
  readonly mode = signal('normal')
  readonly ready = signal(false)
  readonly paneOpen = signal(true)
  readonly compact = signal(false)
  readonly query = signal('')
  readonly notice = signal('')
  readonly collapsed = signal<ReadonlySet<string>>(new Set())

  ngAfterViewInit(): void {
    queueMicrotask(() => {
      if (this.destroyed) return
      this.zone.runOutsideAngular(() => {
        const doc = this.editor.doc
        // Reference editor exposes its pre-init plugin list. Real hosts put the
        // plugin directly in DocConfig.plugins when constructing their Doc.
        doc.plugins.push(this.plugin)
        const viewport = this.editor.container.nativeElement as HTMLElement
        const surface = document.createElement('div')
        surface.className = 'object-selection-example-surface'
        viewport.append(surface)
        doc.config.scrollContainer = viewport
        doc.initBySnapshot(this.fixture(), surface)
        const detachScale = doc.viewScale.attach(surface)
        doc.onDestroy(detachScale)
        this.subscriptions.add(this.plugin.objects.selectionChanges$.subscribe(ids => this.zone.run(() => this.selected.set(ids))))
        this.subscriptions.add(this.plugin.modeChanges$.subscribe(mode => this.zone.run(() => this.mode.set(mode))))
        this.subscriptions.add(this.plugin.results$.subscribe(result => {
          this.zone.run(() => this.notice.set(!result.ok && result.reason === 'unsupported-range'
            ? '这些对象不是同一容器内的连续范围，保留原选区。' : ''))
        }))
        this.subscriptions.add(this.plugin.previewChanges$.subscribe(rect => {
          if (!rect) { this.previewOverlay?.detach(); return }
          if (!this.previewOverlay) this.previewOverlay = this.overlay.create({
            positionStrategy: this.overlay.position().global(), scrollStrategy: this.overlay.scrollStrategies.noop(),
            panelClass: 'object-selection-example-preview-pane',
          })
          const strategy = this.overlay.position().global().left(`${rect.left}px`).top(`${rect.top}px`)
          this.previewOverlay.updatePositionStrategy(strategy)
          this.previewOverlay.updateSize({width: rect.right - rect.left, height: rect.bottom - rect.top})
          if (!this.previewOverlay.hasAttached()) this.previewOverlay.attach(new TemplatePortal(this.preview, this.viewContainer))
        }))
        this.watchDirectory()
        this.zone.run(() => this.ready.set(true))
      })
    })
  }

  readonly visibleObjects = computed(() => {
    const query = this.query().trim()
    const byId = new Map(this.objects().map(item => [item.id, item]))
    return this.objects().filter(item => {
      if (query) return item.label.includes(query) || item.flavour.includes(query)
      let parentId = item.parentObjectId
      while (parentId) {
        if (this.collapsed().has(parentId)) return false
        parentId = byId.get(parentId)?.parentObjectId ?? null
      }
      return true
    })
  })
  toggleDensity(): void { this.compact.update(value => !value) }
  togglePane(): void {
    this.paneOpen.update(open => !open)
    if (this.paneOpen()) this.watchDirectory()
    else { this.directory?.unsubscribe(); this.directory = undefined }
  }
  private watchDirectory(): void {
    this.directory = this.plugin.objects.watchObjects().subscribe(objects => this.zone.run(() => this.objects.set(objects)))
  }
  select(item: SelectableObject): void {
    const result = this.plugin.objects.select(item.id)
    this.notice.set(result.ok ? '' : '对象已失效或不在当前作用域。')
  }
  toggleGroup(id: string): void {
    this.collapsed.update(previous => { const next=new Set(previous);next.has(id)?next.delete(id):next.add(id);return next })
  }
  toggleMode(): void {
    const applied = this.plugin.setMode(this.mode() === 'objects' ? 'normal' : 'objects')
    this.notice.set(applied ? '' : '请先结束当前输入或拖动，再进入对象选择模式。')
    if (applied && this.mode() === 'objects') this.editor.doc.root.hostElement.focus({preventScroll: true})
  }
  navigate(direction: 'next' | 'previous'): void { this.plugin.objects.navigate(direction) }
  locate(): void { const id=this.selected()[0];if(id) void this.plugin.objects.locate(id) }

  private fixture(): IBlockSnapshot {
    const schemas = this.editor.doc.schemas
    const paragraph = (text: string, props = {}) => schemas.createSnapshot('paragraph', [text, props])
    const shape = (kind: 'rectangle' | 'ellipse', name: string, x: number, y: number, fill: string, width=170, height=90) => {
      const item = schemas.createSnapshot('shape', [kind])
      Object.assign(item.props,{name, position:`${x} ${y}`, width,height,fill,outline:'none'})
      return item
    }
    const background = shape('ellipse','正文下方的背景',340,60,'#e4ecdf',220,200)
    background.props['placementLayer']='under'
    const group = schemas.createSnapshot('object-group', [{width:190,height:110},[
      shape('rectangle','组合内矩形',0,0,'#e8ddd0',190,110),
      shape('ellipse','组合内圆形',70,20,'#fbf6ef',70,70),
    ]])
    Object.assign(group.props,{name:'共创组合',position:'440 300'})
    const textBox=schemas.createSnapshot('text-box',['可以双击进入文本框编辑。',{name:'讨论记录',position:'40 460',width:355,height:110,fill:'#eef1ec',outline:'none',textPadding:'16'}])
    const image=schemas.createSnapshot('image',[{src:'/assets/debug/urban-renewal.svg',wr:28,ar:840/640}])
    Object.assign(image.props,{name:'场地示意图',position:'445 460'})
    const floats = [background,shape('rectangle','观察区域',40,300,'#dee9ec'),shape('ellipse','试点区域',240,300,'#e2eadc'),group,textBox,image]
    const flow = [
      paragraph('让社区，成为共同的作品',{heading:1}),
      paragraph('从一次观察开始，让改变在日常中发生。'),
      paragraph('街角的一把座椅，树荫下的一场聊天，放学路上的一次停留，都是理解社区的起点。先倾听，再尝试，让每一个改变都回应真实的生活。'),
      paragraph('这里的文字可以正常选择和编辑。右侧窗格可以选中被正文覆盖的背景，选中后继续复用编辑器原有的抓手、格式、拖动和撤销。'),
      paragraph('从发现问题，到一起动手。',{heading:2,psb:26}),
      ...Array.from({length:10},(_,i)=>paragraph(i===0?'':' ')),
      paragraph('为下一次相遇，留一点空间。',{heading:2}),
      paragraph('本页是宿主接入示例。面板、模式按钮和框选预览均由 Playground 提供，框架只提供命令、状态与可选插件。'),
    ]
    return schemas.createSnapshot('root',['object-selection-example',[...flow,schemas.createSnapshot('placement-layout',[floats])]])
  }

  ngOnDestroy(): void {
    this.destroyed=true
    this.directory?.unsubscribe()
    this.subscriptions.unsubscribe()
    this.previewOverlay?.dispose()
    this.plugin.destroy()
    this.editor?.doc.yDoc.destroy()
  }
}
