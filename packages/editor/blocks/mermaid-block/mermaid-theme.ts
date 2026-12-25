import type mermaid from 'mermaid'

export type MermaidRenderTheme = 'dark' | 'default'
type MermaidModule = typeof mermaid

let appliedTheme: MermaidRenderTheme | null = null
let loadedMermaid: MermaidModule | null = null
let mermaidModulePromise: Promise<MermaidModule> | null = null

export function loadMermaid(): Promise<MermaidModule> {
  if (loadedMermaid) {
    return Promise.resolve(loadedMermaid)
  }
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid')
      .then(mod => {
        loadedMermaid = mod.default
        return loadedMermaid
      })
      .catch(error => {
        mermaidModulePromise = null
        throw error
      })
  }
  return mermaidModulePromise
}

export function resolveMermaidRenderTheme(
  docTheme: string | undefined,
  hostElement?: HTMLElement | null,
): MermaidRenderTheme {
  const effectiveTheme = docTheme
    ?? hostElement?.ownerDocument?.body?.getAttribute('blockcraft-theme')
    ?? 'light'
  return effectiveTheme === 'dark' ? 'dark' : 'default'
}

function renderWithMermaid(
  mermaidApi: MermaidModule,
  id: string,
  code: string,
  theme: MermaidRenderTheme,
  container?: HTMLElement,
): Promise<Awaited<ReturnType<MermaidModule['render']>>> {
  const siteConfig = mermaidApi.mermaidAPI?.getSiteConfig?.()
  const currentTheme = typeof siteConfig?.theme === 'string' ? siteConfig.theme : null
  if (appliedTheme !== theme || (currentTheme !== null && currentTheme !== theme)) {
    const {
      theme: _theme,
      themeVariables: _themeVariables,
      darkMode: _darkMode,
      ...preserved
    } = siteConfig ?? {}
    mermaidApi.initialize({
      ...preserved,
      startOnLoad: false,
      suppressErrorRendering: true,
      theme,
    })
    appliedTheme = theme
  }
  return container ? mermaidApi.render(id, code, container) : mermaidApi.render(id, code)
}

export function renderMermaidWithTheme(
  id: string,
  code: string,
  theme: MermaidRenderTheme,
  container?: HTMLElement,
): Promise<Awaited<ReturnType<MermaidModule['render']>>> {
  if (loadedMermaid) {
    return renderWithMermaid(loadedMermaid, id, code, theme, container)
  }
  return loadMermaid().then(mermaidApi => renderWithMermaid(mermaidApi, id, code, theme, container))
}

export function parseMermaid(
  code: string,
  options?: Parameters<MermaidModule['parse']>[1],
): Promise<Awaited<ReturnType<MermaidModule['parse']>>> {
  if (loadedMermaid) {
    return options === undefined ? loadedMermaid.parse(code) : loadedMermaid.parse(code, options)
  }
  return loadMermaid().then(mermaidApi =>
    options === undefined ? mermaidApi.parse(code) : mermaidApi.parse(code, options),
  )
}

/** @internal test helper */
export function resetMermaidThemeStateForTesting(): void {
  appliedTheme = null
}
