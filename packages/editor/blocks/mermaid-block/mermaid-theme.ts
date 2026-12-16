import mermaid from 'mermaid'

export type MermaidRenderTheme = 'dark' | 'default'

let appliedTheme: MermaidRenderTheme | null = null
let activeTheme: MermaidRenderTheme | null = null
let activeRenderCount = 0
let activeBatchDone: Promise<void> = Promise.resolve()
let resolveActiveBatch: (() => void) | null = null

function parseRgbChannel(value: string): number | null {
  const num = Number(value.trim())
  return Number.isFinite(num) && num >= 0 && num <= 255 ? num : null
}

/**
 * Returns true when an authored CSS color token (`#fff`, `#ffffff`, `rgb(...)`)
 * represents a light background surface (relative luminance > 0.5).
 */
export function isLightCssColor(color: string): boolean {
  const raw = color.trim().toLowerCase()
  if (!raw) return false
  if (raw === 'white') return true
  if (raw === 'black') return false

  let r: number | null = null
  let g: number | null = null
  let b: number | null = null

  if (raw.startsWith('#')) {
    const hex = raw.slice(1)
    if (hex.length === 3 || hex.length === 4) {
      r = parseInt(hex[0] + hex[0], 16)
      g = parseInt(hex[1] + hex[1], 16)
      b = parseInt(hex[2] + hex[2], 16)
    } else if (hex.length === 6 || hex.length === 8) {
      r = parseInt(hex.slice(0, 2), 16)
      g = parseInt(hex.slice(2, 4), 16)
      b = parseInt(hex.slice(4, 6), 16)
    }
  } else {
    const rgbMatch = raw.match(/^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)/)
    if (rgbMatch) {
      r = parseRgbChannel(rgbMatch[1])
      g = parseRgbChannel(rgbMatch[2])
      b = parseRgbChannel(rgbMatch[3])
    }
  }

  if (r === null || g === null || b === null || Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return false
  }
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  return luminance > 0.5
}

export function resolveMermaidRenderTheme(
  docTheme: string | undefined,
  hostElement?: HTMLElement | null,
): MermaidRenderTheme {
  const effectiveTheme = docTheme
    ?? hostElement?.ownerDocument?.body?.getAttribute('blockcraft-theme')
    ?? 'light'
  if (effectiveTheme !== 'dark') return 'default'

  // Respect local light-paper surfaces (e.g., fixed-light paper or custom light
  // document background inside a dark host window).
  if (hostElement?.isConnected) {
    const view = hostElement.ownerDocument.defaultView
    const surfaceBg = view?.getComputedStyle(hostElement)?.getPropertyValue('--bc-bg-primary')?.trim()
    if (surfaceBg && isLightCssColor(surfaceBg)) {
      return 'default'
    }
  }
  return 'dark'
}

function applyMermaidTheme(theme: MermaidRenderTheme): void {
  const siteConfig = mermaid.mermaidAPI?.getSiteConfig?.()
  const currentTheme = typeof siteConfig?.theme === 'string' ? siteConfig.theme : null
  if (appliedTheme === theme && (currentTheme === null || currentTheme === theme)) {
    return
  }

  const {
    theme: _theme,
    themeVariables: _themeVariables,
    darkMode: _darkMode,
    ...preserved
  } = siteConfig ?? {}

  mermaid.initialize({
    ...preserved,
    startOnLoad: false,
    suppressErrorRendering: true,
    theme,
  })
  appliedTheme = theme
}

function releaseBatch(): void {
  activeRenderCount = Math.max(0, activeRenderCount - 1)
  if (activeRenderCount === 0) {
    activeTheme = null
    const done = resolveActiveBatch
    resolveActiveBatch = null
    done?.()
  }
}

/**
 * Renders Mermaid SVG under the requested theme.
 * Same-theme renders proceed synchronously without extra microtask delay;
 * cross-theme renders wait for the current theme's in-flight batch to settle
 * so global Mermaid config never leaks between concurrent light/dark renders.
 */
export function renderMermaidWithTheme(
  id: string,
  code: string,
  theme: MermaidRenderTheme,
  container?: HTMLElement,
): Promise<Awaited<ReturnType<typeof mermaid.render>>> {
  const run = (): Promise<Awaited<ReturnType<typeof mermaid.render>>> => {
    if (activeRenderCount === 0) {
      activeTheme = theme
      activeBatchDone = new Promise<void>(resolve => {
        resolveActiveBatch = resolve
      })
    }
    activeRenderCount += 1
    applyMermaidTheme(theme)

    let renderPromise: Promise<Awaited<ReturnType<typeof mermaid.render>>>
    try {
      renderPromise = container ? mermaid.render(id, code, container) : mermaid.render(id, code)
    } catch (error) {
      releaseBatch()
      return Promise.reject(error)
    }

    return renderPromise.finally(releaseBatch)
  }

  if (activeRenderCount > 0 && activeTheme !== theme) {
    return activeBatchDone.then(() => renderMermaidWithTheme(id, code, theme, container))
  }
  return run()
}

/** @internal test helper */
export function resetMermaidThemeStateForTesting(): void {
  appliedTheme = null
  activeTheme = null
  activeRenderCount = 0
  activeBatchDone = Promise.resolve()
  resolveActiveBatch = null
}
