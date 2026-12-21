const MIN_COL_PX = 50
const DEFAULT_BUDGET_PX = 760
const CELL_PAD_PX = 18
const MAX_SAMPLED_ROWS = 80
const DIRECT_MEDIA = new Set(['image', 'video', 'embed-frame'])

export interface TableAutoWidthModel {
  getChildrenIds(id: string): readonly string[]
  getFlavour(id: string): string | undefined
  getNodeType(id: string): string | undefined
  getProps(id: string): Record<string, unknown> | undefined
  getPrimitiveProp?(id: string, key: string): unknown
  getText?(id: string): string | undefined
  getTextDeltas?(id: string): readonly { insert?: unknown }[] | undefined
}

function estimateTextPx(text: string): number {
  if (!text) return 0
  let best = 0
  for (const line of text.split('\n')) {
    let units = 0
    for (let i = 0; i < line.length; i++) {
      units += line.charCodeAt(i) > 0xff ? 1 : 0.58
    }
    if (units > best) best = units
  }
  return best > 0 ? best * 14 : 0
}

function measureCell(model: TableAutoWidthModel, cellId: string, budget: number): { natural: number; hardMin: number } {
  let maxNatural = 0
  let maxHardMin = 0
  const visit = (parentId: string, depth: number) => {
    if (depth > 3) return
    for (const id of model.getChildrenIds(parentId)) {
      const flavour = model.getFlavour(id)
      const props = model.getProps(id)
      if (depth === 0 && flavour && DIRECT_MEDIA.has(flavour)) {
        const wr = typeof props?.['wr'] === 'number' && props['wr'] > 0 ? (budget * props['wr']) / 100 : 0
        const legacy = typeof props?.['width'] === 'number' && props['width'] > 0 ? props['width'] : 0
        const media = wr || legacy ? Math.min(budget * 0.85, Math.max(60, wr || legacy)) : 0
        if (media > maxNatural) maxNatural = media
        if (media > maxHardMin) maxHardMin = media
        continue
      }
      if (model.getNodeType(id) === 'editable') {
        const text = model.getText?.(id)
          ?? model.getTextDeltas?.(id)?.map(op => (typeof op.insert === 'string' ? op.insert : '')).join('')
          ?? ''
        const width = estimateTextPx(text)
        if (width > maxNatural) maxNatural = width
        continue
      }
      visit(id, depth + 1)
    }
  }
  visit(cellId, 0)
  return {
    natural: maxNatural > 0 ? maxNatural + CELL_PAD_PX : 0,
    hardMin: maxHardMin > 0 ? maxHardMin + CELL_PAD_PX : 0,
  }
}

function distribute(widths: number[], caps: readonly number[], remaining: number, rep: readonly number[]): number {
  let left = remaining
  for (let round = 0; round < widths.length + 2 && left > 0.5; round++) {
    const active = widths.map((w, i) => (w < caps[i] - 0.5 ? i : -1)).filter(i => i >= 0)
    if (!active.length) break
    const weights = active.map(i => Math.pow(Math.max(1, rep[i] - widths[i]), 0.58))
    const scale = left / weights.reduce((a, b) => a + b, 0)
    let consumed = 0
    let capped = false
    active.forEach((col, k) => {
      if (widths[col] + weights[k] * scale >= caps[col] - 1e-6) {
        capped = true
        consumed += Math.max(0, caps[col] - widths[col])
        widths[col] = caps[col]
      }
    })
    if (!capped) {
      active.forEach((col, k) => { widths[col] += weights[k] * scale })
      return 0
    }
    if (consumed <= 1e-6) break
    left = Math.max(0, left - consumed)
  }
  return left
}

/**
 * 按表格模型内容计算自动列宽模式下各列的均衡百分比（精确求和为 100%，不读 DOM、不写 Yjs）。
 * 短列和表头保留可读底宽，长列按次线性权重与占比上限分配剩余空间，避免单列过长挤压短列。
 */
