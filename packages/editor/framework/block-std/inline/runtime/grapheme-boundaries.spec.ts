import { graphemeBoundaries, isStandaloneBmpGraphemeUnit, } from './grapheme-boundaries';

describe('grapheme boundaries', () => {
    it('keeps emoji and combining graphemes indivisible', () => {
        const text = `Á👩‍👩‍👧‍👦👍🏽Z`;
        const boundaries = graphemeBoundaries(text);

        expect(boundaries[0]).toBe(0);
        expect(boundaries[boundaries.length - 1]).toBe(text.length);
        expect(boundaries.length).toBe(5);
        expect(boundaries).not.toContain(1);
        expect(boundaries).not.toContain(text.indexOf('\u200d'));
    });

    it('fast-paths standalone ASCII and CJK BMP code units', () => {
        expect(isStandaloneBmpGraphemeUnit('A'.charCodeAt(0))).toBe(true);
        expect(isStandaloneBmpGraphemeUnit('中'.charCodeAt(0))).toBe(true);
        expect(isStandaloneBmpGraphemeUnit(0x0301)).toBe(false);
    });
});
