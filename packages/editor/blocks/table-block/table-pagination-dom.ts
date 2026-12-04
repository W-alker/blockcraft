import type { TablePaginationBreak } from "./table-pagination-context";

/**
 * 分页拆分 rowspan 时，续页段借用模型里的隐藏占位 cell 来承载视图。
 * 该属性把续页段的命中重新路由到真正的 master cell；不能使用续页 cell
 * 自身的 data-block-id，否则矩形选区会把模型占位格误当成独立单元格。
 */
export const PG_CONTINUATION_MASTER_ATTR = 'data-bc-pagination-master-cell-id'

/** 分页视图行（占位行 / 续页重复表头克隆）：均为视图层注入、不属于数据模型，观测/选区/行栏一律跳过。 */
export function isPaginationViewRow(node: Node): boolean {
  return node instanceof HTMLElement
    && (node.classList.contains('bc-pagination-spacer') || node.classList.contains('bc-pagination-header-clone'))
}

/**
 * 续页重复表头克隆里 data-block-id 改写用的前缀：保留 [data-block-id] CSS 级联、又不与真实块 id 冲突。
 */
export const PG_CLONE_ID_PREFIX = '__pgclone__'

/**
 * 构建「续页重复表头」克隆 `<tr>`：跨页拆分的表格在每个续页顶部重复一份表头（rowHead 行）。
 * 克隆当前渲染的表头行，去掉 rowspan（克隆只占一行、不向下跨）、不可编辑/点选。纯视图层，不进数据模型。
 *
 * data-block-id **不能直接删除**：编辑器的块外边距归一化（base.scss `[data-block-id]{margin-bottom}` +
 * `[data-block-id]:last-child{margin-bottom:0}`）依赖它。删掉后克隆里的块会回落到浏览器 UA 默认外边距
 * （`<p>` 1em、标题更大）→ 克隆比原表头高、内容「塌成一坨」。改写成 `__pgclone__` 前缀的非模型 id：
 * 完整保留 [data-block-id] CSS 级联（外边距/定位/caret），又不与真实块 id 冲突、不会被 getBlockById 命中
 * （命中也返回 null，所有 closest('[data-block-id]') 调用方均已判空）。克隆全程 inert（pointer-events/
 * user-select none + contenteditable false + aria-hidden），不会有事件/选区从其内部发起。
 */
function buildPaginationHeaderClone(headerRowEl: HTMLElement): HTMLTableRowElement {
  const clone = headerRowEl.cloneNode(true) as HTMLTableRowElement
  clone.classList.add('bc-pagination-header-clone')
  clone.classList.remove('selected')
  clone.setAttribute('contenteditable', 'false')
  clone.setAttribute('aria-hidden', 'true')
  clone.style.pointerEvents = 'none'
  clone.style.userSelect = 'none'
  const rescopeBlockId = (el: Element) => {
    const id = el.getAttribute('data-block-id')
    if (id != null) el.setAttribute('data-block-id', PG_CLONE_ID_PREFIX + id)
  }
  rescopeBlockId(clone)
  clone.querySelectorAll('[data-block-id]').forEach(rescopeBlockId)
  clone.querySelectorAll('td, th').forEach(cell => {
    const c = cell as HTMLElement
    c.style.pointerEvents = 'none'
    c.style.userSelect = 'none'
    c.classList.remove('selected')
    c.removeAttribute('rowspan') // 克隆表头只占一行，不向下跨（合并表头降级为平表头）
  })
  return clone
}

/**
 * 构建一个无边框、不可编辑、不响应指针的占位 `<tr>`，撑出页缝高度把后续行推到下一页。
 *
 * 关键：表格是 `border-collapse: collapse`，外框 `border-right` 画在 `<table>` 上、左框来自首列 cell。
 * 占位 cell 用 `border:none` 时，`none` 在边框冲突里优先级最低，会被 `<table>` 的 `border-right` 压过 →
 * 右侧出现一条贯穿页缝的竖线。改用 **左右 `border-style: hidden`**（collapse 冲突里 `hidden` 优先级最高、
 * 直接抹掉该段边框），把页缝内的左右竖线都消掉；上下保持 `none`（让相邻数据行的边框赢，
 * 各页表格部分的上/下沿正常闭合）。
 */
export function buildPaginationSpacer(gap: number, colspan: number): HTMLTableRowElement {
  const tr = document.createElement('tr')
  tr.className = 'bc-pagination-spacer'
  tr.setAttribute('contenteditable', 'false')
  tr.setAttribute('aria-hidden', 'true')
  tr.style.cssText = `height:${gap}px;`
  const td = document.createElement('td')
  td.setAttribute('colspan', `${Math.max(1, colspan)}`)
  td.style.cssText =
    `height:${gap}px; padding:0; background:transparent; pointer-events:none;` +
    `user-select:none; -webkit-user-select:none;` +
    `border-top:none; border-bottom:none; border-left-style:hidden; border-right-style:hidden;`
  tr.appendChild(td)
  return tr
}

export function buildTablePaginationMask(
  mask: Extract<TablePaginationBreak, { kind: 'cell-flow' }>['mask'],
  table: HTMLElement,
  localTop: number,
): HTMLDivElement {
  const element = document.createElement('div')
  element.className = 'bc-pagination-table-flow-mask'
  element.setAttribute('contenteditable', 'false')
  element.setAttribute('aria-hidden', 'true')
  element.style.position = 'absolute'
  element.style.left = `${table.offsetLeft}px`
  element.style.top = `${localTop}px`
  element.style.width = `${table.offsetWidth}px`
  element.style.pointerEvents = 'none'
  element.style.userSelect = 'none'
  element.style.webkitUserSelect = 'none'
  // 保留几何标记供命中排除与投影健康检查；不再盖一层白灰背景模拟纸张。
  element.style.height = `${Math.max(0, mask.height)}px`
  return element
}
