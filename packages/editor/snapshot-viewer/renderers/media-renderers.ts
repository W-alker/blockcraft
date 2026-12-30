import {
  computeCroppedImgCss,
  getAttachmentFileIcon,
  normalizeShapeRotation,
  splitAttachmentName,
} from '@ccc/blockcraft/snapshot-viewer/specs';
import type {BlockSnapshot, InlineModel} from "@ccc/blockcraft/framework/model";
import katex from "katex";
import {createBlockShell} from "../dom/create-block-shell";
import {
  createFormulaEnhancementTask,
  createIframeEnhancementTask,
  createImageEnhancementTask,
  createMediaSourceEnhancementTask,
  createMermaidEnhancementTask,
  createSnapshotIframeElement,
} from "../enhancers";
import {
  SnapshotBlockRenderer,
  SnapshotEnhancementTask,
  SnapshotRenderContext,
  MountedSnapshotNode,
} from "../types";
import {
  type BlockObjectSizeProps,
  type BlockObjectSizingCapability,
  normalizeObjectSize,
} from "@ccc/blockcraft/framework/block-std/primitives";
import {
  destroyResourcePlaceholder,
  iframeResourcePlaceholderAdapter,
  imageResourcePlaceholderAdapter,
  ResourcePlaceholderAdapter,
  ResourcePlaceholderController,
  ResourcePlaceholderElement,
  videoResourcePlaceholderAdapter,
} from '@ccc/blockcraft/global/resource-placeholder';

const MEDIA_FLAVOURS = new Set([
  "image",
  "video",
  "attachment",
  "formula",
]);
const IMAGE_OBJECT_SIZING: BlockObjectSizingCapability = {
  defaultWr: 100,
  defaultAr: 4 / 3,
};
const VIDEO_OBJECT_SIZING: BlockObjectSizingCapability = {
  defaultWr: 100,
  defaultAr: 16 / 9,
};

export function createMediaRenderers(): SnapshotBlockRenderer[] {
  return [{
    canRender: snapshot => snapshot.flavour === "audio",
    render: (ctx, snapshot) => renderAudio(snapshot, ctx),
    patch(ctx, current, next) {
      // Stateful controls must keep their listeners on the mounted DOM.
      const keepPlayer = current.snapshot.props['url'] === next.props['url'] && current.element.querySelector('audio')
      const fresh = keepPlayer ? createBlockShell(next) : renderAudio(next, ctx).element
      for (const name of current.element.getAttributeNames()) current.element.removeAttribute(name)
      for (const name of fresh.getAttributeNames()) current.element.setAttribute(name, fresh.getAttribute(name)!)
      if (keepPlayer) {
        const name = current.element.querySelector<HTMLElement>('.audio-name')!
        name.textContent = name.title = `${next.props['name'] || "音频"}`
        const audio = current.element.querySelector("audio")!
        if (!audio.hasAttribute("src")) {
          const url = resolveUrl(`${next.props['url'] || ""}`, ctx.options.baseUrl)
          ctx.scheduleEnhancement(createMediaSourceEnhancementTask(audio, url, `audio:${next.id}:${url}`))
        }
      } else {
        current.element.replaceChildren(...Array.from(fresh.childNodes))
      }
    },
  }, {
    canRender: snapshot => snapshot.flavour === "mermaid",
    render: (ctx, snapshot) => renderMermaid(snapshot, ctx),
    patch: (ctx, current, next) => patchMermaid(current, next, ctx),
  }, {
    canRender: (snapshot) => MEDIA_FLAVOURS.has(snapshot.flavour),
    render(ctx, snapshot) {
      switch (snapshot.flavour) {
        case "image":
          return renderImage(snapshot, ctx)
        case "video":
          return renderVideo(snapshot, ctx)
        case "attachment":
          return renderAttachment(snapshot, ctx)
        case "formula":
          return renderFormula(snapshot, ctx)
        default:
          return {element: createBlockShell(snapshot)}
      }
    },
  }]
}

