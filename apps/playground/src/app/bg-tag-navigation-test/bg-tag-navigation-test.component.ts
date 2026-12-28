import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  signal,
  viewChild,
} from '@angular/core'
import {
  EditorComponent,
  type DeltaInsert,
  type IBlockSnapshot,
} from '@ccc/blockcraft'
import {BgTagNavigationPlugin} from '@ccc/blockcraft/plugins/bg-tag-navigation'

@Component({
  selector: 'bc-bg-tag-navigation-test',
  imports: [EditorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="bg-tag-test">
      <header class="bg-tag-test__header">
        <div>
          <a class="bg-tag-test__back" href="/">BlockCraft Playground / 专项测试</a>
          <h1>背景图形标签 · 点击跳转上一个 / 下一个</h1>
          <p>点击任意带背景图形（圆角 <code>r1</code> / 侧边强调 <code>rb</code>）的行内标签，测试「同名 / 全部」切换、首尾循环跳转、滚动居中与临时高亮环；也可以选中文本通过工具栏继续添加新标签。</p>
        </div>

        <div class="bg-tag-test__actions">
          <nav class="bg-tag-test__modes" aria-label="测试场景">
            <a href="/tests/bg-tag-navigation" [class.active]="!virtualMode">普通多屏场景</a>
            <a href="/tests/bg-tag-navigation?virtual=1" [class.active]="virtualMode">虚拟滚动长文档</a>
          </nav>

          <button type="button" (click)="toggleReadonly()" [class.active]="readonly()">
            {{ readonly() ? '当前：只读态（切回编辑）' : '当前：编辑态（切至只读）' }}
          </button>

          <button type="button" (click)="toggleTheme()" [class.active]="darkTheme()">
            {{ darkTheme() ? '深色主题' : '浅色主题' }}
          </button>
        </div>
      </header>

      <section class="bg-tag-test__tips" aria-label="测试要点">
        <span><strong>同名串联：</strong>点击「待确认」/「风险」/「重点」默认按同名跳转（跨 <code>r1</code>/<code>rb</code> 与颜色）</span>
        <span><strong>一键切全部：</strong>点击「唯一标签」时同名仅 <code>1 / 1</code>，点浮层「全部」即可遍历全文标签</span>
        <span><strong>共存保护：</strong>「参考链接」同时带链接，点击优先走链接工具栏；拖选/双击不误弹</span>
      </section>

      <div class="bg-tag-test__stage">
        <block-craft-editor
          [showFixedToolbar]="true"
          [virtualizationEnabled]="virtualMode"
        />
      </div>
    </main>
  `,
  styles: [`
    :host {
      display: block;
      height: 100vh;
      background: var(--bc-bg-secondary, #fafaf7);
      color: var(--bc-color, #1f2e3c);
    }

    .bg-tag-test {
      display: flex;
      flex-direction: column;
      height: 100%;
      box-sizing: border-box;
      padding: 16px 24px 20px;
      gap: 12px;
    }

    .bg-tag-test__header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }

    .bg-tag-test__back {
      display: inline-block;
      font-size: 12px;
      color: var(--bc-color-light, #5f7184);
      text-decoration: none;
      margin-bottom: 4px;
    }

    .bg-tag-test__back:hover {
      color: var(--bc-active-color, #4857e2);
    }

    h1 {
      margin: 0 0 4px;
      font-size: 18px;
      line-height: 1.3;
    }

    .bg-tag-test__header p {
      margin: 0;
      font-size: 13px;
      color: var(--bc-color-light, #5f7184);
      max-width: 760px;
    }

    .bg-tag-test__actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .bg-tag-test__modes {
      display: inline-flex;
      border: 1px solid var(--bc-border-color, #e9e9e7);
      border-radius: 6px;
      overflow: hidden;
      background: var(--bc-bg-primary, #fff);
    }

    .bg-tag-test__modes a {
      padding: 6px 10px;
      font-size: 12px;
      text-decoration: none;
      color: var(--bc-color, #1f2e3c);
    }

    .bg-tag-test__modes a.active {
      background: var(--bc-active-color, #4857e2);
      color: #fff;
    }

    button {
      padding: 6px 12px;
      font-size: 12px;
      border-radius: 6px;
      border: 1px solid var(--bc-border-color, #e9e9e7);
      background: var(--bc-bg-primary, #fff);
      color: var(--bc-color, #1f2e3c);
      cursor: pointer;
    }

    button.active {
      border-color: var(--bc-active-color, #4857e2);
      color: var(--bc-active-color, #4857e2);
      background: var(--bc-active-color-lighter, rgba(72, 87, 226, 0.1));
    }

    .bg-tag-test__tips {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 18px;
      padding: 8px 12px;
      border-radius: 8px;
      border: 1px solid var(--bc-border-color, #e9e9e7);
      background: var(--bc-bg-primary, #fff);
      font-size: 12px;
      color: var(--bc-color-light, #5f7184);
    }

    .bg-tag-test__tips strong {
      color: var(--bc-color, #1f2e3c);
    }

    .bg-tag-test__stage {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      border-radius: 10px;
      border: 1px solid var(--bc-border-color, #e9e9e7);
      background: var(--bc-bg-primary, #fff);
      overflow: hidden;
    }

    .bg-tag-test__stage block-craft-editor {
      flex: 1;
      min-height: 0;
    }
  `],
})
export class BgTagNavigationTestComponent implements AfterViewInit, OnDestroy {
  private readonly editorRef = viewChild(EditorComponent)
  readonly virtualMode = new URLSearchParams(location.search).get('virtual') === '1'
  readonly readonly = signal(false)
  readonly darkTheme = signal(document.body.getAttribute('blockcraft-theme') === 'dark')
  private readonly bgTagNavPlugin = new BgTagNavigationPlugin()

  private destroyed = false

  ngAfterViewInit(): void {
    queueMicrotask(() => {
      if (this.destroyed) return
      const editor = this.editorRef()
      if (!editor) return
      const doc = editor.doc
      doc.plugins.push(this.bgTagNavPlugin)
      const viewport = editor.container.nativeElement as HTMLElement
      const surface = document.createElement('div')
      surface.style.cssText = 'max-width: 820px; margin: 0 auto; padding: 28px 40px 80px;'
      viewport.append(surface)
      doc.config.scrollContainer = viewport
      doc.initBySnapshot(this.buildFixture(doc), surface)
      const detachScale = doc.viewScale.attach(surface)
      doc.onDestroy(detachScale)
    })
  }

  toggleReadonly(): void {
    const editor = this.editorRef()
    if (!editor?.doc) return
    const next = !this.readonly()
    this.readonly.set(next)
    editor.doc.toggleReadonly(next)
  }

  toggleTheme(): void {
    const next = !this.darkTheme()
    this.darkTheme.set(next)
    if (next) {
      document.body.setAttribute('blockcraft-theme', 'dark')
    } else {
      document.body.removeAttribute('blockcraft-theme')
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true
    document.body.removeAttribute('blockcraft-theme')
    this.bgTagNavPlugin.destroy()
    this.editorRef()?.doc?.yDoc.destroy()
  }

  private buildFixture(doc: BlockCraft.Doc): IBlockSnapshot {
    const schemas = doc.schemas
    const p = (deltas: DeltaInsert[] | string, props: Record<string, any> = {}) =>
      schemas.createSnapshot('paragraph', [deltas as any, props])

    const tag = (
      text: string,
      bg: 'r1' | 'rb' = 'r1',
      background?: string,
      color?: string,
    ): DeltaInsert => ({
      insert: text,
      attributes: {
        'a:bg': bg,
        ...(background ? {'s:background': background} : {}),
        ...(color ? {'s:color': color} : {}),
      },
    })

    const table = schemas.createSnapshot('table', [2, 2])
    const setCell = (r: number, c: number, deltas: DeltaInsert[]) => {
      const row = table.children[r] as IBlockSnapshot
      const cell = row.children[c] as IBlockSnapshot
      const para = cell.children[0] as IBlockSnapshot
      para.children = deltas as never
    }
    setCell(0, 0, [{insert: '模块'}])
    setCell(0, 1, [{insert: '状态标签'}])
    setCell(1, 0, [{insert: '协同编辑与虚拟滚动'}])
    setCell(1, 1, [
      tag('待确认', 'r1', '#fde68a', '#92400e'),
      {insert: ' / '},
      tag('风险', 'rb', '#fecaca', '#991b1b'),
    ])

    const callout = schemas.createSnapshot('callout', [])
    callout.children = [
      p([
        {insert: '高亮块内部同样可索引：'},
        tag('重点', 'rb', '#dbeafe', '#1e40af'),
        {insert: ' 与 '},
        tag('结论', 'r1', '#dcfce7', '#166534'),
        {insert: ' 都参与全文顺序跳转。'},
      ]),
    ]

    const fillerCount = this.virtualMode ? 55 : 14
    const fillers: IBlockSnapshot[] = []
    for (let i = 1; i <= fillerCount; i++) {
      if (i === 5) {
        fillers.push(
          p([
            {insert: `第 ${i} 节（中段校验）：此处再次出现 `},
            tag('风险', 'r1', '#fee2e2', '#b91c1c'),
            {insert: ' 与 '},
            tag('待确认', 'rb', '#e0e7ff', '#3730a3'),
            {insert: '，用于观察跨屏平滑滚动居中、脉冲高亮环以及浮层跟随停靠效果。'},
          ]),
        )
      } else if (i === Math.floor(fillerCount * 0.6)) {
        fillers.push(
          p([
            {insert: `第 ${i} 节（唯一标签校验）：`},
            tag('唯一标签', 'r1', '#f3e8ff', '#6b21a8'),
            {insert: ' 全文仅出现 1 次。点击它时「同名」下显示 1 / 1 且上下按钮禁用，点击浮层「全部」即可立即串跳全文所有标签。'},
          ]),
        )
      } else if (i === fillerCount - 4) {
        fillers.push(
          p([
            {insert: `第 ${i} 节（后段汇总）：本阶段核心 `},
            tag('重点', 'r1', '#dbeafe', '#1e40af'),
            {insert: ' 已完成验证，剩余 '},
            tag('风险', 'rb', '#fecaca', '#991b1b'),
            {insert: ' 将在发布前复核。'},
          ]),
        )
      } else {
        fillers.push(
          p(
            `第 ${i} 段正文占位内容：用于在长文档或虚拟滚动模式下制造足够的纵向滚动距离，方便直观检验点击「上一个 / 下一个」时的滚动居中、未挂载块自动揭示以及浮层重新定位效果。`,
          ),
        )
      }
    }

    const blocks: IBlockSnapshot[] = [
      p('背景图形标签跳转 · 实机测试文档', {heading: 1}),
      p([
        {insert: '1. 基础同名串联（含局部加粗拆分）：'},
        {insert: '待', attributes: {'a:bg': 'r1', 'a:bold': true}},
        {insert: '确认', attributes: {'a:bg': 'r1'}},
        {insert: ' 与默认样式 '},
        tag('重点', 'rb', '#dbeafe', '#1e40af'),
        {insert: '，以及同段第二处 '},
        tag('风险', 'r1'),
        {insert: '。'},
      ]),
      p([
        {insert: '2. 边界场景测试：带链接的背景图形 '},
        {
          insert: '参考链接',
          attributes: {'a:bg': 'r1', 's:background': '#e0f2fe', 's:color': '#0369a1', 'a:link': 'https://example.com'},
        },
        {insert: '（点击应优先弹链接浮层）；紧邻不同背景色标签 '},
        tag('阶段一', 'r1', '#fde68a', '#92400e'),
        tag('阶段二', 'r1', '#bbf7d0', '#166534'),
        {insert: '（应拆为两个独立标签，各自可点击跳转）。'},
      ]),
      table,
      callout,
      ...fillers,
      p('文末总结（测试首尾循环）', {heading: 2}),
      p([
        {insert: '文末最后一次出现 '},
        tag('待确认', 'rb', '#fef3c7', '#92400e'),
        {insert: ' 与 '},
        tag('结论', 'r1', '#dcfce7', '#166534'),
        {insert: '：在此处点击「下一个」应循环跳回顶部第一处同名标签，点击「上一个」则向上回溯。'},
      ]),
    ]

    return schemas.createSnapshot('root', ['bg-tag-navigation-test', blocks])
  }
}
