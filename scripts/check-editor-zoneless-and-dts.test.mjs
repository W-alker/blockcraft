import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  checkDtsUnexportedRenamedBases,
  checkEditorPackagePeers,
  checkEditorZonelessSource,
} from './check-editor-zoneless-and-dts.mjs'

function withTempDir(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bc-zoneless-dts-gate-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
}

test('checkEditorZonelessSource catches missing OnPush, legacy control flow, @angular/material, and plugin ngZone.run', () => {
  withTempDir(dir => {
    mkdirSync(path.join(dir, 'plugins', 'demo'), {recursive: true})
    mkdirSync(path.join(dir, 'framework', 'doc'), {recursive: true})

    // 1. 合法组件 + framework 白名单文件不应误报
    writeFileSync(
      path.join(dir, 'framework', 'doc', 'crud.ts'),
      `
import {Component, ChangeDetectionStrategy} from '@angular/core';
@Component({
  selector: 'bc-ok',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '@if (ok) { <div>ok</div> }',
})
export class OkComp {
  doc: any;
  sync() { this.doc.ngZone.run(() => {}); }
}
`,
    )

    // 2. 违规组件：缺 OnPush + @angular/material + *ngIf + plugin ngZone.run + isInAngularZone
    writeFileSync(
      path.join(dir, 'plugins', 'demo', 'bad.component.ts'),
      `
import {Component, NgZone} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
@Component({
  selector: 'bc-bad',
  standalone: true,
  imports: [MatIconModule],
  template: '<div *ngIf="visible">bad</div>',
})
export class BadComp {
  doc: any;
  test() {
    NgZone.isInAngularZone();
    this.doc.ngZone.run(() => {});
  }
}
`,
    )

    // 3. HTML 模板里的注释不应误报，真实 *ngFor 应拦截
    writeFileSync(
      path.join(dir, 'plugins', 'demo', 'bad.component.html'),
      `<!-- migrated from *ngIf -->\n<div *ngFor="let item of items">{{ item }}</div>\n`,
    )

    const result = checkEditorZonelessSource(dir)
    assert.equal(result.componentCount, 2)
    assert.ok(result.errors.some(err => err.includes('@angular/material/icon')))
    assert.ok(result.errors.some(err => err.includes('ChangeDetectionStrategy.OnPush')))
    assert.ok(result.errors.some(err => err.includes('*ngIf')))
    assert.ok(result.errors.some(err => err.includes('*ngFor')))
    assert.ok(result.errors.some(err => err.includes('isInAngularZone')))
    assert.ok(result.errors.some(err => err.includes('bad.component.ts') && err.includes('.run()')))
    assert.ok(!result.errors.some(err => err.includes('framework/doc/crud.ts')))
  })
})

test('checkEditorPackagePeers blocks @angular/material and narrow Angular peer ranges', () => {
  withTempDir(dir => {
    const pkgPath = path.join(dir, 'package.json')
    writeFileSync(
      pkgPath,
      JSON.stringify({
        peerDependencies: {
          '@angular/cdk': '>=20.0.0 <23.0.0',
          '@angular/common': '>=20.0.0 <23.0.0',
          '@angular/core': '^20.0.0',
          '@angular/forms': '>=20.0.0 <23.0.0',
          '@angular/material': '^20.0.0',
          '@angular/platform-browser': '>=20.0.0 <23.0.0',
          '@angular/router': '>=20.0.0 <23.0.0',
        },
      }),
    )

    const {errors} = checkEditorPackagePeers(pkgPath)
    assert.ok(errors.some(err => err.includes('@angular/material')))
    assert.ok(errors.some(err => err.includes('@angular/core')))
  })
})

test('checkDtsUnexportedRenamedBases catches BlockCraftDoc$1 / ClipboardManager$1 leaks but ignores safe imports', () => {
  const brokenDts = `
import { Element as Element$1 } from 'hast';
declare class BlockCraftDoc$1 {}
declare class ClipboardManager$1 {}
export declare class BlockCraftDoc extends BlockCraftDoc$1 {}
export declare class ClipboardManager extends ClipboardManager$1 {}
declare global {
  namespace BlockCraft {
    type Doc = InstanceType<typeof BlockCraftDoc$1>;
  }
}
`
  const broken = checkDtsUnexportedRenamedBases(brokenDts, 'broken.d.ts')
  assert.ok(broken.errors.some(err => err.includes('BlockCraftDoc$1') && err.includes('继承')))
  assert.ok(broken.errors.some(err => err.includes('ClipboardManager$1') && err.includes('继承')))
  assert.ok(broken.errors.some(err => err.includes('declare global') && err.includes('BlockCraftDoc$1')))

  const healthyDts = `
import { Element as Element$1 } from 'hast';
type Keyof$1<T> = keyof T;
declare class CoreBlockCraftDoc {}
declare class CoreClipboardManager {}
export declare class BlockCraftDoc extends CoreBlockCraftDoc {}
export declare class ClipboardManager extends CoreClipboardManager {}
export { CoreBlockCraftDoc, CoreClipboardManager };
declare global {
  namespace BlockCraft {
    type Doc = InstanceType<typeof CoreBlockCraftDoc>;
  }
}
`
  const healthy = checkDtsUnexportedRenamedBases(healthyDts, 'healthy.d.ts')
  assert.deepEqual(healthy.errors, [])
})
