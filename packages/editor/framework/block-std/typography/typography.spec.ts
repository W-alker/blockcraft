import { createInlineTypographyPatch, compactObjectTextFontFamily, resolveObjectTextFontFamily, INLINE_FONT_SCALE_PRESETS, INLINE_LETTER_SPACING_PRESETS, matchTypographyFontFamily, normalizeDocumentFontSize, normalizeInlineFontScale, normalizeInlineLetterSpacing, normalizeParagraphFontScale, normalizeParagraphSpacing, normalizeParagraphFirstLineIndent, normalizeParagraphFixedLineHeight, normalizeParagraphHangingIndent, resolveParagraphLineHeight, resolveParagraphSpecialIndent, projectParagraphSpecialIndent, supportsParagraphFirstLineIndent, normalizeTypographyLineHeight, paragraphPointsToPixels, resolveTypographyFontFamily, resolveEditableBlockFontScale, } from "./index";

describe("compact typography contract", () => {
    it("resolves short font ids to trusted portable stacks", () => {
        expect(resolveTypographyFontFamily("kai")).toContain("Kaiti SC");
        expect(resolveTypographyFontFamily("mono")).toContain("monospace");
        expect(resolveTypographyFontFamily("url(javascript:bad)")).toBeNull();
    });

    it("maps supported external CSS families back to compact ids", () => {
        expect(matchTypographyFontFamily('"Kaiti SC", KaiTi, serif')).toBe("kai");
        expect(matchTypographyFontFamily("Consolas, monospace")).toBe("mono");
        expect(matchTypographyFontFamily("Arial, sans-serif")).toBe("arial");
        expect(matchTypographyFontFamily("Calibri, sans-serif")).toBe("calibri");
        expect(matchTypographyFontFamily('"Microsoft YaHei", sans-serif')).toBe("yahei");
        expect(matchTypographyFontFamily("SimSun, serif")).toBe("simsun");
        expect(matchTypographyFontFamily("Unknown Corporate Font")).toBeNull();
    });

    it("preserves running script through import, inline formatting and object storage", () => {
        const css = resolveTypographyFontFamily("xingkai")!;
        expect(css).toContain('"Xingkai SC", STXingkai');
        expect(css).toContain('"Kaiti SC", KaiTi, STKaiti, serif');
        for (const family of ['"Xingkai SC", "STXingkai", "Kaiti SC", "KaiTi", serif', 'STXingkai', '华文行楷']) {
            expect(matchTypographyFontFamily(family)).toBe("xingkai");
        }
        expect(matchTypographyFontFamily('"Kaiti SC", KaiTi, serif')).toBe("kai");
        expect(createInlineTypographyPatch("ff", "xingkai")).toEqual({
            "t:ff": "xingkai", "s:fontFamily": null,
        });
        expect(compactObjectTextFontFamily(css)).toBe("xingkai");
        expect(resolveObjectTextFontFamily("xingkai")).toBe(css);
        expect(compactObjectTextFontFamily("Custom Script, serif")).toBe("Custom Script, serif");
    });

    it("recognizes named common fonts before their generic fallback families", () => {
        for (const [id, family] of [
            ['dengxian', 'DengXian, "PingFang SC", sans-serif'],
            ['lishu', 'LiSu, KaiTi, serif'],
            ['youyuan', 'YouYuan, "PingFang SC", sans-serif'],
            ['cambria', 'Cambria, Georgia, serif'],
            ['palatino', '"Palatino Linotype", "Songti SC", serif'],
            ['trebuchet', '"Trebuchet MS", Arial, sans-serif'],
            ['courier', '"Courier New", monospace'],
        ] as const) {
            expect(matchTypographyFontFamily(family)).toBe(id);
            const css = resolveTypographyFontFamily(id)!;
            expect(compactObjectTextFontFamily(css)).toBe(id);
            expect(resolveObjectTextFontFamily(id)).toBe(css);
            expect(createInlineTypographyPatch('ff', id)['t:ff']).toBe(id);
        }
        expect(matchTypographyFontFamily('Consolas, monospace')).toBe('mono');
        expect(matchTypographyFontFamily('Georgia, serif')).toBe('georgia');
    });

    it("normalizes and bounds compact numeric values", () => {
        expect(normalizeInlineFontScale(1.23456)).toBe(1.235);
        expect(normalizeInlineFontScale(4)).toBeNull();
        expect(normalizeParagraphFontScale(1.23456)).toBe(1.235);
        expect(normalizeParagraphFontScale(4)).toBeNull();
        expect(normalizeInlineLetterSpacing(-0.1)).toBe(-0.1);
        expect(normalizeInlineLetterSpacing(0.6)).toBeNull();
        expect(normalizeDocumentFontSize(16)).toBe(16);
        expect(normalizeDocumentFontSize(9)).toBeNull();
        expect(normalizeTypographyLineHeight(1.75)).toBe(1.75);
        expect(normalizeTypographyLineHeight(0)).toBeNull();
        expect(normalizeParagraphSpacing(12.3456)).toBe(12.346);
        expect(normalizeParagraphSpacing(121)).toBe(121);
        expect(normalizeParagraphSpacing(240)).toBe(240);
        expect(normalizeParagraphSpacing(241)).toBeNull();
        expect(normalizeParagraphFirstLineIndent('2.5')).toBe(2.5);
        expect(normalizeParagraphFirstLineIndent(0)).toBe(0);
        expect(normalizeParagraphHangingIndent('2.5')).toBe(2.5);
        expect(normalizeParagraphHangingIndent(0)).toBe(0);
        for (const invalid of [-1, 21, Infinity, NaN, '2em', null, '']) {
            expect(normalizeParagraphFirstLineIndent(invalid)).toBeNull();
            expect(normalizeParagraphHangingIndent(invalid)).toBeNull();
        }
        expect(resolveParagraphSpecialIndent({ fli: 2 }, 'paragraph')).toEqual({ mode: 'first-line', amount: 2 });
        expect(resolveParagraphSpecialIndent({ hi: 2.5 }, 'paragraph')).toEqual({ mode: 'hanging', amount: 2.5 });
        expect(resolveParagraphSpecialIndent({ fli: 2, hi: 3 }, 'paragraph')).toEqual({ mode: 'hanging', amount: 3 });
        expect(resolveParagraphSpecialIndent({ hi: 2 }, 'bullet')).toEqual({ mode: 'none', amount: 0 });
        const target = document.createElement('span');
        projectParagraphSpecialIndent(target, { hi: 2 }, 'paragraph');
        expect(target.style.textIndent).toBe('-2em');
        expect(target.style.getPropertyValue('--bc-hanging-indent')).toBe('2em');
        expect(target.hasAttribute('data-bc-hanging-indent')).toBe(true);
        projectParagraphSpecialIndent(target, { fli: 1.5 }, 'paragraph');
        expect(target.style.textIndent).toBe('1.5em');
        expect(target.style.getPropertyValue('--bc-hanging-indent')).toBe('');
        expect(target.hasAttribute('data-bc-hanging-indent')).toBe(false);
        projectParagraphSpecialIndent(target, {}, 'paragraph');
        expect(target.style.textIndent).toBe('');
        for (const supported of ['paragraph', 'blockquote', 'caption', 'shape-text']) {
            expect(supportsParagraphFirstLineIndent(supported)).toBe(true);
        }
        for (const excluded of ['bullet', 'ordered', 'todo', 'code', 'mermaid-textarea', 'word-art', '', null, undefined]) {
            expect(supportsParagraphFirstLineIndent(excluded)).toBe(false);
        }
        expect(paragraphPointsToPixels(12)).toBe(16);
        expect(resolveEditableBlockFontScale({ pfs: 1.5, heading: 2 }, "paragraph"))
            .toBeCloseTo(2.7, 6);
        expect(resolveEditableBlockFontScale({ pfs: 1.5 }, "caption"))
            .toBeCloseTo(1.35, 6);
    });

    it("provides dense relative scale and em letter-spacing presets", () => {
        expect(INLINE_FONT_SCALE_PRESETS).toEqual([
            0.5, 0.625, 0.75, 0.875, 1, 1.125, 1.25, 1.375, 1.5, 1.75, 2, 2.5, 3,
        ]);
        expect(INLINE_LETTER_SPACING_PRESETS).toEqual([
            -0.1, -0.075, -0.05, -0.025, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.4,
            0.5,
        ]);
    });

    it("creates compact patches and omits neutral repeated values", () => {
        expect(createInlineTypographyPatch("ff", "kai")).toEqual({
            "t:ff": "kai",
            "s:fontFamily": null,
        });
        expect(createInlineTypographyPatch("fs", 1)).toEqual({
            "t:fs": null,
            "s:fontSize": null,
        });
        expect(createInlineTypographyPatch("ls", 0)).toEqual({
            "t:ls": null,
            "s:letterSpacing": null,
        });
    });

    it("normalizes and resolves mutually exclusive fixed and multiple paragraph line heights", () => {
        expect(normalizeParagraphFixedLineHeight(28)).toBe(28);
        expect(normalizeParagraphFixedLineHeight("24.5")).toBe(24.5);
        expect(normalizeParagraphFixedLineHeight(0)).toBeNull();
        expect(normalizeParagraphFixedLineHeight(241)).toBeNull();
        expect(normalizeParagraphFixedLineHeight("28pt")).toBeNull();

        expect(resolveParagraphLineHeight({ lhf: 28, lh: 1.5 })).toEqual({ mode: "fixed", value: 28 });
        expect(resolveParagraphLineHeight({ lh: 1.75 })).toEqual({ mode: "multiple", value: 1.75 });
        expect(resolveParagraphLineHeight({})).toEqual({ mode: "default", value: null });
    });
});
