import { TestBed } from '@angular/core/testing';
import * as Y from 'yjs';
import { AudioBlockComponent } from './audio.block';
import { AudioBlockSchema } from './index';

function mountAudioBlock(options: {
    url: string;
    name?: string;
    isPeerUploading?: boolean;
    isReadonly?: boolean;
}) {
    const snapshot = JSON.parse(JSON.stringify(AudioBlockSchema.createSnapshot({
        sourceType: options.isPeerUploading ? 'local' : 'link',
        url: options.url,
        name: options.name ?? 'demo.mp3',
    })));
    const ydoc = new Y.Doc();
    const yblock = new Y.Map<unknown>([
        ['props', new Y.Map(Object.entries(snapshot.props))],
        ['meta', new Y.Map()],
        ['children', new Y.Array()],
    ]);
    ydoc.getMap('blocks').set(snapshot.id, yblock);
    const doc = {
        isReadonly: options.isReadonly ?? false,
        injector: {
            get: () => ({
                isLocalObjectURL: (url: string) => options.isPeerUploading ? url === options.url : false,
                getFileByObjectURL: () => undefined,
                getFilePreviewURLByObjectURL: (url: string) => url,
            }),
        },
    };
    const fixture = TestBed.createComponent(AudioBlockComponent);
    fixture.componentRef.setInput('model', snapshot);
    fixture.componentRef.setInput('yBlock', yblock);
    fixture.componentRef.setInput('doc', doc);
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    return {
        fixture,
        destroy: () => {
            fixture.destroy();
            fixture.nativeElement.remove();
            ydoc.destroy();
        },
    };
}

describe('AudioBlockComponent selection interaction and selected styles', () => {
    beforeEach(async () => {
        await TestBed.configureTestingModule({ imports: [AudioBlockComponent] }).compileComponents();
    });

    it('declares a selectable frame in schema metadata', () => {
        expect(AudioBlockSchema.metadata.selectionInteraction).toEqual({ frame: 'selectable' });
    });

    it('exposes selectable frame semantics and selected styles across empty, peer-uploading, and loaded states', () => {
        document.documentElement.style.setProperty('--bc-select-background-color', 'rgba(24, 144, 255, 0.3)');
        document.documentElement.style.setProperty('--bc-active-color-light', '#1890ff');
        const cases = [
            { url: '', selector: '.upload-hint', isPeerUploading: false },
            { url: 'local://peer-audio', selector: '.peer-uploading', isPeerUploading: true },
            { url: 'https://example.invalid/clip.mp3', selector: '.audio-block__wrapper', isPeerUploading: false },
        ] as const;
        try {
            for (const item of cases) {
                const mounted = mountAudioBlock({
                    url: item.url,
                    isPeerUploading: item.isPeerUploading,
                });
                try {
                    const host = mounted.fixture.nativeElement as HTMLElement;
                    const frame = host.querySelector(item.selector) as HTMLElement | null;
                    expect(frame).not.toBeNull();
                    expect(frame!.hasAttribute('data-bc-selection-interaction-frame')).toBe(true);

                    host.classList.add('selected');
                    const style = getComputedStyle(frame!);
                    expect(style.backgroundColor).toBe('rgba(24, 144, 255, 0.3)');
                    expect(style.boxShadow).toContain('rgb(24, 144, 255)');
                }
                finally {
                    mounted.destroy();
                }
            }
        }
        finally {
            document.documentElement.style.removeProperty('--bc-select-background-color');
            document.documentElement.style.removeProperty('--bc-active-color-light');
        }
    });

    it('marks interactive audio player controls with data-bc-selection-interaction-ignore', () => {
        const mounted = mountAudioBlock({ url: 'https://example.invalid/clip.mp3' });
        try {
            const host = mounted.fixture.nativeElement as HTMLElement;
            const controls = [
                host.querySelector('.audio-player__button--primary'),
                host.querySelector('.audio-player__seek'),
                host.querySelector('.audio-player__button--volume'),
            ];
            for (const control of controls) {
                expect(control).not.toBeNull();
                expect(control!.hasAttribute('data-bc-selection-interaction-ignore')).toBe(true);
            }
        }
        finally {
            mounted.destroy();
        }
    });
});

