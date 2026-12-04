import type {DeltaInsert} from '../../model';

const urlCandidate = /https?:\/\/[^\s<>"'`，。；：！？、（）《》「」『』【】“”‘’]+/gi;
const closingBrackets: Record<string, string> = {')': '(', ']': '[', '}': '{'};

function trimUrlEnd(candidate: string): string {
  const balance: Record<string, number> = {'(': 0, '[': 0, '{': 0};
  for (const char of candidate) {
    if (char in balance) balance[char]++;
    else if (closingBrackets[char]) balance[closingBrackets[char]]--;
  }
  let end = candidate.length;
  while (end > 0) {
    const char = candidate[end - 1];
    if (/[.,;:!?]/.test(char)) {end--; continue;}
    const opening = closingBrackets[char];
    if (opening && balance[opening] < 0) {balance[opening]++; end--; continue;}
    break;
  }
  return candidate.slice(0, end);
}

/** 普通文本粘贴的 URL 分段；仅添加链接属性，原文逐字保留。 */
export function parsePastedTextLinks(text: string): DeltaInsert[] {
  const deltas: DeltaInsert[] = [];
  let offset = 0;
  for (const match of text.matchAll(urlCandidate)) {
    const url = trimUrlEnd(match[0]);
    try {
      if (!new URL(url).hostname) continue;
    } catch {
      continue;
    }
    const start = match.index!;
    if (start > offset) deltas.push({insert: text.slice(offset, start)});
    deltas.push({insert: url, attributes: {'a:link': url}});
    offset = start + url.length;
  }
  if (offset < text.length) deltas.push({insert: text.slice(offset)});
  return deltas.length ? deltas : [{insert: text}];
}
