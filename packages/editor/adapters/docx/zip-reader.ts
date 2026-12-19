import {DocxParseError, type DocxParseLimits} from './types';

const DEFAULT_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAX_ENTRY_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 2000;

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;

export interface ZipEntryInfo {
  readonly name: string;
  readonly compressionMethod: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

export interface ZipArchive {
  readonly entries: ReadonlyMap<string, ZipEntryInfo>;
  has(name: string): boolean;
  readBytes(name: string): Promise<Uint8Array | null>;
  readText(name: string): Promise<string | null>;
}

function normalizeEntryName(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\/+/, '');
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      const commentLength = view.getUint16(i + 20, true);
      if (i + 22 + commentLength === bytes.length) {
        return i;
      }
    }
  }
  // Relaxed pass when trailing bytes follow EOCD
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      return i;
    }
  }
  return -1;
}

async function inflateRawBytes(
  compressed: Uint8Array,
  maxBytes: number,
): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new DecompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const writePromise = writer.write(copy).then(() => writer.close());

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new DocxParseError(
              'archive-limit-exceeded',
              `DOCX 条目解压大小超过上限 (${maxBytes} 字节)`,
            );
          }
          chunks.push(value);
        }
      }
      await writePromise;
    } catch (error) {
      if (error instanceof DocxParseError) throw error;
      throw new DocxParseError('invalid-zip', 'DOCX 压缩数据解压失败', {cause: error});
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  return inflateRawFallback(compressed, maxBytes);
}

/**
 * Minimal RFC 1951 raw DEFLATE inflater fallback for environments lacking
 * `DecompressionStream('deflate-raw')`.
 */
