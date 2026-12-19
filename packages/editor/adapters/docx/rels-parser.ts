import {parseXml, xmlAttr, xmlChildren} from './xml-parser';

export interface DocxRelationship {
  readonly id: string;
  readonly type: string;
  readonly target: string;
  readonly targetMode?: string;
}

/**
 * Resolve a relative OOXML relationship target against the base folder
 * (e.g. `baseDir = "word"` + `target = "media/image1.png"` → `"word/media/image1.png"`).
 */
export function resolveArchivePath(baseDir: string, target: string): string {
  const cleanTarget = target.replace(/\\/g, '/');
  if (cleanTarget.startsWith('/')) {
    return cleanTarget.replace(/^\/+/, '');
  }
  const parts = (baseDir ? `${baseDir}/${cleanTarget}` : cleanTarget).split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

export function parseRelationshipsXml(
  xml: string,
  baseDir = 'word',
): ReadonlyMap<string, DocxRelationship> {
  const map = new Map<string, DocxRelationship>();
  try {
    const root = parseXml(xml);
    for (const rel of xmlChildren(root, 'Relationship')) {
      const id = xmlAttr(rel, 'Id');
      const target = xmlAttr(rel, 'Target');
      const type = xmlAttr(rel, 'Type') ?? '';
      const targetMode = xmlAttr(rel, 'TargetMode');
      if (!id || !target) continue;
      map.set(id, {
        id,
        type,
        target: targetMode === 'External' ? target : resolveArchivePath(baseDir, target),
        targetMode,
      });
    }
  } catch {
    // Ignore malformed optional rels
  }
  return map;
}

/** Only allow safe hyperlink protocols (blocks `javascript:`, `vbscript:`, `data:`, etc.). */
export function sanitizeHyperlinkUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('#')) return trimmed;
  if (/^(?:https?|mailto|tel):/i.test(trimmed)) return trimmed;
  return undefined;
}
