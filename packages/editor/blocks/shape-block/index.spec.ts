import { normalizeShapeSnapshotProps } from "./shape.types";
import { SHAPE_CATEGORIES, SHAPE_DEFINITIONS, SHAPE_KINDS, ShapeBlockComponent, ShapeBlockSchema, ShapeIconComponent, ShapeResizerComponent, ShapeTextBlockSchema, calculateShapeRotation, calculateShapeResize, createDefaultEditableShapeGeometry, normalizeCustomShapeGeometry, normalizeShapeRotation, normalizeShapeProps, rotateShapeVector, } from './index';
import { Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import * as Y from 'yjs';
import type { IBlockSnapshot } from '../../framework';

describe('Shape block domain', () => {

    it("stores rounded coordinates and drops invalid position values", () => {
        expect(normalizeShapeSnapshotProps({ position: "12.345 -0.001" } as any).position)
            .toBe("12.35 0");
        for (const position of [{ x: 12, y: 34 }, "12 invalid", "Infinity 0"]) {
            const props = normalizeShapeSnapshotProps({ position } as any);
            expect(Object.prototype.hasOwnProperty.call(props, "position")).toBe(false);
        }
    });
    it('estimates an unmounted flow block from its normalized model height', () => {
        const estimateHeight = ShapeBlockSchema.metadata.virtualization?.estimateHeight;

        expect(estimateHeight).toBeDefined();
        expect(estimateHeight!({
            props: {
                ...ShapeBlockSchema.createSnapshot().props,
                height: 420,
            },
        } as any)).toBe(420);
        expect(estimateHeight!({
            props: {
                ...ShapeBlockSchema.createSnapshot().props,
                height: -1,
            },
        } as any)).toBe(8);
    });

    it('renders a theme-colored SVG icon from the shape geometry path', async () => {
        await TestBed.configureTestingModule({
            imports: [ShapeIconComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ShapeIconComponent);
        const definition = SHAPE_DEFINITIONS[4];
        fixture.componentRef.setInput('path', definition.path);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const svg = host.querySelector('svg');
        const path = host.querySelector('path');
        expect(svg?.getAttribute('viewBox')).toBe('0 0 1000 1000');
        expect(svg?.getAttribute('aria-hidden')).toBe('true');
        expect(path?.getAttribute('d')).toBe(definition.path);
        expect(host.querySelector('.bc_icon')).toBeNull();

        fixture.destroy();
        TestBed.resetTestingModule();
    });

    it('renders one drag-rotation handle above the resize outline', async () => {
        await TestBed.configureTestingModule({
            imports: [ShapeResizerComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ShapeResizerComponent);
        fixture.componentInstance.target = document.createElement('div');
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.hasAttribute('data-bc-placement-pick-ignore')).toBe(true);
        expect(host.querySelectorAll('.shape-resizer__handle').length).toBe(8);
        expect(host.querySelector('.shape-resizer__rotation-stem')).not.toBeNull();
        expect(host
            .querySelector<HTMLButtonElement>('.shape-resizer__rotate')
            ?.getAttribute('aria-label')).toBe('旋转形状');

        fixture.componentRef.setInput('rotatable', false);
        fixture.detectChanges();
        expect(host.querySelectorAll('.shape-resizer__handle').length).toBe(8);
        expect(host.querySelector('.shape-resizer__rotate')).toBeNull();
        expect(host.querySelector('.shape-resizer__rotation-stem')).toBeNull();

        fixture.destroy();
        TestBed.resetTestingModule();
    });

    it('adds four invisible move edges only when border dragging is enabled', async () => {
        await TestBed.configureTestingModule({
            imports: [ShapeResizerComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ShapeResizerComponent);
        fixture.componentRef.setInput('target', document.createElement('div'));
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        // e57b2868 后四条边默认仅挂 select-handle（常规模式隐藏），开启 borderDraggable 后才切为 drag-handle。
        expect(host.querySelector('.shape-resizer__move-edge[data-bc-object-drag-handle]')).toBeNull();
        const selectEdges = Array.from(host.querySelectorAll<HTMLElement>('.shape-resizer__move-edge[data-bc-object-select-handle]'));
        expect(selectEdges.length).toBe(4);
        expect(selectEdges.every(edge => getComputedStyle(edge).display === 'none')).toBe(true);

        fixture.componentRef.setInput('borderDraggable', true);
        fixture.detectChanges();
        const edges = Array.from(host.querySelectorAll<HTMLElement>('.shape-resizer__move-edge[data-bc-object-drag-handle]'));
        expect(edges.map((edge) => edge.dataset['moveEdge'])).toEqual([
            'north',
            'east',
            'south',
            'west',
        ]);
        expect(edges.every((edge) => getComputedStyle(edge).pointerEvents === 'auto')).toBe(true);
        expect(host.querySelectorAll('.shape-resizer__handle').length).toBe(8);

        fixture.destroy();
        TestBed.resetTestingModule();
    });

    it('contains all chrome in its paint bounds while preserving the object frame and hit targets', async () => {
        await TestBed.configureTestingModule({ imports: [ShapeResizerComponent] }).compileComponents();
        const fixture = TestBed.createComponent(ShapeResizerComponent);
        const target = document.createElement('div');
        target.style.cssText = 'position:fixed;left:100px;top:100px;width:190px;height:120px';
        document.body.appendChild(target);
        const host = fixture.nativeElement as HTMLElement;
        target.appendChild(host);
        fixture.componentRef.setInput('target', target);
        fixture.componentRef.setInput('borderDraggable', true);
        fixture.detectChanges();
        host.style.display = 'block';
        try {
            for (const rotatable of [true, false, true]) {
                fixture.componentRef.setInput('rotatable', rotatable);
                fixture.detectChanges();
                const bounds = host.getBoundingClientRect();
                const object = target.getBoundingClientRect();
                expect(object.top - bounds.top).toBe(rotatable ? 48 : 12);
                const frame = (host.querySelector<HTMLElement>('.shape-resizer__frame') ?? host).getBoundingClientRect();
                expect([frame.left, frame.top, frame.width, frame.height]).toEqual([
                    object.left, object.top, object.width, object.height,
                ]);
                const controls = Array.from(host.querySelectorAll<HTMLElement>('button, .shape-resizer__rotation-stem, .shape-resizer__move-edge'));
                for (const control of controls) {
                    const rect = control.getBoundingClientRect();
                    expect(rect.left, control.className).toBeGreaterThanOrEqual(bounds.left);
                    expect(rect.top, control.className).toBeGreaterThanOrEqual(bounds.top);
                    expect(rect.right, control.className).toBeLessThanOrEqual(bounds.right);
                    expect(rect.bottom, control.className).toBeLessThanOrEqual(bounds.bottom);
                }
                for (const button of Array.from(host.querySelectorAll<HTMLButtonElement>('button'))) {
                    const rect = button.getBoundingClientRect();
                    expect(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)).toBe(button);
                }
                expect(document.elementFromPoint(object.x + object.width / 2, object.y + object.height / 2)).toBe(target);
                host.style.display = 'none';
                expect(host.getClientRects().length).toBe(0);
                expect(controls.every(control => control.getClientRects().length === 0)).toBe(true);
                host.style.display = 'block';
            }
        }
        finally {
            fixture.destroy();
            target.remove();
            TestBed.resetTestingModule();
        }
    });

    it('defines a categorized Word-like catalog with unique normalized shapes', () => {
        expect(SHAPE_DEFINITIONS.length).toBe(SHAPE_KINDS.length);
        expect(SHAPE_DEFINITIONS.length).toBeGreaterThan(90);
        expect(new Set(SHAPE_DEFINITIONS.map((item) => item.type)).size)
            .toBe(SHAPE_KINDS.length);
        expect(SHAPE_CATEGORIES.length).toBe(8);
        expect(SHAPE_CATEGORIES.every(category => category.definitions.length > 0)).toBe(true);
        expect(SHAPE_CATEGORIES.flatMap(category => category.definitions))
            .toEqual(SHAPE_DEFINITIONS);
        for (const definition of SHAPE_DEFINITIONS) {
            expect(definition.path.startsWith('M')).toBe(true);
            expect('icon' in definition).toBe(false);
            for (const inset of Object.values(definition.textInsets)) {
                expect(inset).toBeGreaterThanOrEqual(0);
                expect(inset).toBeLessThan(0.5);
            }
        }
        const lines = SHAPE_CATEGORIES.find(category => category.id === 'lines')!;
        expect(lines.definitions.length).toBeGreaterThanOrEqual(8);
        expect(lines.definitions.every(definition => definition.fillable === false && definition.supportsText === false)).toBe(true);
    });

    it('does not create text in line-like shapes on double click', () => {
        const event = {
            preventDefault: vi.fn().mockName("MouseEvent.preventDefault"),
            stopPropagation: vi.fn().mockName("MouseEvent.stopPropagation")
        };

        ShapeBlockComponent.prototype.onEditText.call({
            isReadonly: false,
            definition: SHAPE_DEFINITIONS.find(item => item.type === 'line'),
        } as unknown as ShapeBlockComponent, event as any);

        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(event.stopPropagation).not.toHaveBeenCalled();
    });

    it('creates an empty shape without an eager shape-text child', () => {
        const snapshot = ShapeBlockSchema.createSnapshot('right-arrow');

        expect(snapshot.flavour).toBe('shape');
        expect(snapshot.props.shape).toBe('right-arrow');
        expect(snapshot.props.width).toBe(180);
        expect(snapshot.props.height).toBe(100);
        expect(snapshot.props.rotation).toBe(0);
        expect(snapshot.children).toEqual([]);
    });

    it('creates one collaborative shape-text child for explicit content', () => {
        const snapshot = ShapeBlockSchema.createSnapshot('right-arrow', '下一步');

        expect(snapshot.children.length).toBe(1);
        const text = snapshot.children[0] as IBlockSnapshot;
        expect(text.flavour).toBe('shape-text');
        expect(text.children).toEqual([{ insert: '下一步' }]);
        expect(ShapeTextBlockSchema.metadata.plainTextOnly).not.toBe(true);
        expect(ShapeTextBlockSchema.metadata.pastePlainTextOnly).toBe(true);
    });

    it('keeps text formatting but rejects non-text embeds at creation time', () => {
        const richText = [
            { insert: '纯', attributes: { 'a:bold': true } },
            { insert: { mention: '成员' } },
            { insert: { break: '\n' } },
            { insert: '文本', attributes: { 'a:link': 'https://example.com' } },
        ];
        const snapshot = ShapeBlockSchema.createSnapshot('rectangle', richText);
        const directText = ShapeTextBlockSchema.createSnapshot(richText);

        const text = snapshot.children[0] as IBlockSnapshot;
        const expected = [
            { insert: '纯', attributes: { 'a:bold': true } },
            { insert: { break: '\n' } },
            { insert: '文本', attributes: { 'a:link': 'https://example.com' } },
        ];
        expect(text.children).toEqual(expected);
        expect(directText.children).toEqual(expected);
    });

    it('does not create shape-text for empty strings or empty deltas', () => {
        expect(ShapeBlockSchema.createSnapshot('rectangle', '').children).toEqual([]);
        expect(ShapeBlockSchema.createSnapshot('rectangle', []).children).toEqual([]);
        expect(ShapeBlockSchema.createSnapshot('rectangle', [{ insert: '' }]).children).toEqual([]);
    });

    it('creates and focuses shape-text only when an empty shape is edited', () => {
        const snapshot = { id: 'shape-text-1' };
        const chain = {
            insertSnapshots: vi.fn().mockName("DocChain.insertSnapshots"),
            selectOrSetCursorAtBlock: vi.fn().mockName("DocChain.selectOrSetCursorAtBlock"),
            run: vi.fn().mockName("DocChain.run")
        };
        chain.insertSnapshots.mockReturnValue(chain);
        chain.selectOrSetCursorAtBlock.mockReturnValue(chain);
        const createSnapshot = vi.fn().mockName('createSnapshot').mockReturnValue(snapshot);
        const event = {
            preventDefault: vi.fn().mockName("MouseEvent.preventDefault"),
            stopPropagation: vi.fn().mockName("MouseEvent.stopPropagation")
        };

        ShapeBlockComponent.prototype.onEditText.call({
            isReadonly: false,
            firstChildren: null,
            id: 'shape-1',
            doc: {
                schemas: { createSnapshot },
                chain: () => chain,
            },
        } as unknown as ShapeBlockComponent, event as any);

        expect(createSnapshot).toHaveBeenCalledTimes(1);

        expect(createSnapshot).toHaveBeenCalledWith('shape-text', []);
        expect(chain.insertSnapshots).toHaveBeenCalledTimes(1);
        expect(chain.insertSnapshots).toHaveBeenCalledWith('shape-1', 0, [
            snapshot,
        ]);
        expect(chain.selectOrSetCursorAtBlock).toHaveBeenCalledTimes(1);
        expect(chain.selectOrSetCursorAtBlock).toHaveBeenCalledWith('shape-text-1', true);
        expect(chain.run).toHaveBeenCalledTimes(1);
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    });

    it('focuses existing shape text without creating another child', () => {
        const setInlineRange = vi.fn().mockName('setInlineRange');
        const chain = vi.fn().mockName('chain');
        const event = {
            preventDefault: vi.fn().mockName("MouseEvent.preventDefault"),
            stopPropagation: vi.fn().mockName("MouseEvent.stopPropagation")
        };

        ShapeBlockComponent.prototype.onEditText.call({
            isReadonly: false,
            firstChildren: {
                flavour: 'shape-text',
                textContent: () => '已有文字',
                setInlineRange,
            },
            doc: { chain },
        } as unknown as ShapeBlockComponent, event as any);

        expect(setInlineRange).toHaveBeenCalledTimes(1);

        expect(setInlineRange).toHaveBeenCalledWith(4);
        expect(chain).not.toHaveBeenCalled();
    });

    it('preserves native word selection when double-clicking existing shape text', () => {
        const text = document.createElement('div');
        text.className = 'shape-text-block';
        const span = document.createElement('span');
        text.appendChild(span);
        const event = new MouseEvent('dblclick', { cancelable: true });
        Object.defineProperty(event, 'target', { value: span });
        const setInlineRange = vi.fn().mockName('setInlineRange');
        ShapeBlockComponent.prototype.onEditText.call({
            isReadonly: false,
            firstChildren: { setInlineRange },
        } as unknown as ShapeBlockComponent, event as any);
        expect(setInlineRange).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
    });

    it('normalizes malformed external props without mutating the input', () => {
        const input: any = {
            shapeType: 'unknown',
            width: -20,
            height: Number.NaN,
            rotation: -450,
            fillColor: 'url(javascript:bad)',
            fillOpacity: 2,
            strokeWidth: -4,
            shapeTextAlign: 'justify',
            verticalAlign: 'baseline',
        };
        const normalized = normalizeShapeProps(input);

        expect(normalized.shapeType).toBe('rectangle');
        expect(normalized.width).toBe(8);
        expect(normalized.height).toBe(100);
        expect(normalized.rotation).toBe(270);
        expect(normalized.fillColor).toBe('#93C5FD');
        expect(normalized.fillOpacity).toBe(1);
        // Legacy flat style fields are deliberately ignored by the unified format.
        expect(normalized.strokeWidth).toBe(1);
        expect(normalized.shapeTextAlign).toBe('center');
        expect(normalized.verticalAlign).toBe('middle');
        expect(input.width).toBe(-20);
    });

    it('normalizes shape rotation without losing finite decimal precision', () => {
        expect(normalizeShapeRotation(360)).toBe(0);
        expect(normalizeShapeRotation(-15)).toBe(345);
        expect(normalizeShapeRotation(721.25)).toBe(1.25);
        expect(normalizeShapeRotation(Number.POSITIVE_INFINITY)).toBe(0);
        expect(normalizeShapeRotation('bad')).toBe(0);
    });

    it('calculates free rotation and Shift snapping across the angle seam', () => {
        expect(calculateShapeRotation(350, 0, 20)).toBe(10);
        expect(calculateShapeRotation(7, 0, 5, true)).toBe(15);
        expect(calculateShapeRotation(358, 179, -179)).toBe(0);
    });

    it('rotates screen and local resize vectors around the shape center', () => {
        const pageVector = rotateShapeVector({ x: 40, y: 0 }, 90);
        const localVector = rotateShapeVector({ x: 0, y: 40 }, -90);

        expect(pageVector.x).toBeCloseTo(0, 8);
        expect(pageVector.y).toBeCloseTo(40, 8);
        expect(localVector.x).toBeCloseTo(40, 8);
        expect(localVector.y).toBeCloseTo(0, 8);
    });

    it('keeps the opposite edge fixed for north-west resizing', () => {
        const result = calculateShapeResize('north-west', { width: 180, height: 100, offsetX: 0, offsetY: 0 }, 30, 20);

        expect(result).toEqual({
            width: 150,
            height: 80,
            offsetX: 30,
            offsetY: 20,
        });
    });

    it('clamps size and container width for every resize path', () => {
        expect(calculateShapeResize('west', { width: 60, height: 40, offsetX: 0, offsetY: 0 }, 100, 0)).toEqual({
            width: 48,
            height: 40,
            offsetX: 12,
            offsetY: 0,
        });
        expect(calculateShapeResize('east', { width: 180, height: 100, offsetX: 0, offsetY: 0 }, 200, 0, 240).width).toBe(240);
        expect(calculateShapeResize('north', { width: 180, height: 40, offsetX: 0, offsetY: 0 }, 0, 100).height).toBe(32);
        expect(calculateShapeResize('west', { width: 60, height: 40, offsetX: 0, offsetY: 0 }, 100, 0, 0).width).toBe(48);
    });

    it('restores the exact inline size when resizing is cancelled', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '180px';
        target.style.height = '100px';
        target.style.transform = 'translate(2px, 3px)';
        target.style.fontSize = '48px';
        target.setAttribute('data-bc-scale-font-on-corner', '');
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            width: 180,
            height: 100,
        } as DOMRect);
        resizer.target = target;

        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 8,
            clientX: 100,
            clientY: 100,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        const started: string[] = [];
        const ended = vi.fn().mockName('resizeEnd');
        resizer.resizeStart.subscribe(handle => started.push(handle));
        resizer.resizeEnd.subscribe(ended);
        resizer.onPointerDown(down, 'west');
        expect(started).toEqual(['west']);

        target.style.width = '48px';
        target.style.height = '32px';
        target.style.transform = 'translate(132px, 68px)';
        target.style.fontSize = '12px';
        (resizer as any)._onPointerCancel(new PointerEvent('pointercancel', {
            pointerId: 8,
        }));

        expect(target.style.width).toBe('180px');
        expect(target.style.height).toBe('100px');
        expect(target.style.transform).toBe('translate(2px, 3px)');
        expect(target.style.fontSize).toBe('48px');
        expect(ended).toHaveBeenCalledTimes(1);
        resizer.ngOnDestroy();
        expect(ended).toHaveBeenCalledTimes(1);
    });

    it('previews scalable content font size with a corner resize', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '320px';
        target.style.height = '96px';
        target.style.fontSize = '48px';
        target.setAttribute('data-bc-scale-font-on-corner', '');
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 320,
            height: 96,
        } as DOMRect);
        resizer.target = target;

        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 18,
            clientX: 320,
            clientY: 96,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onPointerDown(down, 'south-east');
        (resizer as any)._onPointerUp(new PointerEvent('pointerup', {
            pointerId: 18,
            clientX: 480,
            clientY: 144,
        }));

        expect(target.style.width).toBe('480px');
        expect(target.style.height).toBe('144px');
        expect(target.style.fontSize).toBe('72px');
    });

    it('commits the pointerup coordinates even before the preview frame runs', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            width: 180,
            height: 100,
        } as DOMRect);
        resizer.target = target;

        const commits: any[] = [];
        resizer.resizeCommit.subscribe((event) => commits.push(event));
        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 7,
            clientX: 100,
            clientY: 100,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onPointerDown(down, 'south-east');

        const up = new PointerEvent('pointerup', {
            pointerId: 7,
            clientX: 140,
            clientY: 130,
        });
        (resizer as any)._onPointerUp(up);

        expect(commits).toEqual([
            {
                width: 220,
                height: 130,
                offsetX: 0,
                offsetY: 0,
                handle: 'south-east',
            },
        ]);
        expect(target.style.width).toBe('220px');
        expect(target.style.height).toBe('130px');
        expect(target.style.transform).toBe('');
    });

    it('normalises resize pointer deltas through the measured container scale', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '180px';
        target.style.height = '100px';
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 360,
            height: 200,
        } as DOMRect);
        const container = document.createElement('div');
        Object.defineProperty(container, 'clientWidth', { value: 500 });
        vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 1000,
            height: 1200,
        } as DOMRect);
        resizer.target = target;
        resizer.maxWidthContainer = container;

        const commits: any[] = [];
        resizer.resizeCommit.subscribe((event) => commits.push(event));
        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 27,
            clientX: 100,
            clientY: 100,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onPointerDown(down, 'south-east');
        (resizer as any)._onPointerUp(new PointerEvent('pointerup', {
            pointerId: 27,
            clientX: 180,
            clientY: 160,
        }));

        expect(commits).toEqual([{
                width: 220,
                height: 130,
                offsetX: 0,
                offsetY: 0,
                handle: 'south-east',
            }]);
    });

    it('caps a resize with the resolver-provided limit, not the host container', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '180px';
        target.style.height = '100px';
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 360,
            height: 200,
        } as DOMRect);
        // The container only supplies the visual-scale reference; the width cap
        // comes from the resolver evaluated at gesture start.
        const container = document.createElement('div');
        Object.defineProperty(container, 'clientWidth', { value: 500 });
        vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 1000,
            height: 1200,
        } as DOMRect);
        resizer.target = target;
        resizer.maxWidthContainer = container;
        resizer.maxWidthResolver = () => 700;

        const commits: any[] = [];
        resizer.resizeCommit.subscribe((event) => commits.push(event));
        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 31,
            clientX: 100,
            clientY: 100,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onPointerDown(down, 'south-east');
        (resizer as any)._onPointerUp(new PointerEvent('pointerup', {
            pointerId: 31,
            clientX: 3000,
            clientY: 100,
        }));

        expect(commits.length).toBe(1);
        expect(commits[0].width).toBe(700);
    });

    it('leaves the resize uncapped when the resolver reports no limit', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '180px';
        target.style.height = '100px';
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 360,
            height: 200,
        } as DOMRect);
        const container = document.createElement('div');
        Object.defineProperty(container, 'clientWidth', { value: 500 });
        vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 1000,
            height: 1200,
        } as DOMRect);
        resizer.target = target;
        resizer.maxWidthContainer = container;
        // 浮动对象：resolver 显式返回 null，宽度完全归用户。
        resizer.maxWidthResolver = () => null;

        const commits: any[] = [];
        resizer.resizeCommit.subscribe((event) => commits.push(event));
        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 33,
            clientX: 100,
            clientY: 100,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onPointerDown(down, 'south-east');
        (resizer as any)._onPointerUp(new PointerEvent('pointerup', {
            pointerId: 33,
            clientX: 3000,
            clientY: 100,
        }));

        expect(commits.length).toBe(1);
        // 180 + (3000 - 100) / 2x visual scale = 1630 — far beyond both widths.
        expect(commits[0].width).toBe(1630);
    });

    it('falls back to the container width when no plane resolver is bound', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '180px';
        target.style.height = '100px';
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 360,
            height: 200,
        } as DOMRect);
        const container = document.createElement('div');
        Object.defineProperty(container, 'clientWidth', { value: 500 });
        vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 1000,
            height: 1200,
        } as DOMRect);
        resizer.target = target;
        resizer.maxWidthContainer = container;

        const commits: any[] = [];
        resizer.resizeCommit.subscribe((event) => commits.push(event));
        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 32,
            clientX: 100,
            clientY: 100,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onPointerDown(down, 'south-east');
        (resizer as any)._onPointerUp(new PointerEvent('pointerup', {
            pointerId: 32,
            clientX: 3000,
            clientY: 100,
        }));

        expect(commits.length).toBe(1);
        expect(commits[0].width).toBe(500);
    });

    it('marks the object host and sizing surface for the shared width contract', async () => {
        await TestBed.configureTestingModule({
            imports: [ShapeBlockComponent],
        }).compileComponents();

        const snapshot = ShapeBlockSchema.createSnapshot();
        snapshot.props.width = 500;
        snapshot.props.height = 80;
        const yDoc = new Y.Doc();
        const yBlock = new Y.Map<unknown>();
        yDoc.getMap('blocks').set(snapshot.id, yBlock);
        const yProps = new Y.Map<unknown>();
        for (const [key, value] of Object.entries(snapshot.props)) {
            yProps.set(key, value);
        }
        yBlock.set('props', yProps);
        yBlock.set('meta', new Y.Map<unknown>());
        yBlock.set('children', new Y.Array<string>());
        const doc = {
            isReadonly: false,
            config: { embeds: [] },
            schemas: { get: () => ShapeBlockSchema },
            placement: {
                allowsGapCursor: () => false,
                isInAbsoluteLayout: () => true,
                isInObjectGroup: () => false,
                registerBlockView: () => null,
                getState: () => ({ mode: 'absolute', x: -40, y: 0, layer: 'over' }),
            },
            readonlyManager: {
                isReadonly: () => false,
                resolve: () => ({ readonly: false, source: null }),
            },
        } as unknown as BlockCraft.Doc;

        const fixture = TestBed.createComponent(ShapeBlockComponent);
        fixture.componentRef.setInput('model', snapshot);
        fixture.componentRef.setInput('yBlock', yBlock);
        fixture.componentRef.setInput('doc', doc);
        document.body.appendChild(fixture.nativeElement);

        try {
            fixture.detectChanges();
            const host = fixture.nativeElement as HTMLElement;

            // 宽度契约的两个标记：宿主由 BaseBlockComponent 按 Schema 能力打，
            // 表面由块模板打；base.scss 按它们实施「流内收敛、浮动不限宽」。
            expect(host.getAttribute('data-bc-object')).toBe('');
            expect(host.getAttribute('data-bc-placement')).toBe('absolute');
            expect(host.querySelector<HTMLElement>('.shape-block__shell')!
                .hasAttribute('data-bc-object-surface')).toBe(true);
            // 浮动状态下拉伸不设上限。
            expect(fixture.componentInstance.objectMaxWidthResolver()).toBeNull();

            const edgeControls = host.querySelector<HTMLElement>('bc-object-edge-controls')!;
            expect(edgeControls.querySelectorAll('[data-bc-object-entry-edge]').length).toBe(4);
            expect(edgeControls.getAttribute('data-bc-print-exclude')).toBe('true');
            host.classList.add('selected');
            expect(getComputedStyle(edgeControls).display).toBe('none');
            host.classList.remove('selected');

            // Absolute drag capture retargets native dblclick to the outer host.
            // Both that target and ordinary shell bubbling must enter editing once.
            const editText = vi.spyOn(fixture.componentInstance, 'onEditText').mockReturnValue(undefined);
            edgeControls.querySelector('button')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            expect(editText).not.toHaveBeenCalled();
            const hostDoubleClick = new MouseEvent('dblclick', { bubbles: true });
            host.dispatchEvent(hostDoubleClick);
            expect(editText).toHaveBeenCalledTimes(1);
            expect(editText).toHaveBeenCalledWith(hostDoubleClick);
            editText.mockClear();
            const shellDoubleClick = new MouseEvent('dblclick', { bubbles: true });
            host.querySelector('.shape-block__shell')!.dispatchEvent(shellDoubleClick);
            expect(editText).toHaveBeenCalledTimes(1);
            expect(editText).toHaveBeenCalledWith(shellDoubleClick);
        }
        finally {
            fixture.nativeElement.remove();
            fixture.destroy();
            TestBed.resetTestingModule();
        }
    });

    it('commits the final drag rotation once and restores preview ownership', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '100px';
        target.style.height = '100px';
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 100,
            height: 100,
        } as DOMRect);
        resizer.target = target;

        const commits: any[] = [];
        resizer.rotateCommit.subscribe((event) => commits.push(event));
        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 9,
            clientX: 50,
            clientY: 0,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onRotatePointerDown(down);
        (resizer as any)._onPointerUp(new PointerEvent('pointerup', {
            pointerId: 9,
            clientX: 100,
            clientY: 50,
        }));

        expect(commits).toEqual([{ rotation: 90 }]);
        expect(target.style.transform).toBe('');
    });

    it('uses the rotated local axis for resize pointer movement', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '180px';
        target.style.height = '100px';
        target.style.transform = 'rotate(90deg)';
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 100,
            height: 180,
        } as DOMRect);
        resizer.target = target;
        resizer.rotation = 90;

        const commits: any[] = [];
        resizer.resizeCommit.subscribe((event) => commits.push(event));
        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 10,
            clientX: 100,
            clientY: 100,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onPointerDown(down, 'east');
        (resizer as any)._onPointerUp(new PointerEvent('pointerup', {
            pointerId: 10,
            clientX: 100,
            clientY: 140,
        }));

        expect(commits.length).toBe(1);
        expect(commits[0].width).toBeCloseTo(220, 8);
        expect(commits[0].height).toBeCloseTo(100, 8);
        expect(commits[0].offsetX).toBeCloseTo(0, 8);
        expect(commits[0].offsetY).toBeCloseTo(0, 8);
        expect(target.style.transform).toBe('rotate(90deg)');
    });

    it('keeps flow-layout previews on the same layout anchor', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '180px';
        target.style.height = '100px';
        target.style.transform = 'rotate(20deg)';
        target.setAttribute('data-bc-resize-preview-anchor', 'layout');
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 204,
            height: 156,
        } as DOMRect);
        resizer.target = target;
        resizer.rotation = 20;

        const commits: any[] = [];
        resizer.resizeCommit.subscribe((event) => commits.push(event));
        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 19,
            clientX: 0,
            clientY: 0,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onPointerDown(down, 'west');
        (resizer as any)._onPointerUp(new PointerEvent('pointerup', {
            pointerId: 19,
            clientX: 20,
            clientY: 0,
        }));

        expect(commits.length).toBe(1);
        expect(commits[0].offsetX).toBe(0);
        expect(commits[0].offsetY).toBe(0);
        expect(target.style.transform).toBe('rotate(20deg)');
    });

    it('cancels drag rotation on Escape without emitting a commit', () => {
        const zone = {
            runOutsideAngular: (fn: () => void) => fn(),
            run: (fn: () => void) => fn(),
        } as any;
        const resizer = runInInjectionContext(Injector.create({ providers: [] }), () => new ShapeResizerComponent());
        const target = document.createElement('div');
        target.style.width = '100px';
        target.style.height = '100px';
        target.style.transform = 'rotate(30deg)';
        vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 100,
            height: 100,
        } as DOMRect);
        resizer.target = target;
        resizer.rotation = 30;

        const emit = vi.spyOn(resizer.rotateCommit, 'emit').mockReturnValue(undefined);
        const handle = document.createElement('button');
        vi.spyOn(handle, 'setPointerCapture').mockReturnValue(undefined);
        const down = new PointerEvent('pointerdown', {
            button: 0,
            pointerId: 11,
            clientX: 50,
            clientY: 0,
        });
        Object.defineProperty(down, 'currentTarget', { value: handle });
        resizer.onRotatePointerDown(down);
        target.style.transform = 'rotate(75deg)';
        (resizer as any)._onKeyDown(new KeyboardEvent('keydown', {
            key: 'Escape',
        }));

        expect(emit).not.toHaveBeenCalled();
        expect(target.style.transform).toBe('rotate(30deg)');
    });

    it('keeps committed DOM size while persisting shape props', () => {
        const shell = document.createElement('div');
        shell.style.width = '48px';
        shell.style.height = '32px';
        shell.style.transform = 'translate(132px, 0px)';
        const updateObjectGeometry = vi.fn().mockName('updateObjectGeometry');
        const context = {
            isReadonly: false,
            shapeProps: {},
            shapeFormat: { lockAspectRatio: false },
            doc: { placement: { updateObjectGeometry } },
            id: 'shape-1',
            _shapeShell: () => ({ nativeElement: shell }),
        } as unknown as ShapeBlockComponent;

        ShapeBlockComponent.prototype.onResizeCommit.call(context, {
            width: 48,
            height: 32,
            offsetX: 132,
            offsetY: 0,
            handle: 'west',
        });

        expect(updateObjectGeometry).toHaveBeenCalledTimes(1);

        expect(updateObjectGeometry).toHaveBeenCalledWith(context, {
            width: 48,
            height: 32,
        });
        expect(shell.style.width).toBe('48px');
        expect(shell.style.height).toBe('32px');
        expect(shell.style.transform).toBe('');
    });

    it('preserves absolute opposite-edge compensation on west resize', () => {
        const shell = document.createElement('div');
        shell.style.width = '120px';
        shell.style.height = '80px';
        const updateObjectGeometry = vi.fn().mockName('updateObjectGeometry');
        const context = {
            isReadonly: false,
            shapeProps: {},
            shapeFormat: { lockAspectRatio: false },
            doc: {
                placement: {
                    getState: () => ({
                        mode: 'absolute',
                        x: 10,
                        y: 20,
                        layer: 'over',
                    }),
                    updateObjectGeometry,
                },
            },
            id: 'shape-1',
            _shapeShell: () => ({ nativeElement: shell }),
        } as unknown as ShapeBlockComponent;

        ShapeBlockComponent.prototype.onResizeCommit.call(context, {
            width: 120,
            height: 80,
            offsetX: 20,
            offsetY: 5,
            handle: 'west',
        });

        expect(updateObjectGeometry).toHaveBeenCalledTimes(1);

        expect(updateObjectGeometry).toHaveBeenCalledWith(context, {
            width: 120,
            height: 80,
            position: "30 25",
        });
    });

    it('persists a rotation commit through shape props', () => {
        const shell = document.createElement('div');
        const updateObjectGeometry = vi.fn().mockName('updateObjectGeometry');
        const context = {
            isReadonly: false,
            doc: { placement: { updateObjectGeometry } },
            _shapeShell: () => ({ nativeElement: shell }),
        } as unknown as ShapeBlockComponent;

        ShapeBlockComponent.prototype.onRotateCommit.call(context, {
            rotation: 37.5,
        });

        expect(updateObjectGeometry).toHaveBeenCalledTimes(1);

        expect(updateObjectGeometry).toHaveBeenCalledWith(context, { rotation: 37.5 });
        expect(shell.style.transform).toBe('rotate(37.5deg)');
    });

    it('persists one validated custom-geometry value per handle gesture', () => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const updateObjectGeometry = vi.fn().mockName('updateObjectGeometry');
        const context = {
            isReadonly: false,
            isEditingPoints: true,
            doc: { placement: { updateObjectGeometry } },
            _shapeGeometry: () => ({ nativeElement: svg }),
        } as unknown as ShapeBlockComponent;
        Object.defineProperty(context, 'props', { value: { shape: 'rectangle' } });
        Object.defineProperty(context, 'shapeProps', { get: () => normalizeShapeProps(context.props) });
        const geometry = createDefaultEditableShapeGeometry('curved-connector')!;

        ShapeBlockComponent.prototype.onGeometryCommit.call(context, geometry);

        const patch = vi.mocked(updateObjectGeometry).mock.lastCall![1];
        expect(updateObjectGeometry).toHaveBeenCalledTimes(1);
        expect(typeof patch.customGeometry).toBe('string');
        expect(normalizeCustomShapeGeometry(patch.customGeometry)).toEqual(geometry);
        expect(svg.getAttribute('viewBox')).toBe('0 0 1000 1000');
    });

    it('persists catalogue adjustments once per yellow-handle gesture', () => {
        const updateObjectGeometry = vi.fn().mockName('updateObjectGeometry');
        const context = {
            isReadonly: false,
            doc: { placement: { updateObjectGeometry } },
        } as unknown as ShapeBlockComponent;

        ShapeBlockComponent.prototype.onAdjustmentsCommit.call(context, {
            headLength: 420,
            shaftThickness: 360,
        });

        expect(updateObjectGeometry).toHaveBeenCalledTimes(1);

        expect(updateObjectGeometry).toHaveBeenCalledWith(context, {
            adjustments: { headLength: 420, shaftThickness: 360 },
        });
    });
});
