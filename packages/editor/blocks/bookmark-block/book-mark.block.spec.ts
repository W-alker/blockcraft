import { TestBed } from '@angular/core/testing';
import * as Y from 'yjs';
import { BookMarkBlockComponent } from './book-mark.block';
import { BookmarkBlockSchema } from './index';

function mountBookmark(props: Partial<{
    url: string;
    title: string;
    description: string;
    icon: string;
    image: string;
}>) {
    const snapshot = JSON.parse(JSON.stringify(BookmarkBlockSchema.createSnapshot(props.url ?? 'https://angular.dev/')));
    Object.assign(snapshot.props, props);
    const ydoc = new Y.Doc();
    const yblock = new Y.Map<unknown>([
        ['props', new Y.Map(Object.entries(snapshot.props))],
        ['meta', new Y.Map()],
        ['children', new Y.Array()],
    ]);
    ydoc.getMap('blocks').set(snapshot.id, yblock);
    const doc = {
        isReadonly: false,
        injector: {
            get: () => ({
                query: () => Promise.resolve({}),
            }),
        },
        messageService: { error: vi.fn().mockName('error') },
    };
    const fixture = TestBed.createComponent(BookMarkBlockComponent);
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

describe('BookMarkBlockComponent icon and banner rendering', () => {
    beforeEach(async () => {
        await TestBed.configureTestingModule({ imports: [BookMarkBlockComponent] }).compileComponents();
    });

    it('renders img elements instead of nested object documents and falls back on load error', () => {
        const mounted = mountBookmark({
            url: 'https://angular.dev/',
            title: 'Home • Angular',
            description: 'The web development framework',
            icon: 'https://example.invalid/not-an-image',
            image: 'https://example.invalid/not-a-banner',
        });
        try {
            const host = mounted.fixture.nativeElement as HTMLElement;
            expect(host.querySelector('object')).toBeNull();

            const iconImg = host.querySelector('.bookmark-icon img') as HTMLImageElement | null;
            const bannerImg = host.querySelector('.bookmark-banner img') as HTMLImageElement | null;
            expect(iconImg).not.toBeNull();
            expect(bannerImg).not.toBeNull();
            expect(iconImg!.getAttribute('src')).toBe('https://example.invalid/not-an-image');
            expect(bannerImg!.getAttribute('src')).toBe('https://example.invalid/not-a-banner');

            iconImg!.dispatchEvent(new Event('error'));
            bannerImg!.dispatchEvent(new Event('error'));
            mounted.fixture.detectChanges();

            expect(host.querySelector('.bookmark-icon img')).toBeNull();
            expect(host.querySelector('.bookmark-icon i.bc_icon.bc_wangluo')).not.toBeNull();
            expect(host.querySelector('.bookmark-banner img')).toBeNull();
            expect(host.querySelector('.bookmark-banner svg')).not.toBeNull();
        }
        finally {
            mounted.destroy();
        }
    });

    it('retries rendering when icon or image URL changes after a failure or when setIconAndBanner is called', () => {
        const mounted = mountBookmark({
            url: 'https://angular.dev/',
            title: 'Home • Angular',
            icon: 'https://example.invalid/broken.ico',
            image: 'https://example.invalid/broken.webp',
        });
        try {
            const host = mounted.fixture.nativeElement as HTMLElement;
            host.querySelector('.bookmark-icon img')!.dispatchEvent(new Event('error'));
            host.querySelector('.bookmark-banner img')!.dispatchEvent(new Event('error'));
            mounted.fixture.detectChanges();
            expect(host.querySelector('.bookmark-icon i.bc_icon.bc_wangluo')).not.toBeNull();
            expect(host.querySelector('.bookmark-banner svg')).not.toBeNull();

            const component = mounted.fixture.componentInstance as any;
            component._props.icon = 'https://example.invalid/updated.png';
            component._props.image = 'https://example.invalid/updated.png';
            component.changeDetectorRef.markForCheck();
            mounted.fixture.detectChanges();

            expect(host.querySelector('.bookmark-icon img')?.getAttribute('src')).toBe('https://example.invalid/updated.png');
            expect(host.querySelector('.bookmark-banner img')?.getAttribute('src')).toBe('https://example.invalid/updated.png');

            host.querySelector('.bookmark-icon img')!.dispatchEvent(new Event('error'));
            mounted.fixture.detectChanges();
            expect(host.querySelector('.bookmark-icon img')).toBeNull();

            component.setIconAndBanner();
            mounted.fixture.detectChanges();
            expect(host.querySelector('.bookmark-icon img')?.getAttribute('src')).toBe('https://example.invalid/updated.png');
        }
        finally {
            mounted.destroy();
        }
    });

    it('renders fallback icon and placeholder immediately when icon and image are blank', () => {
        const mounted = mountBookmark({
            url: 'https://angular.dev/',
            title: 'Home • Angular',
            icon: '   ',
            image: '',
        });
        try {
            const host = mounted.fixture.nativeElement as HTMLElement;
            expect(host.querySelector('.bookmark-icon img')).toBeNull();
            expect(host.querySelector('.bookmark-icon i.bc_icon.bc_wangluo')).not.toBeNull();
            expect(host.querySelector('.bookmark-banner img')).toBeNull();
            expect(host.querySelector('.bookmark-banner svg')).not.toBeNull();
        }
        finally {
            mounted.destroy();
        }
    });

    it('declares selectable block frame regions while exempting the external bookmark link', () => {
        expect(BookmarkBlockSchema.metadata.selectionInteraction).toEqual({ frame: 'selectable' });
        const mounted = mountBookmark({
            url: 'https://example.com/bookmark-test',
            title: '网页卡片',
            description: '卡片描述',
        });
        try {
            const host = mounted.fixture.nativeElement as HTMLElement;
            const content = host.querySelector('.bookmark-content');
            const banner = host.querySelector('.bookmark-banner');
            const link = host.querySelector('a.bookmark-link');
            expect(content?.getAttribute('contenteditable')).toBe('false');
            expect(content?.hasAttribute('data-bc-selection-interaction-frame')).toBe(true);
            expect(banner?.getAttribute('contenteditable')).toBe('false');
            expect(banner?.hasAttribute('data-bc-selection-interaction-frame')).toBe(true);
            expect(link?.hasAttribute('data-bc-selection-interaction-ignore')).toBe(true);
        }
        finally {
            mounted.destroy();
        }
    });
});
