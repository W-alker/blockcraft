import type { BlockSnapshot, DeltaInsert } from '@ccc/blockcraft/framework/model';
import { convertOmmlToLatex, detectWordDocumentFormat, DocxParseError, extractHtmlFromPseudoDoc, extractPseudoDocHtmlWithAssets, openZipArchive, parseDocx, parseXml, } from './index';

/**
 * Minimal standard ZIP builder (Stored method 0) used in unit tests to produce
 * genuine `.docx` binary archives without external dependencies.
 */
function buildStoredZip(files: Record<string, string | Uint8Array>): Uint8Array {
    const encoder = new TextEncoder();
    const localParts: Uint8Array[] = [];
    const centralParts: Uint8Array[] = [];
    let offset = 0;

    const entries = Object.entries(files);
    for (const [name, raw] of entries) {
        const nameBytes = encoder.encode(name);
        const data = typeof raw === 'string' ? encoder.encode(raw) : raw;

        const lfh = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(lfh.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(8, 0, true); // stored
        lv.setUint32(18, data.length, true);
        lv.setUint32(22, data.length, true);
        lv.setUint16(26, nameBytes.length, true);
        lfh.set(nameBytes, 30);

        const cd = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(cd.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(10, 0, true); // stored
        cv.setUint32(20, data.length, true);
        cv.setUint32(24, data.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint32(42, offset, true);
        cd.set(nameBytes, 46);

        localParts.push(lfh, data);
        centralParts.push(cd);
        offset += lfh.length + data.length;
    }

    const cdStart = offset;
    const cdSize = centralParts.reduce((sum, p) => sum + p.length, 0);

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, cdStart, true);

    const total = cdStart + cdSize + eocd.length;
    const out = new Uint8Array(total);
    let cursor = 0;
    for (const part of [...localParts, ...centralParts, eocd]) {
        out.set(part, cursor);
        cursor += part.length;
    }
    return out;
}

function wrapDocXml(bodyInner: string): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
  xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
  xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>${bodyInner}</w:body>
</w:document>`;
}

function deltaPlainText(block: BlockSnapshot): string {
    if (!Array.isArray(block.children))
        return '';
    return (block.children as DeltaInsert[])
        .map(op => (typeof op.insert === 'string' ? op.insert : ''))
        .join('');
}

describe('adapters/docx', () => {
    describe('format detection & pseudo-doc', () => {
        it('detects docx, legacy ole2 doc, html/mhtml pseudo-doc, and rtf accurately', () => {
            const zipBytes = buildStoredZip({ 'word/document.xml': wrapDocXml('') });
            expect(detectWordDocumentFormat(zipBytes)).toBe('docx');

            const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
            expect(detectWordDocumentFormat(ole2)).toBe('legacy-doc');

            const htmlBytes = new TextEncoder().encode('<!DOCTYPE html><html><body><p>OA Export</p></body></html>');
            expect(detectWordDocumentFormat(htmlBytes)).toBe('html');
            expect(extractHtmlFromPseudoDoc(htmlBytes)).toContain('OA Export');

            const mhtml = [
                'MIME-Version: 1.0',
                'Content-Type: multipart/related; boundary="----=_NextPart_01"',
                '',
                '------=_NextPart_01',
                'Content-Type: text/html; charset="utf-8"',
                'Content-Transfer-Encoding: quoted-printable',
                '',
                '<html><body><p>Hello=20World</p></body></html>',
                '------=_NextPart_01--',
            ].join('\r\n');
            const mhtmlBytes = new TextEncoder().encode(mhtml);
            expect(detectWordDocumentFormat(mhtmlBytes)).toBe('html');
            expect(extractHtmlFromPseudoDoc(mhtmlBytes)).toContain('Hello World');

            const rtfBytes = new TextEncoder().encode('{\\rtf1\\ansi Hello}');
            expect(detectWordDocumentFormat(rtfBytes)).toBe('rtf');
        });

        it('extracts MHTML embedded images by Content-Location and cid: via extractPseudoDocHtmlWithAssets', () => {
            const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
            let bin = '';
            for (let i = 0; i < pngBytes.byteLength; i++) bin += String.fromCharCode(pngBytes[i]!);
            const pngB64 = btoa(bin);
            const mhtml = [
                'MIME-Version: 1.0',
                'Content-Type: multipart/related; boundary="----=_NextPart_01"',
                '',
                '------=_NextPart_01',
                'Content-Location: file:///C:/tmp/report.htm',
                'Content-Transfer-Encoding: quoted-printable',
                'Content-Type: text/html; charset="utf-8"',
                '',
                '<html><body><img src=3D"report.files/image001.png"><img src=3D"cid:logo01@doc.local"></body></html>',
                '',
                '------=_NextPart_01',
                'Content-Location: file:///C:/tmp/report.files/image001.png',
                'Content-Transfer-Encoding: base64',
                'Content-Type: image/png',
                '',
                pngB64,
                '',
                '------=_NextPart_01',
                'Content-ID: <logo01@doc.local>',
                'Content-Transfer-Encoding: base64',
                'Content-Type: image/png',
                '',
                pngB64,
                '',
                '------=_NextPart_01--',
            ].join('\r\n');

            const extracted = extractPseudoDocHtmlWithAssets(new TextEncoder().encode(mhtml));
            expect(extracted.isMhtml).toBe(true);
            expect(extracted.assetCount).toBe(2);
            expect(extracted.lookupAsset('report.files/image001.png')?.fileName).toBe('image001.png');
            expect(extracted.lookupAsset('cid:logo01@doc.local')?.fileName).toBe('logo01.png');
            expect(extracted.lookupAsset('report.files/missing.png')).toBeNull();
        });

        it('rejects legacy OLE2 .doc and HTML pseudo-.doc with typed DocxParseError codes', async () => {
            const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
            await expect(parseDocx(ole2)).rejects.toThrowError(DocxParseError);
            try {
                await parseDocx(ole2);
            }
            catch (err) {
                expect((err as DocxParseError).code).toBe('legacy-doc-unsupported');
            }

            const htmlBytes = new TextEncoder().encode('<html><body><p>Pseudo</p></body></html>');
            try {
                await parseDocx(htmlBytes);
                expect.fail('Expected html-pseudo-doc error');
            }
            catch (err) {
                expect(err).toBeInstanceOf(DocxParseError);
                expect((err as DocxParseError).code).toBe('html-pseudo-doc');
            }
        });
    });

    describe('headings, typography, colors, theme resolution, and revisions', () => {
        it('parses styles inheritance, outlineLvl headings, theme colors, fonts, alignment, spacing, and skips deleted revisions', async () => {
            const themeXml = `<?xml version="1.0" encoding="UTF-8"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <a:themeElements>
    <a:clrScheme name="Office">
      <a:dk1><a:srgbClr val="000000"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:accent1><a:srgbClr val="2F5496"/></a:accent1>
    </a:clrScheme>
    <a:fontScheme name="Office">
      <a:majorFont><a:latin typeface="Calibri"/><a:ea typeface="微软雅黑"/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="宋体"/></a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>`;

            const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:sz w:val="21"/></w:rPr></w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:color w:themeColor="accent1"/><w:b/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="CustomSub">
    <w:name w:val="自定义二级标题"/>
    <w:pPr><w:outlineLvl w:val="1"/></w:pPr>
  </w:style>
</w:styles>`;

            const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/docs" TargetMode="External"/>
  <Relationship Id="rIdBad" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>
</Relationships>`;

            const docXml = wrapDocXml(`
        <w:p>
          <w:pPr><w:pStyle w:val="Heading1"/><w:jc w:val="center"/></w:pPr>
          <w:r><w:t>年度规划报告</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr><w:pStyle w:val="CustomSub"/></w:pPr>
          <w:r><w:t>第一章 背景</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr>
            <w:jc w:val="both"/>
            <w:spacing w:before="120" w:after="200" w:line="360" w:lineRule="auto"/>
            <w:ind w:firstLineChars="200"/>
            <w:shd w:val="clear" w:fill="F5F7FA"/>
          </w:pPr>
          <w:r>
            <w:rPr>
              <w:b/><w:i/><w:u w:val="single"/><w:strike/>
              <w:color w:val="C00000"/>
              <w:highlight w:val="yellow"/>
              <w:sz w:val="28"/>
              <w:rFonts w:eastAsia="仿宋"/>
            </w:rPr>
            <w:t>重点内容</w:t>
          </w:r>
          <w:del w:id="1"><w:r><w:delText>已删除文字</w:delText><w:t>也不应出现</w:t></w:r></w:del>
          <w:ins w:id="2"><w:r><w:t>新增文字</w:t></w:r></w:ins>
          <w:hyperlink r:id="rIdLink"><w:r><w:t>官网链接</w:t></w:r></w:hyperlink>
          <w:hyperlink r:id="rIdBad"><w:r><w:t>危险链接</w:t></w:r></w:hyperlink>
        </w:p>
      `);

            const bytes = buildStoredZip({
                'word/document.xml': docXml,
                'word/styles.xml': stylesXml,
                'word/theme/theme1.xml': themeXml,
                'word/_rels/document.xml.rels': relsXml,
            });

            const result = await parseDocx(bytes);
            const children = result.snapshot.children as BlockSnapshot[];
            expect(children.length).toBe(3);
            expect(result.title).toBe('年度规划报告');

            // H1 with center align & theme accent1 color
            const h1 = children[0]!;
            expect(h1.flavour).toBe('paragraph');
            expect(h1.props['heading']).toBe(1);
            expect(h1.props['textAlign']).toBe('center');
            const h1Run = (h1.children as DeltaInsert[])[0]!;
            expect(h1Run.attributes?.['a:bold']).toBe(true);
            expect(h1Run.attributes?.['s:color']).toBe('#2F5496');

            // H2 via outlineLvl
            expect(children[1]!.props['heading']).toBe(2);

            // Styled paragraph
            const para = children[2]!;
            expect(para.props['textAlign']).toBe('justify');
            expect(para.props['psb']).toBe(6);
            expect(para.props['psa']).toBe(10);
            expect(para.props['lh']).toBe(1.5);
            expect(para.props['fli']).toBe(2);
            expect(para.props['backColor']).toBe('#F5F7FA');

            const text = deltaPlainText(para);
            expect(text).toContain('重点内容');
            expect(text).toContain('新增文字');
            expect(text).not.toContain('已删除');
            expect(text).not.toContain('也不应出现');

            const deltas = para.children as DeltaInsert[];
            const styled = deltas.find(d => d.insert === '重点内容')!;
            expect(styled.attributes?.['a:bold']).toBe(true);
            expect(styled.attributes?.['a:italic']).toBe(true);
            expect(styled.attributes?.['a:underline']).toBe(true);
            expect(styled.attributes?.['a:strike']).toBe(true);
            expect(styled.attributes?.['s:color']).toBe('#C00000');
            expect(styled.attributes?.['s:background']).toBe('#FFF200');
            expect(styled.attributes?.['t:ff']).toBe('fang');
            expect(styled.attributes?.['t:px']).toBeCloseTo(18.667, 2);

            const safeLink = deltas.find(d => d.insert === '官网链接')!;
            expect(safeLink.attributes?.['a:link']).toBe('https://example.com/docs');

            const badLink = deltas.find(d => d.insert === '危险链接')!;
            expect(badLink.attributes?.['a:link']).toBeUndefined();
        });
    });

    describe('lists and Word numbering styles', () => {
        it('maps multi-level ordered (Chinese & decimal) and bullet lists with counter resets', async () => {
            const numberingXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/>
      <w:numFmt w:val="chineseCounting"/>
      <w:lvlText w:val="%1、"/>
    </w:lvl>
    <w:lvl w:ilvl="1">
      <w:start w:val="1"/>
      <w:numFmt w:val="decimal"/>
      <w:lvlText w:val="（%2）"/>
    </w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="2">
    <w:lvl w:ilvl="0">
      <w:numFmt w:val="bullet"/>
      <w:lvlText w:val=""/>
    </w:lvl>
  </w:abstractNum>
  <w:num w:numId="10"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="20"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`;

            const docXml = wrapDocXml(`
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>第一项</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>子项 A</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>子项 B</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>第二项</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr><w:r><w:t>重置后的子项</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="20"/></w:numPr></w:pPr><w:r><w:t>无序项</w:t></w:r></w:p>
      `);

            const result = await parseDocx(buildStoredZip({ 'word/document.xml': docXml, 'word/numbering.xml': numberingXml }));
            const children = result.snapshot.children as BlockSnapshot[];
            expect(children.length).toBe(6);

            expect(children[0]!.flavour).toBe('ordered');
            expect(children[0]!.props['depth']).toBe(0);
            expect(children[0]!.props['order']).toBe(0);
            expect(children[0]!.props['ms']).toBe('c1');

            expect(children[1]!.flavour).toBe('ordered');
            expect(children[1]!.props['depth']).toBe(1);
            expect(children[1]!.props['order']).toBe(0);
            expect(children[1]!.props['ms']).toBe('n3');

            expect(children[2]!.props['order']).toBe(1);
            expect(children[3]!.props['order']).toBe(1);
            // Nested level resets when level 0 advances
            expect(children[4]!.props['order']).toBe(0);
            expect(children[5]!.flavour).toBe('bullet');
        });
    });

    describe('tables with gridSpan, vMerge, colWidths, fill, verticalAlign, and nested table flattening', () => {
        it('converts merged cells into normalized BlockCraft table matrix and flattens nested tables', async () => {
            const docXml = wrapDocXml(`
        <w:tbl>
          <w:tblGrid>
            <w:gridCol w:w="2400"/>
            <w:gridCol w:w="3000"/>
            <w:gridCol w:w="3600"/>
          </w:tblGrid>
          <w:tr>
            <w:trPr><w:trHeight w:val="600"/></w:trPr>
            <w:tc>
              <w:tcPr><w:vMerge w:val="restart"/><w:shd w:fill="D9E1F2"/><w:vAlign w:val="center"/></w:tcPr>
              <w:p><w:r><w:t>纵向合并头</w:t></w:r></w:p>
            </w:tc>
            <w:tc>
              <w:tcPr><w:gridSpan w:val="2"/><w:shd w:fill="E2EFDA"/></w:tcPr>
              <w:p><w:r><w:t>横向跨两列</w:t></w:r></w:p>
            </w:tc>
          </w:tr>
          <w:tr>
            <w:tc>
              <w:tcPr><w:vMerge/></w:tcPr>
              <w:p/>
            </w:tc>
            <w:tc>
              <w:p><w:r><w:t>B2</w:t></w:r></w:p>
            </w:tc>
            <w:tc>
              <w:tbl>
                <w:tr><w:tc><w:p><w:r><w:t>嵌套表格内容</w:t></w:r></w:p></w:tc></w:tr>
              </w:tbl>
            </w:tc>
          </w:tr>
        </w:tbl>
      `);

            const result = await parseDocx(buildStoredZip({ 'word/document.xml': docXml }));
            const children = result.snapshot.children as BlockSnapshot[];
            expect(children.length).toBe(1);
            const table = children[0]!;
            expect(table.flavour).toBe('table');
            // 2400 + 3000 + 3600 = 9000 twips fits inside default printable page width (~594px) without clipping
            const widths = table.props['colWidths'] as number[];
            expect(widths.length).toBe(3);
            expect(widths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(600);
            expect(widths[0]!).toBeLessThan(widths[1]!);
            expect(widths[1]!).toBeLessThan(widths[2]!);

            const rows = table.children as BlockSnapshot[];
            expect(rows.length).toBe(2);
            expect(rows[0]!.props['height']).toBe(40);

            const r0Cells = rows[0]!.children as BlockSnapshot[];
            expect(r0Cells.length).toBe(3);
            expect(r0Cells[0]!.props['rowspan']).toBe(2);
            expect(r0Cells[0]!.props['backColor']).toBe('#D9E1F2');
            expect(r0Cells[0]!.props['verticalAlign']).toBe('middle');
            expect(r0Cells[1]!.props['colspan']).toBe(2);
            expect(r0Cells[1]!.props['backColor']).toBe('#E2EFDA');
            expect(r0Cells[2]!.props['display']).toBe('none');

            const r1Cells = rows[1]!.children as BlockSnapshot[];
            expect(r1Cells.length).toBe(3);
            expect(r1Cells[0]!.props['display']).toBe('none');
            expect(deltaPlainText((r1Cells[1]!.children as BlockSnapshot[])[0]!)).toBe('B2');
            expect(deltaPlainText((r1Cells[2]!.children as BlockSnapshot[])[0]!)).toBe('嵌套表格内容');
            expect(result.warnings.some(w => w.code === 'nested-table-flattened')).toBe(true);
        });
    });

    describe('images, textboxes (AlternateContent dedup), formulas, page breaks, and footnotes', () => {
        it('resolves images via custom resolver, deduplicates mc:AlternateContent, converts OMML to LaTeX, and handles page breaks & footnotes', async () => {
            const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/photo.png"/>
  <Relationship Id="rIdEmf" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/vector.emf"/>
</Relationships>`;

            const footnotesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:t>---</w:t></w:r></w:p></w:footnote>
  <w:footnote w:id="1"><w:p><w:r><w:t>这是一条脚注说明</w:t></w:r></w:p></w:footnote>
</w:footnotes>`;

            const docXml = wrapDocXml(`
        <w:p>
          <w:r>
            <w:drawing>
              <wp:inline>
                <wp:extent cx="3238500" cy="1905000"/>
                <wp:docPr id="1" name="Picture 1" descr="示例图说明"/>
                <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdImg1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
              </wp:inline>
            </w:drawing>
          </w:r>
        </w:p>
        <w:p>
          <w:r>
            <w:drawing>
              <wp:inline>
                <wp:extent cx="952500" cy="952500"/>
                <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdEmf"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
              </wp:inline>
            </w:drawing>
          </w:r>
        </w:p>
        <w:p>
          <mc:AlternateContent>
            <mc:Choice Requires="wps">
              <w:r><w:drawing><wp:anchor><a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent><w:p><w:r><w:t>文本框只出现一次</w:t></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>
            </mc:Choice>
            <mc:Fallback>
              <w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>文本框只出现一次</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r>
            </mc:Fallback>
          </mc:AlternateContent>
        </w:p>
        <w:p>
          <m:oMathPara>
            <m:oMath>
              <m:f><m:num><m:r><m:t>a+b</m:t></m:r></m:num><m:den><m:r><m:t>c</m:t></m:r></m:den></m:f>
            </m:oMath>
          </m:oMathPara>
        </w:p>
        <w:p>
          <w:r><w:t>分页前</w:t><w:br w:type="page"/><w:t>分页后</w:t></w:r>
          <w:r><w:footnoteReference w:id="1"/></w:r>
        </w:p>
      `);

            const uploadedAssets: string[] = [];
            const bytes = buildStoredZip({
                'word/document.xml': docXml,
                'word/_rels/document.xml.rels': relsXml,
                'word/footnotes.xml': footnotesXml,
                'word/media/photo.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
                'word/media/vector.emf': new Uint8Array([0x01, 0x00, 0x00, 0x00]),
            });

            const result = await parseDocx(bytes, {
                resolveImage: async (asset) => {
                    uploadedAssets.push(asset.entryPath);
                    return `https://cdn.example.com/${asset.fileName}`;
                },
            });

            const children = result.snapshot.children as BlockSnapshot[];
            expect(uploadedAssets).toEqual(['word/media/photo.png']);

            const img = children.find(b => b.flavour === 'image')!;
            expect(img).toBeDefined();
            expect(img.props['src']).toBe('https://cdn.example.com/photo.png');
            expect(img.props['wr']).toBe(50); // 340px / 680px = 50%
            expect(img.props['ar']).toBeCloseTo(1.7, 1);

            expect(result.warnings.some(w => w.code === 'unsupported-image-format')).toBe(true);

            // mc:AlternateContent deduplication: textbox is converted once into a native `text-box` inside `placement-layout`
            const placement = children.find(b => b.flavour === 'placement-layout')!;
            expect(placement).toBeDefined();
            const floatingBoxes = (placement.children as BlockSnapshot[]).filter(b => b.flavour === 'text-box');
            expect(floatingBoxes.length).toBe(1);
            expect(deltaPlainText((floatingBoxes[0]!.children as BlockSnapshot[])[0]!)).toBe('文本框只出现一次');

            const formula = children.find(b => b.flavour === 'formula')!;
            expect(formula).toBeDefined();
            expect(formula.props['latex']).toBe('\\frac{a+b}{c}');

            expect(children.some(b => b.flavour === 'page-divider')).toBe(true);
            expect(children.some(b => deltaPlainText(b).includes('这是一条脚注说明'))).toBe(true);
        });

        it('converts OMML radicals, scripts, nary operators, and matrices to LaTeX', () => {
            const xml = parseXml(`<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
        <m:nary>
          <m:naryPr><m:chr m:val="∑"/></m:naryPr>
          <m:sub><m:r><m:t>i=1</m:t></m:r></m:sub>
          <m:sup><m:r><m:t>n</m:t></m:r></m:sup>
          <m:e><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:e>
        </m:nary>
      </m:oMath>`);
            expect(convertOmmlToLatex(xml)).toBe('\\sum_{i=1}^{n} {x}^{2}');
        });

        it('enforces archive safety limits against oversized entries', async () => {
            const bigBody = 'A'.repeat(2048);
            const bytes = buildStoredZip({ 'word/document.xml': wrapDocXml(`<w:p><w:r><w:t>${bigBody}</w:t></w:r></w:p>`) });
            expect(() => openZipArchive(bytes, { maxEntryUncompressedBytes: 512 })).toThrowError(DocxParseError);
        });

        it('decompresses real DEFLATE (method 8) .docx entries, anchored wrapped images, and complex HYPERLINK fields', async () => {
            const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdWrap" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/wrap.png"/>
</Relationships>`;

            const docXml = wrapDocXml(`
        <w:p>
          <w:r>
            <w:drawing>
              <wp:anchor>
                <wp:positionH relativeFrom="column"><wp:align>right</wp:align></wp:positionH>
                <wp:extent cx="1905000" cy="1428750"/>
                <wp:wrapSquare wrapText="bothSides"/>
                <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdWrap"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
              </wp:anchor>
            </w:drawing>
          </w:r>
          <w:r><w:t>这段文字环绕在右侧浮动图片旁边，点击</w:t></w:r>
          <w:r><w:fldChar w:fldCharType="begin"/></w:r>
          <w:r><w:instrText> HYPERLINK "https://docs.example.com/guide" </w:instrText></w:r>
          <w:r><w:fldChar w:fldCharType="separate"/></w:r>
          <w:r><w:t>查看指南</w:t></w:r>
          <w:r><w:fldChar w:fldCharType="end"/></w:r>
        </w:p>
      `);

            // Build a real DEFLATE (method 8) ZIP entry using CompressionStream('deflate-raw')
            const rawXml = new TextEncoder().encode(docXml);
            const cs = new CompressionStream('deflate-raw');
            const writer = cs.writable.getWriter();
            void writer.write(rawXml).then(() => writer.close());
            const reader = cs.readable.getReader();
            const chunks: Uint8Array[] = [];
            let totalLen = 0;
            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                if (value) {
                    chunks.push(value);
                    totalLen += value.byteLength;
                }
            }
            const deflatedXml = new Uint8Array(totalLen);
            let pos = 0;
            for (const c of chunks) {
                deflatedXml.set(c, pos);
                pos += c.byteLength;
            }

            const zipWithDeflate = (() => {
                const encoder = new TextEncoder();
                const items: {
                    name: string;
                    method: number;
                    compressed: Uint8Array;
                    uncompressedLen: number;
                }[] = [
                    { name: 'word/document.xml', method: 8, compressed: deflatedXml, uncompressedLen: rawXml.byteLength },
                    { name: 'word/_rels/document.xml.rels', method: 0, compressed: encoder.encode(relsXml), uncompressedLen: encoder.encode(relsXml).byteLength },
                    { name: 'word/media/wrap.png', method: 0, compressed: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), uncompressedLen: 4 },
                ];
                const localParts: Uint8Array[] = [];
                const centralParts: Uint8Array[] = [];
                let offset = 0;
                for (const item of items) {
                    const nameBytes = encoder.encode(item.name);
                    const lfh = new Uint8Array(30 + nameBytes.length);
                    const lv = new DataView(lfh.buffer);
                    lv.setUint32(0, 0x04034b50, true);
                    lv.setUint16(4, 20, true);
                    lv.setUint16(8, item.method, true);
                    lv.setUint32(18, item.compressed.byteLength, true);
                    lv.setUint32(22, item.uncompressedLen, true);
                    lv.setUint16(26, nameBytes.length, true);
                    lfh.set(nameBytes, 30);

                    const cd = new Uint8Array(46 + nameBytes.length);
                    const cv = new DataView(cd.buffer);
                    cv.setUint32(0, 0x02014b50, true);
                    cv.setUint16(4, 20, true);
                    cv.setUint16(6, 20, true);
                    cv.setUint16(10, item.method, true);
                    cv.setUint32(20, item.compressed.byteLength, true);
                    cv.setUint32(24, item.uncompressedLen, true);
                    cv.setUint16(28, nameBytes.length, true);
                    cv.setUint32(42, offset, true);
                    cd.set(nameBytes, 46);

                    localParts.push(lfh, item.compressed);
                    centralParts.push(cd);
                    offset += lfh.length + item.compressed.byteLength;
                }
                const cdStart = offset;
                const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
                const eocd = new Uint8Array(22);
                const ev = new DataView(eocd.buffer);
                ev.setUint32(0, 0x06054b50, true);
                ev.setUint16(8, items.length, true);
                ev.setUint16(10, items.length, true);
                ev.setUint32(12, cdSize, true);
                ev.setUint32(16, cdStart, true);
                const out = new Uint8Array(cdStart + cdSize + eocd.length);
                let cur = 0;
                for (const p of [...localParts, ...centralParts, eocd]) {
                    out.set(p, cur);
                    cur += p.length;
                }
                return out;
            })();

            const result = await parseDocx(zipWithDeflate, {
                resolveImage: async (asset) => `https://cdn.example.com/${asset.fileName}`,
            });

            const children = result.snapshot.children as BlockSnapshot[];
            expect(children.length).toBe(1);
            const deltas = children[0]!.children as DeltaInsert[];

            const inlineImg = deltas.find(d => typeof d.insert === 'object' && d.insert !== null && 'image' in d.insert);
            expect(inlineImg).toBeDefined();
            expect((inlineImg!.insert as {
                image: string;
            }).image).toBe('https://cdn.example.com/wrap.png');
            expect(inlineImg!.attributes?.['wrap']).toBe(true);
            // Right-aligned anchored image maps to text-side `'left'` (image floats right)
            expect(inlineImg!.attributes?.['side']).toBe('left');
            expect(inlineImg!.attributes?.['width']).toBe(200);
            expect(inlineImg!.attributes?.['height']).toBe(150);

            const linkDelta = deltas.find(d => d.insert === '查看指南');
            expect(linkDelta?.attributes?.['a:link']).toBe('https://docs.example.com/guide');
        });

        it('resolves inline wrapped images via uploadImg / preview URL without leaking __blockcraft_local__ prefix and calibrates Title + Heading1 hierarchy', async () => {
            const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
</w:styles>`;

            const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdWrap" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/wrap.png"/>
</Relationships>`;

            const docXml = wrapDocXml(`
        <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>文档主标题</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一节</w:t></w:r></w:p>
        <w:p>
          <w:r>
            <w:drawing>
              <wp:anchor>
                <wp:positionH relativeFrom="column"><wp:align>right</wp:align></wp:positionH>
                <wp:extent cx="1524000" cy="1143000"/>
                <wp:wrapSquare wrapText="bothSides"/>
                <a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdWrap"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
              </wp:anchor>
            </w:drawing>
          </w:r>
          <w:r><w:t>环绕正文</w:t></w:r>
        </w:p>
        <w:p/>
      `);

            const bytes = buildStoredZip({
                'word/document.xml': docXml,
                'word/styles.xml': stylesXml,
                'word/_rels/document.xml.rels': relsXml,
                'word/media/wrap.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
            });

            const uploadedFiles: string[] = [];
            const result = await parseDocx(bytes, {
                fileService: {
                    createObjectURL: () => '__blockcraft_local__:blob:http://localhost/local-1',
                    uploadImg: async (file) => {
                        uploadedFiles.push(file.name);
                        return 'https://oss.example.com/wrap.png';
                    },
                },
            });

            const children = result.snapshot.children as BlockSnapshot[];
            // Trailing empty paragraph is trimmed
            expect(children.length).toBe(3);
            expect(children[0]!.props['heading']).toBe(1);
            expect(children[1]!.props['heading']).toBe(2);
            expect(uploadedFiles).toEqual(['wrap.png']);

            const deltas = children[2]!.children as DeltaInsert[];
            const inlineImg = deltas.find(d => typeof d.insert === 'object' && d.insert !== null && 'image' in d.insert);
            expect((inlineImg!.insert as {
                image: string;
            }).image).toBe('https://oss.example.com/wrap.png');
        });

        it('parses pageSetup (paper size, orientation, margins, header/footer slots, and PAGE/NUMPAGES fields)', async () => {
            const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdHdr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rIdFtr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
</Relationships>`;

            const headerXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:r><w:t>CSES 机密文档</w:t><w:tab/><w:tab/><w:t>V1.0</w:t></w:r>
  </w:p>
</w:hdr>`;

            const footerXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:r><w:t>内部评审专用</w:t><w:tab/></w:r>
    <w:r><w:t>第 </w:t></w:r>
    <w:r><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:instrText> PAGE </w:instrText></w:r>
    <w:r><w:fldChar w:fldCharType="separate"/></w:r>
    <w:r><w:t>1</w:t></w:r>
    <w:r><w:fldChar w:fldCharType="end"/></w:r>
    <w:r><w:t> 页 共 </w:t></w:r>
    <w:fldSimple w:instr="NUMPAGES"/>
    <w:r><w:t> 页</w:t></w:r>
  </w:p>
</w:ftr>`;

            const docXml = wrapDocXml(`
        <w:p><w:r><w:t>横向 A4 测试正文</w:t></w:r></w:p>
        <w:sectPr>
          <w:headerReference w:type="default" r:id="rIdHdr"/>
          <w:footerReference w:type="default" r:id="rIdFtr"/>
          <w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>
          <w:pgMar w:top="1080" w:right="1440" w:bottom="1080" w:left="1440" w:header="720" w:footer="720"/>
        </w:sectPr>
      `);

            const bytes = buildStoredZip({
                'word/document.xml': docXml,
                'word/_rels/document.xml.rels': relsXml,
                'word/header1.xml': headerXml,
                'word/footer1.xml': footerXml,
            });

            const result = await parseDocx(bytes);
            expect(result.pageSetup).toBeDefined();
            const ps = result.pageSetup!;
            expect(ps.pageSize).toBe('A4');
            expect(ps.orientation).toBe('landscape');
            expect(ps.margins).toEqual({ top: 72, right: 96, bottom: 72, left: 96 });
            expect(ps.headerDistance).toBe(48);
            expect(ps.footerDistance).toBe(48);
            expect(ps.header).toEqual({ left: 'CSES 机密文档', center: '', right: 'V1.0' });
            // Footer center was pure page number so it moved into pageNumber while left text stays
            expect(ps.footer).toEqual({ left: '内部评审专用', center: '', right: '' });
            expect(ps.pageNumber).toEqual({
                enabled: true,
                position: 'footer-center',
                includesTotal: true,
                formatHint: 'page-total',
                template: '第 {page} 页 共 {total} 页',
            });
        });

        it('maps native floating text-boxes, WordArt, geometric shapes (over/under), and free-floating images into placement-layout', async () => {
            const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdFloatImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/badge.png"/>
</Relationships>`;

            const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
  xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
  xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">
  <w:body>
    <w:p>
      <w:r>
        <w:drawing>
          <wp:anchor behindDoc="1">
            <wp:positionH relativeFrom="margin"><wp:posOffset>0</wp:posOffset></wp:positionH>
            <wp:positionV relativeFrom="margin"><wp:posOffset>0</wp:posOffset></wp:positionV>
            <wp:extent cx="6096000" cy="1905000"/>
            <wp:wrapNone/>
            <a:graphic><a:graphicData><wps:wsp>
              <wps:spPr>
                <a:prstGeom prst="roundRect"/>
                <a:solidFill><a:srgbClr val="EEF4FB"/></a:solidFill>
                <a:ln><a:noFill/></a:ln>
              </wps:spPr>
            </wps:wsp></a:graphicData></a:graphic>
          </wp:anchor>
        </w:drawing>
      </w:r>
      <w:r>
        <w:drawing>
          <wp:anchor behindDoc="0">
            <wp:positionH relativeFrom="margin"><wp:posOffset>381000</wp:posOffset></wp:positionH>
            <wp:positionV relativeFrom="margin"><wp:posOffset>285750</wp:posOffset></wp:positionV>
            <wp:extent cx="3429000" cy="762000"/>
            <wp:wrapNone/>
            <a:graphic><a:graphicData><wps:wsp>
              <wps:cNvSpPr txBox="1"/>
              <wps:spPr><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr>
              <wps:txbx><w:txbxContent>
                <w:p><w:r>
                  <w:rPr>
                    <w:b/><w:sz w:val="64"/>
                    <w14:textFill><a:gradFill><a:gsLst>
                      <a:gs pos="0"><a:srgbClr val="2563EB"/></a:gs>
                      <a:gs pos="100000"><a:srgbClr val="9333EA"/></a:gs>
                    </a:gsLst><a:lin ang="0"/></a:gradFill></w14:textFill>
                  </w:rPr>
                  <w:t>年度创新发布</w:t>
                </w:r></w:p>
              </w:txbxContent></wps:txbx>
              <wps:bodyPr><a:prstTxWarp prst="textArchUp"/></wps:bodyPr>
            </wps:wsp></a:graphicData></a:graphic>
          </wp:anchor>
        </w:drawing>
      </w:r>
      <w:r>
        <w:drawing>
          <wp:anchor behindDoc="0">
            <wp:positionH relativeFrom="margin"><wp:posOffset>3810000</wp:posOffset></wp:positionH>
            <wp:positionV relativeFrom="margin"><wp:posOffset>1428750</wp:posOffset></wp:positionV>
            <wp:extent cx="2095500" cy="1143000"/>
            <wp:wrapNone/>
            <a:graphic><a:graphicData><wps:wsp>
              <wps:cNvSpPr txBox="1"/>
              <wps:spPr>
                <a:xfrm rot="300000"/>
                <a:prstGeom prst="roundRect"/>
                <a:solidFill><a:srgbClr val="FEF3C7"/></a:solidFill>
                <a:ln w="19050"><a:solidFill><a:srgbClr val="D97706"/></a:solidFill></a:ln>
              </wps:spPr>
              <wps:txbx><w:txbxContent>
                <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>浮动批注卡片</w:t></w:r></w:p>
              </w:txbxContent></wps:txbx>
              <wps:bodyPr anchor="ctr"/>
            </wps:wsp></a:graphicData></a:graphic>
          </wp:anchor>
        </w:drawing>
      </w:r>
      <w:r>
        <w:drawing>
          <wp:anchor behindDoc="0">
            <wp:positionH relativeFrom="margin"><wp:posOffset>4572000</wp:posOffset></wp:positionH>
            <wp:positionV relativeFrom="margin"><wp:posOffset>190500</wp:posOffset></wp:positionV>
            <wp:extent cx="1333500" cy="952500"/>
            <wp:wrapNone/>
            <a:graphic><a:graphicData><pic:pic>
              <pic:blipFill><a:blip r:embed="rIdFloatImg"/></pic:blipFill>
              <pic:spPr><a:xfrm rot="21420000"/></pic:spPr>
            </pic:pic></a:graphicData></a:graphic>
          </wp:anchor>
        </w:drawing>
      </w:r>
      <w:r><w:t>这是正文流里的说明文字</w:t></w:r>
    </w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr>
  </w:body>
</w:document>`;

            const result = await parseDocx(buildStoredZip({
                'word/document.xml': docXml,
                'word/_rels/document.xml.rels': relsXml,
                'word/media/badge.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
            }), { resolveImage: async (asset) => `https://cdn.example.com/${asset.fileName}` });

            expect(result.stats.shapes).toBe(1);
            expect(result.stats.wordArts).toBe(1);
            expect(result.stats.textBoxes).toBe(1);
            expect(result.stats.images).toBe(1);
            expect(result.stats.floatingObjects).toBe(4);

            const children = result.snapshot.children as BlockSnapshot[];
            const placement = children.find(b => b.flavour === 'placement-layout')!;
            expect(placement).toBeDefined();
            const floats = placement.children as BlockSnapshot[];
            expect(floats.length).toBe(4);

            const bgShape = floats.find(b => b.flavour === 'shape')!;
            expect(bgShape.props['shape']).toBe('rounded-rectangle');
            expect(bgShape.props['placementLayer']).toBe('under');
            expect(bgShape.props['fill']).toBe('#EEF4FB');

            const wordArt = floats.find(b => b.flavour === 'word-art')!;
            expect(deltaPlainText(wordArt)).toBe('年度创新发布');
            expect(wordArt.props['textTransform']).toBe('arch-up');
            expect(String(wordArt.props['textFill'])).toContain('linear-gradient');
            expect(wordArt.props['position']).toBe('40 30');

            const textBox = floats.find(b => b.flavour === 'text-box')!;
            expect(textBox.props['shape']).toBe('rounded-rectangle');
            expect(textBox.props['rotation']).toBe(5);
            expect(textBox.props['fill']).toBe('#FEF3C7');
            expect(deltaPlainText((textBox.children as BlockSnapshot[])[0]!)).toBe('浮动批注卡片');

            const floatImg = floats.find(b => b.flavour === 'image')!;
            expect(floatImg.props['src']).toBe('https://cdn.example.com/badge.png');
            expect(floatImg.props['rotation']).toBe(357);
            expect(floatImg.props['position']).toBe('480 20');
        });

        it('preserves >240pt paragraph spacing clearance and avoids double-insetting geometric shapes', async () => {
            const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
  <w:body>
    <w:p>
      <w:pPr><w:spacing w:before="5800"/></w:pPr>
      <w:r>
        <w:drawing>
          <wp:anchor behindDoc="0">
            <wp:positionH relativeFrom="margin"><wp:posOffset>1905000</wp:posOffset></wp:positionH>
            <wp:positionV relativeFrom="margin"><wp:posOffset>3810000</wp:posOffset></wp:positionV>
            <wp:extent cx="1333500" cy="876300"/>
            <wp:wrapNone/>
            <a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp>
              <wps:cNvSpPr/>
              <wps:spPr>
                <a:prstGeom prst="diamond"/>
                <a:solidFill><a:srgbClr val="0D9488"/></a:solidFill>
              </wps:spPr>
              <wps:txbx><w:txbxContent>
                <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="20"/><w:color w:val="FFFFFF"/></w:rPr><w:t>浮动定位?</w:t></w:r></w:p>
              </w:txbxContent></wps:txbx>
              <wps:bodyPr lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="ctr"/>
            </wps:wsp></a:graphicData></a:graphic>
          </wp:anchor>
        </w:drawing>
      </w:r>
      <w:r><w:t>避让上方浮动头部的标题</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;

            const result = await parseDocx(buildStoredZip({ 'word/document.xml': docXml }));
            const children = result.snapshot.children as BlockSnapshot[];
            // Leading spacer paragraph + heading paragraph + placement-layout
            expect(children.length).toBe(3);
            expect(children[0]!.flavour).toBe('paragraph');
            expect(children[0]!.props['psb']).toBe(32); // (290 - 240) - 18 = 32pt
            expect(children[1]!.flavour).toBe('paragraph');
            expect(children[1]!.props['psb']).toBe(240);
            expect(deltaPlainText(children[1]!)).toBe('避让上方浮动头部的标题');

            const placement = children[2]!;
            expect(placement.flavour).toBe('placement-layout');
            const diamond = (placement.children as BlockSnapshot[])[0]!;
            expect(diamond.flavour).toBe('shape');
            expect(diamond.props['shape']).toBe('diamond');
            expect(diamond.props['textPadding']).toBe('0');
            expect(diamond.props['textFill']).toBe('#FFFFFF');
        });

        it('parses OOXML hanging indent (hangingChars / hanging), overrides inherited firstLine, and deducts hanging from depth', async () => {
            const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:pPr><w:ind w:firstLineChars="200" w:firstLine="420"/></w:pPr>
  </w:style>
</w:styles>`;
            const docXml = wrapDocXml(`
    <w:p>
      <w:pPr><w:pStyle w:val="Normal"/></w:pPr>
      <w:r><w:t>继承默认首行缩进</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="Normal"/><w:ind w:left="420" w:hanging="420" w:hangingChars="200"/></w:pPr>
      <w:r><w:t>纯悬挂缩进不误转为整段depth</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="Normal"/><w:ind w:left="900" w:hanging="420"/></w:pPr>
      <w:r><w:t>整段左缩进叠加悬挂缩进</w:t></w:r>
    </w:p>`);

            const result = await parseDocx(buildStoredZip({
                'word/styles.xml': stylesXml,
                'word/document.xml': docXml,
            }));
            const blocks = result.snapshot.children as BlockSnapshot[];
            expect(blocks.length).toBe(3);

            expect(blocks[0]!.props['fli']).toBe(2);
            expect(blocks[0]!.props['hi']).toBeUndefined();
            expect(blocks[0]!.props['depth']).toBe(0);

            expect(blocks[1]!.props['hi']).toBe(2);
            expect(blocks[1]!.props['fli']).toBeUndefined();
            expect(blocks[1]!.props['depth']).toBe(0);

            expect(blocks[2]!.props['hi']).toBe(2);
            expect(blocks[2]!.props['fli']).toBeUndefined();
            expect(blocks[2]!.props['depth']).toBe(1);
        });

        it('passes TargetMode="External" images from both DrawingML and VML to resolveExternalImage', async () => {
            const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdExt1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../images/arch.png" TargetMode="External"/>
  <Relationship Id="rIdExt2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="file:///Users/alice/docs/legacy.png" TargetMode="External"/>
</Relationships>`;

            const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
  xmlns:v="urn:schemas-microsoft-com:vml">
  <w:body>
    <w:p>
      <w:r>
        <w:drawing>
          <wp:inline>
            <wp:extent cx="1905000" cy="952500"/>
            <wp:docPr id="1" name="ExtPic" descr="外部架构图"/>
            <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:pic>
                <pic:nvPicPr><pic:cNvPr id="1" name="arch.png"/><pic:cNvPicPr/></pic:nvPicPr>
                <pic:blipFill><a:blip r:link="rIdExt1"/></pic:blipFill>
                <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="952500"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr>
              </pic:pic>
            </a:graphicData></a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
    </w:p>
    <w:p>
      <w:r>
        <w:pict>
          <v:shape id="_x0000_i1025"><v:imagedata r:id="rIdExt2"/></v:shape>
        </w:pict>
      </w:r>
    </w:p>
  </w:body>
</w:document>`;

            const bytes = buildStoredZip({
                'word/document.xml': docXml,
                'word/_rels/document.xml.rels': relsXml,
            });

            // 默认不传 resolveExternalImage：非 http(s) 的本地外链会被安全忽略
            const defaultResult = await parseDocx(bytes);
            expect((defaultResult.snapshot.children as BlockSnapshot[]).filter(b => b.flavour === 'image')).toHaveLength(0);

            // 传入 resolveExternalImage：两条外部图片均交给宿主解析
            const seen: Array<{target: string; alt?: string; usage: string}> = [];
            const resolvedResult = await parseDocx(bytes, {
                resolveExternalImage: async ref => {
                    seen.push({target: ref.target, alt: ref.alt, usage: ref.usage});
                    return `https://oss.example.com/${ref.relId}.png`;
                },
            });

            expect(seen).toEqual([
                {target: '../images/arch.png', alt: '外部架构图', usage: 'block'},
                {target: 'file:///Users/alice/docs/legacy.png', alt: undefined, usage: 'block'},
            ]);
            const images = (resolvedResult.snapshot.children as BlockSnapshot[]).filter(b => b.flavour === 'image');
            expect(images.map(img => img.props['src'])).toEqual([
                'https://oss.example.com/rIdExt1.png',
                'https://oss.example.com/rIdExt2.png',
            ]);
        });

        it('将 DOCX lineRule="exact" 无损导入为固定值行距 lhf，且样式继承与倍数行距互斥', async () => {
            const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="BaseMultiple">
    <w:name w:val="BaseMultiple"/>
    <w:pPr><w:spacing w:line="360" w:lineRule="auto"/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="OfficialExact">
    <w:name w:val="OfficialExact"/>
    <w:basedOn w:val="BaseMultiple"/>
    <w:pPr><w:spacing w:line="560" w:lineRule="exact"/></w:pPr>
  </w:style>
</w:styles>`;

            const docXml = wrapDocXml(`
        <w:p>
          <w:pPr><w:pStyle w:val="OfficialExact"/></w:pPr>
          <w:r><w:t>公文固定行距段落</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr>
            <w:pStyle w:val="OfficialExact"/>
            <w:spacing w:line="480" w:lineRule="auto"/>
          </w:pPr>
          <w:r><w:t>覆盖回双倍行距</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr>
            <w:pStyle w:val="OfficialExact"/>
            <w:spacing w:line="240" w:lineRule="auto"/>
          </w:pPr>
          <w:r><w:t>覆盖回单倍行距</w:t></w:r>
        </w:p>
      `);

            const bytes = buildStoredZip({
                'word/document.xml': docXml,
                'word/styles.xml': stylesXml,
            });
            const result = await parseDocx(bytes);
            const paragraphs = result.snapshot.children as BlockSnapshot[];
            expect(paragraphs[0].props['lhf']).toBe(28);
            expect(paragraphs[0].props['lh']).toBeUndefined();
            expect(paragraphs[1].props['lh']).toBe(2);
            expect(paragraphs[1].props['lhf']).toBeUndefined();
            expect(paragraphs[2].props['lh']).toBeUndefined();
            expect(paragraphs[2].props['lhf']).toBeUndefined();
        });
    });
});
