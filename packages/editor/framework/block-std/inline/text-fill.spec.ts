import { compareAttributesWithEle } from './compareAttributes';
import { TextBlot } from './blot/text-blot';
import { setAttributes } from './setAttributes';
import { getAttributesFrom } from './getAttributes';
import { renderInline } from '../../../snapshot-viewer/inline/render-inline';

const gradient = { type: 'linear-gradient', opacity: 0.5, angle: 90, stops: [
        { color: '#123456', offset: 0, opacity: 1 }, { color: '#654321', offset: 1, opacity: 0.5 },
    ] };

describe('character text fill', () => {
    it('projects the same character fill in editable and snapshot DOM, roundtrips without generated CSS aliases', () => {
        const attrs = { 't:fill': JSON.stringify(gradient), 't:px': 28 };
        const live = new TextBlot('abc', attrs).cElement;
        const snapshot = renderInline([{ insert: 'abc', attributes: attrs }]).firstElementChild as HTMLElement;
        expect(live.querySelector<HTMLElement>('c-text')!.style.backgroundImage).toContain('linear-gradient');
        expect(live.querySelector<HTMLElement>('c-text')!.style.backgroundImage).toContain('0.25');
        expect(snapshot.outerHTML).toBe(live.outerHTML);
        expect(getAttributesFrom(live)).toEqual(attrs);
        expect(compareAttributesWithEle(live, attrs)).toBe(true);
    });

    it('retains gradient across unrelated attribute patches and removes paint when inheriting again', () => {
        const blot = new TextBlot('abc', { 't:fill': JSON.stringify(gradient), 'a:bold': true });
        blot.format({ 'a:italic': true });
        expect(blot.cElement.querySelector<HTMLElement>('c-text')!.style.backgroundImage).toContain('linear-gradient');
        blot.format({ 't:fill': null, 's:color': '#E5484D' });
        expect(blot.cElement.style.color).toBe('rgb(229, 72, 77)');
        expect(blot.cElement.querySelector<HTMLElement>('c-text')!.style.backgroundImage).toBe('');
        expect(blot.cElement.hasAttribute('data-bc-text-fill')).toBe(false);
        expect(blot.attrs).toEqual({ 'a:bold': true, 'a:italic': true, 's:color': '#E5484D' });
        blot.format({ 's:color': null });
        expect(blot.cElement.style.color).toBe('');
    });

    it('can hide a character fill without removing background highlights or stroke', () => {
        const element = document.createElement('c-element');
        element.append(document.createElement('c-text'));
        setAttributes(element, { 's:background': '#eeeeee', 's:-webkit-text-stroke': '1px red', 't:fill': '{"type":"none"}' });
        expect(element.style.color).toBe('transparent');
        expect(element.querySelector<HTMLElement>('c-text')!.style.backgroundImage).toBe('none');
        expect(element.style.backgroundColor).toBe('rgb(238, 238, 238)');
        expect(element.style.webkitTextStrokeWidth).toBe('1px');
    });

    it('ignores malformed fill data and never interprets it as arbitrary CSS', () => {
        for (const value of ['not json', '{"type":"picture","src":"bad"}', 'null']) {
            const element = document.createElement('span');
            setAttributes(element, { 't:fill': value, 's:color': 'red' });
            expect(element.style.color).toBe('red');
            expect(element.style.backgroundImage).toBe('');
            expect(element.hasAttribute('data-bc-text-fill')).toBe(false);
        }
    });
});
