import {BlockCraftError, ErrorCode} from '@ccc/blockcraft/global/exceptions'
import type {LinkPreviewData} from '@ccc/blockcraft/framework/ports'

export type LinkPreviewResponseData = {
  url: string
  title?: string
  siteName?: string
  description?: string
  images?: string[]
  mediaType?: string
  contentType?: string
  charset?: string
  videos?: string[]
  favicons?: string[]
}

export function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError'
}

const DEFAULT_LINK_PREVIEW_ENDPOINT =
  'https://affine-worker.toeverything.workers.dev/api/worker/link-preview'

function getStringFromHTML(html: string): string | null {
  if (typeof document === 'undefined') return html
  const div = document.createElement('div')
  div.innerHTML = html
  return div.textContent
}

export async function queryDefaultLinkPreview(
  url: string,
  signal?: AbortSignal,
  endpoint = DEFAULT_LINK_PREVIEW_ENDPOINT,
): Promise<Partial<LinkPreviewData>> {
  if (
    (url.startsWith('https://x.com/') ||
      url.startsWith('https://www.x.com/') ||
      url.startsWith('https://www.twitter.com/') ||
      url.startsWith('https://twitter.com/')) &&
    url.includes('/status/')
  ) {
    const targetUrl =
      'https://api.fxtwitter.com/status/' + /\/status\/(.*)/.exec(url)?.[1]
    try {
      const {tweet} = await fetch(targetUrl, {signal}).then(res => res.json())
      return {
        title: tweet.author.name,
        icon: tweet.author.avatar_url,
        description: tweet.text,
        image: tweet.media?.photos?.[0].url || tweet.author.banner_url,
      }
    } catch (e) {
      console.error(`Failed to fetch tweet: ${targetUrl}`)
      console.error(e)
      return {}
    }
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({url}),
    signal,
  })
    .then(r => {
      if (!r || !r.ok) {
        throw new BlockCraftError(
          ErrorCode.DefaultRuntimeError,
          `Failed to fetch link preview: ${url}`,
        )
      }
      return r
    })
    .catch(err => {
      if (isAbortError(err)) return null
      console.error(`Failed to fetch link preview: ${url}`)
      console.error(err)
      return null
    })

  if (!response) return {}

  const data: LinkPreviewResponseData = await response.json()
  return {
    title: data.title ? getStringFromHTML(data.title) : null,
    description: data.description ? getStringFromHTML(data.description) : null,
    icon: data.favicons?.[0],
    image: data.images?.[0],
  }
}