function inflateRawFallback(input: Uint8Array, maxBytes: number): Uint8Array {
  let bitPos = 0;
  const totalBits = input.length * 8;

  const readBits = (count: number): number => {
    if (bitPos + count > totalBits) {
      throw new DocxParseError('invalid-zip', 'DEFLATE 流意外截断');
    }
    let val = 0;
    for (let i = 0; i < count; i++) {
      const byteIdx = bitPos >> 3;
      const bitIdx = bitPos & 7;
      val |= ((input[byteIdx]! >> bitIdx) & 1) << i;
      bitPos++;
    }
    return val;
  };

  interface HuffTable {
    readonly maxBits: number;
    readonly codes: Map<number, number>; // key = (len << 16) | code
  }

  const buildHuffman = (lengths: readonly number[]): HuffTable => {
    let maxBits = 0;
    for (const len of lengths) if (len > maxBits) maxBits = len;
    const blCount = new Uint32Array(maxBits + 1);
    for (const len of lengths) if (len > 0) blCount[len]!++;

    const nextCode = new Uint32Array(maxBits + 1);
    let code = 0;
    for (let bits = 1; bits <= maxBits; bits++) {
      code = (code + blCount[bits - 1]!) << 1;
      nextCode[bits] = code;
    }

    const codes = new Map<number, number>();
    for (let sym = 0; sym < lengths.length; sym++) {
      const len = lengths[sym]!;
      if (len > 0) {
        codes.set((len << 16) | nextCode[len]!, sym);
        nextCode[len]!++;
      }
    }
    return {maxBits, codes};
  };

  const decodeSymbol = (table: HuffTable): number => {
    let code = 0;
    for (let len = 1; len <= table.maxBits; len++) {
      code = (code << 1) | readBits(1);
      const sym = table.codes.get((len << 16) | code);
      if (sym !== undefined) return sym;
    }
    throw new DocxParseError('invalid-zip', 'DEFLATE 霍夫曼解码失败');
  };

  const LEN_BASE = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
    35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
  ];
  const LEN_EXTRA = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
    3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
  ];
  const DIST_BASE = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
    257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
    8193, 12289, 16385, 24577,
  ];
  const DIST_EXTRA = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
    7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
  ];
  const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  const fixedLitLens = new Array<number>(288);
  for (let i = 0; i <= 143; i++) fixedLitLens[i] = 8;
  for (let i = 144; i <= 255; i++) fixedLitLens[i] = 9;
  for (let i = 256; i <= 279; i++) fixedLitLens[i] = 7;
  for (let i = 280; i <= 287; i++) fixedLitLens[i] = 8;
  const fixedDistLens = new Array<number>(32).fill(5);

  const out: number[] = [];
  const pushByte = (b: number) => {
    if (out.length >= maxBytes) {
      throw new DocxParseError('archive-limit-exceeded', `DOCX 条目解压大小超过上限 (${maxBytes} 字节)`);
    }
    out.push(b);
  };

  let bfinal = 0;
  while (!bfinal) {
    bfinal = readBits(1);
    const btype = readBits(2);
    if (btype === 0) {
      bitPos = (bitPos + 7) & ~7;
      const len = readBits(16);
      const nlen = readBits(16);
      if ((len ^ 0xffff) !== nlen) {
        throw new DocxParseError('invalid-zip', 'DEFLATE 非压缩块校验失败');
      }
      const byteOffset = bitPos >> 3;
      for (let i = 0; i < len; i++) {
        pushByte(input[byteOffset + i]!);
      }
      bitPos += len * 8;
    } else if (btype === 1 || btype === 2) {
      let litTable: HuffTable;
      let distTable: HuffTable;
      if (btype === 1) {
        litTable = buildHuffman(fixedLitLens);
        distTable = buildHuffman(fixedDistLens);
      } else {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const clLens = new Array<number>(19).fill(0);
        for (let i = 0; i < hclen; i++) {
          clLens[CL_ORDER[i]!] = readBits(3);
        }
        const clTable = buildHuffman(clLens);
        const lengths: number[] = [];
        while (lengths.length < hlit + hdist) {
          const sym = decodeSymbol(clTable);
          if (sym < 16) {
            lengths.push(sym);
          } else if (sym === 16) {
            const repeat = readBits(2) + 3;
            const prev = lengths[lengths.length - 1] ?? 0;
            for (let i = 0; i < repeat; i++) lengths.push(prev);
          } else if (sym === 17) {
            const repeat = readBits(3) + 3;
            for (let i = 0; i < repeat; i++) lengths.push(0);
          } else {
            const repeat = readBits(7) + 11;
            for (let i = 0; i < repeat; i++) lengths.push(0);
          }
        }
        litTable = buildHuffman(lengths.slice(0, hlit));
        distTable = buildHuffman(lengths.slice(hlit));
      }

      while (true) {
        const sym = decodeSymbol(litTable);
        if (sym < 256) {
          pushByte(sym);
        } else if (sym === 256) {
          break;
        } else {
          const lenIdx = sym - 257;
          const length = LEN_BASE[lenIdx]! + readBits(LEN_EXTRA[lenIdx]!);
          const distSym = decodeSymbol(distTable);
          const distance = DIST_BASE[distSym]! + readBits(DIST_EXTRA[distSym]!);
          for (let i = 0; i < length; i++) {
            const srcIdx = out.length - distance;
            if (srcIdx < 0) {
              throw new DocxParseError('invalid-zip', 'DEFLATE 回溯距离越界');
            }
            pushByte(out[srcIdx]!);
          }
        }
      }
    } else {
      throw new DocxParseError('invalid-zip', `无效的 DEFLATE 块类型: ${btype}`);
    }
  }

  return new Uint8Array(out);
}

/**
 * Open a standard ZIP archive (used by OOXML `.docx`) with zero external dependencies.
 * Reads Central Directory for reliable compressed sizes (handles bit-3 data descriptors)
 * and enforces zip-bomb safety limits.
 */
