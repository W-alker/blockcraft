#!/usr/bin/env node

import assert from 'node:assert/strict'
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import ts from 'typescript'

const workspaceRoot = fileURLToPath(new URL('../', import.meta.url))

/**
 * framework/ 底层暂保留的既有 ngZone.run 桥接点（仅用于 Yjs 同步 / 离 Zone 键盘微调 / 自动适配合并）。
 * 组件、块与插件层（blocks/、components/、plugins/、editor/）禁止再引入 ngZone.run()。
 */
export const ALLOWED_FRAMEWORK_NG_ZONE_RUN_FILES = new Set([
  'framework/doc/crud.ts',
  'framework/modules/object/block-placement/keyboard-nudge.ts',
  'framework/modules/object/text-content-auto-fit.ts',
])

const IGNORED_SOURCE_DIRS = new Set([
  'node_modules',
  'graphify-out',
  'ai-skills',
  'dist',
])

const REQUIRED_ANGULAR_PEERS = [
  '@angular/cdk',
  '@angular/common',
  '@angular/core',
  '@angular/forms',
  '@angular/platform-browser',
  '@angular/router',
]

function stripHtmlComments(html) {
  return html.replace(/<!--[\s\S]*?-->/g, '')
}

function getLineNumber(sourceFile, pos) {
  return sourceFile.getLineAndCharacterOfPosition(pos).line + 1
}

export function checkEditorZonelessSource(sourceRoot) {
  const errors = []
  let componentCount = 0

  function walk(dir) {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (IGNORED_SOURCE_DIRS.has(entry.name)) continue
        walk(fullPath)
        continue
      }

      const rel = path.relative(sourceRoot, fullPath).split(path.sep).join('/')
      if (entry.name.endsWith('.html')) {
        const html = stripHtmlComments(readFileSync(fullPath, 'utf8'))
        const match = html.match(/\*ng(?:If|For|Switch)\b/)
        if (match) {
          errors.push(`${rel}: 禁止回流旧结构指令 ${match[0]}，请使用 @if/@for/@switch`)
        }
        continue
      }

      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) continue
      const sourceText = readFileSync(fullPath, 'utf8')
      const sf = ts.createSourceFile(fullPath, sourceText, ts.ScriptTarget.Latest, true)

      function visit(node) {
        if (
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier &&
          ts.isStringLiteral(node.moduleSpecifier)
        ) {
          const spec = node.moduleSpecifier.text
          if (spec === '@angular/material' || spec.startsWith('@angular/material/')) {
            errors.push(`${rel}:${getLineNumber(sf, node.getStart(sf))}: 禁止重新引入 ${spec}`)
          }
        }

        if (
          ts.isCallExpression(node) &&
          node.expression.kind === ts.SyntaxKind.ImportKeyword &&
          node.arguments[0] &&
          ts.isStringLiteral(node.arguments[0])
        ) {
          const spec = node.arguments[0].text
          if (spec === '@angular/material' || spec.startsWith('@angular/material/')) {
            errors.push(`${rel}:${getLineNumber(sf, node.getStart(sf))}: 禁止动态引入 ${spec}`)
          }
        }

        if (
          ts.isDecorator(node) &&
          ts.isCallExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === 'Component'
        ) {
          componentCount++
          const arg = node.expression.arguments[0]
          let hasOnPush = false
          if (arg && ts.isObjectLiteralExpression(arg)) {
            for (const prop of arg.properties) {
              if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue
              if (prop.name.text === 'changeDetection') {
                const initText = prop.initializer.getText(sf)
                if (/\bChangeDetectionStrategy\.OnPush\b/.test(initText)) {
                  hasOnPush = true
                }
              }
              if (prop.name.text === 'template') {
                const tpl = stripHtmlComments(prop.initializer.getText(sf))
                const legacy = tpl.match(/\*ng(?:If|For|Switch)\b/)
                if (legacy) {
                  errors.push(
                    `${rel}:${getLineNumber(sf, prop.getStart(sf))}: 内联模板禁止回流旧结构指令 ${legacy[0]}`,
                  )
                }
              }
            }
          }
          if (!hasOnPush) {
            errors.push(
              `${rel}:${getLineNumber(sf, node.getStart(sf))}: @Component 必须声明 ChangeDetectionStrategy.OnPush`,
            )
          }
        }

        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
          const methodName = node.expression.name.text
          const receiverText = node.expression.expression.getText(sf)
          if (methodName === 'isInAngularZone') {
            errors.push(
              `${rel}:${getLineNumber(sf, node.getStart(sf))}: 禁止使用 NgZone.isInAngularZone()（不兼容纯 Zoneless）`,
            )
          } else if (
            methodName === 'run' &&
            /(?:^|\.)_?ngZone$|(?:^|\.)zone$/i.test(receiverText) &&
            !ALLOWED_FRAMEWORK_NG_ZONE_RUN_FILES.has(rel)
          ) {
            errors.push(
              `${rel}:${getLineNumber(sf, node.getStart(sf))}: 禁止新增 ${receiverText}.run()，请改用 Signal 或 cdr.markForCheck()`,
            )
          }
        }

        ts.forEachChild(node, visit)
      }

      visit(sf)
    }
  }

  walk(sourceRoot)
  return {componentCount, errors}
}

