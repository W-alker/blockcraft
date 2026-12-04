import {expect, test, type Page} from '@playwright/test';

const localUrl = '__blockcraft_local__:blob:interrupted-upload';

async function setup(page: Page, readonly = false, retainedFile = false) {
  await page.routeWebSocket('**', socket => socket.close());
  await page.route('**/api/worker/link-preview**', route => route.fulfill({
    status: 200, contentType: 'application/json', body: '{}', headers: {'access-control-allow-origin': '*'},
  }));
  await page.goto('/');
  await page.getByRole('button', {name: '初始化', exact: true}).click();
  await page.waitForFunction(() => (window as any).ng?.getComponent(
    document.querySelector('block-craft-editor'))?.doc?.isInitialized);
  await page.evaluate(({readonly, localUrl, retainedFile}) => {
    const source = (window as any).ng.getComponent(document.querySelector('block-craft-editor')).doc;
    const mount = document.createElement('section');
    mount.id = 'attachment-recovery-fixture';
    mount.style.cssText = 'position:fixed;inset:40px;overflow:auto;background:white;z-index:999;padding:80px 40px';
    document.body.append(mount);
    // 持久化快照只剩临时 URL；重新打开时内存里已没有原始 File。
    const attachment = source.schemas.createSnapshot('attachment', [{
      name: 'report.pdf', url: localUrl, type: 'application/pdf', size: 1024,
    }]);
    const snapshot = source.schemas.createSnapshot('root', ['attachment-recovery', [attachment]]);
    const Plugin = source.config.plugins.find((p: any) => p.name === 'attachment-extension').constructor;
    const plugin = new Plugin({onPreview: () => {}});
    const doc = new source.constructor({...source.config, yDoc: new source.yDoc.constructor(), docId: snapshot.id,
      plugins: [plugin], readonly, currentUserId: 'attachment-test', scrollContainer: mount, virtualization: {enabled: false}});
    doc.initBySnapshot(snapshot, mount);
    source.destroy();
    const block = doc.getBlockById(attachment.id);
    const probe: any = {doc, block, uploads: [], files: new Map(), picked: [], pickerCalls: 0};
    const service = {
      isLocalObjectURL: (url: string) => url.startsWith('__blockcraft_local__:'),
      getFileByObjectURL: (url: string) => probe.files.get(url),
      removeObjectURL: (url: string) => probe.files.delete(url),
      createObjectURL: (file: File) => {
        const url = '__blockcraft_local__:' + file.name;
        probe.files.set(url, file);
        return url;
      },
      inputFiles: () => { probe.pickerCalls++; return Promise.resolve(probe.picked); },
      isOverMaxSize: (size: number) => size > 60 * 1024 * 1024,
      uploadAttachment: (file: File, progress: (p: number) => void) => new Promise((resolve, reject) => {
        probe.uploads.push({file, progress, resolve, reject});
      }),
    };
    block._fileService = service;
    plugin.fileService = service;
    if (retainedFile) probe.files.set(localUrl, new File(['pdf'], 'report.pdf', {type: 'application/pdf'}));
    probe.before = JSON.stringify(doc.exportSnapshot());
    (window as any).attachmentRecoveryProbe = probe;
  }, {readonly, localUrl, retainedFile});
}

const card = (page: Page) => page.locator('#attachment-recovery-fixture .attachment-block');

for (const readonly of [false, true]) {
  test(`重新挂载时仍有本地文件，按最终权限恢复上传：${readonly}`, async ({page}) => {
    await setup(page, readonly, true);
    if (readonly) {
      await expect(card(page).locator('.attachment-block__progress')).toHaveCount(0);
    } else {
      await expect(card(page).locator('.attachment-block__progress')).toHaveText('0%');
    }
    expect(await page.evaluate(() => (window as any).attachmentRecoveryProbe.uploads.length)).toBe(readonly ? 0 : 1);
  });
}

