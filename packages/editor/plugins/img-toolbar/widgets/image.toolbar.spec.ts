import { ChangeDetectorRef, Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { CsTooltipDirective } from '@cses/ui/tooltip';
import { ImageToolbar } from './image.toolbar';
import { FloatingToolbarState } from '../../../components/floating-toolbar';

describe('ImageToolbar', () => {
    function makeBlock(mode: 'relative' | 'absolute', grouped = false, absoluteAllowed = true) {
        return {
            childrenLength: 0,
            props: {},
            doc: {
                placement: {
                    supportsObjectLayout: (_block: unknown, layout: string) => !grouped &&
                        (layout === 'inline' || layout === 'top-bottom' || absoluteAllowed),
                    getObjectLayout: () => mode === 'absolute' ? 'over' : 'top-bottom',
                    getState: () => ({
                        mode,
                        x: 0,
                        y: 0,
                        layer: 'over',
                    }),
                    canMoveForward: () => true,
                    canMoveBackward: () => false,
                    isInObjectGroup: () => grouped,
                },
            },
        } as any;
    }

    it('exposes stack availability only for absolute images', () => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck")
        };
        const injector = Injector.create({
            providers: [{ provide: ChangeDetectorRef, useValue: cdr }],
        });
        const toolbar = runInInjectionContext(injector, () => new ImageToolbar());

        toolbar.imgBlock = makeBlock('relative');
        expect(toolbar.isAbsolute).toBe(false);

        toolbar.imgBlock = makeBlock('absolute');
        expect(toolbar.isAbsolute).toBe(true);
        expect(toolbar.canMoveForward).toBe(true);
        expect(toolbar.canMoveBackward).toBe(false);
    });

    it('shows left and right wrap actions for both flow and absolute images', async () => {
        await TestBed.configureTestingModule({
            imports: [ImageToolbar],
        }).compileComponents();
        const fixture = TestBed.createComponent(ImageToolbar);

        fixture.componentRef.setInput('imgBlock', makeBlock('relative'));
        fixture.componentInstance.popup.toggle('layout');
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.bc_fuwenben-qianruzuo')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.bc_fuwenben-qianruyou')).not.toBeNull();

        fixture.componentRef.setInput('imgBlock', makeBlock('absolute'));
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.bc_fuwenben-qianruzuo')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.bc_fuwenben-qianruyou')).not.toBeNull();

        fixture.destroy();
        TestBed.resetTestingModule();
    });

    it('filters container layouts by placement capability and restores root options', async () => {
        await TestBed.configureTestingModule({ imports: [ImageToolbar] }).compileComponents();
        const fixture = TestBed.createComponent(ImageToolbar);
        const labels = () => Array.from(fixture.nativeElement.querySelectorAll('bc-float-toolbar-item[name="object-layout"]') as NodeListOf<HTMLElement>).map(item => item.closest('button')?.getAttribute('aria-label'));
        fixture.componentRef.setInput('imgBlock', makeBlock('relative', false, false));
        fixture.componentInstance.popup.toggle('layout');
        fixture.detectChanges();
        expect(labels()).toEqual(['嵌入型', '左环绕', '右环绕', '上下型']);
        fixture.componentRef.setInput('imgBlock', makeBlock('relative'));
        fixture.detectChanges();
        expect(labels()).toEqual(['嵌入型', '左环绕', '右环绕', '上下型', '衬于文字下方', '浮于文字上方']);
        fixture.destroy();
        TestBed.resetTestingModule();
    });

    it('renders the specified stack icons and disabled boundary', async () => {
        await TestBed.configureTestingModule({
            imports: [ImageToolbar],
        }).compileComponents();
        const fixture = TestBed.createComponent(ImageToolbar);
        fixture.componentInstance.imgBlock = makeBlock('absolute');
        fixture.componentInstance.extraItems = [{
                name: 'edit',
                icon: 'bc_bianji',
                label: '编辑图片',
            }];
        fixture.componentInstance.popup.toggle('layout');
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const forward = host.querySelector<HTMLElement>('bc-float-toolbar-item[name="move-forward"]');
        const backward = host.querySelector<HTMLElement>('bc-float-toolbar-item[name="move-backward"]');

        expect(forward?.querySelector('.bc_cengji-shangyi')).not.toBeNull();
        expect(backward?.querySelector('.bc_cengji-xiayi')).not.toBeNull();
        expect(forward?.classList.contains('disabled')).toBe(false);
        expect(backward?.classList.contains('disabled')).toBe(true);
        expect(host.querySelector('[title]')).toBeNull();

        const tooltipTitles = fixture.debugElement.query(By.css(".object-format"))
            .queryAll(By.directive(CsTooltipDirective))
            .map(debugElement => debugElement.injector.get(CsTooltipDirective).csTooltip());
        const railTitles = [
            '布局',
            '裁剪图片',
            '下载图片',
            '复制图片链接',
            '编辑图片',
        ];
        const expectedLabels = [
            ...railTitles,
            '嵌入型',
            '左环绕',
            '右环绕',
            '上下型',
            '衬于文字下方',
            '浮于文字上方',
            '上移一层',
            '下移一层',
        ];
        expect(tooltipTitles).toEqual(railTitles);
        expect(Array.from(host.querySelectorAll<HTMLElement>('.object-format button[aria-label]'))
            .map(element => element.getAttribute('aria-label')))
            .toEqual(expectedLabels);

        fixture.componentRef.setInput('imgBlock', makeBlock('absolute', true));
        fixture.detectChanges();
        expect(host.querySelector('bc-float-toolbar-item[name="move-forward"]')).toBeNull();
        expect(host.querySelector('bc-float-toolbar-item[name="move-backward"]')).toBeNull();
        expect(host.querySelector('bc-float-toolbar-item[name="object-layout"]')).toBeNull();

        fixture.destroy();
        TestBed.resetTestingModule();
    });

    it('offers captions only in flow, including after layout changes', async () => {
        await TestBed.configureTestingModule({ imports: [ImageToolbar] }).compileComponents();
        const fixture = TestBed.createComponent(ImageToolbar);
        const caption = () => fixture.nativeElement.querySelector('bc-float-toolbar-item[name="caption"]') as HTMLElement | null;

        fixture.componentRef.setInput('imgBlock', makeBlock('relative'));
        fixture.detectChanges();
        expect(caption()?.closest('button')?.getAttribute('aria-label')).toBe('添加图片标题');

        for (const grouped of [false, true]) {
            const block = makeBlock('absolute', grouped);
            block.childrenLength = 1;
            fixture.componentRef.setInput('imgBlock', block);
            fixture.detectChanges();
            expect(caption()).toBeNull();
            expect(block.childrenLength).toBe(1);
        }

        const flowBlock = makeBlock('relative');
        flowBlock.childrenLength = 1;
        fixture.componentRef.setInput('imgBlock', flowBlock);
        fixture.detectChanges();
        expect(caption()?.closest('button')?.getAttribute('aria-label')).toBe('取消图片标题');

        fixture.destroy();
        TestBed.resetTestingModule();
    });

    it('moves flow alignment into layout settings and removes it for floating and grouped images', async () => {
        await TestBed.configureTestingModule({ imports: [ImageToolbar] }).compileComponents();
        const fixture = TestBed.createComponent(ImageToolbar);
        fixture.componentRef.setInput('imgBlock', makeBlock('relative'));
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('[name="align"]')).toBeNull();
        host.querySelector<HTMLButtonElement>('[aria-label="布局"]')!.click();
        fixture.detectChanges();
        expect(host.querySelectorAll('[name="align"]').length).toBe(3);
        const emit = vi.spyOn(fixture.componentInstance.onItemClicked, 'emit').mockReturnValue(undefined);
        host.querySelector<HTMLButtonElement>('[aria-label="居中"]')!.click();
        expect(vi.mocked(emit).mock.lastCall![0]!.name).toBe('align');
        expect(vi.mocked(emit).mock.lastCall![0]!.value).toBe('center');
        fixture.componentRef.setInput('imgBlock', makeBlock('absolute'));
        fixture.detectChanges();
        expect(host.querySelector('[name="align"]')).toBeNull();
        fixture.componentRef.setInput('imgBlock', makeBlock('absolute', true));
        fixture.detectChanges();
        expect(host.querySelector('[aria-label="布局"]')).toBeNull();
        expect(host.querySelector('[name="align"]')).toBeNull();
    });

    it('reuses initial and live collapse state and preserves quick actions', async () => {
        await TestBed.configureTestingModule({ imports: [ImageToolbar] }).compileComponents();
        const fixture = TestBed.createComponent(ImageToolbar);
        const state = new FloatingToolbarState({ collapsed: true });
        fixture.componentRef.setInput('imgBlock', makeBlock('absolute'));
        fixture.componentRef.setInput('toolbarState', state);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('[data-bc-image-format-toolbar]')).toBeNull();
        state.setCollapsed(false);
        fixture.detectChanges();
        const emit = vi.spyOn(fixture.componentInstance.onItemClicked, 'emit').mockReturnValue(undefined);
        host.querySelector<HTMLButtonElement>('[aria-label="下载图片"]')!.click();
        expect(vi.mocked(emit).mock.lastCall![0]!.name).toBe('download');
        host.querySelector<HTMLButtonElement>('[aria-label="布局"]')!.click();
        fixture.detectChanges();
        expect(host.querySelector('.object-format__panel')).not.toBeNull();
        state.setCollapsed(true);
        fixture.detectChanges();
        state.setCollapsed(false);
        fixture.detectChanges();
        expect(host.querySelector('.object-format__panel')).toBeNull();
    });

    it('renders crop action with @cses/ui crop icon without sticky active highlight and respects cropAvailable / grouped state', async () => {
        await TestBed.configureTestingModule({ imports: [ImageToolbar] }).compileComponents();
        const fixture = TestBed.createComponent(ImageToolbar);
        const host = fixture.nativeElement as HTMLElement;

        const block = makeBlock('relative');
        block.props.src = 'https://example.com/pic.png';
        fixture.componentRef.setInput('imgBlock', block);
        fixture.detectChanges();
        const cropBtn = () => host.querySelector<HTMLButtonElement>('button[aria-label="裁剪图片"]');
        expect(cropBtn()).not.toBeNull();
        expect(cropBtn()!.querySelector('cs-icon')).not.toBeNull();
        expect(cropBtn()!.querySelector('.csicon-crop')).not.toBeNull();
        expect(cropBtn()!.classList.contains('active')).toBe(false);

        const emit = vi.spyOn(fixture.componentInstance.onItemClicked, 'emit').mockReturnValue(undefined);
        cropBtn()!.click();
        expect(vi.mocked(emit).mock.lastCall![0]!.name).toBe('crop');

        fixture.componentRef.setInput('cropAvailable', false);
        fixture.detectChanges();
        expect(cropBtn()!.disabled).toBe(true);
        fixture.componentRef.setInput('cropAvailable', true);

        const croppedBlock = makeBlock('relative');
        croppedBlock.props.src = 'https://example.com/pic.png';
        croppedBlock.props.crop = { t: 0.1, r: 0.1, b: 0.1, l: 0.1 };
        fixture.componentRef.setInput('imgBlock', croppedBlock);
        fixture.detectChanges();
        expect(cropBtn()!.classList.contains('active')).toBe(false);

        const grouped = makeBlock('absolute', true);
        grouped.props.src = 'https://example.com/pic.png';
        fixture.componentRef.setInput('imgBlock', grouped);
        fixture.detectChanges();
        expect(cropBtn()).toBeNull();

        fixture.destroy();
        TestBed.resetTestingModule();
    });

});