export function checkEditorPackagePeers(packageJsonPath) {
  const manifest = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
  const peers = manifest.peerDependencies ?? {}
  const errors = []

  if ('@angular/material' in peers) {
    errors.push(`${packageJsonPath}: peerDependencies 禁止回流 @angular/material`)
  }

  for (const pkg of REQUIRED_ANGULAR_PEERS) {
    const range = peers[pkg]
    if (!range) {
      errors.push(`${packageJsonPath}: 缺少必需 peerDependency ${pkg}`)
      continue
    }
    if (!range.includes('>=20.0.0') || !range.includes('<23.0.0')) {
      errors.push(
        `${packageJsonPath}: ${pkg} 版本范围应保持 Angular 20-22 兼容 (>=20.0.0 <23.0.0)，当前为 "${range}"`,
      )
    }
  }

  return {errors}
}

function hasExportModifier(node) {
  return Boolean(
    ts.canHaveModifiers(node) &&
      ts.getModifiers(node)?.some(mod => mod.kind === ts.SyntaxKind.ExportKeyword),
  )
}

/**
 * 检测单个 .d.ts 文件中是否存在被公开类/接口继承或被 declare global 引用、
 * 但自身未导出的 Rollup 重命名声明（如 BlockCraftDoc$1 / ClipboardManager$1）。
 */
