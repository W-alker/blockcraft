import mermaid from 'mermaid'

export type MermaidRenderTheme = 'dark' | 'default'

let appliedTheme: MermaidRenderTheme | null = null

export function resolveMermaidRenderTheme(
  docTheme: string | undefined,
  hostElement?: HTMLElement | null,
): MermaidRenderTheme {
  const effectiveTheme = docTheme
    ?? hostElement?.ownerDocument?.body?.getAttribute('blockcraft-theme')
    ?? 'light'
  return effectiveTheme === 'dark' ? 'dark' : 'default'
}

export function renderMermaidWithTheme(
  id: string,
  code: string,
  theme: MermaidRenderTheme,
  container?: HTMLElement,
): Promise<Awaited<ReturnType<typeof mermaid.render>>> {
  const siteConfig = mermaid.mermaidAPI?.getSiteConfig?.()
  const currentTheme = typeof siteConfig?.theme === 'string' ? siteConfig.theme : null
  if (appliedTheme !== theme || (currentTheme !== null && currentTheme !== theme)) {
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
  return container ? mermaid.render(id, code, container) : mermaid.render(id, code)
}

/** @internal test helper */
export function resetMermaidThemeStateForTesting(): void {
  appliedTheme = null
}
