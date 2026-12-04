import {expect, test} from '@playwright/test';
import {readFileSync} from 'node:fs';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="red"/></svg>';
const wav = Buffer.alloc(44 + 1600);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(1600, 40);

for (const {label, name, bytes, mime, expectedMime, selector} of [
  {label: '行内图片', name: '行内图片.SVG', bytes: Buffer.from(svg), mime: '', expectedMime: 'image/svg+xml', selector: 'img.bc-inline-image'},
  {label: '图片', name: '图片.svg', bytes: Buffer.from(svg), mime: 'application/octet-stream', expectedMime: 'image/svg+xml', selector: 'img'},
  {label: '视频', name: '视频.mp4', bytes: readFileSync('e2e/fixtures/video-poster.mp4'), mime: '', expectedMime: 'video/mp4', selector: 'video'},
  {label: '音频', name: '音频.wav', bytes: wav, mime: 'application/octet-stream', expectedMime: 'audio/wav', selector: 'audio'}
]) {
  test(`${label} accepts a file drop without a specific MIME and confirms insertion`, async ({page}) => {
    await page.routeWebSocket('**', socket => socket.close());
    await page.goto('/');
    await page.getByRole('button', {name: '初始化', exact: true}).click();
    await page.waitForFunction(() => (window as any).ng?.getComponent(document.querySelector('block-craft-editor'))?.doc?.isInitialized);
    const paragraphId = await page.evaluate(() => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
      const paragraph = doc.schemas.createSnapshot('paragraph', [[]]);
      doc.crud.insertBlockSnapshots(doc.rootId, 0, [paragraph]);
      doc.selection.setCursorAtBlock(paragraph.id, true);
      (window as any).__mediaDropBeforeIds = new Set(doc.yBlockMap.keys());
      return paragraph.id as string;
    });
    await page.keyboard.type('/');
    await page.locator('block-transformer-contextmenu').getByRole('option')
      .filter({has: page.locator('.list__label', {hasText: new RegExp(`^${label}$`)})}).click();
    const creator = page.locator('media-creator');
    await creator.getByRole('button', {name: '本地上传'}).click();
    // Synthetic DOM drop covers the shared picker, not Explorer/Finder native delivery.
    await creator.locator('.mc-upload-area').evaluate((element, {name, mime, data}) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(data)], name, {type: mime}));
      element.dispatchEvent(new DragEvent('dragover', {bubbles: true, cancelable: true, dataTransfer: transfer}));
      element.dispatchEvent(new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer: transfer}));
    }, {name, mime, data: Array.from(bytes)});
    await expect(creator.locator('.mc-file-name')).toHaveText(name);
    await expect(creator.locator('[role=alert]')).toHaveCount(0);
    await expect(creator.getByRole('button', {name: '确定', exact: true})).toBeEnabled();
    expect(await creator.evaluate(element => {
      const file = (window as any).ng.getComponent(element).selectedFile;
      return {name: file.name, type: file.type, size: file.size};
    })).toEqual({name, type: expectedMime, size: bytes.length});
    await creator.getByRole('button', {name: '确定', exact: true}).click();
    await expect(creator).toHaveCount(0);
    const insertedId = label === '行内图片' ? paragraphId : await page.evaluate(() => {
      const doc = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
      return Array.from(doc.yBlockMap.keys()).find(id => !(window as any).__mediaDropBeforeIds.has(id)) as string;
    });
    const media = page.locator(`block-craft-editor [data-block-id="${insertedId}"] ${selector}`).first();
    await expect(media).toBeAttached();
    await expect.poll(() => media.evaluate((element: HTMLImageElement | HTMLMediaElement) =>
      element instanceof HTMLImageElement ? element.complete && element.naturalWidth === 64
        : element.readyState >= HTMLMediaElement.HAVE_METADATA
    )).toBe(true);
  });
}
