import {expect, test, type Page} from '@playwright/test';
import * as Y from 'yjs';

async function setup(page: Page, supportsAbort = false) {
  await page.routeWebSocket('**', socket => socket.close());
  await page.route('**/api/worker/link-preview**', route => route.fulfill({
    status: 200, contentType: 'application/json', body: '{}', headers: {'access-control-allow-origin': '*'},
  }));
  await page.route('**/upload-destroy/**', route => route.fulfill({status: 200, body: ''}));
  await page.goto('/');
  await page.getByRole('button', {name: '初始化', exact: true}).click();
  await page.waitForFunction(() => (window as any).ng?.getComponent(
    document.querySelector('block-craft-editor'))?.doc?.isInitialized);
  await page.evaluate(supportsAbort => {
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
    const Doc = source.constructor;
    const config = source.config;
    const schemas = source.schemas;
    source.destroy();
    const mount = document.createElement('section');
    mount.id = 'file-upload-destroy-fixture';
    mount.style.cssText = 'position:fixed;inset:40px;overflow:auto;background:white;z-index:999;padding:40px';
    document.body.append(mount);
    const base = 'https://example.test/upload-destroy/';
    const snapshots = [
      schemas.createSnapshot('image', [{src: base + 'initial.png', wr: 30, ar: 1}]),
      schemas.createSnapshot('video', [{url: base + 'initial.mp4', sourceType: 'local', poster: base + 'poster.jpg', wr: 30}]),
      schemas.createSnapshot('audio', [{url: base + 'initial.mp3', sourceType: 'local'}]),
      schemas.createSnapshot('attachment', [{url: base + 'initial.pdf', name: 'report.pdf', size: 12, type: 'application/pdf'}]),
    ];
    const root = schemas.createSnapshot('root', ['upload-destroy', snapshots]);
    const yDoc = new config.yDoc.constructor();
    const p: any = {Doc, config, root, mount, yDoc, base, files: new Map(), uploads: {}, warnings: [], updates: [],
      ids: Object.fromEntries(snapshots.map((snapshot: any) => [snapshot.flavour, snapshot.id]))};
    yDoc.on('update', (update: Uint8Array) => p.updates.push(Array.from(update)));
    p.doc = new Doc({...config, yDoc, docId: root.id, plugins: [], readonly: false,
      currentUserId: 'upload-test', scrollContainer: mount, virtualization: {enabled: false}});
    p.doc.initBySnapshot(root, mount);
    p.read = () => Object.fromEntries(Object.entries(p.ids).map(([kind, id]) => [kind,
      yDoc.getMap('blocks').get(id).get('props').get(kind === 'image' ? 'src' : 'url')]));
    const upload = (kind: string, file: File, progress: (value: number) => void, options: any) => new Promise((resolve, reject) => {
      const request: any = {file, progress, signal: options?.signal};
      const abort = () => reject(new DOMException('Upload aborted', 'AbortError'));
      const finish = (fn: (value: any) => void, value: any) => {
        options?.signal?.removeEventListener('abort', abort);
        fn(value);
      };
      request.resolve = (value: any) => finish(resolve, value);
      request.reject = (error: any) => finish(reject, error);
      if (supportsAbort) options?.signal?.addEventListener('abort', abort, {once: true});
      p.uploads[kind] = request;
    });
    p.service = {
      isLocalObjectURL: (url: string) => url.startsWith('__blockcraft_local__:'),
      getFileByObjectURL: (url: string) => p.files.get(url),
      getFilePreviewURLByObjectURL: () => base + 'preview',
      removeObjectURL: (url: string) => p.files.delete(url),
      uploadImg: (file: File, progress: any, options: any) => upload('image', file, progress, options),
      uploadVideo: (file: File, progress: any, options: any) => upload('video', file, progress, options),
      uploadAttachment: (file: File, progress: any, options: any) => upload(file.type.startsWith('audio/') ? 'audio' : 'attachment', file, progress, options),
    };
    p.doc.messageService.warn = (message: string) => p.warnings.push(message);
    for (const id of Object.values(p.ids)) p.doc.getBlockById(id)._fileService = p.service;
    p.start = (kind: string) => {
      const file = new File(['content'], `${kind}.file`, {type: kind === 'audio' ? 'audio/mpeg' : 'application/octet-stream'});
      const url = `__blockcraft_local__:${kind}`;
      p.files.set(url, file);
      const block = p.doc.getBlockById(p.ids[kind]);
      block.updateProps({[kind === 'image' ? 'src' : 'url']: url});
      if (kind === 'image') block.uploadImage(url);
      else void block.uploadFile(url);
    };
    p.finish = (kind: string, url = base + kind) => p.uploads[kind].resolve(kind === 'image' ? url : {
      url, name: `${kind}.file`, size: 7, type: kind === 'audio' ? 'audio/mpeg' : 'application/octet-stream',
    });
    (window as any).fileUploadDestroyProbe = p;
  }, supportsAbort);
}

async function startAll(page: Page) {
  await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    for (const kind of ['image', 'video', 'audio', 'attachment']) p.start(kind);
  });
  await expect.poll(() => page.evaluate(() => Object.keys((window as any).fileUploadDestroyProbe.uploads).length)).toBe(4);
}