test('重新打开未完成附件保留快照，停止无限转圈并提供重新选择', async ({page}, testInfo) => {
  await setup(page);
  await expect(card(page).locator('.attachment-block__name')).toHaveText('report.pdf');
  await expect(card(page).locator('.attachment-block__size')).toHaveText('附件未就绪');
  await expect(card(page).locator('.attachment-block__spinner, .attachment-block__progress')).toHaveCount(0);
  await card(page).getByRole('button', {name: '重新上传'}).click();
  expect(await page.evaluate(() => {
    const p = (window as any).attachmentRecoveryProbe;
    return {unchanged: p.before === JSON.stringify(p.doc.exportSnapshot()), pickerCalls: p.pickerCalls, uploads: p.uploads.length};
  })).toEqual({unchanged: true, pickerCalls: 1, uploads: 0});
  await card(page).evaluate(element => { element.style.width = '140px'; });
  await page.screenshot({path: testInfo.outputPath('attachment-recovery.png')});
  const layout = await card(page).evaluate(element => ({
    left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right,
    children: Array.from(element.querySelectorAll('.attachment-block__info, .attachment-block__size, .attachment-block__retry'))
      .map(child => ({left: child.getBoundingClientRect().left, right: child.getBoundingClientRect().right})),
  }));
  for (const child of layout.children) {
    expect(child.left).toBeGreaterThanOrEqual(layout.left);
    expect(child.right).toBeLessThanOrEqual(layout.right);
  }
  await expect(card(page).getByRole('button', {name: '重新上传'})).toHaveCSS('border-top-width', '0px');
});

test('重新选择后正常上传，进度完成前不能提前就绪', async ({page}) => {
  await setup(page);
  await page.evaluate(() => {
    (window as any).attachmentRecoveryProbe.picked = [new File(['pdf'], 'replacement.pdf', {type: 'application/pdf'})];
  });
  await card(page).getByRole('button', {name: '重新上传'}).click();
  await expect(card(page).locator('.attachment-block__progress')).toHaveText('0%');
  expect(await page.evaluate(() => {
    const p = (window as any).attachmentRecoveryProbe;
    p.block.uploadFile(p.block.props.url);
    return p.uploads.length;
  })).toBe(1);
  await expect(card(page).getByRole('button', {name: '重新上传'})).toHaveCount(0);
  await page.evaluate(() => (window as any).attachmentRecoveryProbe.uploads[0].progress(100));
  await expect(card(page).locator('.attachment-block__size')).toHaveText('上传中...');
  await expect(card(page).locator('.attachment-block__progress')).toHaveText('99%');
  await page.evaluate(() => {
    const p = (window as any).attachmentRecoveryProbe;
    p.uploads[0].resolve({url: 'https://cdn.test/replacement.pdf', name: 'replacement.pdf', type: 'application/pdf', size: 3});
  });
  await expect(card(page).locator('.attachment-block__size')).toHaveText('3 B');
  await expect(card(page).locator('.attachment-block__progress')).toHaveCount(0);
  await card(page).hover();
  await expect(page.locator('.attachment-toolbar [name="preview"]')).toBeVisible();
  expect(await page.evaluate(() => (window as any).attachmentRecoveryProbe.files.size)).toBe(0);
});

test('上传失败保留文件名和重新上传入口', async ({page}) => {
  await setup(page);
  await page.evaluate(() => {
    (window as any).attachmentRecoveryProbe.picked = [new File(['pdf'], 'failed.pdf', {type: 'application/pdf'})];
  });
  await card(page).getByRole('button', {name: '重新上传'}).click();
  await page.evaluate(() => (window as any).attachmentRecoveryProbe.uploads[0].reject(new Error('offline')));
  await expect(card(page).locator('.attachment-block__name')).toHaveText('failed.pdf');
  await expect(card(page).locator('.attachment-block__size')).toHaveText('上传失败');
  await expect(card(page).getByRole('button', {name: '重新上传'})).toBeVisible();
});

