import {SnapshotEnhancementTask, SnapshotViewerOptions} from "../types";

type MermaidModule = typeof import("mermaid").default
type MermaidSnapshotTheme = "dark" | "default"
let mermaidModulePromise: Promise<MermaidModule> | null = null
let appliedSnapshotTheme: MermaidSnapshotTheme | null = null

function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import("mermaid").then((mod) => mod.default)
  }
  return mermaidModulePromise
}

function resolveSnapshotMermaidTheme(target?: Element): MermaidSnapshotTheme {
  const doc = target?.ownerDocument
  if (doc?.body?.getAttribute("blockcraft-theme") !== "dark") {
    return "default"
  }
  if (target instanceof HTMLElement && target.isConnected) {
    const bg = doc.defaultView?.getComputedStyle(target)?.getPropertyValue("--bc-bg-primary")?.trim().toLowerCase()
    if (bg === "white" || bg === "#fff" || bg === "#ffffff" || bg === "rgb(255, 255, 255)") {
      return "default"
    }
  }
  return "dark"
}

async function ensureMermaidReady(theme: MermaidSnapshotTheme): Promise<MermaidModule> {
  const mermaid = await loadMermaid()
  const siteConfig = mermaid.mermaidAPI?.getSiteConfig?.()
  const currentTheme = typeof siteConfig?.theme === "string" ? siteConfig.theme : null
  if (appliedSnapshotTheme !== theme || (currentTheme !== null && currentTheme !== theme)) {
    try {
      const {
        theme: _theme,
        themeVariables: _themeVariables,
        darkMode: _darkMode,
        ...preserved
      } = siteConfig ?? {}
      mermaid.initialize({...preserved, startOnLoad: false, suppressErrorRendering: true, theme})
    } catch {
      // mermaid may have been initialized elsewhere; ignore.
    }
    appliedSnapshotTheme = theme
  }
  return mermaid
}

let renderCounter = 0
function nextRenderId() {
  renderCounter += 1
  return `bc-snapshot-mermaid-${Date.now().toString(36)}-${renderCounter}`
}

async function defaultMermaidRender(source: string, signal: AbortSignal, target?: Element): Promise<string> {
  const theme = resolveSnapshotMermaidTheme(target)
  const mermaid = await ensureMermaidReady(theme)
  if (signal.aborted) {
    throw new DOMException("Aborted", "AbortError")
  }
  const {svg} = await mermaid.render(nextRenderId(), source)
  return svg
}

export function createMermaidEnhancementTask(
  options: SnapshotViewerOptions,
  source: string,
  target: Element,
  key: string
): SnapshotEnhancementTask<string> | null {
  if (!source.trim()) {
    return null
  }

  const customRender = options.enhancers?.mermaid?.render

  return {
    key,
    target,
    policy: "eager",
    load: (signal) => customRender ? customRender(source, signal) : defaultMermaidRender(source, signal, target),
    apply: (value) => {
      (target as HTMLElement).innerHTML = value
    },
  }
}