function renderImage(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  const props = snapshot.props as Record<string, unknown>

  const figure = document.createElement("figure")
  figure.classList.add("image-block__container")
  figure.dataset["align"] = `${props["align"] || "left"}`

  const wrapper = document.createElement("div")
  wrapper.classList.add("img-wrapper")
  const rotation = normalizeShapeRotation(props["rotation"])
  if (rotation) wrapper.style.transform = `rotate(${rotation}deg)`
  wrapper.setAttribute("data-bc-print-visual-surface", "")

  const img = document.createElement("img")
  img.loading = "lazy"
  const cropCss = computeCroppedImgCss(props['crop'])
  applySnapshotObjectSizing(
    figure,
    wrapper,
    img,
    props,
    IMAGE_OBJECT_SIZING,
  )
  if (cropCss) {
    wrapper.setAttribute('data-bc-image-cropped', '')
    const normalizedSize = normalizeObjectSize(props as BlockObjectSizeProps, IMAGE_OBJECT_SIZING)
    const ar = normalizedSize?.ar ?? IMAGE_OBJECT_SIZING.defaultAr
    wrapper.style.aspectRatio = wrapper.style.aspectRatio || `${ar}`
    wrapper.style.setProperty('--bc-image-ar', `${ar}`)
    if (normalizedSize?.source === 'legacy') {
      const legacyWidth = Number(props['width'])
      wrapper.style.width = Number.isFinite(legacyWidth) && legacyWidth > 0
        ? `${legacyWidth}px`
        : '100%'
    }
    const viewport = document.createElement('div')
    viewport.classList.add('img-crop-viewport')
    img.style.width = cropCss.width
    img.style.height = cropCss.height
    img.style.left = cropCss.left
    img.style.top = cropCss.top
    viewport.append(img)
    wrapper.append(viewport)
  } else {
    wrapper.append(img)
    if (props['fit'] === 'fill') img.style.objectFit = 'fill'
  }

  const src = resolveUrl(`${props["src"] || ""}`, ctx.options.baseUrl)
  if (src) {
    scheduleSnapshotResourceEnhancement(
      ctx,
      createImageEnhancementTask(img, src, `image:${snapshot.id}:${src}`),
      wrapper,
      img,
      imageResourcePlaceholderAdapter,
      src,
    )
  } else {
    element.setAttribute("data-bc-image-empty", "")
    const placeholder = document.createElement("div")
    placeholder.classList.add("upload-hint")
    const icon = document.createElement("i")
    icon.className = "bc_icon bc_tianjiatupian"
    icon.setAttribute("aria-hidden", "true")
    const label = document.createElement("span")
    label.textContent = "点击插入图片"
    placeholder.append(icon, label)
    wrapper.replaceChildren(placeholder)
  }

  const childrenContainer = document.createElement("div")
  childrenContainer.classList.add("children-render-container")
  const imageChildren = snapshot.children as BlockSnapshot[]
  imageChildren.forEach((child) => childrenContainer.append(ctx.renderBlock(child)))

  figure.append(wrapper, childrenContainer)
  element.append(figure)
  return {element}
}

function renderVideo(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  const props = snapshot.props as Record<string, unknown>
  const url = resolveUrl(`${props["url"] || ""}`, ctx.options.baseUrl)
  if (!url) {
    element.append(createEmptyMediaState("video"))
    return {element}
  }

  const wrapper = document.createElement("div")
  wrapper.classList.add("video-block__wrapper", "resizable-container")
  wrapper.setAttribute("contenteditable", "false")
  applySnapshotObjectSizing(
    wrapper,
    wrapper,
    wrapper,
    props,
    VIDEO_OBJECT_SIZING,
  )

  const container = document.createElement("div")
  container.classList.add("video-block__container")

  if (isEmbedVideo(url, `${props["sourceType"] || ""}`)) {
    const embed = document.createElement("div")
    embed.classList.add("embed-container")
    // This inline background is part of the live video block contract and is
    // visible before/when an iframe is unavailable.
    embed.style.background = "#1a1a1a"
    container.append(embed)

    const embedUrl = toVideoEmbedUrl(url)
    if (embedUrl && ctx.options.resourcePolicy !== "off") {
      const iframe = createSnapshotIframeElement()
      embed.append(iframe)
      scheduleSnapshotResourceEnhancement(
        ctx,
        createIframeEnhancementTask(
          embed,
          embedUrl,
          `video-iframe:${snapshot.id}:${embedUrl}`,
        ),
        wrapper,
        iframe,
        iframeResourcePlaceholderAdapter,
        embedUrl,
      )
    }
  } else if (isDirectVideo(url, props["type"])) {
    const videoWrapper = document.createElement("div")
    videoWrapper.classList.add("video-wrapper")
    const video = document.createElement("video")
    video.controls = true
    video.preload = "metadata"
    videoWrapper.append(video)
    container.append(videoWrapper)
    scheduleSnapshotResourceEnhancement(
      ctx,
      createMediaSourceEnhancementTask(
        video,
        url,
        `video:${snapshot.id}:${url}`,
      ),
      wrapper,
      video,
      videoResourcePlaceholderAdapter,
      url,
      () => {
        if (props["poster"]) {
          video.poster = `${props["poster"]}`
        }
      },
    )
  } else {
    const preview = document.createElement("div")
    preview.classList.add("video-link-preview")
    preview.innerHTML = `<div class="link-info"><div class="link-title">视频链接</div><a class="link-url" target="_blank" rel="noopener noreferrer" href="${escapeAttribute(url)}">${escapeHtml(url)}</a><div class="link-hint">点击链接在新窗口打开视频</div></div>`
    container.append(preview)
  }

  wrapper.append(container)
  element.append(wrapper)
  return {element}
}

