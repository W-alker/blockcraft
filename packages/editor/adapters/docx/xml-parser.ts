import {DocxParseError} from './types';

export interface XmlElement {
  readonly kind: 'element';
  /** Full tag name including namespace prefix (e.g. `w:p`, `m:oMath`). */
  readonly name: string;
  /** Local tag name without prefix (e.g. `p`, `oMath`). */
  readonly localName: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: (XmlElement | XmlText)[];
}

export interface XmlText {
  readonly kind: 'text';
  readonly value: string;
}

export type XmlNode = XmlElement | XmlText;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

export function decodeXmlEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const cp = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    if (entity.startsWith('#')) {
      const cp = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    return NAMED_ENTITIES[entity] ?? full;
  });
}

function splitLocalName(tag: string): string {
  const colon = tag.indexOf(':');
  return colon >= 0 ? tag.slice(colon + 1) : tag;
}

/**
 * Zero-dependency, DOM-free OOXML XML parser that produces identical ASTs
 * across browsers, Tauri WebViews, and Node.js.
 */
export function parseXml(source: string): XmlElement {
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const len = text.length;
  let pos = 0;

  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;

  const pushNode = (node: XmlNode) => {
    const parent = stack[stack.length - 1];
    if (parent) {
      parent.children.push(node);
    } else if (node.kind === 'element' && !root) {
      root = node;
    }
  };

  while (pos < len) {
    const lt = text.indexOf('<', pos);
    if (lt < 0) {
      if (stack.length > 0 && pos < len) {
        pushNode({kind: 'text', value: decodeXmlEntities(text.slice(pos))});
      }
      break;
    }

    if (lt > pos && stack.length > 0) {
      pushNode({kind: 'text', value: decodeXmlEntities(text.slice(pos, lt))});
    }

    pos = lt;

    // Comment <!-- ... -->
    if (text.startsWith('<!--', pos)) {
      const end = text.indexOf('-->', pos + 4);
      if (end < 0) break;
      pos = end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (text.startsWith('<![CDATA[', pos)) {
      const end = text.indexOf(']]>', pos + 9);
      if (end < 0) break;
      if (stack.length > 0) {
        pushNode({kind: 'text', value: text.slice(pos + 9, end)});
      }
      pos = end + 3;
      continue;
    }

    // Processing instruction <? ... ?>
    if (text.startsWith('<?', pos)) {
      const end = text.indexOf('?>', pos + 2);
      if (end < 0) break;
      pos = end + 2;
      continue;
    }

    // DOCTYPE / declaration <! ... >
    if (text.startsWith('<!', pos)) {
      const end = text.indexOf('>', pos + 2);
      if (end < 0) break;
      pos = end + 1;
      continue;
    }

    // Closing tag </name>
    if (text.startsWith('</', pos)) {
      const end = text.indexOf('>', pos + 2);
      if (end < 0) break;
      const closeName = text.slice(pos + 2, end).trim();
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i]!.name === closeName) {
          stack.length = i;
          break;
        }
      }
      pos = end + 1;
      continue;
    }

    // Opening or self-closing tag <name attr="val" ... /?>
    pos += 1; // skip '<'
    const nameStart = pos;
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 47 || ch === 62) break;
      pos++;
    }
    const name = text.slice(nameStart, pos);
    if (!name) {
      throw new DocxParseError('malformed-xml', 'DOCX XML 存在空标签名');
    }

    const attrs: Record<string, string> = {};
    let selfClosing = false;

    while (pos < len) {
      // Skip whitespace
      while (pos < len) {
        const ch = text.charCodeAt(pos);
        if (ch !== 32 && ch !== 9 && ch !== 10 && ch !== 13) break;
        pos++;
      }
      if (pos >= len) break;

      const ch = text[pos]!;
      if (ch === '>') {
        pos++;
        break;
      }
      if (ch === '/' && text[pos + 1] === '>') {
        selfClosing = true;
        pos += 2;
        break;
      }

      // Attribute name
      const attrStart = pos;
      while (pos < len) {
        const c = text.charCodeAt(pos);
        if (c === 61 || c === 32 || c === 9 || c === 10 || c === 13 || c === 47 || c === 62) break;
        pos++;
      }
      const attrName = text.slice(attrStart, pos);
      if (!attrName) {
        pos++;
        continue;
      }

      while (pos < len) {
        const c = text.charCodeAt(pos);
        if (c !== 32 && c !== 9 && c !== 10 && c !== 13) break;
        pos++;
      }

      let attrValue = '';
      if (text[pos] === '=') {
        pos++;
        while (pos < len) {
          const c = text.charCodeAt(pos);
          if (c !== 32 && c !== 9 && c !== 10 && c !== 13) break;
          pos++;
        }
        const quote = text[pos];
        if (quote === '"' || quote === "'") {
          pos++;
          const valStart = pos;
          const valEnd = text.indexOf(quote, pos);
          if (valEnd < 0) {
            attrValue = decodeXmlEntities(text.slice(valStart));
            pos = len;
          } else {
            attrValue = decodeXmlEntities(text.slice(valStart, valEnd));
            pos = valEnd + 1;
          }
        } else {
          const valStart = pos;
          while (pos < len) {
            const c = text.charCodeAt(pos);
            if (c === 32 || c === 9 || c === 10 || c === 13 || c === 47 || c === 62) break;
            pos++;
          }
          attrValue = decodeXmlEntities(text.slice(valStart, pos));
        }
      }
      attrs[attrName] = attrValue;
    }

    const element: XmlElement = {
      kind: 'element',
      name,
      localName: splitLocalName(name),
      attrs,
      children: [],
    };
    pushNode(element);
    if (!selfClosing) {
      stack.push(element);
    }
  }

  if (!root) {
    throw new DocxParseError('malformed-xml', 'DOCX XML 缺少根节点');
  }
  return root;
}

