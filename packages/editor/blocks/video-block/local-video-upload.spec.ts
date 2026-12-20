import type { Mock } from "vitest";
import type { DocFileService } from '../../framework/host/file.service';
import { getLocalVideoUpload, LocalVideoUpload } from './local-video-upload';

describe('LocalVideoUpload', () => {
    const file = () => new File(['video'], 'clip.mp4', { type: 'video/mp4' });
    function service() {
        return {
            uploadVideo: vi.fn().mockResolvedValue({ url: 'video.mp4' }),
            uploadImg: vi.fn().mockResolvedValue('poster.jpg'),
        } as unknown as DocFileService;
    }

    it('reuses one upload task for the same host and File across remounts', async () => {
        const host = service();
        const clip = file();
        const first = getLocalVideoUpload(host, clip);
        expect(getLocalVideoUpload(host, clip)).toBe(first);
        await first.video;
        expect(host.uploadVideo).toHaveBeenCalledTimes(1);
        expect(getLocalVideoUpload(service(), clip)).not.toBe(first);
    });

    it('extracts and uploads the thumbnail at most once', async () => {
        const host = service();
        const frame = new File(['frame'], 'poster.jpg');
        const extract = vi.fn().mockResolvedValue(frame);
        const task = new LocalVideoUpload(host, file(), extract);
        expect(await task.preparePoster()).toBe(frame);
        await task.preparePoster();
        expect(extract).toHaveBeenCalledTimes(1);
        expect(host.uploadImg).not.toHaveBeenCalled();
        expect(await task.uploadPoster(frame)).toBe('poster.jpg');
        await task.uploadPoster(frame);
        expect(host.uploadImg).toHaveBeenCalledTimes(1);
    });

    it('shares remounts within one cancellation scope without coupling two documents', async () => {
        const host = service();
        const clip = file();
        const first = new AbortController();
        const second = new AbortController();
        const a = getLocalVideoUpload(host, clip, { signal: first.signal });
        expect(getLocalVideoUpload(host, clip, { signal: first.signal })).toBe(a);
        const b = getLocalVideoUpload(host, clip, { signal: second.signal });
        expect(b).not.toBe(a);
        await Promise.all([a.video, b.video]);
        expect(host.uploadVideo).toHaveBeenCalledTimes(2);
        expect(vi.mocked((host.uploadVideo as Mock)).mock.calls[0][2].signal).toBe(first.signal);
        expect(vi.mocked((host.uploadVideo as Mock)).mock.calls[1][2].signal).toBe(second.signal);
        first.abort();
        expect(second.signal.aborted).toBe(false);
    });

    it('isolates thumbnail errors from a successful video upload', async () => {
        const host = service();
        const task = new LocalVideoUpload(host, file(), () => Promise.reject(new Error('decoder failed')));
        expect(await task.preparePoster()).toBeUndefined();
        expect(await task.video).toEqual(expect.objectContaining({ url: 'video.mp4' }));
        expect(host.uploadImg).not.toHaveBeenCalled();
    });
});
