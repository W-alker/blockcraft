import { Injectable, InjectionToken, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BLOCK_CREATOR_SERVICE_TOKEN, DOC_ADAPTER_SERVICE_TOKEN, DOC_FILE_SERVICE_TOKEN, DOC_LINK_PREVIEWER_SERVICE_TOKEN, DOC_MESSAGE_SERVICE_TOKEN, DOC_WEATHER_SERVICE_TOKEN, } from './host-service-tokens';
import { BLOCK_EXPANSION_HOST } from '../doc/view/block-expansion-host';
import { provideBlockCraft, provideBlockCraftProviders } from './provide-blockcraft';

@Injectable()
class MockFileService {
}

describe('provideBlockCraft / provideBlockCraftProviders', () => {
    it('registers host tokens via provideBlockCraft() in pure zoneless environment', () => {
        const customToken = new InjectionToken<string>('custom');
        const mockMsg = { success: () => { } } as any;
        const mockCreator = { create: () => { } } as any;
        const mockAdapter = { convert: () => { } } as any;
        const mockLink = { preview: () => { } } as any;
        const mockWeather = { get: () => { } } as any;
        const mockExpansion = { createController: () => ({}) } as any;

        TestBed.configureTestingModule({
            providers: [
                provideZonelessChangeDetection(),
                provideBlockCraft({
                    fileService: MockFileService as any,
                    messageService: { useValue: mockMsg },
                    blockCreator: { useFactory: () => mockCreator },
                    adapterService: { useValue: mockAdapter },
                    linkPreviewer: { useValue: mockLink },
                    weatherService: { useValue: mockWeather },
                    expansionHost: { useValue: mockExpansion },
                    providers: [{ provide: customToken, useValue: 'ok' }],
                }),
            ],
        });

        expect(TestBed.inject(DOC_FILE_SERVICE_TOKEN)).toBeInstanceOf(MockFileService);
        expect(TestBed.inject(DOC_MESSAGE_SERVICE_TOKEN)).toBe(mockMsg);
        expect(TestBed.inject(BLOCK_CREATOR_SERVICE_TOKEN)).toBe(mockCreator);
        expect(TestBed.inject(DOC_ADAPTER_SERVICE_TOKEN)).toBe(mockAdapter);
        expect(TestBed.inject(DOC_LINK_PREVIEWER_SERVICE_TOKEN)).toBe(mockLink);
        expect(TestBed.inject(DOC_WEATHER_SERVICE_TOKEN)).toBe(mockWeather);
        expect(TestBed.inject(BLOCK_EXPANSION_HOST)).toBe(mockExpansion);
        expect(TestBed.inject(customToken)).toBe('ok');
    });

    it('returns plain Provider[] from provideBlockCraftProviders()', () => {
        const mockMsg = { info: () => { } } as any;
        const providers = provideBlockCraftProviders({
            fileService: { useClass: MockFileService as any },
            messageService: { useValue: mockMsg },
        });
        expect(Array.isArray(providers)).toBe(true);
        expect(providers.length).toBe(2);
    });
});