function scheduleSnapshotResourceEnhancement(
  ctx: SnapshotRenderContext,
  task: SnapshotEnhancementTask<string>,
  frame: HTMLElement,
  element: ResourcePlaceholderElement,
  adapter: ResourcePlaceholderAdapter,
  resourceKey: string,
  beforeApply?: () => void,
): void {
  if (ctx.options.resourcePolicy === "off") {
    return
  }

  const controller = new ResourcePlaceholderController(frame)
  ctx.registerDisposable?.(
    frame,
    () => destroyResourcePlaceholder(frame),
  )
  const apply = task.apply
  const wrappedTask: SnapshotEnhancementTask<string> = {
    ...task,
    apply(value) {
      controller.bind({
        element,
        adapter,
        resourceKey,
      })
      beforeApply?.()
      apply(value)
    },
  }
  ctx.scheduleEnhancement(wrappedTask)
}

function applySnapshotObjectSizing(
  widthTarget: HTMLElement,
  ratioTarget: HTMLElement,
  legacyTarget: HTMLElement,
  props: Record<string, unknown>,
  capability: BlockObjectSizingCapability,
): void {
  const normalized = normalizeObjectSize(
    props as BlockObjectSizeProps,
    capability,
  )
  if (normalized.source === "legacy") {
    const width = Number(props["width"])
    const height = Number(props["height"])
    if (Number.isFinite(width) && width > 0) {
      legacyTarget.style.width = `${width}px`
    }
    if (
      legacyTarget !== widthTarget &&
      Number.isFinite(height) &&
      height > 0
    ) {
      legacyTarget.style.height = `${height}px`
    }
    return
  }

  ratioTarget.dataset["bcObjectSizing"] = ""
  widthTarget.style.width = `${normalized.wr}%`
  ratioTarget.style.aspectRatio = `${normalized.ar}`
  if (ratioTarget !== widthTarget) ratioTarget.style.width = "100%"
}

