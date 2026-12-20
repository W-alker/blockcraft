import { MyDocFileService } from './doc-file-service';

describe('default file service compatibility', () => {
    it('cancels upload timers without reporting more progress or creating a completed URL', async () => {
        vi.useFakeTimers();
        try {
            const service = new MyDocFileService();
            const controller = new AbortController();
            const progress = vi.fn().mockName('progress');
            const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue(undefined as any);
            const pending = service.uploadImg(new File(['image'], 'image.png'), progress, { signal: controller.signal });
            controller.abort();
            await expect(pending).rejects.toEqual(expect.objectContaining({ name: 'AbortError' }));
            vi.advanceTimersByTime(2500);
            expect(progress).not.toHaveBeenCalled();
            expect(create).not.toHaveBeenCalled();
        }
        finally {
            vi.useRealTimers();
        }
    });

    it('keeps the internal ObjectURL key distinct from the browser preview URL and revokes it once', () => {
        const service = new MyDocFileService();
        const file = new File(['image'], 'image.png', { type: 'image/png' });
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-preview');
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
        const key = service.createObjectURL(file);
        expect(key).toBe('__blockcraft_local__:blob:test-preview');
        expect(service.isLocalObjectURL(key)).toBe(true);
        expect(service.getFileByObjectURL(key)).toBe(file);
        expect(service.getFilePreviewURLByObjectURL(key)).toBe('blob:test-preview');
        expect(service.getFilePreviewURLByObjectURL('https://host/image.png')).toBe('https://host/image.png');
        service.removeObjectURL(key);
        service.removeObjectURL(key);
        expect(revoke).toHaveBeenCalledTimes(1);
        expect(revoke).toHaveBeenCalledWith('blob:test-preview');
        expect(service.getFileByObjectURL(key)).toBeUndefined();
    });

    it('inherits file selection with the same defaults and accept/multiple options', async () => {
        const service = new MyDocFileService();
        const inputs: HTMLInputElement[] = [];
        vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
            inputs.push(this);
        });
        for (const options of [undefined, { accept: 'image/*', multiple: true }]) {
            const selection = options ? service.inputFiles(options.accept, options.multiple) : service.inputFiles();
            const input = inputs[inputs.length - 1];
            expect(input.type).toBe('file');
            expect(input.accept).toBe(options?.accept ?? '');
            expect(input.multiple).toBe(options?.multiple ?? false);
            const transfer = new DataTransfer();
            transfer.items.add(new File(['image'], 'image.png'));
            input.files = transfer.files;
            const remove = vi.spyOn(input, 'remove').mockReturnValue(undefined);
            input.dispatchEvent(new Event('change'));
            expect(await selection).toBe(transfer.files);
            expect(remove).toHaveBeenCalledTimes(1);
        }
    });
});
