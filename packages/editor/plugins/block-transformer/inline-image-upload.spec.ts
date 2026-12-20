import { BLOCK_CREATOR_SERVICE_TOKEN, DOC_FILE_SERVICE_TOKEN } from '../../framework';
import { BlockTransformerPlugin } from './index';

describe('slash inline image upload', () => {
    const localUrl = '__blockcraft_local__:blob:pending-image';
    const remoteUrl = 'https://example.test/uploaded.png';

    function setup(source: unknown = localUrl) {
        const file = new File(['image'], 'image.png', { type: 'image/png' });
        const creator = { getParamsByScheme: vi.fn().mockResolvedValue([source]) };
        const files = {
            isLocalObjectURL: (url: string) => url.startsWith('__blockcraft_local__:'),
            getFileByObjectURL: vi.fn().mockReturnValue(file),
            uploadImg: vi.fn().mockResolvedValue(remoteUrl),
            removeObjectURL: vi.fn(),
        };
        const plugin = new BlockTransformerPlugin();
        (plugin as any).doc = {
            schemas: { get: () => ({ flavour: 'image' }) },
            injector: { get: (token: unknown) => {
                    if (token === BLOCK_CREATOR_SERVICE_TOKEN)
                        return creator;
                    if (token === DOC_FILE_SERVICE_TOKEN)
                        return files;
                    throw new Error('Unexpected token');
                } },
        };
        const replace = vi.fn().mockReturnValue(true);
        const run = () => (plugin as any).openInlineImagePicker({ replace });
        return { file, files, creator, replace, run };
    }

    it('uploads a host local URL before inserting and releases the temporary resource', async () => {
        const h = setup();
        let finish!: (url: string) => void;
        h.files.uploadImg.mockReturnValue(new Promise<string>(resolve => finish = resolve));
        const pending = h.run();
        await Promise.resolve();
        expect(h.files.uploadImg).toHaveBeenCalledTimes(1);
        expect(h.files.uploadImg).toHaveBeenCalledWith(h.file);
        expect(h.replace).not.toHaveBeenCalled();
        finish(remoteUrl);
        await pending;
        expect(h.replace).toHaveBeenCalledTimes(1);
        expect(h.replace).toHaveBeenCalledWith([{ insert: { image: remoteUrl } }]);
        expect(h.files.removeObjectURL).toHaveBeenCalledTimes(1);
        expect(h.files.removeObjectURL).toHaveBeenCalledWith(localUrl);
    });

    it('preserves dimensions from an object creator result', async () => {
        const h = setup({ src: localUrl, width: 240, height: 160 });
        await h.run();
        expect(h.replace).toHaveBeenCalledTimes(1);
        expect(h.replace).toHaveBeenCalledWith([{
                insert: { image: remoteUrl }, attributes: { width: 240, height: 160 },
            }]);
    });

    it('keeps network images on the direct insertion path', async () => {
        const h = setup(remoteUrl);
        await h.run();
        expect(h.replace).toHaveBeenCalledTimes(1);
        expect(h.replace).toHaveBeenCalledWith([{ insert: { image: remoteUrl } }]);
        expect(h.files.uploadImg).not.toHaveBeenCalled();
        expect(h.files.removeObjectURL).not.toHaveBeenCalled();
    });

    it('does not insert a broken image when uploading fails', async () => {
        const h = setup();
        h.files.uploadImg.mockRejectedValue(new Error('upload failed'));
        await expect(h.run()).rejects.toThrowError('upload failed');
        expect(h.replace).not.toHaveBeenCalled();
        expect(h.files.removeObjectURL).toHaveBeenCalledTimes(1);
        expect(h.files.removeObjectURL).toHaveBeenCalledWith(localUrl);
    });

    it('rejects expired local files without inserting the temporary URL', async () => {
        const h = setup();
        h.files.getFileByObjectURL.mockReturnValue(undefined);
        await expect(h.run()).rejects.toThrow();
        expect(h.files.uploadImg).not.toHaveBeenCalled();
        expect(h.replace).not.toHaveBeenCalled();
        expect(h.files.removeObjectURL).toHaveBeenCalledTimes(1);
        expect(h.files.removeObjectURL).toHaveBeenCalledWith(localUrl);
    });

    it('releases the local resource when the command range no longer accepts insertion', async () => {
        const h = setup();
        h.replace.mockReturnValue(false);
        await h.run();
        expect(h.replace).toHaveBeenCalledTimes(1);
        expect(h.files.removeObjectURL).toHaveBeenCalledTimes(1);
        expect(h.files.removeObjectURL).toHaveBeenCalledWith(localUrl);
    });

    it('does nothing when the picker is cancelled', async () => {
        const h = setup();
        h.creator.getParamsByScheme.mockResolvedValue(null);
        await h.run();
        expect(h.files.uploadImg).not.toHaveBeenCalled();
        expect(h.replace).not.toHaveBeenCalled();
    });
});
