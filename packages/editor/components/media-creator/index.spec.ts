import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DOC_FILE_SERVICE_TOKEN } from '../../framework';
import { MediaCreatorComponent, MediaCreatorResult } from './index';

describe('MediaCreatorComponent local files', () => {
    let fixture: ComponentFixture<MediaCreatorComponent>;
    let component: MediaCreatorComponent;
    let host: HTMLElement;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [MediaCreatorComponent],
            providers: [{ provide: DOC_FILE_SERVICE_TOKEN, useValue: {
                        isOverMaxSize: (size: number) => size > 60 * 1024 * 1024
                    } }]
        }).compileComponents();
        fixture = TestBed.createComponent(MediaCreatorComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('schema', { metadata: { label: '媒体' } });
        component.switchTab('local');
        fixture.detectChanges();
        host = fixture.nativeElement;
    });

    afterEach(() => TestBed.resetTestingModule());

    function drop(file?: File): void {
        const transfer = new DataTransfer();
        if (file)
            transfer.items.add(file);
        host.querySelector('.mc-upload-area')!.dispatchEvent(new DragEvent('drop', {
            bubbles: true, cancelable: true, dataTransfer: transfer
        }));
        fixture.detectChanges();
    }

    for (const [mediaType, name, mime] of [
        ['image', '图片.PNG', 'image/png'],
        ['image', '图片.JPG', 'image/jpeg'],
        ['image', '图片.webp', 'image/webp'],
        ['video', '视频.mp4', 'video/mp4'],
        ['video', '视频.mov', 'video/quicktime'],
        ['audio', '音频.mp3', 'audio/mpeg'],
        ['audio', '音频.m4a', 'audio/mp4']
    ] as const) {
        for (const type of ['', 'application/octet-stream']) {
            it(`accepts a dropped ${name} with ${type || 'empty MIME'} and submits its bytes`, async () => {
                fixture.componentRef.setInput('mediaType', mediaType);
                fixture.detectChanges();
                const file = new File(['media bytes'], name, { type, lastModified: 123 });
                drop(file);
                const selected = component.selectedFile!;
                expect(selected).not.toBeNull();
                expect(selected.type).toBe(mime);
                expect(selected.size).toBe(file.size);
                expect(selected.lastModified).toBe(123);
                expect(await selected.text()).toBe('media bytes');
                expect(host.querySelector('.mc-file-name')?.textContent).toContain(name);
                expect(host.querySelector<HTMLButtonElement>('.mc-btn--primary')!.disabled).toBe(false);
                let submitted: MediaCreatorResult | undefined;
                component.onSubmit.subscribe(result => submitted = result);
                host.querySelector('.mc-btn--primary')!.dispatchEvent(new MouseEvent('mousedown'));
                expect(submitted).toEqual({ type: 'local', file: selected });
            });
        }
    }

    it('preserves a file with a known MIME for both picker and drop', () => {
        fixture.componentRef.setInput('mediaType', 'image');
        fixture.detectChanges();
        const file = new File(['image'], 'photo.jpg', { type: 'image/jpeg' });
        const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
        const transfer = new DataTransfer();
        transfer.items.add(file);
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
        fixture.detectChanges();
        expect(component.selectedFile).toBe(file);
        expect(input.value).toBe('');
        component.clearFile();
        drop(file);
        expect(component.selectedFile).toBe(file);
        expect(component.isDisabled).toBe(false);
    });

    it('does not override a conflicting explicit MIME or accept an unknown extension', () => {
        fixture.componentRef.setInput('mediaType', 'image');
        fixture.detectChanges();
        for (const file of [new File(['x'], 'fake.png', { type: 'text/plain' }),
            new File(['x'], 'unknown.exe'), new File(['x'], 'audio.mp3'), new File(['x'], 'unknown.constructor')]) {
            drop(file);
            expect(component.selectedFile).toBeNull();
            expect(component.isDisabled).toBe(true);
            expect(host.querySelector('[role=alert]')?.textContent).toContain('不支持该文件类型');
        }
    });

    it('keeps the image, video and audio size limits for files without MIME', () => {
        for (const [mediaType, name, limit] of [
            ['image', 'large.png', 60], ['video', 'large.mp4', 100], ['audio', 'large.mp3', 50]
        ] as const) {
            fixture.componentRef.setInput('mediaType', mediaType);
            const file = new File(['x'], name);
            Object.defineProperty(file, 'size', { value: limit * 1024 * 1024 + 1 });
            drop(file);
            expect(component.selectedFile).toBeNull();
            expect(component.isDisabled).toBe(true);
            expect(host.querySelector('[role=alert]')?.textContent).toContain('文件过大');
        }
    });

    it('reads a File from transfer items when files is empty', () => {
        fixture.componentRef.setInput('mediaType', 'image');
        const file = new File(['image'], 'photo.png');
        component.onDrop({ preventDefault() { }, stopPropagation() { }, dataTransfer: {
                files: [], items: [{ kind: 'file', getAsFile: () => file }]
            } } as unknown as DragEvent);
        fixture.detectChanges();
        expect(component.selectedFile?.name).toBe('photo.png');
        expect(component.isDisabled).toBe(false);
    });

    it('shows feedback for an empty drop and clears it when switching tabs', () => {
        drop();
        expect(component.selectedFile).toBeNull();
        expect(component.isDisabled).toBe(true);
        expect(host.querySelector('[role=alert]')?.textContent).toContain('未读取到文件');
        component.switchTab('link');
        fixture.detectChanges();
        expect(host.querySelector('[role=alert]')).toBeNull();
    });
});
