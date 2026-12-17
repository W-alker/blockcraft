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

test('checkEditorZonelessSource enforces pure Zoneless and Angular 20 best practices', () => {
  withTempDir(dir => {
    mkdirSync(path.join(dir, 'plugins', 'demo'), {recursive: true})
    mkdirSync(path.join(dir, 'framework', 'doc'), {recursive: true})

    // 1. 合法纯 Zoneless + Angular 20 组件
    writeFileSync(
      path.join(dir, 'framework', 'doc', 'ok.component.ts'),
      `
import {Component, ChangeDetectionStrategy, DOCUMENT, inject} from '@angular/core';
@Component({
  selector: 'bc-ok',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.ready]': 'ready' },
  template: '@if (ready) { <div [class.on]="ready">ok</div> }',
})
export class OkComp {
  private readonly doc = inject(DOCUMENT);
  ready = true;
}
`,
    )

    // 2. 违规组件：NgZone / doc.ngZone / runOutsideAngular / standalone:true / @HostBinding / @angular/material / @angular/animations / common DOCUMENT / *ngIf / [ngClass] / 缺 OnPush
    writeFileSync(
      path.join(dir, 'plugins', 'demo', 'bad.component.ts'),
      `
import {Component, HostBinding, NgZone} from '@angular/core';
import {DOCUMENT} from '@angular/common';
import {MatIconModule} from '@angular/material/icon';
import {trigger} from '@angular/animations';
@Component({
  selector: 'bc-bad',
  standalone: true,
  imports: [MatIconModule],
  template: '<div *ngIf="visible" [ngClass]="cls">bad</div>',
})
export class BadComp {
  @HostBinding('class.bad') isBad = true;
  doc: any;
  test() {
    NgZone.isInAngularZone();
    this.doc.ngZone.run(() => {});
    this.doc.ngZone.runOutsideAngular(() => {});
  }
}
`,
    )

    // 3. HTML 模板里的注释不应误报，真实 *ngFor / [ngStyle] 应拦截
    writeFileSync(
      path.join(dir, 'plugins', 'demo', 'bad.component.html'),
      `<!-- migrated from *ngIf -->\n<div *ngFor="let item of items" [ngStyle]="{color: 'red'}">{{ item }}</div>\n`,
    )

    const result = checkEditorZonelessSource(dir)
    assert.equal(result.componentCount, 2)
    assert.ok(!result.errors.some(err => err.includes('ok.component.ts')))
    assert.ok(result.errors.some(err => err.includes('禁止引入 NgZone')))
    assert.ok(result.errors.some(err => err.includes('@angular/common 引入 DOCUMENT')))
    assert.ok(result.errors.some(err => err.includes('@angular/material/icon')))
    assert.ok(result.errors.some(err => err.includes('@angular/animations')))
    assert.ok(result.errors.some(err => err.includes('standalone: true')))
    assert.ok(result.errors.some(err => err.includes('@HostBinding')))
    assert.ok(result.errors.some(err => err.includes('ChangeDetectionStrategy.OnPush')))
    assert.ok(result.errors.some(err => err.includes('*ngIf')))
    assert.ok(result.errors.some(err => err.includes('[ngClass]')))
    assert.ok(result.errors.some(err => err.includes('*ngFor')))
    assert.ok(result.errors.some(err => err.includes('[ngStyle]')))
    assert.ok(result.errors.some(err => err.includes('isInAngularZone')))
    assert.ok(result.errors.some(err => err.includes('runOutsideAngular')))
    assert.ok(result.errors.some(err => err.includes('doc.ngZone')))
  })
})

test('checkEditorPackagePeers enforces Angular >=20.2.0 core and blocks material/animations/zone.js', () => {
  withTempDir(dir => {
    const pkgPath = path.join(dir, 'package.json')
    writeFileSync(
      pkgPath,
      JSON.stringify({
        peerDependencies: {
          '@angular/cdk': '>=20.0.0 <23.0.0',
          '@angular/common': '>=20.0.0 <23.0.0',
          '@angular/core': '>=20.0.0 <23.0.0',
          '@angular/forms': '>=20.0.0 <23.0.0',
          '@angular/material': '^20.0.0',
          '@angular/animations': '^20.0.0',
          '@angular/platform-browser': '>=20.0.0 <23.0.0',
          '@angular/router': '>=20.0.0 <23.0.0',
          'zone.js': '^0.15.0',
        },
      }),
    )

    const {errors} = checkEditorPackagePeers(pkgPath)
    assert.ok(errors.some(err => err.includes('@angular/material')))
    assert.ok(errors.some(err => err.includes('@angular/animations')))
    assert.ok(errors.some(err => err.includes('zone.js')))
    assert.ok(errors.some(err => err.includes('@angular/core') && err.includes('>=20.2.0')))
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
