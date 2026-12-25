import type { Mock } from "vitest";
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import * as Y from 'yjs';
import { VideoBlockComponent } from './video.block';
import { VideoBlockSchema } from './index';
import { DocumentViewScaleManager } from '../../framework/doc/view/document-view-scale.manager';

function mountVideoBlock(options: {
    sourceType: 'link' | 'local' | 'embed';
    url: string;
    poster?: string;
    isReadonly?: boolean;
    isPeerUploading?: boolean;
    selectBlock?: Mock;
}) {
    const snapshot = JSON.parse(JSON.stringify(VideoBlockSchema.createSnapshot({
        sourceType: options.sourceType,
        url: options.url,
        poster: options.poster,
    })));
    const ydoc = new Y.Doc();
    const yblock = new Y.Map<unknown>([
        ['props', new Y.Map(Object.entries(snapshot.props))],
        ['meta', new Y.Map()],
        ['children', new Y.Array()],
    ]);
    ydoc.getMap('blocks').set(snapshot.id, yblock);
    const doc = {
        viewScale: new DocumentViewScaleManager(),
        isReadonly: options.isReadonly ?? false,
        selection: {
            selectBlock: options.selectBlock ?? vi.fn().mockName('selectBlock'),
        },
        injector: {
            get: () => ({
                isLocalObjectURL: (url: string) => options.isPeerUploading ? url === options.url : false,
                getFileByObjectURL: () => undefined,
                getFilePreviewURLByObjectURL: (url: string) => url,
            }),
        },
        objectSizing: {
            resolve: () => ({ width: 320, height: 180, ar: 16 / 9, source: 'ratio' }),
            widthChange$: new Subject(),
            rootContentWidth: 640,
        },
    };
    const fixture = TestBed.createComponent(VideoBlockComponent);
    fixture.componentRef.setInput('model', snapshot);
    fixture.componentRef.setInput('yBlock', yblock);
    fixture.componentRef.setInput('doc', doc);
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    return {
        fixture,
        doc,
        destroy: () => {
            fixture.destroy();
            fixture.nativeElement.remove();
            ydoc.destroy();
        },
    };
}

// 真实 Angular 模板和 DOM；文件服务为只读测试替身，不执行上传。
describe('VideoBlockComponent persisted poster rendering', () => {
    it('renders a saved poster after snapshot reload, and omits an empty poster attribute', async () => {
        await TestBed.configureTestingModule({ imports: [VideoBlockComponent] }).compileComponents();
        const poster = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
        for (const savedPoster of [poster, undefined]) {
            const mounted = mountVideoBlock({
                sourceType: 'local',
                url: 'https://example.invalid/clip.mp4',
                poster: savedPoster,
                isReadonly: true,
            });
            try {
                const video = mounted.fixture.nativeElement.querySelector('video') as HTMLVideoElement;
                expect(video).not.toBeNull();
                expect(video.getAttribute('poster')).toBe(savedPoster ?? null);
                expect(getComputedStyle(video).objectFit).toBe('contain');
                expect(video.getBoundingClientRect().width).toBe(320);
            }
            finally {
                mounted.destroy();
            }
        }
    });
});

describe('VideoBlockComponent click-to-focus selection interaction', () => {
    beforeEach(async () => {
        await TestBed.configureTestingModule({ imports: [VideoBlockComponent] }).compileComponents();
    });

    it('declares a selectable frame in schema metadata', () => {
        expect(VideoBlockSchema.metadata.selectionInteraction).toEqual({ frame: 'selectable' });
    });

    it('covers embed iframes with a selectable mask while editable and releases it when selected or readonly', () => {
        const mounted = mountVideoBlock({
            sourceType: 'embed',
            url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            isReadonly: false,
        });
        try {
            const host = mounted.fixture.nativeElement as HTMLElement;
            const mask = host.querySelector('.embed-container > .iframe-mask') as HTMLElement | null;
            expect(mask).not.toBeNull();
            expect(mask!.hasAttribute('data-bc-selection-interaction-frame')).toBe(true);
            expect(getComputedStyle(mask!).pointerEvents).toBe('auto');

            host.classList.add('selected');
            expect(getComputedStyle(mask!).pointerEvents).toBe('none');

            host.classList.remove('selected');
            expect(getComputedStyle(mask!).pointerEvents).toBe('auto');

            mounted.doc.isReadonly = true;
            mounted.fixture.componentInstance.applyReadonlyViewState();
            mounted.fixture.detectChanges();
            expect(host.querySelector('.embed-container > .iframe-mask')).toBeNull();
        }
        finally {
            mounted.destroy();
        }
    });

    it('selects direct video blocks on primary pointerdown without cancelling native video playback', () => {
        const selectBlock = vi.fn().mockName('selectBlock');
        const mounted = mountVideoBlock({
            sourceType: 'local',
            url: 'https://example.invalid/clip.mp4',
            isReadonly: false,
            selectBlock,
        });
        try {
            const video = mounted.fixture.nativeElement.querySelector('video') as HTMLVideoElement;
            expect(video).not.toBeNull();

            const primary = new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                isPrimary: true,
                button: 0,
            });
            video.dispatchEvent(primary);
            expect(primary.defaultPrevented).toBe(false);
            expect(selectBlock).toHaveBeenCalledTimes(1);
            expect(selectBlock).toHaveBeenCalledWith(mounted.fixture.componentInstance);

            selectBlock.mockClear();
            video.dispatchEvent(new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                isPrimary: true,
                button: 2,
            }));
            video.dispatchEvent(new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                isPrimary: false,
                button: 0,
            }));
            const cancelled = new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                isPrimary: true,
                button: 0,
            });
            cancelled.preventDefault();
            video.dispatchEvent(cancelled);
            expect(selectBlock).not.toHaveBeenCalled();

            mounted.doc.isReadonly = true;
            video.dispatchEvent(new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                isPrimary: true,
                button: 0,
            }));
            expect(selectBlock).not.toHaveBeenCalled();
        }
        finally {
            mounted.destroy();
        }
    });

    it('exposes selectable frame semantics on link-preview cards and peer-uploading placeholders while preserving anchor clicks', () => {
        const linkMounted = mountVideoBlock({
            sourceType: 'link',
            url: 'https://example.invalid/watch-page',
            isReadonly: false,
        });
        try {
            const card = linkMounted.fixture.nativeElement.querySelector('.video-link-preview') as HTMLElement | null;
            const link = linkMounted.fixture.nativeElement.querySelector('.video-link-preview a.link-url') as HTMLElement | null;
            const resizer = linkMounted.fixture.nativeElement.querySelector('shape-resizer') as HTMLElement | null;
            expect(card?.hasAttribute('data-bc-selection-interaction-frame')).toBe(true);
            expect(link?.hasAttribute('data-bc-selection-interaction-ignore')).toBe(true);
            expect(resizer?.hasAttribute('data-bc-flow-media-control')).toBe(true);
        }
        finally {
            linkMounted.destroy();
        }

        const peerMounted = mountVideoBlock({
            sourceType: 'local',
            url: 'local://peer-video',
            isReadonly: false,
            isPeerUploading: true,
        });
        try {
            const placeholder = peerMounted.fixture.nativeElement.querySelector('.peer-uploading') as HTMLElement | null;
            expect(placeholder?.hasAttribute('data-bc-selection-interaction-frame')).toBe(true);
        }
        finally {
            peerMounted.destroy();
        }
    });
});
