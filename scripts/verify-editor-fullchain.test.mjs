import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {dirname, join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {
  EDITOR_E2E_DOMAINS,
  EDITOR_VERIFICATION_SUITES,
  partitionSpecsForExecution,
  resolveSpecDomain,
} from './editor-verification-suites.mjs'
import {
  buildExecutionPlan,
  detectPlaygroundModeFromHtml,
  parseArgs,
  parseVitestOutput,
  parseNodeTestOutput,
  renderMarkdownReport,
  resolvePlaywrightChromium,
  shouldInjectPlaywrightChromiumPath,
  summarizePlaywrightReports,
} from './verify-editor-fullchain.mjs'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))

test('所有注册的领域和套件 E2E 文件在仓库中均真实存在且无重复', () => {
  const seenInDomains = new Set()
  for (const [domainId, domain] of Object.entries(EDITOR_E2E_DOMAINS)) {
    assert.ok(domain.specs.length > 0, `领域 ${domainId} 不能为空`)
    for (const spec of domain.specs) {
      assert.ok(existsSync(join(repoRoot, spec)), `领域 ${domainId} 引用了不存在的文件：${spec}`)
      assert.ok(!seenInDomains.has(spec), `文件 ${spec} 在领域注册表中重复声明`)
      seenInDomains.add(spec)
    }
  }

  for (const [suiteId, suite] of Object.entries(EDITOR_VERIFICATION_SUITES)) {
    const specs = suite.resolveSpecs(repoRoot)
    assert.ok(specs.length > 0, `套件 ${suiteId} 不能为空`)
    for (const spec of specs) {
      assert.ok(existsSync(join(repoRoot, spec)), `套件 ${suiteId} 引用了不存在的文件：${spec}`)
    }
  }
})

test('parseArgs 与 buildExecutionPlan 正确拆分并行与隔离协同批次', () => {
  const options = parseArgs(['--suite', 'core', '--browser', 'chromium', '--workers=3', '--skip-build'])
  const plan = buildExecutionPlan(options, repoRoot)

  assert.equal(plan.stages.buildAndGates, false)
  assert.equal(plan.stages.unitEditor, true)
  assert.equal(plan.stages.e2e, true)
  assert.equal(plan.zoneless, true)
  assert.equal(plan.playgroundMode, 'zoneless')
  assert.equal(plan.workers, 3)
  assert.equal(plan.e2e.missingSpecs.length, 0)
  assert.ok(plan.e2e.parallelSpecs.length > 30)
  assert.ok(plan.e2e.isolatedSpecs.includes('e2e/collaboration-input.spec.ts'))
  assert.ok(plan.e2e.isolatedSpecs.includes('e2e/awareness-cursor-performance.spec.ts'))

  const byDomain = buildExecutionPlan(parseArgs(['--domain', 'ime,collab', '--only', 'e2e']), repoRoot)
  assert.equal(byDomain.stages.buildAndGates, false)
  assert.equal(byDomain.stages.unitEditor, false)
  assert.equal(byDomain.stages.e2e, true)
  assert.equal(byDomain.suite, 'domains:ime,collab')
  assert.equal(partitionSpecsForExecution(byDomain.e2e.isolatedSpecs).parallel.length, 0)

  const zonelessPlan = buildExecutionPlan(parseArgs(['--suite', 'zoneless']), repoRoot)
  assert.equal(zonelessPlan.zoneless, true)
  assert.equal(zonelessPlan.playgroundMode, 'zoneless')
  assert.equal(zonelessPlan.stages.buildPlaygroundZoneless, true)
  assert.ok(zonelessPlan.e2e.parallelSpecs.includes('e2e/zoneless-compat.spec.ts'))

  const smokeZoneless = buildExecutionPlan(parseArgs(['--suite', 'smoke', '--zoneless']), repoRoot)
  assert.equal(smokeZoneless.zoneless, true)
  assert.equal(smokeZoneless.stages.buildPlaygroundZoneless, true)

  const zonelessOverride = buildExecutionPlan(parseArgs(['--suite', 'zoneless', '--no-zoneless']), repoRoot)
  assert.equal(zonelessOverride.zoneless, false)
  assert.equal(zonelessOverride.playgroundMode, 'zone')
})

test('detectPlaygroundModeFromHtml 准确区分 Zone.js 与纯 Zoneless 页面', () => {
  assert.equal(
    detectPlaygroundModeFromHtml('<html><body><script src="polyfills.js" type="module"></script><script src="main.js" type="module"></script></body></html>'),
    'zone',
  )
  assert.equal(
    detectPlaygroundModeFromHtml('<html><body><script src="runtime.js" type="module"></script><script src="main.js" type="module"></script></body></html>'),
    'zoneless',
  )
  assert.equal(detectPlaygroundModeFromHtml('<html><body>empty</body></html>'), 'unknown')
})