test('只读或锁定附件不提供重新上传，不改写共享数据', async ({page}) => {
  await setup(page, true);
  await expect(card(page).locator('.attachment-block__size')).toHaveText('附件未就绪');
  await expect(card(page).getByRole('button', {name: '重新上传'})).toHaveCount(0);
  await page.evaluate(() => {
    const p = (window as any).attachmentRecoveryProbe;
    p.doc.toggleReadonly(false);
    p.doc.setBlockReadonly(p.block, true);
  });
  await expect(card(page).getByRole('button', {name: '重新上传'})).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).attachmentRecoveryProbe.uploads.length)).toBe(0);
});

test('后续同步为远端地址时自动恢复就绪，等待期间不清空卡片', async ({page}) => {
  await setup(page);
  await expect(card(page).getByRole('button', {name: '重新上传'})).toBeVisible();
  expect(await page.evaluate(() => {
    const p = (window as any).attachmentRecoveryProbe;
    return p.before === JSON.stringify(p.doc.exportSnapshot());
  })).toBe(true);
  await page.evaluate(() => {
    const p = (window as any).attachmentRecoveryProbe;
    p.block.updateProps({url: 'https://cdn.test/report.pdf'});
  });
  await expect(card(page).locator('.attachment-block__size')).toHaveText('1.02 KB');
  await expect(card(page).getByRole('button', {name: '重新上传'})).toHaveCount(0);
});

test('选择文件期间收到上传完成通知，不用迟到的选择覆盖附件', async ({page}) => {
  await setup(page);
  await page.evaluate(() => {
    const p = (window as any).attachmentRecoveryProbe;
    p.block._fileService.inputFiles = () => new Promise(resolve => { p.finishPicker = resolve; });
  });
  await card(page).getByRole('button', {name: '重新上传'}).click();
  await page.evaluate(() => {
    const p = (window as any).attachmentRecoveryProbe;
    p.block.updateProps({url: 'https://cdn.test/completed.pdf'});
    p.finishPicker([new File(['pdf'], 'late.pdf', {type: 'application/pdf'})]);
  });
  await expect(card(page).locator('.attachment-block__name')).toHaveText('report.pdf');
  await expect(card(page).getByRole('button', {name: '重新上传'})).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).attachmentRecoveryProbe.uploads.length)).toBe(0);
});

test('块删除后忽略迟到的进度和结果，释放本地文件', async ({page}) => {
  await setup(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.evaluate(() => {
    (window as any).attachmentRecoveryProbe.picked = [new File(['pdf'], 'deleted.pdf', {type: 'application/pdf'})];
  });
  await card(page).getByRole('button', {name: '重新上传'}).click();
  await page.evaluate(async () => {
    const p = (window as any).attachmentRecoveryProbe;
    p.doc.crud.deleteBlockById(p.block.id);
    p.uploads[0].progress(75);
    p.uploads[0].resolve({url: 'https://cdn.test/deleted.pdf', name: 'deleted.pdf', size: 3, type: 'application/pdf'});
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
  await expect(card(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).attachmentRecoveryProbe.files.size)).toBe(0);
  expect(errors).toEqual([]);
});

for (const outcome of ['resolve', 'reject'] as const) {
  test(`旧上传${outcome === 'resolve' ? '完成' : '失败'}不能覆盖后来同步的附件`, async ({page}) => {
    await setup(page);
    await page.evaluate(() => {
      (window as any).attachmentRecoveryProbe.picked = [new File(['pdf'], 'old.pdf', {type: 'application/pdf'})];
    });
    await card(page).getByRole('button', {name: '重新上传'}).click();
    await page.evaluate(outcome => {
      const p = (window as any).attachmentRecoveryProbe;
      p.block.updateProps({url: 'https://cdn.test/current.pdf', name: 'current.pdf'});
      p.uploads[0].progress(70);
      if (outcome === 'resolve') p.uploads[0].resolve({url: 'https://cdn.test/old.pdf', name: 'old.pdf', size: 3, type: 'application/pdf'});
      else p.uploads[0].reject(new Error('old failure'));
    }, outcome);
    await expect(card(page).locator('.attachment-block__name')).toHaveText('current.pdf');
    // 上传状态必须随当前 URL 恢复，而不是沿用旧任务进度。
    await expect(card(page).locator('.attachment-block__progress')).toHaveCount(0);
  });
}
