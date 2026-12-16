export interface FrozenPersonCardData {
  avatar?: string
  name: string
  pinyin?: string
  description?: string
}

export function readFrozenPersonCardData(raw: unknown): FrozenPersonCardData | null {
  if (typeof raw !== 'string' || !raw) return null
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    const name = typeof value['name'] === 'string' ? value['name'] : ''
    if (!name) return null
    return {
      name,
      avatar: typeof value['avatar'] === 'string' ? value['avatar'] : undefined,
      pinyin: typeof value['pinyin'] === 'string' ? value['pinyin'] : undefined,
      description: typeof value['description'] === 'string'
        ? value['description']
        : undefined,
    }
  } catch {
    return null
  }
}
