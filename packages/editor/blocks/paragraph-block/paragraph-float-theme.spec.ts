import { ChangeDetectionStrategy, Component, ViewEncapsulation } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { InlineFloatLayoutController, INLINE_FLOAT_PREVIEW_ATTRIBUTE } from '../../framework/block-std/inline/runtime/inline-float-layout';
import { InlineRuntime } from '../../framework/block-std/inline/runtime/inline-runtime';
import { applyStaticInlineFloatShellStyles } from '../../framework/block-std/primitives';
import { projectParagraphSpecialIndent } from '../../framework/block-std/typography';
import { inlineImageEmbedConverter } from '../../embeds';
import { applyParagraphDecoration } from './decoration';

@Component({
    standalone: true,
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: '',
    encapsulation: ViewEncapsulation.None,
    styleUrl: '../../themes/base.scss',
})
class ParagraphFloatTheme {
}

describe('paragraph wrapped-object theme ownership', () => {
    const createThemeRoot = (cssText: string) => {
        const fixture = TestBed.createComponent(ParagraphFloatTheme);
        fixture.detectChanges();
        const root = document.createElement('div');
        root.dataset['blockcraftRoot'] = 'true';
        root.style.cssText = cssText;
        fixture.nativeElement.append(root);
        return { fixture, root };
    };

    const charRect = (node: Text, index: number) => {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        return range.getBoundingClientRect();
    };

    const createHangingParagraph = (
        children: Node[],
        containerTag: 'span' | 'div' = 'span',
    ) => {
        const paragraph = document.createElement('p');
        paragraph.className = 'paragraph-block';
        const container = document.createElement(containerTag);
        container.className = 'bc-paragraph-text edit-container';
        container.append(...children);
        paragraph.append(container);
        projectParagraphSpecialIndent(container, { hi: 2 }, 'paragraph');
        return { paragraph, container };
    };

    function createParagraph(position?: string) {
        const { fixture, root } = createThemeRoot('width:600px;font-size:16px;line-height:24px');
        const paragraph = document.createElement('p');
        paragraph.className = 'paragraph-block';
        paragraph.dataset['blockId'] = 'owner';
        const container = document.createElement('span');
        container.className = 'bc-paragraph-text edit-container';
        const object = document.createElement('span');
        object.style.cssText = 'float:left;width:120px;height:149px';
        container.append(object, '图片说明');
        paragraph.append(container);
        if (position)
            applyParagraphDecoration(paragraph, {
                position, before: '20px', after: '20px', gap: 8,
            } as any);
        const following = document.createElement('div');
        following.className = 'bullet-block';
        following.textContent = '后续正文必须从完整段落之后开始';
        root.append(paragraph, following);
        return { fixture, paragraph, container, object, following };
    }

    beforeEach(() => TestBed.configureTestingModule({ imports: [ParagraphFloatTheme] }));

    for (const position of [undefined, 'before', 'after', 'both', 'above', 'below']) {
        it(`contains wrapped objects with ${position ?? 'no'} paragraph decoration`, () => {
            const { fixture, paragraph, container, object, following } = createParagraph(position);
            try {
                container.setAttribute('data-bc-inline-float-owner', '');
                expect(getComputedStyle(container).display).toBe('flow-root');
                expect(container.getBoundingClientRect().height).toBeGreaterThanOrEqual(149);
                expect(paragraph.getBoundingClientRect().bottom)
                    .toBeGreaterThanOrEqual(object.getBoundingClientRect().bottom);
                expect(following.getBoundingClientRect().top)
                    .toBeGreaterThanOrEqual(object.getBoundingClientRect().bottom);
                if (position === 'before' || position === 'after' || position === 'both') {
                    expect(getComputedStyle(paragraph).display).toBe('flex');
                }
                else if (position) {
                    expect(getComputedStyle(paragraph).display).toBe('grid');
                }
            }
            finally {
                fixture.destroy();
            }
        });
    }

    it('restores the ordinary block text layout when wrap ownership is removed', () => {
        const { fixture, container, object } = createParagraph();
        try {
            container.setAttribute('data-bc-inline-float-owner', '');
            expect(getComputedStyle(container).display).toBe('flow-root');
            object.remove();
            container.removeAttribute('data-bc-inline-float-owner');
            expect(getComputedStyle(container).display).toBe('block');
            expect(container.getBoundingClientRect().height).toBeLessThan(149);
        }
        finally {
            fixture.destroy();
        }
    });

    it('projects hanging indent geometry across paragraph, live/snapshot blockquote, empty placeholder, and vertical-rl', () => {
        const { fixture, root } = createThemeRoot('width:180px;font:16px/24px monospace');

        const pText = document.createTextNode('alpha beta gamma delta epsilon zeta eta theta');
        const { paragraph, container: pContainer } = createHangingParagraph([pText]);
        paragraph.classList.add('bc-placeholder-empty');
        pContainer.classList.add('bc-placeholder-target');
        pContainer.setAttribute('data-placeholder', '请输入正文');

        const liveBq = document.createElement('blockquote');
        liveBq.className = 'blockquote-block edit-container bc-placeholder-empty bc-placeholder-target';
        liveBq.setAttribute('data-placeholder', '请输入引用');
        const liveBqText = document.createTextNode('alpha beta gamma delta epsilon zeta eta theta');
        liveBq.append(liveBqText);
        projectParagraphSpecialIndent(liveBq, { hi: 2 }, 'blockquote');

        const viewerBq = document.createElement('blockquote');
        viewerBq.className = 'blockquote-block';
        const viewerBqInner = document.createElement('div');
        viewerBqInner.className = 'edit-container';
        const viewerBqText = document.createTextNode('alpha beta gamma delta epsilon zeta eta theta');
        viewerBqInner.append(viewerBqText);
        viewerBq.append(viewerBqInner);
        projectParagraphSpecialIndent(viewerBqInner, { hi: 2 }, 'blockquote');

        const verticalRoot = document.createElement('div');
        verticalRoot.style.cssText = 'writing-mode:vertical-rl;height:180px;font:16px/24px monospace';
        const verticalContainer = document.createElement('span');
        verticalContainer.className = 'bc-paragraph-text edit-container';
        verticalContainer.textContent = '竖排悬挂缩进几何验证文本内容';
        verticalRoot.append(verticalContainer);
        projectParagraphSpecialIndent(verticalContainer, { hi: 2 }, 'paragraph');

        root.append(paragraph, liveBq, viewerBq, verticalRoot);

        const secondLineCharLeft = (node: Text) => {
            const firstTop = charRect(node, 0).top;
            for (let i = 1; i < node.length; i++) {
                const rect = charRect(node, i);
                if (rect.width > 0.1 && rect.top > firstTop + 4) return rect.left;
            }
            throw new Error('Expected wrapped second line');
        };

        try {
            expect(getComputedStyle(pContainer).paddingInlineStart).toBe('32px');
            expect(getComputedStyle(pContainer).textIndent).toBe('-32px');
            expect(getComputedStyle(pContainer, '::before').textIndent).toBe('0px');
            const pLeft = paragraph.getBoundingClientRect().left;
            expect(charRect(pText, 0).left - pLeft).toBeCloseTo(0, 1);
            expect(secondLineCharLeft(pText) - pLeft).toBeCloseTo(32, 1);

            expect(getComputedStyle(liveBq).paddingInlineStart).toBe('42px');
            expect(getComputedStyle(liveBq).textIndent).toBe('-32px');
            expect(getComputedStyle(liveBq, '::before').textIndent).toBe('0px');
            const liveBqLeft = liveBq.getBoundingClientRect().left;
            expect(charRect(liveBqText, 0).left - liveBqLeft).toBeCloseTo(10, 1);
            expect(secondLineCharLeft(liveBqText) - liveBqLeft).toBeCloseTo(42, 1);

            expect(getComputedStyle(viewerBq).paddingInlineStart).toBe('10px');
            expect(getComputedStyle(viewerBqInner).paddingInlineStart).toBe('32px');
            const viewerBqLeft = viewerBq.getBoundingClientRect().left;
            expect(charRect(viewerBqText, 0).left - viewerBqLeft).toBeCloseTo(10, 1);
            expect(secondLineCharLeft(viewerBqText) - viewerBqLeft).toBeCloseTo(42, 1);

            expect(getComputedStyle(verticalContainer).paddingTop).toBe('32px');
            expect(getComputedStyle(verticalContainer).textIndent).toBe('-32px');
        }
        finally {
            fixture.destroy();
        }
    });

    it('aligns wrap-left floats to the paragraph start edge without first-line overlap and preserves below-float hanging indent in live and static views', () => {
        const { fixture, root } = createThemeRoot('width:360px;font:16px/24px monospace');

        const buildWrapCElement = (side: 'left' | 'right', width = 120, height = 40, gap = 12) => {
            const cEl = document.createElement('c-element');
            const ceFalse = document.createElement('span');
            ceFalse.contentEditable = 'false';
            const shell = document.createElement('span');
            shell.className = 'bc-inline-image-shell';
            shell.dataset['bcInlineFloat'] = 'true';
            shell.dataset['bcInlineImageLayout'] = 'wrap';
            shell.dataset['bcInlineImageWrapSide'] = side;
            shell.dataset['bcInlineImageWrapX'] = side === 'right' ? '0' : '1';
            shell.dataset['bcInlineImageWrapGap'] = String(gap);
            shell.dataset['bcInlineImageWidth'] = String(width);
            shell.dataset['bcInlineImageHeight'] = String(height);
            const frame = document.createElement('span');
            frame.className = 'bc-inline-image-frame';
            frame.setAttribute('data-bc-inline-float-frame', '');
            applyStaticInlineFloatShellStyles(shell, frame, width, height, { side, gap });
            shell.append(frame);
            ceFalse.append(shell);
            cEl.append(ceFalse);
            return { cEl, shell };
        };
        const buildTextCElement = (content: string) => {
            const cEl = document.createElement('c-element');
            const cText = document.createElement('c-text');
            const node = document.createTextNode(content);
            cText.append(node);
            cEl.append(cText);
            return { cEl, node };
        };

        const longProse = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon';

        const liveLeftFloat = buildWrapCElement('right');
        const liveLeftText = buildTextCElement(longProse);
        const { paragraph: liveLeftP, container: liveLeftContainer } =
            createHangingParagraph([liveLeftFloat.cEl, liveLeftText.cEl]);

        const laterLeadText = buildTextCElement('first line prose before wrap anchor wraps onto line two ');
        const laterLeftFloat = buildWrapCElement('right');
        const laterTailText = buildTextCElement(longProse);
        const { paragraph: laterLeftP, container: laterLeftContainer } =
            createHangingParagraph([laterLeadText.cEl, laterLeftFloat.cEl, laterTailText.cEl]);

        const liveRightFloat = buildWrapCElement('left');
        const liveRightText = buildTextCElement(longProse);
        const { paragraph: liveRightP, container: liveRightContainer } =
            createHangingParagraph([liveRightFloat.cEl, liveRightText.cEl]);

        const staticLeftFloat = buildWrapCElement('right');
        const staticLeftText = buildTextCElement(longProse);
        const { paragraph: staticLeftP } =
            createHangingParagraph([staticLeftFloat.cEl, staticLeftText.cEl], 'div');

        root.append(liveLeftP, laterLeftP, liveRightP, staticLeftP);

        const ctrlLeft = new InlineFloatLayoutController(liveLeftContainer);
        const ctrlLater = new InlineFloatLayoutController(laterLeftContainer);
        const ctrlRight = new InlineFloatLayoutController(liveRightContainer);
        ctrlLeft.sync();
        ctrlLater.sync();
        ctrlRight.sync();

        const lineStartOffsets = (node: Text) => {
            const starts: Array<{ index: number; left: number; top: number }> = [];
            let lastTop = -Infinity;
            for (let i = 0; i < node.length; i++) {
                if (node.data[i] === ' ') continue;
                const r = charRect(node, i);
                if (r.width > 0.1 && r.top > lastTop + 4) {
                    starts.push({ index: i, left: r.left, top: r.top });
                    lastTop = r.top;
                }
            }
            return starts;
        };

        try {
            // 1. Live first-line wrap-left: image pinned to x=0, line 1 & 2 at x=132 (no overlap), line below image at x=32
            const liveLeftOrigin = liveLeftP.getBoundingClientRect().left;
            const liveLeftShellRect = liveLeftFloat.shell.getBoundingClientRect();
            expect(liveLeftShellRect.left - liveLeftOrigin).toBeCloseTo(0, 1);
            const liveLeftLines = lineStartOffsets(liveLeftText.node);
            expect(liveLeftLines[0]!.left - liveLeftOrigin).toBeCloseTo(132, 1);
            expect(liveLeftLines[1]!.left - liveLeftOrigin).toBeCloseTo(132, 1);
            const belowFloatLine = liveLeftLines.find(line => line.top >= liveLeftShellRect.bottom - 1)!;
            expect(belowFloatLine.left - liveLeftOrigin).toBeCloseTo(32, 1);

            // 2. Later-line wrap-left: line 1 stays at x=0, float on later line pinned to x=0
            const laterOrigin = laterLeftP.getBoundingClientRect().left;
            expect(laterLeftContainer.hasAttribute('data-bc-hanging-first-line-float')).toBe(false);
            expect(charRect(laterLeadText.node, 0).left - laterOrigin).toBeCloseTo(0, 1);
            expect(laterLeftFloat.shell.getBoundingClientRect().left - laterOrigin).toBeCloseTo(0, 1);

            // 3. Wrap-right: image pinned to right edge (360), line 1 at x=0, line 2 at x=32
            const rightRect = liveRightP.getBoundingClientRect();
            expect(liveRightFloat.shell.getBoundingClientRect().right).toBeCloseTo(rightRect.right, 1);
            const rightLines = lineStartOffsets(liveRightText.node);
            expect(rightLines[0]!.left - rightRect.left).toBeCloseTo(0, 1);
            expect(rightLines[1]!.left - rightRect.left).toBeCloseTo(32, 1);

            // 4. Static SnapshotViewer leading wrap-left: zero-JS CSS fallback pins image to x=0 and prevents overlap
            const staticOrigin = staticLeftP.getBoundingClientRect().left;
            const staticShellRect = staticLeftFloat.shell.getBoundingClientRect();
            expect(staticShellRect.left - staticOrigin).toBeCloseTo(0, 1);
            const staticLines = lineStartOffsets(staticLeftText.node);
            expect(staticLines[0]!.left - staticOrigin).toBeCloseTo(132, 1);
            const staticBelowLine = staticLines.find(line => line.top >= staticShellRect.bottom - 1)!;
            expect(staticBelowLine.left - staticOrigin).toBeCloseTo(32, 1);
        }
        finally {
            ctrlLeft.destroy();
            ctrlLater.destroy();
            ctrlRight.destroy();
            fixture.destroy();
        }
    });

    it('reuses the live <img> element without triggering placeholder transitions across resize, wrap switches, anchor drags, and IME rerenders in a hanging-indent paragraph', async () => {
        const { fixture, root } = createThemeRoot('width:400px;font:16px/24px monospace');
        const { paragraph, container } = createHangingParagraph([]);
        root.append(paragraph);

        const dataUrl =
            'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        // Prime decoded image cache in Chromium so a cached image is ready synchronously or within a microtask.
        const primer = new Image();
        primer.src = dataUrl;
        try {
            await primer.decode();
        }
        catch {
            // Fallback if decode resolves via load in headless environment.
        }

        const runtime = new InlineRuntime(
            container,
            new Map([['image', inlineImageEmbedConverter]]),
        );

        try {
            runtime.render([
                {
                    insert: { image: dataUrl },
                    attributes: { width: 120, height: 60, wrap: true, side: 'right', x: 0, gap: 12 },
                },
                { insert: '悬挂缩进段落内的环绕图片连续编辑测试文本内容，自动折行后保持二行缩进。' },
            ]);
            await Promise.resolve();

            const initialShell = container.querySelector<HTMLElement>('.bc-inline-image-shell')!;
            const initialFrame = container.querySelector<HTMLElement>('.bc-inline-image-frame')!;
            const initialImg = container.querySelector<HTMLImageElement>('img.bc-inline-image')!;
            const placeholder = container.querySelector<HTMLElement>('.bc-resource-placeholder')!;
            expect(initialImg).not.toBeNull();
            expect(initialFrame.dataset['bcResourceState']).toBe('ready');
            expect(getComputedStyle(placeholder).display).toBe('none');
            expect(placeholder.getAnimations().length).toBe(0);

            // 1. Resize while frozen (exact InlineImageResizeSession commit + freeze release sequence)
            const releaseFreeze = runtime.acquireFloatLayoutFreeze();
            runtime.applyDelta([
                {
                    retain: 1,
                    attributes: { width: 180, height: 90, wrap: true, side: 'right', x: 0, gap: 12 },
                },
            ]);
            releaseFreeze();
            await Promise.resolve();

            expect(container.querySelector('img.bc-inline-image')).toBe(initialImg);
            expect(container.querySelector('.bc-inline-image-shell')).toBe(initialShell);
            expect(initialShell.style.width).toBe('180px');
            expect(initialFrame.dataset['bcResourceState']).toBe('ready');
            expect(getComputedStyle(placeholder).display).toBe('none');
            expect(placeholder.getAnimations().length).toBe(0);

            // 2. Switch wrap-left -> wrap-right -> inline -> wrap-left
            runtime.applyDelta([
                { retain: 1, attributes: { wrap: true, side: 'left', x: 1, gap: 12 } },
            ]);
            expect(container.querySelector('img.bc-inline-image')).toBe(initialImg);
            expect(initialShell.style.cssFloat).toBe('right');
            expect(container.hasAttribute('data-bc-hanging-first-line-float')).toBe(false);

            runtime.applyDelta([
                { retain: 1, attributes: { wrap: null, side: null, x: null, gap: null } },
            ]);
            expect(container.querySelector('img.bc-inline-image')).toBe(initialImg);
            expect(initialShell.dataset['bcInlineImageLayout']).toBeUndefined();
            expect(initialShell.style.cssFloat).toBe('');

            runtime.applyDelta([
                { retain: 1, attributes: { wrap: true, side: 'right', x: 0, gap: 12 } },
            ]);
            await Promise.resolve();
            expect(container.querySelector('img.bc-inline-image')).toBe(initialImg);
            expect(container.hasAttribute('data-bc-hanging-first-line-float')).toBe(true);
            expect(placeholder.getAnimations().length).toBe(0);

            // 3. Same-block anchor drag forward (offset 0 -> 4) and backward (offset 4 -> 0)
            runtime.applyDelta([
                { delete: 1 },
                { retain: 4 },
                {
                    insert: { image: dataUrl },
                    attributes: { width: 180, height: 90, wrap: true, side: 'left', x: 1, gap: 12 },
                },
            ]);
            expect(container.querySelector('img.bc-inline-image')).toBe(initialImg);

            runtime.applyDelta([
                {
                    insert: { image: dataUrl },
                    attributes: { width: 180, height: 90, wrap: true, side: 'right', x: 0, gap: 12 },
                },
                { retain: 4 },
                { delete: 1 },
            ]);
            await Promise.resolve();
            expect(container.querySelector('img.bc-inline-image')).toBe(initialImg);
            expect(placeholder.getAnimations().length).toBe(0);

            // 4. Full rerender during IME compositionEnd (including dirty gapNode repair)
            const gapNode = initialShell.closest('c-element')!.querySelector<HTMLElement>('[data-zero-space="true"]')!;
            gapNode.textContent = '\u200B拼音残余';
            const releaseImeFreeze = runtime.acquireFloatLayoutFreeze();
            runtime.render([
                {
                    insert: { image: dataUrl },
                    attributes: { width: 180, height: 90, wrap: true, side: 'right', x: 0, gap: 12 },
                },
                { insert: '中文输入提交后悬挂缩进段落内的环绕图片保持原节点不闪烁。' },
            ]);
            releaseImeFreeze();
            await Promise.resolve();

            expect(container.querySelector('img.bc-inline-image')).toBe(initialImg);
            expect(gapNode.textContent).toBe('\u200B');
            expect(container.hasAttribute('data-bc-hanging-first-line-float')).toBe(true);
            expect(getComputedStyle(placeholder).display).toBe('none');
            expect(placeholder.getAnimations().length).toBe(0);

            // 5. Preview attribute during pointer interaction preserves first-line hanging compensation
            initialShell.setAttribute(INLINE_FLOAT_PREVIEW_ATTRIBUTE, '');
            runtime.refreshFloatLayout();
            expect(container.hasAttribute('data-bc-hanging-first-line-float')).toBe(true);
            initialShell.removeAttribute(INLINE_FLOAT_PREVIEW_ATTRIBUTE);
        }
        finally {
            runtime.destroy();
            fixture.destroy();
        }
    });
});
