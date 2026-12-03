import {ConnectedPosition} from "@angular/cdk/overlay";
import {POSITION_MAP, type EditableBlockComponent} from "../../framework";
import {getElementVisualRect} from "../../framework/utils/visual-rect";
import {isFloatTextToolbarSelection} from "./selection";

/** 文字与颜色工具栏共用的虚拟选区锚点；元素仅负责滚动跟随与生命周期。 */
export function calcFloatToolbarPosition(
  doc: BlockCraft.Doc,
  selection: BlockCraft.Selection,
  toolbarHeight = 48,
): {
  connectElement: HTMLElement;
  connectPositions: ConnectedPosition[];
  getOriginRect: () => DOMRect | null;
} | null {
  if (!isFloatTextToolbarSelection(selection)) return null;

  const isForward = selection.direction === 'forward';
  const relativeBlock = isForward ? selection.lastBlock : selection.firstBlock;
  const readLines = () => {
    const rects = relativeBlock.nodeType !== 'editable'
      ? [getElementVisualRect(relativeBlock.hostElement)]
      : Array.from(doc.selection.getSelectionRects() ?? []);
    // WebKit 可返回重复片段、零高矩形和段首 gap；空行的零宽、有高度矩形仍有效。
    const valid = rects.filter(rect => rect.height > 0 && rect.width >= 0 &&
      [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite));
    if (!valid.length) return null;
    let first = valid[0];
    let last = valid[0];
    for (const rect of valid) {
      if (rect.top < first.top) first = rect;
      if (rect.bottom > last.bottom) last = rect;
    }
    // 借鉴 Floating UI inline 的按行合并：同一行的格式片段共同提供水平锚点。
    // 只需要首尾两行，线性扫描即可，不排序整个长选区。
    const mergeLine = (edge: DOMRect) => {
      let left = edge.left;
      let right = edge.right;
      for (const rect of valid) {
        const overlap = Math.min(rect.bottom, edge.bottom) - Math.max(rect.top, edge.top);
        if (overlap > Math.min(rect.height, edge.height) / 2) {
          left = Math.min(left, rect.left);
          right = Math.max(right, rect.right);
        }
      }
      return {left, right};
    };
    return {top: first.top, bottom: last.bottom, first: mergeLine(first), last: mergeLine(last)};
  };
  const lines = readLines();
  if (!lines) return null;
  const containerRect = getElementVisualRect(doc.scrollContainer!);
  const viewport = relativeBlock.hostElement.ownerDocument.documentElement;
  const gap = 8;
  const canTop = lines.top - toolbarHeight - gap >= Math.max(containerRect.top, 0) + gap;
  const canBottom = lines.bottom + toolbarHeight + gap <= Math.min(containerRect.bottom, viewport.clientHeight) - gap;
  const preferBottom = !selection.isInSameBlock && isForward;
  let relativeYPos: 'top' | 'bottom';
  if (preferBottom) {
    relativeYPos = canBottom ? 'bottom' : (canTop ? 'top' : 'bottom');
  } else {
    relativeYPos = canTop ? 'top' : (canBottom ? 'bottom' : 'top');
  }

  const edge = relativeYPos === 'top' ? lines.first : lines.last;
  const selCenterX = (edge.left + edge.right) / 2;
  const containerCenterX = (containerRect.left + containerRect.right) / 2;
  const relativeXPos: 'left' | 'right' = selCenterX > containerCenterX ? 'right' : 'left';
  const fallbackXPos: 'left' | 'right' = relativeXPos === 'left' ? 'right' : 'left';

  const fallbackYPos = relativeYPos === 'top' ? 'bottom' : 'top';
  const position = (y: 'top' | 'bottom', x: 'left' | 'right'): ConnectedPosition => ({
    ...POSITION_MAP[`${y}-${x}`], offsetY: y === 'top' ? -gap : gap,
  });
  return {
    // 以正文元素追踪祖先滚动，包含代码块中位于 block host 内部的滚动容器。
    connectElement: relativeBlock.nodeType === 'editable'
      ? (relativeBlock as EditableBlockComponent).containerElement ?? relativeBlock.hostElement
      : relativeBlock.hostElement,
    connectPositions: [
      position(relativeYPos, relativeXPos), position(relativeYPos, fallbackXPos),
      position(fallbackYPos, relativeXPos), position(fallbackYPos, fallbackXPos),
    ],
    getOriginRect: () => {
      const current = readLines();
      if (!current) return null;
      const edge = relativeYPos === 'top' ? current.first : current.last;
      // 垂直范围覆盖全部选中文字，翻到下方时不能仍锚定第一行。
      // 直接提供视口坐标，避免 CDK push 后再叠加巨大的段落相对偏移。
      return new DOMRect(edge.left, current.top, edge.right - edge.left, current.bottom - current.top);
    },
  };
}