export function checkDtsUnexportedRenamedBases(dtsContent, fileLabel = 'index.d.ts') {
  const sf = ts.createSourceFile(fileLabel, dtsContent, ts.ScriptTarget.Latest, true)
  const localRenamedDecls = new Set()
  const exportedNames = new Set()

  for (const stmt of sf.statements) {
    if (
      ts.isClassDeclaration(stmt) ||
      ts.isInterfaceDeclaration(stmt) ||
      ts.isTypeAliasDeclaration(stmt) ||
      ts.isFunctionDeclaration(stmt) ||
      ts.isEnumDeclaration(stmt)
    ) {
      const name = stmt.name?.text
      if (!name) continue
      if (hasExportModifier(stmt)) {
        exportedNames.add(name)
      } else if (/\$\d+$/.test(name)) {
        localRenamedDecls.add(name)
      }
    } else if (ts.isVariableStatement(stmt)) {
      const isExported = hasExportModifier(stmt)
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue
        const name = decl.name.text
        if (isExported) {
          exportedNames.add(name)
        } else if (/\$\d+$/.test(name)) {
          localRenamedDecls.add(name)
        }
      }
    } else if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const spec of stmt.exportClause.elements) {
        exportedNames.add((spec.propertyName ?? spec.name).text)
      }
    }
  }

  const unexportedRenamed = new Set(
    [...localRenamedDecls].filter(name => !exportedNames.has(name)),
  )
  const errors = []
  if (unexportedRenamed.size === 0) return {errors}

  function inspectHeritage(node, ownerName) {
    for (const clause of node.heritageClauses ?? []) {
      for (const expr of clause.types) {
        const baseName = expr.expression.getText(sf)
        if (unexportedRenamed.has(baseName)) {
          errors.push(
            `${fileLabel}:${getLineNumber(sf, expr.getStart(sf))}: 公开声明 ${ownerName} 继承/实现了未导出的重命名符号 ${baseName}`,
          )
        }
      }
    }
  }

  function inspectGlobalScope(node) {
    if (ts.isIdentifier(node) && unexportedRenamed.has(node.text)) {
      errors.push(
        `${fileLabel}:${getLineNumber(sf, node.getStart(sf))}: declare global 引用了未导出的重命名符号 ${node.text}`,
      )
    }
    ts.forEachChild(node, inspectGlobalScope)
  }

  for (const stmt of sf.statements) {
    if ((ts.isClassDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) && stmt.name) {
      const ownerName = stmt.name.text
      if (hasExportModifier(stmt) || exportedNames.has(ownerName)) {
        inspectHeritage(stmt, ownerName)
      }
    } else if (
      ts.isModuleDeclaration(stmt) &&
      (stmt.flags & ts.NodeFlags.GlobalAugmentation) !== 0
    ) {
      inspectGlobalScope(stmt)
    }
  }

  return {errors}
}