function renderAudio(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  const props = snapshot.props as Record<string, unknown>
  const url = resolveUrl(`${props["url"] || ""}`, ctx.options.baseUrl)
  if (!url) {
    const hint = document.createElement("div")
    hint.className = "upload-hint"
    hint.contentEditable = "false"
    hint.innerHTML = '<i class="bc_icon bc_yinpin" aria-hidden="true"></i><span>点击插入音频</span>'
    element.append(hint)
    return {element}
  }

  const wrapper = document.createElement("div")
  wrapper.className = "audio-block__wrapper"
  wrapper.contentEditable = "false"
  // Static markup only; user-provided names are assigned through textContent.
  wrapper.innerHTML = `
    <div class="audio-heading">
      <i class="audio-heading__icon bc_icon bc_yinpin" aria-hidden="true"></i>
      <span class="audio-name"></span><span class="audio-status">0:00</span>
    </div>
    <div class="audio-player">
      <button type="button" class="audio-player__button audio-player__button--primary cs-btn cs-btn-primary cs-btn-sm cs-btn-shape-circle cs-btn-icon-only">
        <span class="cs-icon cs-btn-icon" aria-hidden="true"><i class="csicon csicon-play-bold"></i></span>
      </button>
      <span class="audio-player__time audio-player__time--current">0:00</span>
      <input class="audio-player__seek" type="range" min="0" max="0" step="0.01" value="0" aria-label="音频播放进度">
      <span class="audio-player__time">0:00</span>
      <button type="button" class="audio-player__button audio-player__button--volume cs-btn cs-btn-text cs-btn-sm cs-btn-shape-circle cs-btn-icon-only">
        <span class="cs-icon cs-btn-icon" aria-hidden="true"><i class="csicon csicon-volume"></i></span>
      </button>
      <audio preload="metadata"></audio>
    </div>`
  const name = wrapper.querySelector<HTMLElement>(".audio-name")!
  name.textContent = name.title = `${props["name"] || "音频"}`
  const audio = wrapper.querySelector("audio")!
  const play = wrapper.querySelector<HTMLButtonElement>(".audio-player__button--primary")!
  const mute = wrapper.querySelector<HTMLButtonElement>(".audio-player__button--volume")!
  const seek = wrapper.querySelector<HTMLInputElement>("input")!
  const times = wrapper.querySelectorAll<HTMLElement>(".audio-player__time")
  const status = wrapper.querySelector<HTMLElement>(".audio-status")!
  let failed = false
  let disposed = false
  const formatTime = (seconds: number) => {
    const value = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
    return `${Math.floor(value / 60)}:${Math.floor(value % 60).toString().padStart(2, "0")}`
  }
  const sync = () => {
    if (disposed) return
    const duration = Number.isFinite(audio.duration) ? Math.max(0, audio.duration) : 0
    const playing = !audio.paused && !audio.ended
    play.disabled = mute.disabled = failed || ctx.options.resourcePolicy === "off"
    seek.disabled = play.disabled || duration <= 0
    play.setAttribute("aria-label", playing ? "暂停音频" : "播放音频")
    play.title = playing ? "暂停" : "播放"
    play.querySelector("i")!.className = `csicon csicon-${playing ? "pause-bold" : "play-bold"}`
    mute.setAttribute("aria-label", audio.muted ? "取消静音" : "静音")
    mute.title = audio.muted ? "取消静音" : "静音"
    mute.querySelector("i")!.className = `csicon csicon-${audio.muted ? "volume-off" : "volume"}`
    times[0]!.textContent = formatTime(audio.currentTime)
    times[1]!.textContent = formatTime(duration)
    status.textContent = failed ? "无法播放" : formatTime(duration)
    status.classList.toggle("audio-status--error", failed)
    seek.max = `${duration}`
    seek.value = `${audio.currentTime || 0}`
    seek.style.setProperty("--audio-progress", `${duration ? Math.min(100, Math.max(0, audio.currentTime / duration * 100)) : 0}%`)
  }
  const cleanups: (() => void)[] = []
  const listen = (target: EventTarget, event: string, callback: EventListener) => {
    target.addEventListener(event, callback)
    cleanups.push(() => target.removeEventListener(event, callback))
  }
  listen(play, "click", event => {
    event.stopPropagation()
    if (play.disabled) return
    if (!audio.paused) audio.pause()
    else void audio.play().catch(sync)
  })
  listen(mute, "click", event => {
    event.stopPropagation()
    if (!mute.disabled) audio.muted = !audio.muted
  })
  listen(seek, "input", () => {
    if (seek.disabled || !Number.isFinite(seek.valueAsNumber)) return
    audio.currentTime = Math.min(audio.duration, Math.max(0, seek.valueAsNumber))
    sync()
  })
  for (const event of ["durationchange", "timeupdate", "play", "pause", "ended", "volumechange"]) listen(audio, event, sync)
  listen(audio, "loadedmetadata", () => { failed = false; sync() })
  listen(audio, "error", () => { failed = true; sync() })
  ctx.registerDisposable?.(wrapper, () => {
    disposed = true
    cleanups.forEach(cleanup => cleanup())
    audio.pause()
    audio.removeAttribute("src")
    audio.load()
  })
  sync()
  element.append(wrapper)

  ctx.scheduleEnhancement(createMediaSourceEnhancementTask(audio, url, `audio:${snapshot.id}:${url}`))
  return {element}
}