export function openZipArchive(
  input: ArrayBuffer | Uint8Array,
  limits: DocxParseLimits = {},
): ZipArchive {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 22) {
    throw new DocxParseError('invalid-zip', '文件过小，不是有效的 DOCX/ZIP 压缩包');
  }

  const maxTotalBytes = limits.maxTotalUncompressedBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const maxEntryBytes = limits.maxEntryUncompressedBytes ?? DEFAULT_MAX_ENTRY_BYTES;
  const maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, view);
  if (eocdOffset < 0) {
    throw new DocxParseError('invalid-zip', '未找到 ZIP 中央目录结束标记，文件可能已损坏');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (entryCount > maxEntries) {
    throw new DocxParseError(
      'archive-limit-exceeded',
      `DOCX 内部文件数 (${entryCount}) 超过安全上限 (${maxEntries})`,
    );
  }
  if (cdOffset + cdSize > bytes.byteLength) {
    throw new DocxParseError('invalid-zip', 'ZIP 中央目录偏移越界，文件可能已截断');
  }

  const utf8Decoder = new TextDecoder('utf-8');
  const entries = new Map<string, ZipEntryInfo>();
  let offset = cdOffset;
  let declaredTotal = 0;

  for (let i = 0; i < entryCount; i++) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== CD_SIGNATURE) {
      throw new DocxParseError('invalid-zip', 'ZIP 中央目录条目损坏');
    }
    const compressionMethod = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

    const nameEnd = offset + 46 + nameLen;
    if (nameEnd > bytes.byteLength) {
      throw new DocxParseError('invalid-zip', 'ZIP 文件名越界');
    }
    const rawName = utf8Decoder.decode(bytes.subarray(offset + 46, nameEnd));
    const name = normalizeEntryName(rawName);

    if (uncompressedSize > maxEntryBytes) {
      throw new DocxParseError(
        'archive-limit-exceeded',
        `DOCX 内部条目 ${name} 大小 (${uncompressedSize} 字节) 超过上限`,
      );
    }
    declaredTotal += uncompressedSize;
    if (declaredTotal > maxTotalBytes) {
      throw new DocxParseError(
        'archive-limit-exceeded',
        `DOCX 解压总大小超过安全上限 (${maxTotalBytes} 字节)`,
      );
    }

    if (name && !name.endsWith('/')) {
      entries.set(name, {
        name,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }

    offset = nameEnd + extraLen + commentLen;
  }

  let actualTotalBytes = 0;
  const bytesCache = new Map<string, Uint8Array>();

  const readBytes = async (rawPath: string): Promise<Uint8Array | null> => {
    const key = normalizeEntryName(rawPath);
    const cached = bytesCache.get(key);
    if (cached) return cached;

    const entry = entries.get(key);
    if (!entry) return null;

    const lhOffset = entry.localHeaderOffset;
    if (lhOffset + 30 > bytes.byteLength || view.getUint32(lhOffset, true) !== LFH_SIGNATURE) {
      throw new DocxParseError('invalid-zip', `ZIP 条目 ${key} 本地文件头损坏`);
    }
    const localNameLen = view.getUint16(lhOffset + 26, true);
    const localExtraLen = view.getUint16(lhOffset + 28, true);
    const dataStart = lhOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new DocxParseError('invalid-zip', `ZIP 条目 ${key} 数据越界`);
    }

    const compressed = bytes.subarray(dataStart, dataEnd);
    let result: Uint8Array;
    if (entry.compressionMethod === 0) {
      if (compressed.byteLength > maxEntryBytes) {
        throw new DocxParseError('archive-limit-exceeded', `DOCX 条目 ${key} 超过上限`);
      }
      result = compressed.slice();
    } else if (entry.compressionMethod === 8) {
      result = await inflateRawBytes(compressed, maxEntryBytes);
    } else {
      throw new DocxParseError('invalid-zip', `不支持的 ZIP 压缩方式 (${entry.compressionMethod})`);
    }

    actualTotalBytes += result.byteLength;
    if (actualTotalBytes > maxTotalBytes) {
      throw new DocxParseError('archive-limit-exceeded', `DOCX 实际解压总大小超过上限 (${maxTotalBytes} 字节)`);
    }

    bytesCache.set(key, result);
    return result;
  };

  const readText = async (rawPath: string): Promise<string | null> => {
    const data = await readBytes(rawPath);
    if (!data) return null;
    return utf8Decoder.decode(data);
  };

  return {
    entries,
    has: (name: string) => entries.has(normalizeEntryName(name)),
    readBytes,
    readText,
  };
}