describe('AudioBlockComponent local preview', () => {
    function createComponent(url: string) {
        const fileService = {
            isLocalObjectURL: vi.fn().mockName('isLocalObjectURL').mockImplementation((value: string) => value.startsWith('local://')),
            getFilePreviewURLByObjectURL: vi.fn().mockName('getFilePreviewURLByObjectURL').mockReturnValue('blob:https://editor.test/audio'),
        };
        const component = Object.create(AudioBlockComponent.prototype) as any;
        component._props = { url };
        component.doc = { injector: { get: () => fileService } };
        return { component: component as AudioBlockComponent, fileService };
    }

    it('resolves a browser-loadable URL for a local upload placeholder', () => {
        const { component, fileService } = createComponent('local://audio');

        expect((component as any).resourcePreviewUrl).toBe('blob:https://editor.test/audio');
        expect(fileService.getFilePreviewURLByObjectURL).toHaveBeenCalledTimes(1);
        expect(fileService.getFilePreviewURLByObjectURL).toHaveBeenCalledWith('local://audio');
    });

    it('keeps an uploaded URL unchanged', () => {
        const { component, fileService } = createComponent('https://cdn.test/audio.mp3');

        expect((component as any).resourcePreviewUrl).toBe('https://cdn.test/audio.mp3');
        expect(fileService.getFilePreviewURLByObjectURL).not.toHaveBeenCalled();
    });

    it('formats playback time without exposing invalid media values', () => {
        const { component } = createComponent('https://cdn.test/audio.mp3');

        expect((component as any).formatTime(0)).toBe('0:00');
        expect((component as any).formatTime(65.9)).toBe('1:05');
        expect((component as any).formatTime(Number.NaN)).toBe('0:00');
        expect((component as any).formatTime(-1)).toBe('0:00');
    });

    it('synchronizes the custom controls from the native audio engine', () => {
        const { component } = createComponent('https://cdn.test/audio.mp3');
        const audio = {
            duration: 12,
            currentTime: 3,
            paused: false,
            ended: false,
            muted: true,
        } as HTMLAudioElement;
        (component as any).audioElement = () => ({ nativeElement: audio });
        (component as any).syncAudioState();

        expect((component as any).duration).toBe(12);
        expect((component as any).currentTime).toBe(3);
        expect((component as any).isPlaying).toBe(true);
        expect((component as any).isMuted).toBe(true);
        expect((component as any).playbackPercent).toBe(25);
    });

    it('delegates play, pause, mute, and seek to the native audio engine', () => {
        const { component } = createComponent('https://cdn.test/audio.mp3');
        const audio = {
            duration: 12,
            currentTime: 0,
            paused: false,
            ended: false,
            muted: false,
            pause: vi.fn().mockName('pause'),
            play: vi.fn().mockName('play').mockResolvedValue(undefined),
        } as unknown as HTMLAudioElement;
        (component as any).audioElement = () => ({ nativeElement: audio });
        (component as any).togglePlay();
        expect(audio.pause).toHaveBeenCalled();
        (audio as any).paused = true;
        (component as any).togglePlay();
        expect(audio.play).toHaveBeenCalled();
        (component as any).toggleMuted();
        expect(audio.muted).toBe(true);
        (component as any).seekTo({ currentTarget: { valueAsNumber: 20 } } as unknown as Event);
        expect(audio.currentTime).toBe(12);
    });

    it('disables custom controls while uploading or after a media error', () => {
        const { component } = createComponent('local://audio');
        (component as any).uploadInProgress = true;
        (component as any).uploadProgress = 42;
        expect((component as any).isUploading).toBe(true);
        expect((component as any).playerDisabled).toBe(true);
        (component as any).uploadInProgress = false;
        (component as any).uploadProgress = 100;
        (component as any).onAudioError();
        expect((component as any).isUploading).toBe(false);
        expect((component as any).playerDisabled).toBe(true);
    });
});