function renderAttachment(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  const props = snapshot.props as Record<string, unknown>
  const url = `${props["url"] || ""}`

  if (!url) {
    const empty = document.createElement("div")
    empty.classList.add("attachment-block__empty")
    empty.setAttribute("contenteditable", "false")
    const emptyIcon = createAttachmentIcon("file-unknown", snapshot.id, ctx)
    const emptyLabel = document.createElement("span")
    emptyLabel.textContent = "上传文件"
    empty.append(emptyIcon, emptyLabel)
    element.append(empty)
    return {element}
  }

  const iconName = getAttachmentFileIcon(`${props['type'] || ''}`, `${props['name'] || ''}`)
  const iconWrapper = document.createElement("div")
  iconWrapper.classList.add("attachment-block__icon-wrapper")
  iconWrapper.append(createAttachmentIcon(iconName, snapshot.id, ctx))

  const info = document.createElement("div")
  info.classList.add("attachment-block__info")

  const name = document.createElement("div")
  name.classList.add("attachment-block__name")
  name.title = `${props["name"] || "附件"}`
  const fileName = splitAttachmentName(name.title)
  const stem = document.createElement('span')
  stem.className = 'attachment-block__name-stem'
  stem.textContent = fileName.stem
  const extension = document.createElement('span')
  extension.className = 'attachment-block__name-extension'
  extension.textContent = fileName.extension
  name.append(stem, extension)

  info.append(name)
  element.append(iconWrapper, info)
  if (props["size"] != null) {
    const size = document.createElement("div")
    size.classList.add("attachment-block__size")
    size.textContent = formatFileSize(Number(props["size"] || 0))
    element.append(size)
  }
  return {element}
}

function createAttachmentIcon(name: string, id: string, ctx: SnapshotRenderContext): HTMLElement {
  const icon = document.createElement('span')
  icon.className = 'cs-icon'
  icon.setAttribute('aria-hidden', 'true')
  icon.dataset['fileIcon'] = name
  const fallback = document.createElement('i')
  fallback.className = 'csicon csicon-file'
  icon.append(fallback)
  if (ctx.options.resolveSvgIcon) {
    ctx.scheduleEnhancement({
      key: `attachment-icon:${id}:${name}`,
      target: icon,
      policy: 'eager',
      load: (signal: AbortSignal) => ctx.options.resolveSvgIcon!(name, signal),
      apply: (value: SVGElement | null) => {
        if (!value) return
        const inner = document.createElement('span')
        inner.className = 'cs-icon-inner'
        inner.append(value.cloneNode(true))
        icon.replaceChildren(inner)
      },
    })
  }
  return icon
}

function renderFormula(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  const props = snapshot.props as Record<string, unknown>

  const container = document.createElement("div")
  container.classList.add("formula-block-container")
  const display = document.createElement("div")
  display.classList.add("formula-display")

  const latex = `${props["latex"] || ""}`
  if (!latex) {
    display.innerHTML = '<span class="formula-placeholder"><span class="formula-placeholder-icon">T<sub>E</sub>X</span> 添加数学公式</span>'
  } else {
    try {
      katex.render(latex, display, {
        displayMode: true,
        throwOnError: false,
        output: "mathml",
      })
    } catch {
      display.textContent = latex
    }

    const customTask = createFormulaEnhancementTask(
      ctx.options,
      latex,
      display,
      `formula:${snapshot.id}:${latex}`
    )
    if (customTask) {
      ctx.scheduleEnhancement(customTask)
    }
  }

  container.append(display)
  element.append(container)
  return {element}
}

function renderMermaid(snapshot: BlockSnapshot, ctx: SnapshotRenderContext) {
  const element = createBlockShell(snapshot)
  element.setAttribute("data-mode", "graph")

  const content = document.createElement("div")
  content.classList.add("content")

  const graphContainer = document.createElement("div")
  graphContainer.classList.add("graph-container")
  const graphCon = document.createElement("div")
  graphCon.classList.add("graph-con")
  graphContainer.append(graphCon)

  content.append(graphContainer)
  element.append(content)
  scheduleMermaidGraph(snapshot, ctx, graphCon)

  return {element}
}