test('parseVitestOutput 准确提取通过数、失败数、失败用例、错误数及加载错误', () => {
  const passSample = [
    ' Test Files  427 passed (427)',
    '      Tests  5403 passed (5403)',
    '   Start at  09:56:57',
    '   Duration  30.41s',
  ].join('\n')
  const passParsed = parseVitestOutput(passSample)
  assert.equal(passParsed.total, 5403)
  assert.equal(passParsed.passed, 5403)
  assert.equal(passParsed.failed, 0)
  assert.equal(passParsed.errors, 0)
  assert.equal(passParsed.loadError, null)

  const failSample = [
    ' FAIL  |chromium| packages/editor/foo.spec.ts > BlockCraftDoc > fails cleanly',
    'AssertionError: expected true to be false',
    ' ❯ packages/editor/foo.spec.ts:12:5',
    ' Test Files  1 failed | 426 passed (427)',
    '      Tests  1 failed | 5401 passed | 1 skipped (5403)',
    '     Errors  2 errors',
  ].join('\n')
  const parsed = parseVitestOutput(failSample)
  assert.equal(parsed.total, 5403)
  assert.equal(parsed.passed, 5401)
  assert.equal(parsed.failed, 1)
  assert.equal(parsed.skipped, 1)
  assert.equal(parsed.errors, 2)
  assert.equal(parsed.failures.length, 1)
  assert.equal(parsed.failures[0].title, 'packages/editor/foo.spec.ts > BlockCraftDoc > fails cleanly')
  assert.match(parsed.failures[0].error, /expected true to be false/)

  const loadErr = parseVitestOutput(
    'Error: Failed to import test file /repo/packages/editor/a.spec.ts\nCaused by: Error: Could not resolve "@angular/animations/browser"',
  )
  assert.match(loadErr.loadError ?? '', /Failed to import test file/)

  const tapStats = parseNodeTestOutput('1..23\n# tests 23\n# pass 23\n# fail 0\n# skipped 0\n')
  assert.deepEqual(tapStats, {total: 23, passed: 23, failed: 0, skipped: 0})
})

test('summarizePlaywrightReports 与 renderMarkdownReport 正确按域汇总并输出失败明细', () => {
  const summary = summarizePlaywrightReports([
    {
      suites: [
        {
          title: 'typing-format.spec.ts',
          file: 'typing-format.spec.ts',
          specs: [
            {
              title: 'keeps bold mark',
              file: 'typing-format.spec.ts',
              tests: [{projectName: 'chromium', status: 'expected', results: [{status: 'passed', duration: 1200}]}],
            },
          ],
        },
        {
          title: 'collaboration-input.spec.ts',
          file: 'collaboration-input.spec.ts',
          specs: [
            {
              title: 'syncs concurrent edits',
              file: 'collaboration-input.spec.ts',
              tests: [
                {
                  projectName: 'chromium',
                  status: 'unexpected',
                  results: [{status: 'failed', duration: 4500, error: {message: 'Timeout waiting for sync'}}],
                },
              ],
            },
          ],
        },
      ],
    },
  ])

  assert.equal(resolveSpecDomain('typing-format.spec.ts'), 'editing')
  assert.equal(summary.totals.total, 2)
  assert.equal(summary.totals.passed, 1)
  assert.equal(summary.totals.failed, 1)
  assert.equal(summary.failures.length, 1)
  assert.equal(summary.failures[0].domain, 'collab')

  const md = renderMarkdownReport({
    runId: 'run-test',
    passed: false,
    durationMs: 5700,
    environment: {
      branch: 'refactor',
      headSha: 'abc1234',
      dirtyCount: 0,
      editorVersion: '0.12.38',
      nodeVersion: 'v22.19.0',
      pnpmVersion: '9.12.3',
      platform: 'darwin',
      arch: 'arm64',
      ports: {playground8081: false, yWebsocket12345: true},
    },
    plan: {suite: 'core', browser: 'chromium'},
    stages: [
      {
        id: 'e2e',
        label: 'Playwright E2E',
        status: 'failed',
        durationMs: 5700,
        summary: '1/2 通过 · 1 失败',
        logFile: 'logs/05a-e2e-parallel.log',
        failures: summary.failures,
      },
    ],
    e2eSummary: summary,
  })

  assert.match(md, /BlockCraft 编辑器全链路验证报告/)
  assert.match(md, /syncs concurrent edits/)
  assert.match(md, /Timeout waiting for sync/)
})

test('resolvePlaywrightChromium 正确回退到可用浏览器并拒绝无效环境变量路径', () => {
  const detected = resolvePlaywrightChromium(repoRoot, {})
  assert.ok(
    [
      'playwright-bundled',
      'playwright-cached-headless-shell',
      'playwright-cached-fallback',
      'system-chrome-fallback',
      'missing',
    ].includes(
      detected.source,
    ),
  )
  assert.equal(shouldInjectPlaywrightChromiumPath('playwright-cached-headless-shell'), true)
  assert.equal(shouldInjectPlaywrightChromiumPath('playwright-cached-fallback'), true)
  assert.equal(shouldInjectPlaywrightChromiumPath('system-chrome-fallback'), true)
  assert.equal(shouldInjectPlaywrightChromiumPath('playwright-bundled'), false)
  assert.equal(shouldInjectPlaywrightChromiumPath('env'), false)
  assert.throws(
    () =>
      resolvePlaywrightChromium(repoRoot, {
        PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: '/nonexistent/chrome/binary',
      }),
    /指向的路径不存在/,
  )
})
