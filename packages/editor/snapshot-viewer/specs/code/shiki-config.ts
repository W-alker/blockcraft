import type {
  Highlighter,
  BundledLanguage,
  BundledTheme,
  LanguageInput
} from 'shiki'
import {CODE_LANGUAGE_MAP} from '@ccc/blockcraft/framework/block-std/primitives'

/**
 * Shiki 高亮器单例
 * 使用懒加载模式，只在首次使用时初始化
 */
class ShikiHighlighterService {
  private highlighter: Highlighter | null = null
  private initPromise: Promise<Highlighter> | null = null

  /**
   * 获取或创建 Shiki 高亮器实例
   */
  async getHighlighter(): Promise<Highlighter> {
    if (this.highlighter) {
      return this.highlighter
    }

    if (this.initPromise) {
      return this.initPromise
    }

    this.initPromise = this.createHighlighter()
    try {
      this.highlighter = await this.initPromise
      return this.highlighter
    } finally {
      this.initPromise = null
    }
  }

  /**
   * 创建高亮器实例
   * 配置默认主题和常用语言
   */
  private async createHighlighter(): Promise<Highlighter> {
    console.log('[Shiki] 正在初始化高亮器...')

    const {createHighlighter} = await import('shiki')
    const highlighter = await createHighlighter({
      themes: [
        'github-light',      // 浅色主题
        'github-dark',       // 深色主题
      ],
      langs: [
        // 预加载常用语言，其他语言按需加载
        'javascript',
        'typescript',
        'html',
        'css',
        'json',
        'mermaid'
      ]
    })

    console.log('[Shiki] 高亮器初始化完成')
    return highlighter
  }

  /**
   * 确保语言已加载
   * @param lang - 语言标识符
   */
  async ensureLanguageLoaded(lang: BundledLanguage): Promise<void> {
    // @ts-ignore
    if(lang === 'text') {
      return Promise.resolve()
    }

    const highlighter = await this.getHighlighter()
    const loadedLangs = highlighter.getLoadedLanguages()

    if (!loadedLangs.includes(lang)) {
      console.log(`[Shiki] 加载语言: ${lang}`)
      try {
        await highlighter.loadLanguage(lang)
      } catch (error) {
        console.warn(`[Shiki] 语言 ${lang} 加载失败，将使用 plaintext`, error)
      }
    }
  }

  /**
   * 检查语言是否支持
   */
  isLanguageSupported(lang: string): boolean {
    // Shiki 支持所有 VS Code 支持的语言
    return true
  }
}

// 导出单例
export const shikiService = new ShikiHighlighterService()

/**
 * 语言映射表
 * 将展示名称映射到 Shiki 的 BundledLanguage 标识符
 * 所有值都是 Shiki 内置支持的语言
 */
export const SHIKI_LANGUAGE_MAP: Record<string, BundledLanguage> =
  CODE_LANGUAGE_MAP as Record<string, BundledLanguage>

/**
 * 检查语言是否支持
 */
export function isLanguageSupported(lang: string): boolean {
  return shikiService.isLanguageSupported(lang)
}

/**
 * 加载语言（Shiki 会自动按需加载）
 */
export async function loadLanguage(lang: string): Promise<void> {
  const shikiLang = SHIKI_LANGUAGE_MAP[lang]
  if (shikiLang) {
    try {
      await shikiService.ensureLanguageLoaded(shikiLang)
    } catch (error) {
      console.warn(`[Shiki] 无法加载语言 ${lang}:`, error)
    }
  }
}
