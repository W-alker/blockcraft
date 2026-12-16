import {paragraphAlignmentStyles} from '@ccc/blockcraft/framework/block-std/typography';
import type {BlockSnapshot, InlineModel} from "@ccc/blockcraft/framework/model";
import {splitDeltaByLineBreak} from '@ccc/blockcraft/global/utils';
import {
  applyParagraphDecoration,
  type OrderedMarkerStyleId,
  resolveOrderedMarker,
  resolveOrderedMarkerDigitScale,
} from "@ccc/blockcraft/snapshot-viewer/specs";
import {renderHighlightedCodeModel} from "../highlight/render-highlighted-code";
import {createBlockShell} from "../dom/create-block-shell";
import {createEditableContainer} from "../dom/editable-container";
import {SnapshotBlockRenderer, SnapshotRenderContext} from "../types";

const TEXT_FLAVOURS = new Set([
  "paragraph",
  "bullet",
  "ordered",
  "todo",
  "blockquote",
  "caption",
  "code",
]);

export function createTextRenderers(): SnapshotBlockRenderer[] {
  return [{
    canRender: snapshot => snapshot.flavour === 'mermaid-textarea',
    render: (ctx, snapshot) => renderMermaidTextarea(snapshot, ctx),
    patch(ctx, current, next) {
      const target = current.element
      const fresh = createBlockShell(next)
      fresh.classList.add('edit-container')
      for (const name of target.getAttributeNames()) target.removeAttribute(name)
      for (const name of fresh.getAttributeNames()) target.setAttribute(name, fresh.getAttribute(name)!)
      target.replaceChildren(ctx.createInlineContent(next.children as InlineModel))
      scheduleCodeHighlight(target, next, ctx, {lang: 'mermaid', withLineBreak: false})
    },
  }, {
    canRender: (snapshot) => TEXT_FLAVOURS.has(snapshot.flavour),
    render(ctx, snapshot) {
      switch (snapshot.flavour) {
        case "bullet":
          return renderBullet(snapshot, ctx)
        case "ordered":
          return renderOrdered(snapshot, ctx)
        case "todo":
          return renderTodo(snapshot, ctx)
        case "code":
          return renderCode(snapshot, ctx)
        case "blockquote":
        case "caption":
        case "paragraph":
        default:
          return renderSimpleEditable(snapshot, ctx)
      }
    },
  }]
}

function renderSimpleEditable(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  applyEditableProps(element, snapshot)
  const content = createEditableContainer(ctx, snapshot, {host: element})
  if (snapshot.flavour === 'paragraph') {
    content.classList.add('bc-paragraph-text')
    applyParagraphDecoration(element, snapshot.props['decoration'], snapshot.props['textAlign'])
  }
  element.append(content)
  return {element}
}

function renderBullet(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  applyListAlignment(element, snapshot)

  const prefix = document.createElement("span")
  prefix.classList.add("bullet-block-prefix")
  prefix.setAttribute("contenteditable", "false")

  const marker = document.createElement("span")
  marker.classList.add(getBulletClass(snapshot))
  prefix.append(marker)

  element.append(prefix, createEditableContainer(ctx, snapshot, {host: element}))
  return {element}
}

function renderOrdered(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  applyListAlignment(element, snapshot)

  const props = snapshot.props as Record<string, unknown>
  const marker = resolveOrderedMarker(
    Number(props["order"] ?? 0),
    Number(props["depth"] ?? 0),
    props["ms"] as OrderedMarkerStyleId | null | undefined,
  )
  const prefix = document.createElement("button")
  prefix.classList.add("ordered-block-prefix")
  prefix.setAttribute("type", "button")
  prefix.setAttribute("contenteditable", "false")
  if (marker.enclosure) {
    prefix.setAttribute("data-bc-marker-enclosure", marker.enclosure)
  }
  const text = document.createElement("span")
  text.classList.add("ordered-block-prefix__text")
  const digitScale = resolveOrderedMarkerDigitScale(marker.text, marker.enclosure)
  if (digitScale) text.style.fontSize = digitScale
  text.textContent = marker.text
  prefix.append(text)

  element.append(prefix, createEditableContainer(ctx, snapshot, {host: element}))
  return {element}
}

function renderTodo(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  applyListAlignment(element, snapshot)

  const props = snapshot.props as Record<string, unknown>
  if (props["checked"]) {
    element.classList.add("is-checked")
  }

  const button = document.createElement("button")
  button.classList.add("todo-block-button")
  button.setAttribute("contenteditable", "false")

  const icon = document.createElement("i")
  icon.className = `bc_icon ${props["checked"] ? "bc_xuanzhong-fill" : "bc_weixuanzhong"}`
  button.append(icon)

  element.append(button, createEditableContainer(ctx, snapshot, {host: element}))
  return {element}
}

