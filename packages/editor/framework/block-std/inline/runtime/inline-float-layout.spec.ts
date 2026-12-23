import { applyInlineImageFloatLayout, InlineFloatLayoutController, resolveInlineFloatGeometry, } from './inline-float-layout';

describe('inline float layout', () => {
    it('maps legacy auto wrap data to left or right edge floats by x threshold', () => {
        const leftFloat = resolveInlineFloatGeometry({
            containerWidth: 600,
            imageWidth: 180,
            imageHeight: 108,
            x: 0.35,
            side: 'auto',
            gap: 12,
        });
        const rightFloat = resolveInlineFloatGeometry({
            containerWidth: 600,
            imageWidth: 180,
            imageHeight: 108,
            x: 0.5,
            side: 'auto',
            gap: 12,
        });

        expect(leftFloat).toEqual(expect.objectContaining({
            layoutMode: 'single',
            resolvedTextSide: 'right',
            floatDirection: 'left',
            imageX: 0,
            normalizedX: 0,
            imageWidth: 180,
            imageHeight: 108,
            exclusionWidth: 192,
            exclusionHeight: 108,
            frameLeft: 0,
            leftTextWidth: 0,
            rightTextWidth: 408,
            availableTextWidth: 408,
        }));
        expect(leftFloat.textIntervals).toEqual([
            { side: 'right', start: 192, width: 408 },
        ]);

        expect(rightFloat).toEqual(expect.objectContaining({
            layoutMode: 'single',
            resolvedTextSide: 'left',
            floatDirection: 'right',
            imageX: 420,
            normalizedX: 1,
            imageWidth: 180,
            imageHeight: 108,
            exclusionWidth: 192,
            exclusionHeight: 108,
            frameLeft: 0,
            leftTextWidth: 408,
            rightTextWidth: 0,
            availableTextWidth: 408,
        }));
        expect(rightFloat.textIntervals).toEqual([
            { side: 'left', start: 0, width: 408 },
        ]);
    });

    it('resolves explicit left and right text sides as edge-pinned floats', () => {
        const textOnLeft = resolveInlineFloatGeometry({
            containerWidth: 600,
            imageWidth: 180,
            imageHeight: 108,
            x: 0.1,
            side: 'left',
            gap: 12,
        });
        const textOnRight = resolveInlineFloatGeometry({
            containerWidth: 600,
            imageWidth: 180,
            imageHeight: 108,
            x: 0.9,
            side: 'right',
            gap: 12,
        });

        expect(textOnLeft).toEqual(expect.objectContaining({
            layoutMode: 'single',
            resolvedTextSide: 'left',
            floatDirection: 'right',
            imageX: 420,
            normalizedX: 1,
            exclusionWidth: 192,
            exclusionHeight: 108,
            frameLeft: 0,
        }));
        expect(textOnRight).toEqual(expect.objectContaining({
            layoutMode: 'single',
            resolvedTextSide: 'right',
            floatDirection: 'left',
            imageX: 0,
            normalizedX: 0,
            exclusionWidth: 192,
            exclusionHeight: 108,
            frameLeft: 0,
        }));
    });

    it('clamps oversized images and unsafe gap values to container width', () => {
        const narrow = resolveInlineFloatGeometry({
            containerWidth: 180,
            imageWidth: 400,
            imageHeight: 200,
            x: Number.NaN,
            side: 'right',
            gap: -1,
        });
        expect(narrow.imageWidth).toBe(180);
        expect(narrow.imageHeight).toBe(90);
        expect(narrow.imageX).toBe(0);
        expect(narrow.exclusionWidth).toBe(180);
        expect(narrow.exclusionHeight).toBe(90);
        expect(Number.isFinite(narrow.normalizedX)).toBe(true);
    });

    it('returns a safe inert result for a stale zero-width owner', () => {
        const result = resolveInlineFloatGeometry({
            containerWidth: 0,
            imageWidth: 180,
            imageHeight: 90,
            x: 0.5,
            side: 'auto',
            gap: 12,
        });
        expect(result.containerWidth).toBe(0);
        expect(result.exclusionWidth).toBe(0);
        expect(result.imageWidth).toBe(0);
        expect(result.normalizedX).toBe(0);
        expect(result.layoutMode).toBe('single');
        expect(result.textIntervals).toEqual([]);
    });

    it('discovers the real EmbedBlot wrapper and contains the float owner', () => {
        const owner = document.createElement('div');
        const cElement = document.createElement('c-element');
        const wrapper = document.createElement('span');
        const shell = document.createElement('span');
        const frame = document.createElement('span');
        const image = document.createElement('img');
        wrapper.contentEditable = 'false';
        shell.className = 'bc-inline-image-shell';
        shell.dataset['bcInlineFloat'] = 'true';
        shell.dataset['bcInlineImageLayout'] = 'wrap';
        shell.dataset['bcInlineImageWrapSide'] = 'auto';
        shell.dataset['bcInlineImageWrapX'] = '.1';
        shell.dataset['bcInlineImageWrapGap'] = '12';
        shell.dataset['bcInlineImageWidth'] = '180';
        shell.dataset['bcInlineImageHeight'] = '108';
        frame.className = 'bc-inline-image-frame';
        frame.appendChild(image);
        shell.appendChild(frame);
        wrapper.appendChild(shell);
        cElement.appendChild(wrapper);
        owner.appendChild(cElement);
        Object.defineProperty(owner, 'clientWidth', {
            configurable: true,
            value: 600,
        });

        const controller = new InlineFloatLayoutController(owner);
        controller.sync();

        expect(owner.hasAttribute('data-bc-inline-float-owner')).toBe(true);
        expect(shell.style.cssFloat).toBe('left');
        expect(shell.style.width).toBe('180px');
        expect(shell.style.height).toBe('108px');
        expect(shell.style.marginRight).toBe('12px');
        expect(shell.style.marginBottom).toBe('0px');
        expect(frame.style.left).toBe('0px');

        shell.remove();
        controller.sync();
        expect(owner.hasAttribute('data-bc-inline-float-owner')).toBe(false);

        controller.destroy();
    });

    it('uses the generic inline-object float contract', () => {
        const owner = document.createElement('div');
        const shell = document.createElement('span');
        const frame = document.createElement('span');
        shell.dataset['bcInlineFloat'] = 'true';
        shell.dataset['bcInlineFloatLayout'] = 'wrap';
        shell.dataset['bcInlineFloatSide'] = 'right';
        shell.dataset['bcInlineFloatX'] = '0';
        shell.dataset['bcInlineFloatGap'] = '10';
        shell.dataset['bcInlineFloatWidth'] = '160';
        shell.dataset['bcInlineFloatHeight'] = '80';
        frame.setAttribute('data-bc-inline-float-frame', '');
        shell.appendChild(frame);
        owner.appendChild(shell);
        Object.defineProperty(owner, 'clientWidth', {
            configurable: true,
            value: 500,
        });

        const controller = new InlineFloatLayoutController(owner);
        controller.sync();

        expect(owner.hasAttribute('data-bc-inline-float-owner')).toBe(true);
        expect(shell.style.cssFloat).toBe('left');
        expect(shell.style.marginRight).toBe('10px');
        expect(frame.style.width).toBe('160px');
        expect(frame.style.height).toBe('80px');
        controller.destroy();
    });

    it('can preview a shell without mutating persisted data attributes', () => {
        const shell = document.createElement('span');
        const frame = document.createElement('span');
        frame.className = 'bc-inline-image-frame';
        shell.appendChild(frame);
        shell.dataset['bcInlineImageWrapX'] = '.2';

        const geometry = applyInlineImageFloatLayout(shell, {
            containerWidth: 500,
            imageWidth: 160,
            imageHeight: 80,
            x: 1,
            side: 'left',
            gap: 10,
        });

        expect(geometry.resolvedTextSide).toBe('left');
        expect(shell.dataset['bcInlineImageWrapX']).toBe('.2');
        expect(shell.dataset['bcInlineImageResolvedTextSide']).toBe('left');
        expect(shell.style.cssFloat).toBe('right');
        expect(shell.style.marginLeft).toBe('10px');
        expect(frame.style.width).toBe('160px');
    });

    it('does not overwrite an active pointer preview during owner refresh', () => {
        const owner = document.createElement('div');
        const shell = document.createElement('span');
        const frame = document.createElement('span');
        frame.className = 'bc-inline-image-frame';
        shell.dataset['bcInlineFloat'] = 'true';
        shell.dataset['bcInlineImageLayout'] = 'wrap';
        shell.dataset['bcInlineImageWrapX'] = '.1';
        shell.dataset['bcInlineImageWidth'] = '120';
        shell.dataset['bcInlineImageHeight'] = '60';
        shell.setAttribute('data-bc-inline-float-preview', '');
        shell.style.width = '300px';
        frame.style.left = '180px';
        shell.appendChild(frame);
        owner.appendChild(shell);
        Object.defineProperty(owner, 'clientWidth', {
            configurable: true,
            value: 500,
        });

        const controller = new InlineFloatLayoutController(owner);
        controller.refresh();

        expect(shell.style.width).toBe('300px');
        expect(frame.style.left).toBe('180px');
        controller.destroy();
    });

    it('sizes edge-pinned left and right floats 1:1 with horizontal-only margin so bottom lines do not over-wrap', () => {
        const leftShell = document.createElement('span');
        const leftFrame = document.createElement('span');
        leftFrame.className = 'bc-inline-image-frame';
        leftShell.appendChild(leftFrame);

        applyInlineImageFloatLayout(leftShell, {
            containerWidth: 600,
            imageWidth: 92,
            imageHeight: 61,
            x: 0,
            side: 'right',
            gap: 12,
        });

        expect(leftShell.style.cssFloat).toBe('left');
        expect(leftShell.style.width).toBe('92px');
        expect(leftShell.style.height).toBe('61px');
        expect(leftShell.style.marginTop).toBe('0px');
        expect(leftShell.style.marginRight).toBe('12px');
        expect(leftShell.style.marginBottom).toBe('0px');
        expect(leftShell.style.marginLeft).toBe('0px');
        expect(leftFrame.style.left).toBe('0px');

        const rightShell = document.createElement('span');
        const rightFrame = document.createElement('span');
        rightFrame.className = 'bc-inline-image-frame';
        rightShell.appendChild(rightFrame);

        applyInlineImageFloatLayout(rightShell, {
            containerWidth: 600,
            imageWidth: 92,
            imageHeight: 61,
            x: 1,
            side: 'left',
            gap: 12,
        });

        expect(rightShell.style.cssFloat).toBe('right');
        expect(rightShell.style.width).toBe('92px');
        expect(rightShell.style.height).toBe('61px');
        expect(rightShell.style.marginTop).toBe('0px');
        expect(rightShell.style.marginRight).toBe('0px');
        expect(rightShell.style.marginBottom).toBe('0px');
        expect(rightShell.style.marginLeft).toBe('12px');
        expect(rightFrame.style.left).toBe('0px');
    });

    it('clamps oversized left floats to full outer width and right floats to hanging content width', () => {
        const owner = document.createElement('div');
        owner.style.cssText = 'width:400px;box-sizing:border-box;font-size:16px;padding-inline-start:32px;--bc-hanging-indent:2em';
        owner.setAttribute('data-bc-hanging-indent', '');
        document.body.appendChild(owner);

        const makeShell = (side: 'left' | 'right') => {
            const shell = document.createElement('span');
            const frame = document.createElement('span');
            frame.className = 'bc-inline-image-frame';
            shell.dataset['bcInlineFloat'] = 'true';
            shell.dataset['bcInlineImageLayout'] = 'wrap';
            shell.dataset['bcInlineImageWrapSide'] = side;
            shell.dataset['bcInlineImageWidth'] = '600';
            shell.dataset['bcInlineImageHeight'] = '300';
            shell.appendChild(frame);
            owner.appendChild(shell);
            return shell;
        };

        const leftShell = makeShell('right');
        const rightShell = makeShell('left');
        const controller = new InlineFloatLayoutController(owner);
        try {
            controller.sync();
            expect(leftShell.style.width).toBe('400px');
            expect(rightShell.style.width).toBe('368px');
        }
        finally {
            controller.destroy();
            owner.remove();
        }
    });
});