export function computeAutoColumnPercentages(
  model: TableAutoWidthModel,
  tableId: string,
  columnCount: number,
  availableWidth?: number,
): number[] {
  if (columnCount <= 0) return []
  if (columnCount === 1) return [100]

  const budget = Math.max(columnCount * MIN_COL_PX, availableWidth && availableWidth > 0 ? availableWidth : DEFAULT_BUDGET_PX)
  const hardMin = new Array<number>(columnCount).fill(MIN_COL_PX)
  const maxNat = new Array<number>(columnCount).fill(0)
  const hdrNat = new Array<number>(columnCount).fill(0)
  const samples: number[][] = Array.from({ length: columnCount }, () => [])

  const rowIds = model.getChildrenIds(tableId)
  const limit = Math.min(rowIds.length, MAX_SAMPLED_ROWS)
  for (let r = 0; r < limit; r++) {
    const cellIds = model.getChildrenIds(rowIds[r])
    for (let c = 0; c < cellIds.length && c < columnCount; c++) {
      const cellId = cellIds[c]
      const readProp = (k: string) => (model.getPrimitiveProp ? model.getPrimitiveProp(cellId, k) : model.getProps(cellId)?.[k])
      if (readProp('display') === 'none') continue
      const rawSpan = readProp('colspan')
      const span = typeof rawSpan === 'number' && Number.isInteger(rawSpan) && rawSpan > 1
        ? Math.min(rawSpan, columnCount - c)
        : 1
      const { natural, hardMin: cellHard } = measureCell(model, cellId, budget)
      const perNat = natural / span
      const perHard = cellHard / span
      for (let i = 0; i < span; i++) {
        const col = c + i
        if (perHard > hardMin[col]) hardMin[col] = perHard
        if (perNat > maxNat[col]) maxNat[col] = perNat
        if (r === 0 && perNat > hdrNat[col]) hdrNat[col] = perNat
        if (perNat > CELL_PAD_PX + 4) samples[col].push(perNat)
      }
    }
  }

  const rep = samples.map(list => {
    if (!list.length) return 0
    list.sort((a, b) => a - b)
    return list[Math.floor((list.length - 1) * 0.85)] * 0.65 + list[list.length - 1] * 0.35
  })

  const widths = rep.every(v => v === 0) && hardMin.every(v => v <= MIN_COL_PX)
    ? new Array<number>(columnCount).fill(budget / columnCount)
    : (() => {
      const eq = budget / columnCount
      const base = Math.min(92, Math.max(MIN_COL_PX, eq * 0.45))
      const shortCap = Math.min(132, Math.max(base, eq * 0.65))
      const hdrCap = Math.min(120, Math.max(base, eq * 0.68))
      const w = maxNat.map((nat, c) => {
        if (nat <= 0) return hardMin[c]
        const floor = Math.max(base, Math.min(hdrNat[c], hdrCap), nat <= shortCap ? nat : 0)
        return Math.max(hardMin[c], Math.min(nat, floor))
      })
      const floorSum = w.reduce((a, b) => a + b, 0)
      if (floorSum > budget) {
        const soft = w.map((v, i) => Math.max(0, v - hardMin[i]))
        const softSum = soft.reduce((a, b) => a + b, 0)
        if (softSum > 0) {
          const ratio = Math.max(0, 1 - (floorSum - budget) / softSum)
          w.forEach((_, i) => { w[i] = hardMin[i] + soft[i] * ratio })
        }
      }
      let rem = Math.max(0, budget - w.reduce((a, b) => a + b, 0))
      const maxShare = columnCount === 3 ? 0.52 : columnCount === 4 ? 0.44 : Math.max(0.32, 1.7 / columnCount)
      if (rem > 0.5) rem = distribute(w, w.map((v, i) => Math.max(v, Math.min(maxNat[i], columnCount >= 3 ? budget * maxShare : budget))), rem, rep)
      if (rem > 0.5) rem = distribute(w, w.map((v, i) => Math.max(v, maxNat[i])), rem, rep)
      if (rem > 0.5) {
        const sum = w.reduce((a, v) => a + v + 40, 0)
        w.forEach((v, i) => { w[i] += rem * ((v + 40) / sum) })
      }
      return w
    })()

  const total = widths.reduce((a, b) => a + b, 0) || 1
  const pcts = widths.map(v => Math.round((v / total) * 10000) / 100)
  const diff = Math.round((100 - pcts.reduce((a, b) => a + b, 0)) * 100) / 100
  if (diff !== 0) {
    const maxIdx = pcts.indexOf(Math.max(...pcts))
    pcts[maxIdx] = Math.round((pcts[maxIdx] + diff) * 100) / 100
  }
  return pcts
}