function patchMermaid(current: MountedSnapshotNode, next: BlockSnapshot, ctx: SnapshotRenderContext) {
  const shell = createBlockShell(next)
  for (const name of current.element.getAttributeNames()) current.element.removeAttribute(name)
  for (const name of shell.getAttributeNames()) current.element.setAttribute(name, shell.getAttribute(name)!)
  current.element.setAttribute("data-mode", "graph")

  const graph = current.element.querySelector<HTMLElement>(".graph-con")
  if (!graph || !collectMermaidSource(next).trim()) {
    // Replacing an emptied target also invalidates any late render for its old source.
    current.element.replaceChildren(...Array.from(renderMermaid(next, ctx).element.childNodes))
    return
  }
  // Keep the last valid SVG while an incomplete streamed source is rendering.
  scheduleMermaidGraph(next, ctx, graph)
}

function scheduleMermaidGraph(snapshot: BlockSnapshot, ctx: SnapshotRenderContext, target: HTMLElement) {
  const source = collectMermaidSource(snapshot)
  const task = createMermaidEnhancementTask(ctx.options, source, target, `mermaid:${snapshot.id}:${source}`)
  if (task) ctx.scheduleEnhancement(task)
}

function createEmptyMediaState(kind: "video" | "audio") {
  const wrapper = document.createElement("div")
  wrapper.classList.add("bc-snapshot-empty-state", `bc-snapshot-empty-state--${kind}`)

  const icon = document.createElement("i")
  icon.className = `bc_icon ${kind === "video" ? "bc_shipin" : "bc_yinpin"}`

  const title = document.createElement("div")
  title.classList.add("bc-snapshot-empty-state__title")
  title.textContent = kind === "video" ? "无视频资源" : "无音频资源"

  wrapper.append(icon, title)
  return wrapper
}

function collectMermaidSource(snapshot: BlockSnapshot): string {
  const children = snapshot.children as BlockSnapshot[]
  const textarea = children[0]
  if (!textarea) {
    return ""
  }
  const content = textarea.children as InlineModel
  return content
    .map((item: InlineModel[number]) => typeof item.insert === "string" ? item.insert : "")
    .join("")
}

function resolveUrl(url: string, baseUrl?: string): string {
  if (!url) {
    return ""
  }
  if (!baseUrl) {
    return url
  }

  try {
    return new URL(url, baseUrl).toString()
  } catch {
    return url
  }
}

function isEmbedVideo(url: string, sourceType: string): boolean {
  if (sourceType === "embed") {
    return true
  }
  return /youtube\.com|youtu\.be|bilibili\.com|b23\.tv|vimeo\.com|youku\.com/.test(url)
}

function toVideoEmbedUrl(url: string): string | null {
  const youtubeMatch = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]+)/)
  if (youtubeMatch) {
    return `https://www.youtube.com/embed/${youtubeMatch[1]}?rel=0`
  }

  const bilibiliMatch = url.match(/(?:bilibili\.com\/video\/|b23\.tv\/)(BV[a-zA-Z0-9]+)/)
  if (bilibiliMatch) {
    return `https://player.bilibili.com/player.html?bvid=${bilibiliMatch[1]}&page=1&high_quality=1&danmaku=0&autoplay=0`
  }

  const vimeoMatch = url.match(/(?:vimeo\.com\/|player\.vimeo\.com\/video\/)(\d+)/)
  if (vimeoMatch) {
    return `https://player.vimeo.com/video/${vimeoMatch[1]}`
  }

  return url
}

function isDirectVideo(url: string, type: unknown): boolean {
  if (typeof type === "string" && type.startsWith("video/")) {
    return true
  }
  return /\.(mp4|webm|ogg|mov|avi|mkv|m4v|3gp)(\?.*)?$/i.test(url)
}

function formatFileSize(size: number): string {
  if (!size) {
    return "0 B"
  }
  if (size < 1024) {
    return `${size} B`
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`
  }
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function escapeAttribute(value: string): string {
  return escapeHtml(value)
}
