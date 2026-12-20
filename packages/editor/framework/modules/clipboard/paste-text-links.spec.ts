import { parsePastedTextLinks } from './paste-text-links';

const link = (url: string) => ({ insert: url, attributes: { 'a:link': url } });

describe('plain paste URL segmentation', () => {
    it('keeps surrounding Chinese text and punctuation outside the link', () => {
        const url = 'http://doc-pre.cses7.com/doc/6af27751407fe38a3536b39e';
        expect(parsePastedTextLinks('复制链接，' + url + '，然后继续正文。')).toEqual([
            { insert: '复制链接，' }, link(url), { insert: '，然后继续正文。' },
        ]);
    });

    it('recognizes multiple URLs with queries, fragments, Unicode and encoded spaces', () => {
        const urls = ['https://example.com/a%20b?q=1&next=2#section', 'https://例子.测试/路径?q=中文'];
        expect(parsePastedTextLinks(urls.join('；另一个：'))).toEqual([
            link(urls[0]), { insert: '；另一个：' }, link(urls[1]),
        ]);
    });

    it('keeps balanced URL brackets while excluding wrapping brackets and final punctuation', () => {
        const url = 'https://example.com/wiki/Function_(math)';
        expect(parsePastedTextLinks('(' + url + ').')).toEqual([
            { insert: '(' }, link(url), { insert: ').' },
        ]);
        expect(parsePastedTextLinks('【https://[::1]/path】')).toEqual([
            { insert: '【' }, link('https://[::1]/path'), { insert: '】' },
        ]);
    });

    it('excludes quotes, angle brackets and ASCII sentence punctuation', () => {
        const url = 'https://example.com/a';
        for (const [before, after] of [['"', '"'], ["'", "'"], ['<', '>'], ['（', '）'], ['', ',;!?']]) {
            expect(parsePastedTextLinks(before + url + after)).toEqual([
                ...(before ? [{ insert: before }] : []), link(url), { insert: after },
            ]);
        }
    });

    it('preserves empty text, invalid URLs and unsupported schemes', () => {
        for (const text of ['', '普通正文', 'http://', 'https://[invalid]/path', 'ftp://example.com', 'javascript:alert(1)']) {
            expect(parsePastedTextLinks(text)).toEqual([{ insert: text }]);
        }
    });

    it('does not lose invalid candidates or separators between valid URLs', () => {
        const url = 'https://example.com/a';
        const text = '无效 https://[invalid]/path，正常 ' + url + '。';
        const deltas = parsePastedTextLinks(text);
        expect(deltas).toEqual([{ insert: '无效 https://[invalid]/path，正常 ' }, link(url), { insert: '。' }]);
        expect(deltas.map(delta => delta.insert).join('')).toBe(text);
    });
});