function renderCode(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  const props = snapshot.props as Record<string, unknown>
  if (props["collapse"]) {
    element.classList.add("is-collapse")
  }

  const head = document.createElement("div")
  head.classList.add("code-block__head")
  head.setAttribute("contenteditable", "false")

  const collapseButton = document.createElement("span")
  collapseButton.classList.add("head-btn", "btn-collapse")
  const collapseIcon = document.createElement("i")
  collapseIcon.className = "bc_icon bc_a-sanjiao-jinru6"
  collapseButton.append(collapseIcon)

  const blockName = document.createElement("span")
  blockName.classList.add("block-name")
  blockName.textContent = `${props["blockName"] || "代码块"}`

  const headGroup = document.createElement("div")
  headGroup.classList.add("head-btn__group")
  const headButton = document.createElement("div")
  headButton.classList.add("head-btn")
  const lang = document.createElement("span")
  lang.classList.add("lang")
  lang.textContent = `${props["lang"] || "PlainText"}`
  headButton.append(lang)

  const copyButton = document.createElement("div")
  copyButton.classList.add("head-btn")
  copyButton.setAttribute("data-bc-print-exclude", "true")
  const copyIcon = document.createElement("i")
  copyIcon.className = "bc_icon bc_fuzhi"
  copyButton.append(copyIcon, document.createTextNode(" 复制"))

  headGroup.append(headButton, copyButton)
  head.append(collapseButton, blockName, headGroup)

  const wrapper = document.createElement("div")
  wrapper.classList.add("edit-container-wrapper", "bc-scrollable-container")
  if (props["h"]) {
    wrapper.style.height = `${props["h"]}px`
  }

  // No `host`: shiki restructures this container, so the always-placeholder
  // contract deliberately does not apply to highlighted code.
  const content = document.createElement('pre')
  content.classList.add('edit-container')
  content.append(createCodeContent(ctx, snapshot.children as InlineModel))
  scheduleCodeHighlight(content, snapshot, ctx, {
    lang: `${props["lang"] || "PlainText"}`,
    withLineBreak: true,
  })
  wrapper.append(content)

  element.append(head, wrapper)
  return {element}
}

function renderMermaidTextarea(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  // The live Mermaid textarea is itself the edit-container. An extra inner
  // wrapper inherits Mermaid padding and shifts the block height by 6px.
  element.classList.add('edit-container')
  element.append(ctx.createInlineContent(snapshot.children as InlineModel))
  scheduleCodeHighlight(element, snapshot, ctx, {
    lang: "mermaid",
    withLineBreak: false,
  })
  return {element}
}

export function scheduleCodeBlockHighlight(
  target: HTMLElement,
  snapshot: BlockSnapshot,
  ctx: SnapshotRenderContext,
): void {
  const props = snapshot.props as Record<string, unknown>
  scheduleCodeHighlight(target, snapshot, ctx, {
    lang: `${props["lang"] || "PlainText"}`,
    withLineBreak: true,
  })
}

export function appendCodeLineText(container: HTMLElement, extra: string): boolean {
  const lastLine = container.lastElementChild
  if (!lastLine || lastLine.localName !== 'c-line') {
    return false
  }
  if (!extra) {
    return true
  }

  const segments: string[] = []
  let cursor = 0
  while (cursor < extra.length) {
    const newlineIndex = extra.indexOf('\n', cursor)
    if (newlineIndex === -1) {
      segments.push(extra.slice(cursor))
      break
    }
    segments.push(extra.slice(cursor, newlineIndex + 1))
    cursor = newlineIndex + 1
    if (cursor === extra.length) {
      segments.push('')
    }
  }

  let endBreak = lastLine.lastElementChild
  if (!endBreak || !endBreak.classList.contains('bc-end-break')) {
    endBreak = null
  }

  const firstSegment = segments[0]!
  if (firstSegment.length > 0) {
    const prevSibling = endBreak ? endBreak.previousSibling : lastLine.lastChild
    const canAppendPlain =
      prevSibling instanceof HTMLElement &&
      prevSibling.localName === 'c-element' &&
      prevSibling.attributes.length === 0 &&
      prevSibling.firstElementChild?.localName === 'c-text' &&
      prevSibling.firstElementChild.firstChild?.nodeType === Node.TEXT_NODE
    if (canAppendPlain) {
      (prevSibling.firstElementChild!.firstChild as Text).appendData(firstSegment)
    } else {
      const cEl = createPlainCodeTextElement(firstSegment)
      if (endBreak) {
        lastLine.insertBefore(cEl, endBreak)
      } else {
        lastLine.append(cEl)
      }
    }
  }

  if (segments.length > 1) {
    if (endBreak) {
      endBreak.remove()
    } else {
      endBreak = createCodeEndBreak()
    }
    const fragment = document.createDocumentFragment()
    for (let i = 1; i < segments.length; i += 1) {
      const line = document.createElement('c-line')
      const seg = segments[i]!
      if (seg.length > 0) {
        line.append(createPlainCodeTextElement(seg))
      }
      if (i === segments.length - 1) {
        line.append(endBreak)
      }
      fragment.append(line)
    }
    container.append(fragment)
  }

  return true
}

