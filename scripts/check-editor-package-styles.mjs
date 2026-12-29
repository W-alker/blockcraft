#!/usr/bin/env node

import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

// 使用 ng-packagr 自身的 Sass 编译器，保持与包构建版本一致。
const require = createRequire(import.meta.url);
const packagrRequire = createRequire(require.resolve('ng-packagr/package.json'));
const sass = packagrRequire('sass');
const workspaceRoot = fileURLToPath(new URL('../', import.meta.url));
const packageRoot = path.resolve(workspaceRoot, process.argv[2] ?? 'dist/editor');
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'blockcraft-package-styles-'));

function extractSfntTables(buf, label) {
  const sig = buf.subarray(0, 4).toString('ascii');
  const tables = new Map();
  if (sig === 'wOFF') {
    const numTables = buf.readUInt16BE(12);
    for (let i = 0; i < numTables; i += 1) {
      const entry = 44 + i * 20;
      const tag = buf.subarray(entry, entry + 4).toString('ascii');
      const offset = buf.readUInt32BE(entry + 4);
      const compLength = buf.readUInt32BE(entry + 8);
      const origLength = buf.readUInt32BE(entry + 12);
      const raw = buf.subarray(offset, offset + compLength);
      tables.set(tag, compLength < origLength ? inflateSync(raw) : raw);
    }
    return tables;
  }
  assert.ok(
    buf.readUInt32BE(0) === 0x00010000 || sig === 'true',
    `${label} 应为有效的 TrueType/WOFF 字体`,
  );
  const numTables = buf.readUInt16BE(4);
  for (let i = 0; i < numTables; i += 1) {
    const entry = 12 + i * 16;
    const tag = buf.subarray(entry, entry + 4).toString('ascii');
    const offset = buf.readUInt32BE(entry + 8);
    const length = buf.readUInt32BE(entry + 12);
    tables.set(tag, buf.subarray(offset, offset + length));
  }
  return tables;
}

function assertIconfontHorizontalMetrics(buf, label) {
  const tables = extractSfntTables(buf, label);
  const head = tables.get('head');
  const hhea = tables.get('hhea');
  const maxp = tables.get('maxp');
  const hmtx = tables.get('hmtx');
  const loca = tables.get('loca');
  const glyf = tables.get('glyf');
  assert.ok(head && hhea && maxp && hmtx && loca && glyf, `${label} 缺少必需 TrueType 表`);

  // bit 1 (0x0002): left sidebearing point at x=0。子集化时若丢失该位且未同步 hmtx.lsb=glyf.xMin，
  // 字体引擎会把字形左移 xMin 单位，导致所有图标水平偏左。
  const headFlags = head.readUInt16BE(16);
  assert.notEqual(
    headFlags & 0x0002,
    0,
    `${label} head.flags=0x${headFlags.toString(16)} 缺少 bit 1 (LSB at x=0)`,
  );

  const indexToLocFormat = head.readInt16BE(50);
  const numHMetrics = hhea.readUInt16BE(34);
  const numGlyphs = maxp.readUInt16BE(4);
  let checkedNonEmpty = 0;
  const mismatches = [];

  for (let gid = 0; gid < numGlyphs; gid += 1) {
    const o1 = indexToLocFormat === 0 ? loca.readUInt16BE(gid * 2) * 2 : loca.readUInt32BE(gid * 4);
    const o2 = indexToLocFormat === 0 ? loca.readUInt16BE((gid + 1) * 2) * 2 : loca.readUInt32BE((gid + 1) * 4);
    if (o1 === o2) continue;
    checkedNonEmpty += 1;
    const xMin = glyf.readInt16BE(o1 + 2);
    const lsb = gid < numHMetrics
      ? hmtx.readInt16BE(gid * 4 + 2)
      : hmtx.readInt16BE(numHMetrics * 4 + (gid - numHMetrics) * 2);
    if (lsb !== xMin) {
      mismatches.push(`gid=${gid}(lsb=${lsb},xMin=${xMin})`);
    }
  }

  assert.ok(checkedNonEmpty > 0, `${label} 应包含非空字形`);
  assert.equal(
    mismatches.length,
    0,
    `${label} 存在 ${mismatches.length} 个字形 hmtx.lsb !== glyf.xMin（示例：${mismatches.slice(0, 5).join(', ')}）`,
  );
  console.log(`PASS: ${label} 水平度量校验通过（${checkedNonEmpty} 个非空字形 lsb === xMin，head.flags=0x${headFlags.toString(16)}）`);
}

try {
  // 只复制统一发布的 themes 目录；主题不得反向依赖组件私有源码。
  const isolatedPackage = path.join(temporaryRoot, 'package');
  await cp(path.join(packageRoot, 'themes'), path.join(isolatedPackage, 'themes'), { recursive: true });
  for (const theme of ['base', 'light', 'dark']) {
    const result = sass.compile(path.join(isolatedPackage, 'themes', theme + '.scss'), {
      logger: sass.Logger.silent,
    });
    assert.ok(result.css.length > 0, theme + ' 主题应生成 CSS');
    if (theme === 'base') {
      assert.ok(
        result.css.includes('.bc-snapshot-viewer .audio-block .audio-player'),
        '发布包应保留 Snapshot Viewer 的音频播放器样式',
      );
      assert.ok(
        result.css.includes('.bc-snapshot-diff-code'),
        '发布包应保留 Snapshot Diff 的修订增量样式',
      );
    }
    console.log('PASS: 发布包 themes/' + theme + '.scss 独立编译');
  }

  const iconfontDir = path.join(packageRoot, 'assets', 'iconfont');
  assertIconfontHorizontalMetrics(await readFile(path.join(iconfontDir, 'bc-iconfont.ttf')), 'assets/iconfont/bc-iconfont.ttf');
  assertIconfontHorizontalMetrics(await readFile(path.join(iconfontDir, 'bc-iconfont.woff')), 'assets/iconfont/bc-iconfont.woff');
  const woff2Buf = await readFile(path.join(iconfontDir, 'bc-iconfont.woff2'));
  assert.equal(woff2Buf.subarray(0, 4).toString('ascii'), 'wOF2', 'assets/iconfont/bc-iconfont.woff2 应为有效 WOFF2');
  console.log('PASS: assets/iconfont/bc-iconfont.woff2 文件头有效');
} finally {
  await rm(temporaryRoot, { recursive: true, force: true });
}