export function xmlChild(parent: XmlElement | null | undefined, name: string): XmlElement | undefined {
  if (!parent) return undefined;
  for (const node of parent.children) {
    if (node.kind === 'element' && (node.name === name || node.localName === name)) {
      return node;
    }
  }
  return undefined;
}

export function xmlChildren(parent: XmlElement | null | undefined, name?: string): XmlElement[] {
  if (!parent) return [];
  const result: XmlElement[] = [];
  for (const node of parent.children) {
    if (node.kind !== 'element') continue;
    if (!name || node.name === name || node.localName === name) {
      result.push(node);
    }
  }
  return result;
}

export function xmlAttr(el: XmlElement | null | undefined, name: string): string | undefined {
  if (!el) return undefined;
  if (name in el.attrs) return el.attrs[name];
  // Fallback lookup by local attribute name when namespace prefix differs
  const local = splitLocalName(name);
  for (const key in el.attrs) {
    if (splitLocalName(key) === local) return el.attrs[key];
  }
  return undefined;
}

export function xmlFindFirst(parent: XmlElement | null | undefined, name: string): XmlElement | undefined {
  if (!parent) return undefined;
  for (const node of parent.children) {
    if (node.kind !== 'element') continue;
    if (node.name === name || node.localName === name) return node;
    const found = xmlFindFirst(node, name);
    if (found) return found;
  }
  return undefined;
}

export function xmlFindAll(parent: XmlElement | null | undefined, name: string, out: XmlElement[] = []): XmlElement[] {
  if (!parent) return out;
  for (const node of parent.children) {
    if (node.kind !== 'element') continue;
    if (node.name === name || node.localName === name) {
      out.push(node);
    }
    xmlFindAll(node, name, out);
  }
  return out;
}

export function xmlTextContent(node: XmlElement | null | undefined): string {
  if (!node) return '';
  let result = '';
  for (const child of node.children) {
    if (child.kind === 'text') {
      result += child.value;
    } else {
      result += xmlTextContent(child);
    }
  }
  return result;
}

/**
 * Unwrap `<mc:AlternateContent>` elements by preferring `<mc:Choice>` when non-empty,
 * otherwise falling back to `<mc:Fallback>`, avoiding duplicated content (e.g. shapes/textboxes).
 */
export function unwrapAlternateContentChildren(parent: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  for (const node of parent.children) {
    if (node.kind !== 'element') continue;
    if (node.localName === 'AlternateContent') {
      const choice = xmlChild(node, 'Choice');
      const fallback = xmlChild(node, 'Fallback');
      const selected = choice && xmlChildren(choice).length > 0 ? choice : fallback;
      if (selected) {
        out.push(...unwrapAlternateContentChildren(selected));
      }
    } else {
      out.push(node);
    }
  }
  return out;
}