function createPlainCodeTextElement(text: string): HTMLElement {
  const element = document.createElement('c-element')
  const inner = document.createElement('c-text')
  inner.textContent = text
  element.append(inner)
  return element
}

function scheduleCodeHighlight(
  target: HTMLElement,
  snapshot: BlockSnapshot,
  ctx: SnapshotRenderContext,
  options: {
    lang: string
    withLineBreak: boolean
  }
) {
  const source = stringifyInlineText(snapshot.children as InlineModel)
  if (!source) {
    return
  }

  const theme = document.body.getAttribute("blockcraft-theme") === "dark" ? "github-dark" : "github-light"

  ctx.scheduleEnhancement({
    key: `code-highlight:${snapshot.id}:${options.lang}:${theme}:${source}`,
    target,
    policy: "eager",
    load: async () => renderHighlightedCodeModel(source, {
      lang: options.lang,
      withLineBreak: options.withLineBreak,
      theme,
    }),
    apply: (model) => {
      target.replaceChildren()
      // ctx.createInlineContent, not a bare renderInline: it threads
      // inlineEmbeds AND registers resource-placeholder disposables — this
      // apply hook must not be the one inline path that skips either.
      target.append(options.withLineBreak
        ? createCodeContent(ctx, model as InlineModel)
        : ctx.createInlineContent(model as InlineModel))
    },
  })
}

/** Code-only canonical rows; CSS counters derive numbering from these elements. */
function createCodeContent(ctx: SnapshotRenderContext, model: InlineModel): DocumentFragment {
  const fragment = document.createDocumentFragment()
  let pending: InlineModel = []
  const appendLine = () => {
    const line = document.createElement('c-line')
    line.append(ctx.createInlineContent(pending))
    fragment.append(line)
    pending = []
    return line
  }
  for (const parts of splitDeltaByLineBreak(model)) {
    pending.push(...parts)
    const tail = parts[parts.length - 1]
    // A hidden revision newline must not introduce a visible row boundary.
    if (tail?.insert === '\n' && tail.attributes?.['s:display'] !== 'none') appendLine()
  }
  appendLine().append(createCodeEndBreak())
  return fragment
}

function createCodeEndBreak(): HTMLElement {
  // Match the live ScrollBlot's terminal break inside the final logical row.
  const end = document.createElement('c-element')
  end.className = 'bc-end-break'
  end.append(document.createElement('br'))
  return end
}

function applyEditableProps(element: HTMLElement, snapshot: BlockSnapshot) {
  const props = snapshot.props as Record<string, unknown>
  if (props["heading"]) {
    element.dataset["heading"] = `${props["heading"]}`
  }
  if (props["textAlign"]) {
    Object.assign(element.style, paragraphAlignmentStyles(snapshot.props.textAlign))
  }
}

function applyListAlignment(element: HTMLElement, snapshot: BlockSnapshot) {
  const textAlign = `${snapshot.props.textAlign || ""}`
  if (textAlign === "center") {
    element.style.justifyContent = "center"
  } else if (textAlign === "right") {
    element.style.justifyContent = "flex-end"
  }
}

function getBulletClass(snapshot: BlockSnapshot): string {
  const depth = Number((snapshot.props as Record<string, unknown>)["depth"] || 0)
  const bulletType = (depth + 1) % 3 === 0 ? 2 : (depth & 1)
  if (bulletType === 2) {
    return "square"
  }
  if (bulletType === 1) {
    return "circle"
  }
  return "point"
}

function stringifyInlineText(model: InlineModel) {
  return model
    .map((item) => typeof item.insert === "string" ? item.insert : "")
    .join("")
}
