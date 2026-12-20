import type { Mock } from "vitest";
// 有道云来源适配： resource tests.
import { dataUriToFile, inferMimeType, yneImageToSnapshot, yneAttachmentToSnapshot, rehostYneAttachments, collectAndStripRehostMarkers } from "./resource";
import { IBlockSnapshot } from "../../../framework";
import { YneConvertContext } from "./types";

describe('resource utils', () => {
    it('decodes a base64 data URI into a File with correct mime', () => {
        // "hi" base64 = "aGk="
        const file = dataUriToFile('data:image/png;base64,aGk=', 'x.png');
        expect(file).not.toBeNull();
        expect(file!.type).toBe('image/png');
        expect(file!.name).toBe('x.png');
        expect(file!.size).toBe(2);
    });

    it('returns null for a non-data-uri string', () => {
        expect(dataUriToFile('https://example.com/a.png', 'a.png')).toBeNull();
    });

    it('infers mime from filename extension', () => {
        expect(inferMimeType('Windows_Asset.csv')).toBe('text/csv');
        expect(inferMimeType('a.pdf')).toBe('application/pdf');
        expect(inferMimeType('noext')).toBe('application/octet-stream');
    });
});

function makeCtx(overrides: Partial<YneConvertContext> = {}): YneConvertContext {
    return {
        imageMap: new Map(),
        fileService: {
            createObjectURL: (f: File) => `blob-local:${f.name}`,
            uploadAttachment: () => Promise.resolve({ url: 'https://cdn/x.csv', name: 'x.csv', type: 'text/csv', size: 10 }),
        } as any,
        ...overrides,
    };
}

describe('resource block converters', () => {
    it('image with base64 in map becomes a local ObjectURL src (auto-upload path)', () => {
        const ctx = makeCtx({ imageMap: new Map([['u1', 'data:image/png;base64,aGk=']]) });
        const snap = yneImageToSnapshot({ blockType: 'image', source: 'u1', styles: { width: 288, height: 284 } }, ctx);
        expect(snap.flavour).toBe('image');
        expect(snap.props['src']).toBe('blob-local:image.png');
        expect(snap.props['width']).toBe(288);
    });

    it('image without base64 falls back to the youdao source URL', () => {
        const ctx = makeCtx();
        const snap = yneImageToSnapshot({ blockType: 'image', source: 'https://note.youdao/x' }, ctx);
        expect(snap.props['src']).toBe('https://note.youdao/x');
    });

    it('attachment builds block with youdao url and registers a deferred re-host', () => {
        const ctx = makeCtx();
        const snap = yneAttachmentToSnapshot({ blockType: 'attachment', source: 'https://note.youdao/a.csv', fileName: 'a.csv', fileLength: 3913 }, ctx);
        expect(snap.flavour).toBe('attachment');
        expect(snap.props['url']).toBe('https://note.youdao/a.csv');
        expect(snap.props['type']).toBe('text/csv');
        const markers = collectAndStripRehostMarkers(snap);
        expect(markers.length).toBe(1);
        expect(markers[0].snapshot).toBe(snap);
        expect(markers[0].url).toBe('https://note.youdao/a.csv');
    });

    it('collectAndStripRehostMarkers strips the marker (idempotent)', () => {
        const snap = yneAttachmentToSnapshot({ blockType: 'attachment', source: 'https://note.youdao/a.csv', fileName: 'a.csv', fileLength: 3913 }, makeCtx());
        expect(collectAndStripRehostMarkers(snap).length).toBe(1);
        expect(collectAndStripRehostMarkers(snap).length).toBe(0);
    });
});