export function checkDtsExternalConsumer(rootDir, packageRoot) {
  const pkgJsonPath = path.join(packageRoot, 'package.json')
  assert.ok(existsSync(pkgJsonPath), `未找到发布产物 ${pkgJsonPath}，请先构建 editor`)

  const manifest = JSON.parse(readFileSync(pkgJsonPath, 'utf8'))
  const packageName = manifest.name
  const errors = []
  const dtsFiles = []

  // 1. 校验 package.json exports 中所有 types 文件均存在且无未导出重命名基类/全局泄漏
  const pathsMap = {}
  for (const [subpath, target] of Object.entries(manifest.exports ?? {})) {
    if (subpath === './package.json' || !target || typeof target !== 'object') continue
    if (typeof target.types !== 'string') continue
    const dtsPath = path.resolve(packageRoot, target.types)
    if (!existsSync(dtsPath)) {
      errors.push(`dist/editor exports["${subpath}"].types 缺失文件: ${target.types}`)
      continue
    }
    dtsFiles.push(dtsPath)
    const specifier = subpath === '.' ? packageName : `${packageName}/${subpath.slice(2)}`
    pathsMap[specifier] = [dtsPath]
  }

  // 同时递归扫描 dist/editor 下全部 .d.ts
  function scanDts(dir) {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (['ai-skills', 'assets', 'themes', 'node_modules'].includes(entry.name)) continue
        scanDts(fullPath)
        continue
      }
      if (!entry.name.endsWith('.d.ts')) continue
      const rel = path.relative(packageRoot, fullPath).split(path.sep).join('/')
      const {errors: fileErrors} = checkDtsUnexportedRenamedBases(
        readFileSync(fullPath, 'utf8'),
        rel,
      )
      errors.push(...fileErrors)
    }
  }
  scanDts(packageRoot)

  // 2. 真实外部消费者 declaration emit 检查（专门捕捉 TS4023/TS4058/TS4029/TS2742 私有名称泄漏）
  const virtualFileName = path.join(rootDir, '__blockcraft_dts_consumer_check__.ts')
  const virtualConsumerSource = `
import {
  BLOCKCRAFT_COLOR_ICONS,
  BlockCraftDoc,
  ClipboardManager,
  CoreBlockCraftDoc,
  CoreClipboardManager,
  provideBlockCraftIcons,
  registerBlockCraftIcons,
  type DocConfig,
} from '${packageName}';

export type ConsumerGlobalDoc = BlockCraft.Doc;
export class ConsumerDerivedDoc extends BlockCraftDoc {}
export class ConsumerDerivedCoreDoc extends CoreBlockCraftDoc {}
export class ConsumerDerivedClipboard extends ClipboardManager {}
export class ConsumerDerivedCoreClipboard extends CoreClipboardManager {}

export function createConsumerDoc(config: DocConfig): BlockCraftDoc {
  return new BlockCraftDoc(config);
}

export function getConsumerClipboard(doc: BlockCraftDoc) {
  return doc.clipboard;
}

export function getBlockCraftIconProviders() {
  return {
    icons: BLOCKCRAFT_COLOR_ICONS,
    providers: provideBlockCraftIcons(),
    register: registerBlockCraftIcons,
  };
}
`.trimStart()

  const compilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    declaration: true,
    emitDeclarationOnly: true,
    skipLibCheck: true,
    experimentalDecorators: true,
    baseUrl: rootDir,
    paths: pathsMap,
  }

  const host = ts.createCompilerHost(compilerOptions, true)
  const originalGetSourceFile = host.getSourceFile.bind(host)
  const originalFileExists = host.fileExists.bind(host)
  const originalReadFile = host.readFile.bind(host)

  host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) => {
    if (path.resolve(fileName) === path.resolve(virtualFileName)) {
      return ts.createSourceFile(fileName, virtualConsumerSource, languageVersion, true)
    }
    return originalGetSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile)
  }
  host.fileExists = fileName =>
    path.resolve(fileName) === path.resolve(virtualFileName) || originalFileExists(fileName)
  host.readFile = fileName =>
    path.resolve(fileName) === path.resolve(virtualFileName)
      ? virtualConsumerSource
      : originalReadFile(fileName)
  host.writeFile = () => {}

  const program = ts.createProgram([virtualFileName], compilerOptions, host)
  const virtualSf = program.getSourceFile(virtualFileName)
  const semanticDiagnostics = program.getSemanticDiagnostics(virtualSf)
  const emitResult = program.emit(virtualSf)
  const allDiagnostics = [...semanticDiagnostics, ...emitResult.diagnostics]

  for (const diag of allDiagnostics) {
    const message = ts.flattenDiagnosticMessageText(diag.messageText, '\n')
    const loc =
      diag.file && diag.start !== undefined
        ? `${path.relative(rootDir, diag.file.fileName)}:${getLineNumber(diag.file, diag.start)}`
        : 'dts-consumer'
    errors.push(`${loc}: TS${diag.code} ${message}`)
  }

  return {entryCount: dtsFiles.length, errors}
}

export function runGate(rootDir = workspaceRoot, packageRootArg = 'dist/editor') {
  const sourceRoot = path.join(rootDir, 'packages', 'editor')
  const packageJsonPath = path.join(sourceRoot, 'package.json')
  const packageRoot = path.resolve(rootDir, packageRootArg)

  const sourceResult = checkEditorZonelessSource(sourceRoot)
  const peerResult = checkEditorPackagePeers(packageJsonPath)
  const dtsResult = checkDtsExternalConsumer(rootDir, packageRoot)

  const allErrors = [...sourceResult.errors, ...peerResult.errors, ...dtsResult.errors]
  assert.equal(allErrors.length, 0, allErrors.join('\n'))

  console.log(
    `PASS: Zoneless/OnPush 与 DTS 门禁通过 (${sourceResult.componentCount} 组件全 OnPush · 0 旧控制流 · 0 @angular/material · ${dtsResult.entryCount} 个 DTS 入口外部 declaration emit 洁净)`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runGate(workspaceRoot, process.argv[2] ?? 'dist/editor')
}