test('销毁前清空四类本机上传地址，Yjs 更新可同步，重开显示插入入口', async ({page}) => {
  await setup(page);
  await startAll(page);
  const result = await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    p.doc.onDestroy(() => { p.atDestroy = p.read(); });
    p.doc.destroy();
    return {sources: p.read(), atDestroy: p.atDestroy, ids: p.ids, updates: p.updates,
      aborted: Object.values(p.uploads).every((upload: any) => upload.signal?.aborted),
      name: p.yDoc.getMap('blocks').get(p.ids.attachment).get('props').get('name')};
  });
  expect(result.sources).toEqual({image: '', video: '', audio: '', attachment: ''});
  expect(result.atDestroy).toEqual(result.sources);
  expect(result.aborted).toBe(true);
  expect(result.name).toBe('report.pdf');
  const peer = new Y.Doc();
  for (const update of result.updates) Y.applyUpdate(peer, Uint8Array.from(update));
  for (const [kind, id] of Object.entries(result.ids)) {
    const block = peer.getMap<Y.Map<any>>('blocks').get(id as string)!;
    expect(block.get('props').get(kind === 'image' ? 'src' : 'url')).toBe('');
  }
  peer.destroy();
  await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    p.doc = new p.Doc({...p.config, yDoc: p.yDoc, docId: p.root.id, plugins: [], readonly: false,
      scrollContainer: p.mount, virtualization: {enabled: false}});
    p.doc.initByYBlock(p.yDoc.getMap('blocks').get(p.root.id), p.mount);
  });
  const fixture = page.locator('#file-upload-destroy-fixture');
  await expect(fixture.getByText('点击插入图片', {exact: true})).toBeVisible();
  await expect(fixture.getByText('点击插入视频', {exact: true})).toBeVisible();
  await expect(fixture.locator('.attachment-block__empty')).toBeVisible();
  await expect(fixture.locator('.peer-uploading')).toHaveCount(0);
});

test('宿主忽略取消时，迟到进度和成功结果也不能复活已清空的地址', async ({page}) => {
  await setup(page);
  await startAll(page);
  const result = await page.evaluate(async () => {
    const p = (window as any).fileUploadDestroyProbe;
    p.doc.destroy();
    const before = p.updates.length;
    for (const kind of Object.keys(p.uploads)) { p.uploads[kind].progress(70); p.finish(kind); }
    for (let i = 0; i < 16; i++) await Promise.resolve();
    return {sources: p.read(), extraUpdates: p.updates.length - before, files: p.files.size, warnings: p.warnings};
  });
  expect(result).toEqual({sources: {image: '', video: '', audio: '', attachment: ''}, extraUpdates: 0, files: 0, warnings: []});
});

test('宿主支持取消时，中止请求并释放本地文件，不弹上传失败', async ({page}) => {
  await setup(page, true);
  await startAll(page);
  await page.evaluate(() => (window as any).fileUploadDestroyProbe.doc.destroy());
  await expect.poll(() => page.evaluate(() => (window as any).fileUploadDestroyProbe.files.size)).toBe(0);
  expect(await page.evaluate(() => (window as any).fileUploadDestroyProbe.warnings)).toEqual([]);
});

test('已成功上传的地址在文档关闭时保留', async ({page}) => {
  await setup(page);
  await startAll(page);
  await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    for (const kind of Object.keys(p.uploads)) p.finish(kind);
  });
  await expect.poll(() => page.evaluate(() => Object.values((window as any).fileUploadDestroyProbe.read())
    .every((url: any) => url.startsWith('https:')))).toBe(true);
  expect(await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    const before = p.read(); p.doc.destroy();
    return {before, after: p.read(), aborted: Object.values(p.uploads).some((upload: any) => upload.signal.aborted)};
  })).toMatchObject({aborted: false});
  const sources = await page.evaluate(() => (window as any).fileUploadDestroyProbe.read());
  for (const [kind, url] of Object.entries(sources)) expect(url).toBe(`https://example.test/upload-destroy/${kind}`);
});

test('协同端上传和后来替换的地址不被清空', async ({page}) => {
  await setup(page);
  await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    p.start('image'); p.start('attachment');
    p.doc.getBlockById(p.ids.image).updateProps({src: p.base + 'replacement.png'});
    p.doc.getBlockById(p.ids.video).updateProps({url: '__blockcraft_local__:peer-video'});
  });
  expect(await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    p.doc.destroy(); return p.read();
  })).toMatchObject({image: 'https://example.test/upload-destroy/replacement.png',
    video: '__blockcraft_local__:peer-video', attachment: ''});
});

test('单块回收不清空地址，整篇销毁仍清理已经回收的本机上传', async ({page}) => {
  await setup(page);
  await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    p.start('image');
    p.doc.vm.destroy(p.ids.image);
  });
  expect(await page.evaluate(() => (window as any).fileUploadDestroyProbe.read().image)).toBe('__blockcraft_local__:image');
  expect(await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    p.doc.destroy(); return p.read().image;
  })).toBe('');
});

test('上传失败后保留的附件临时地址也在关闭时清理', async ({page}) => {
  await setup(page);
  await page.evaluate(() => (window as any).fileUploadDestroyProbe.start('attachment'));
  await page.evaluate(() => (window as any).fileUploadDestroyProbe.uploads.attachment.reject(new Error('offline')));
  await expect(page.locator('#file-upload-destroy-fixture .attachment-block__size')).toHaveText('上传失败');
  expect(await page.evaluate(() => {
    const p = (window as any).fileUploadDestroyProbe;
    p.doc.destroy(); return p.read().attachment;
  })).toBe('');
});