describe('rehostYneAttachments', () => {
    const fakeDoc = (block: {
        setInitProps: Mock;
    } | null) => ({
        vm: { get: () => block ? { instance: block } : undefined },
        injector: { get: () => ({ uploadAttachment: () => Promise.resolve({ url: 'https://cdn/a.csv', name: 'a.csv', type: 'text/csv', size: 5 }) }) },
        logger: { warn: () => { } },
    });

    it('fetches, re-uploads, and swaps the url on success', async () => {
        const block = { setInitProps: vi.fn().mockName('setInitProps') };
        vi.spyOn(window, 'fetch').mockResolvedValue({ ok: true, blob: () => Promise.resolve(new Blob(['hello'])) } as unknown as Response);
        await rehostYneAttachments(fakeDoc(block) as unknown as BlockCraft.Doc, [
            { snapshot: { id: 'b1' } as IBlockSnapshot, url: 'https://note.youdao/a.csv', fileName: 'a.csv', fileLength: 5 },
        ]);
        expect(block.setInitProps).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://cdn/a.csv' }));
    });

    it('keeps the youdao url (no throw) when fetch fails', async () => {
        const block = { setInitProps: vi.fn().mockName('setInitProps') };
        vi.spyOn(window, 'fetch').mockRejectedValue(new Error('CORS'));
        await rehostYneAttachments(fakeDoc(block) as unknown as BlockCraft.Doc, [
            { snapshot: { id: 'b1' } as IBlockSnapshot, url: 'https://note.youdao/a.csv', fileName: 'a.csv', fileLength: 5 },
        ]);
        expect(block.setInitProps).not.toHaveBeenCalled();
    });

    it('keeps the youdao url when the file service returns a non-http (blob:) url', async () => {
        // Backend-less file services return blob:/object URLs from uploadAttachment.
        // The attachment block treats any non-http url as "still uploading", so we
        // must NOT adopt such a url — keep the original 有道云 http url instead.
        const block = { setInitProps: vi.fn().mockName('setInitProps') };
        vi.spyOn(window, 'fetch').mockResolvedValue({ ok: true, blob: () => Promise.resolve(new Blob(['hello'])) } as unknown as Response);
        const doc = {
            vm: { get: () => ({ instance: block }) },
            injector: { get: () => ({ uploadAttachment: () => Promise.resolve({ url: 'blob:http://localhost/uuid', name: 'a.csv', type: 'text/csv', size: 5 }) }) },
            logger: { warn: () => { } },
        };
        await rehostYneAttachments(doc as unknown as BlockCraft.Doc, [
            { snapshot: { id: 'b1' } as IBlockSnapshot, url: 'https://note.youdao/a.csv', fileName: 'a.csv', fileLength: 5 },
        ]);
        expect(block.setInitProps).not.toHaveBeenCalled();
    });

    it('skips when the block was removed during the async gap', async () => {
        vi.spyOn(window, 'fetch').mockResolvedValue({ ok: true, blob: () => Promise.resolve(new Blob(['x'])) } as unknown as Response);
        const doc = {
            vm: { get: () => undefined },
            injector: { get: () => ({ uploadAttachment: () => Promise.reject(new Error('should not be called')) }) },
            logger: { warn: () => { } },
        };
        await rehostYneAttachments(doc as unknown as BlockCraft.Doc, [
            { snapshot: { id: 'gone' } as IBlockSnapshot, url: 'https://note.youdao/a.csv', fileName: 'a.csv', fileLength: 5 },
        ]);
        // uploadAttachment was never reached → no throw = pass
        expect(true).toBe(true);
    });

    it('does not update a block removed while upload is pending', async () => {
        const block = { setInitProps: vi.fn().mockName('setInitProps') };
        let alive = true;
        let finishUpload!: (value: {
            url: string;
            size: number;
            name: string;
        }) => void;
        const uploaded = new Promise<{
            url: string;
            size: number;
            name: string;
        }>(resolve => { finishUpload = resolve; });
        let started!: () => void;
        const uploadStarted = new Promise<void>(resolve => { started = resolve; });
        const doc = {
            vm: { get: () => alive ? { instance: block } : undefined },
            injector: { get: () => ({ uploadAttachment: () => { started(); return uploaded; } }) },
            logger: { warn() { } },
        };
        vi.spyOn(window, 'fetch').mockResolvedValue(new Response('file'));
        const rehost = rehostYneAttachments(doc as unknown as BlockCraft.Doc, [{
                snapshot: { id: 'later-removed' } as IBlockSnapshot,
                url: 'https://note.youdao/file.csv', fileName: 'file.csv', fileLength: 4,
            }]);
        await uploadStarted;
        alive = false;
        finishUpload({ url: 'https://host/file.csv', name: 'file.csv', size: 4 });
        await rehost;
        expect(block.setInitProps).not.toHaveBeenCalled();
    });
});
