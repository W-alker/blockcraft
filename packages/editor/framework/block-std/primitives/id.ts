import {nanoid} from 'nanoid'

export function generateId(size: number = 18): string {
  return nanoid(size)
}
