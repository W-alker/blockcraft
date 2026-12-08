import {execFileSync, spawn} from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import {createRequire} from 'node:module'
import net from 'node:net'
import os from 'node:os'
import {dirname, join, resolve} from 'node:path'
import process from 'node:process'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {
  EDITOR_E2E_DOMAINS,
  EDITOR_VERIFICATION_SUITES,
  normalizeSpecPath,
  partitionSpecsForExecution,
  resolveSpecDomain,
  uniqueSpecs,
} from './editor-verification-suites.mjs'

const __filename = fileURLToPath(import.meta.url)
const defaultRepoRoot = dirname(dirname(__filename))

const VALID_BROWSERS = new Set(['chromium', 'firefox', 'webkit', 'all'])
const VALID_ONLY_STAGES = new Set(['build', 'unit', 'e2e'])

export function parseArgs(argv) {
  const options = {
    suite: 'core',
    domains: [],
    browser: 'chromium',
    workers: 2,
    retries: 0,
    zoneless: false,
    only: null,
    skipBuild: false,
    skipUnit: false,
    skipE2e: false,
    skipAgentUnit: false,
    failFast: false,
    list: false,
    plan: false,
    help: false,
    outputDir: null,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => {
      const value = argv[++i]
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`选项 ${arg} 缺少参数值`)
      }
      return value
    }

    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--list') {
      options.list = true
    } else if (arg === '--plan') {
      options.plan = true
    } else if (arg === '--suite') {
      options.suite = next()
    } else if (arg.startsWith('--suite=')) {
      options.suite = arg.slice('--suite='.length)
    } else if (arg === '--domain') {
      options.domains.push(
        ...next()
          .split(',')
          .map(item => item.trim())
          .filter(Boolean),
      )
    } else if (arg.startsWith('--domain=')) {
      options.domains.push(
        ...arg
          .slice('--domain='.length)
          .split(',')
          .map(item => item.trim())
          .filter(Boolean),
      )
    } else if (arg === '--browser') {
      options.browser = next()
    } else if (arg.startsWith('--browser=')) {
      options.browser = arg.slice('--browser='.length)
    } else if (arg === '--workers') {
      options.workers = parsePositiveInt(next(), '--workers')
    } else if (arg.startsWith('--workers=')) {
      options.workers = parsePositiveInt(
        arg.slice('--workers='.length),
        '--workers',
      )
    } else if (arg === '--retries') {
      options.retries = parseNonNegativeInt(next(), '--retries')
    } else if (arg.startsWith('--retries=')) {
      options.retries = parseNonNegativeInt(
        arg.slice('--retries='.length),
        '--retries',
      )
    } else if (arg === '--zoneless') {
      options.zoneless = true
    } else if (arg === '--no-zoneless') {
      options.zoneless = false
    } else if (arg === '--only') {
      options.only = next()
    } else if (arg.startsWith('--only=')) {
      options.only = arg.slice('--only='.length)
    } else if (arg === '--skip-build') {
      options.skipBuild = true
    } else if (arg === '--skip-unit') {
      options.skipUnit = true
    } else if (arg === '--skip-e2e') {
      options.skipE2e = true
    } else if (arg === '--skip-agent-unit') {
      options.skipAgentUnit = true
    } else if (arg === '--fail-fast') {
      options.failFast = true
    } else if (arg === '--output') {
      options.outputDir = next()
    } else if (arg.startsWith('--output=')) {
      options.outputDir = arg.slice('--output='.length)
    } else {
      throw new Error(`未知选项：${arg}（使用 --help 查看帮助）`)
    }
  }

  if (!EDITOR_VERIFICATION_SUITES[options.suite]) {
    throw new Error(
      `未知套件 "${options.suite}"，可选值：${Object.keys(EDITOR_VERIFICATION_SUITES).join(', ')}`,
    )
  }
  if (options.suite === 'zoneless' && !argv.includes('--no-zoneless')) {
    options.zoneless = true
  }
  for (const domain of options.domains) {
    if (!EDITOR_E2E_DOMAINS[domain]) {
      throw new Error(
        `未知领域 "${domain}"，可选值：${Object.keys(EDITOR_E2E_DOMAINS).join(', ')}`,
      )
    }
  }
  if (!VALID_BROWSERS.has(options.browser)) {
    throw new Error(
      `未知浏览器 "${options.browser}"，可选值：chromium, firefox, webkit, all`,
    )
  }
  if (options.only && !VALID_ONLY_STAGES.has(options.only)) {
    throw new Error(
      `未知 --only 阶段 "${options.only}"，可选值：build, unit, e2e`,
    )
  }

  return options
}

function parsePositiveInt(raw, flagName) {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${flagName} 必须是正整数，收到：${raw}`)
  }
  return value
}

function parseNonNegativeInt(raw, flagName) {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${flagName} 必须是非负整数，收到：${raw}`)
  }
  return value
}

export function resolveSuiteSpecs(options, repoRoot = defaultRepoRoot) {
  if (options.domains.length > 0) {
    return uniqueSpecs(
      options.domains.flatMap(domain => EDITOR_E2E_DOMAINS[domain].specs),
    )
  }
  return uniqueSpecs(EDITOR_VERIFICATION_SUITES[options.suite].resolveSpecs(repoRoot))
}

export function buildExecutionPlan(options, repoRoot = defaultRepoRoot) {
  const runBuild = options.only ? options.only === 'build' : !options.skipBuild
  const runUnit = options.only ? options.only === 'unit' : !options.skipUnit
  const runE2e = options.only ? options.only === 'e2e' : !options.skipE2e

  const specs = runE2e ? resolveSuiteSpecs(options, repoRoot) : []
  const missingSpecs = specs.filter(spec => !existsSync(join(repoRoot, spec)))
  const batches = partitionSpecsForExecution(specs)
  const scriptTests = discoverScriptTests(repoRoot)

  return {
    suite: options.domains.length > 0 ? `domains:${options.domains.join(',')}` : options.suite,
    domains: [...options.domains],
    browser: options.browser,
    workers: options.workers,
    retries: options.retries,
    zoneless: Boolean(options.zoneless),
    playgroundMode: options.zoneless ? 'zoneless' : 'zone',
    failFast: options.failFast,
    stages: {
      buildAndGates: runBuild,
      buildPlaygroundZoneless: runBuild && Boolean(options.zoneless),
      unitEditor: runUnit,
      unitAgent: runUnit && !options.skipAgentUnit,
      unitScripts: runUnit && scriptTests.length > 0,
      e2e: runE2e,
    },
    scriptTests,
    e2e: {
      totalSpecs: specs.length,
      parallelSpecs: batches.parallel,
      isolatedSpecs: batches.isolated,
      missingSpecs,
    },
  }
}

export function discoverScriptTests(repoRoot = defaultRepoRoot) {
  const scriptsDir = join(repoRoot, 'scripts')
  if (!existsSync(scriptsDir)) return []
  return readdirSync(scriptsDir)
    .filter(name => name.endsWith('.test.mjs'))
    .sort()
    .map(name => `scripts/${name}`)
}

export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return String(text).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '')
}

export function parseKarmaOutput(rawOutput) {
  const clean = stripAnsi(rawOutput)
  const lines = clean.split('\n')

  let total = 0
  let executed = 0
  let passed = 0
  let failed = 0
  let skipped = 0
  let unexecuted = 0
  let loadError = null
  const disconnected = /\bDISCONNECTED\b|Disconnected .* reconnect failed/i.test(clean)

  const totalMatch = clean.match(
    /TOTAL:\s*(?:(\d+)\s+FAILED,\s*)?(\d+)\s+SUCCESS/i,
  )
  if (totalMatch) {
    failed = totalMatch[1] ? Number(totalMatch[1]) : 0
    passed = Number(totalMatch[2])
    executed = passed + failed
    total = executed
  } else {
    const execMatches = [
      ...clean.matchAll(
        /Executed\s+(\d+)\s+of\s+(\d+)(?:\s+\((\d+)\s+FAILED\))?(?:\s+\(skipped\s+(\d+)\))?/g,
      ),
    ]
    const last = execMatches.at(-1)
    if (last) {
      executed = Number(last[1])
      total = Number(last[2])
      failed = last[3] ? Number(last[3]) : 0
      skipped = last[4] ? Number(last[4]) : 0
      passed = Math.max(0, executed - failed)
      unexecuted = Math.max(0, total - executed - skipped)
    }
  }

  const skippedMatch = clean.match(/\(skipped\s+(\d+)\)/i)
  if (skippedMatch) {
    skipped = Number(skippedMatch[1])
  }

  const moduleErrorLine = lines.find(line =>
    /Module not found:|Error: Found \d+ load error/i.test(line),
  )
  if (moduleErrorLine) {
    loadError = moduleErrorLine.trim()
  }

  const failures = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    const failMatch = line.match(
      /^Chrome Headless[^)]+\)\s+(.+?)\s+FAILED$/,
    )
    if (!failMatch) continue
    const title = failMatch[1].trim()
    const detailLines = []
    for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
      const candidate = lines[j].trim()
      if (!candidate) continue
      if (
        /^Chrome Headless/.test(candidate) ||
        /^TOTAL:/.test(candidate)
      ) {
        break
      }
      detailLines.push(candidate)
      if (detailLines.length >= 2) break
    }
    failures.push({
      title,
      error: detailLines.join(' | ') || 'Karma assertion failed',
    })
  }

  return {
    total,
    executed,
    passed,
    failed,
    skipped,
    unexecuted,
    disconnected,
    loadError,
    failures,
  }
}

export function parseNodeTestOutput(rawOutput) {
  const clean = stripAnsi(rawOutput)
  const readMetric = name => {
    const matches = [
      ...clean.matchAll(new RegExp(`(?:^|\\n)\\s*(?:ℹ|#)\\s+${name}\\s+(\\d+)`, 'g')),
    ]
    return matches.reduce((sum, match) => sum + Number(match[1]), 0)
  }
  const total = readMetric('tests')
  const passed = readMetric('pass')
  const failed = readMetric('fail')
  const skipped = readMetric('skipped')
  return {total, passed, failed, skipped}
}

export function summarizePlaywrightReports(reports) {
  const byDomain = new Map()
  const bySpec = new Map()
  const failures = []
  const totals = {
    total: 0,
    passed: 0,
    failed: 0,
    flaky: 0,
    skipped: 0,
    durationMs: 0,
  }

  const ensureBucket = (map, key, extra = {}) => {
    if (!map.has(key)) {
      map.set(key, {
        ...extra,
        total: 0,
        passed: 0,
        failed: 0,
        flaky: 0,
        skipped: 0,
        durationMs: 0,
      })
    }
    return map.get(key)
  }

  const visitSuite = (suite, parentTitles, inheritedFile) => {
    const file = suite.file || inheritedFile || ''
    const nextTitles = suite.title ? [...parentTitles, suite.title] : parentTitles

    for (const spec of suite.specs ?? []) {
      const specFile = normalizeSpecPath(spec.file || file || 'unknown')
      const domain = resolveSpecDomain(specFile)
      const domainBucket = ensureBucket(byDomain, domain, {
        domain,
        label: EDITOR_E2E_DOMAINS[domain]?.label ?? domain,
      })
      const specBucket = ensureBucket(bySpec, specFile, {
        file: specFile,
        domain,
      })

      for (const testItem of spec.tests ?? []) {
        const results = testItem.results ?? []
        const durationMs = results.reduce(
          (sum, item) => sum + (Number(item.duration) || 0),
          0,
        )
        const outcome = testItem.status ?? classifyPlaywrightResults(results)

        totals.total++
        totals.durationMs += durationMs
        domainBucket.total++
        domainBucket.durationMs += durationMs
        specBucket.total++
        specBucket.durationMs += durationMs

        if (outcome === 'expected') {
          totals.passed++
          domainBucket.passed++
          specBucket.passed++
        } else if (outcome === 'flaky') {
          totals.flaky++
          domainBucket.flaky++
          specBucket.flaky++
        } else if (outcome === 'skipped') {
          totals.skipped++
          domainBucket.skipped++
          specBucket.skipped++
        } else {
          totals.failed++
          domainBucket.failed++
          specBucket.failed++
          const lastResult = results.at(-1)
          const rawError =
            lastResult?.error?.message ||
            lastResult?.errors?.[0]?.message ||
            lastResult?.error?.value ||
            `Test ended with status "${lastResult?.status ?? outcome}"`
          failures.push({
            file: specFile,
            domain,
            browser: testItem.projectName ?? 'unknown',
            title: [...nextTitles.slice(1), spec.title].filter(Boolean).join(' > '),
            durationMs,
            error: firstMeaningfulLines(stripAnsi(rawError), 3),
          })
        }
      }
    }

    for (const child of suite.suites ?? []) {
      visitSuite(child, nextTitles, file)
    }
  }

  for (const report of reports) {
    if (!report) continue
    for (const suite of report.suites ?? []) {
      visitSuite(suite, [], suite.file || '')
    }
  }

  const domains = [...byDomain.values()].sort((a, b) =>
    a.domain.localeCompare(b.domain),
  )
  const specs = [...bySpec.values()].sort((a, b) => b.durationMs - a.durationMs)
  const slowestSpecs = specs.slice(0, 10)

  return {
    totals,
    domains,
    specs,
    slowestSpecs,
    failures,
  }
}

function classifyPlaywrightResults(results) {
  if (!results.length) return 'skipped'
  const statuses = results.map(item => item.status)
  if (statuses.every(status => status === 'skipped')) return 'skipped'
  if (statuses.at(-1) === 'passed') {
    return statuses.some(status => status !== 'passed') ? 'flaky' : 'expected'
  }
  return 'unexpected'
}

function firstMeaningfulLines(text, maxLines) {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .slice(0, maxLines)
    .join(' | ')
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0s'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  const min = Math.floor(sec / 60)
  const rem = (sec % 60).toFixed(1)
  return `${min}m ${rem}s`
}

export function renderMarkdownReport(report) {
  const lines = []
  lines.push(`# BlockCraft 编辑器全链路验证报告`)
  lines.push('')
  lines.push(`- **Run ID**: \`${report.runId}\``)
  lines.push(`- **结论**: ${report.passed ? '✅ PASS' : '❌ FAILED'}`)
  lines.push(`- **套件**: \`${report.plan.suite}\` | **模式**: \`${report.plan.playgroundMode === 'zoneless' ? 'Zoneless (无 Zone.js)' : 'Zone.js'}\` | **浏览器**: \`${report.plan.browser}\` | **总耗时**: ${formatDuration(report.durationMs)}`)
  lines.push(`- **Git**: \`${report.environment.branch}@${report.environment.headSha}\`（未提交改动 ${report.environment.dirtyCount} 项） | \`@ccc/blockcraft@${report.environment.editorVersion}\``)
  lines.push(`- **运行环境**: Node \`${report.environment.nodeVersion}\` · pnpm \`${report.environment.pnpmVersion}\` · ${report.environment.platform}/${report.environment.arch}`)
  lines.push(`- **端口预检**: Playground(8081)=${report.environment.ports.playground8081 ? '已占用(复用)' : '空闲(自动拉起)'} · y-websocket(12345)=${report.environment.ports.yWebsocket12345 ? '已占用(复用)' : '空闲(自动拉起)'}`)
  lines.push('')
  lines.push('## 1. 分阶段结果总览')
  lines.push('')
  lines.push('| 阶段 | 状态 | 统计 | 耗时 | 日志 |')
  lines.push('| :--- | :---: | :--- | ---: | :--- |')
  for (const stage of report.stages) {
    const icon =
      stage.status === 'passed'
        ? '✅ PASS'
        : stage.status === 'skipped'
          ? '⏭️ SKIP'
          : '❌ FAIL'
    lines.push(
      `| ${stage.label} | ${icon} | ${stage.summary} | ${formatDuration(stage.durationMs)} | ${stage.logFile ? `\`${stage.logFile}\`` : '-'} |`,
    )
  }

  if (report.e2eSummary && report.e2eSummary.domains.length > 0) {
    lines.push('')
    lines.push('## 2. E2E 分领域通过率')
    lines.push('')
    lines.push('| 领域 | 说明 | 用例总数 | 通过 | 失败 | Flaky | 跳过 | 耗时 |')
    lines.push('| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |')
    for (const domain of report.e2eSummary.domains) {
      lines.push(
        `| \`${domain.domain}\` | ${domain.label} | ${domain.total} | ${domain.passed} | ${domain.failed} | ${domain.flaky} | ${domain.skipped} | ${formatDuration(domain.durationMs)} |`,
      )
    }
  }

  if (report.e2eSummary && report.e2eSummary.slowestSpecs.length > 0) {
    lines.push('')
    lines.push('## 3. 最慢 E2E 文件 Top 10')
    lines.push('')
    lines.push('| 文件 | 领域 | 用例数 | 失败 | 耗时 |')
    lines.push('| :--- | :--- | ---: | ---: | ---: |')
    for (const spec of report.e2eSummary.slowestSpecs) {
      lines.push(
        `| \`${spec.file}\` | \`${spec.domain}\` | ${spec.total} | ${spec.failed} | ${formatDuration(spec.durationMs)} |`,
      )
    }
  }

  const allFailures = []
  for (const stage of report.stages) {
    if (stage.failures && stage.failures.length > 0) {
      allFailures.push({stage: stage.label, items: stage.failures})
    }
  }

  if (allFailures.length > 0) {
    lines.push('')
    lines.push('## 4. 失败项明细')
    for (const group of allFailures) {
      lines.push('')
      lines.push(`### ${group.stage}（${group.items.length} 项）`)
      lines.push('')
      for (const item of group.items) {
        const location = item.file ? `\`${item.file}\` ` : ''
        const browserTag = item.browser ? `[${item.browser}] ` : ''
        lines.push(`- ${browserTag}${location}**${item.title}**`)
        if (item.error) {
          lines.push(`  - 错误：\`${item.error.replace(/`/g, "'")}\``)
        }
      }
    }
  }

  lines.push('')
  return lines.join('\n')
}

function resolveSystemChromeCandidates() {
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ]
  }
  if (process.platform === 'win32') {
    return [
      process.env.LOCALAPPDATA &&
        join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      process.env.PROGRAMFILES &&
        join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      process.env['PROGRAMFILES(X86)'] &&
        join(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ].filter(Boolean)
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]
}

function resolveChromeBin(env) {
  if (env.CHROME_BIN && existsSync(env.CHROME_BIN)) return env.CHROME_BIN
  return (
    resolveCachedPlaywrightChromium(env) ??
    resolveSystemChromeCandidates().find(candidate => existsSync(candidate)) ??
    null
  )
}

function resolvePlaywrightCacheDir(env) {
  return env.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== '0'
    ? env.PLAYWRIGHT_BROWSERS_PATH
    : process.platform === 'darwin'
      ? join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
      : process.platform === 'win32'
        ? join(env.LOCALAPPDATA || join(os.homedir(), 'AppData', 'Local'), 'ms-playwright')
        : join(os.homedir(), '.cache', 'ms-playwright')
}

function resolveCachedPlaywrightHeadlessShell(env) {
  const cacheDir = resolvePlaywrightCacheDir(env)
  if (!existsSync(cacheDir)) return null

  const shellDirs = readdirSync(cacheDir)
    .filter(name => /^chromium_headless_shell-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))

  const relCandidates =
    process.platform === 'darwin'
      ? [
          join('chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
          join('chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
          join('chrome-mac', 'headless_shell'),
        ]
      : process.platform === 'win32'
        ? [
            join('chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
            join('chrome-win', 'headless_shell.exe'),
          ]
        : [
            join('chrome-headless-shell-linux64', 'chrome-headless-shell'),
            join('chrome-linux', 'headless_shell'),
          ]

  for (const dir of shellDirs) {
    for (const rel of relCandidates) {
      const candidate = join(cacheDir, dir, rel)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

function resolveCachedPlaywrightChromium(env) {
  const cacheDir = resolvePlaywrightCacheDir(env)
  if (!existsSync(cacheDir)) return null

  const chromiumDirs = readdirSync(cacheDir)
    .filter(name => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))

  const relCandidates =
    process.platform === 'darwin'
      ? [
          join('chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
          join('chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
          join('chrome-mac', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
          join('chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        ]
      : process.platform === 'win32'
        ? [join('chrome-win', 'chrome.exe'), join('chrome-win64', 'chrome.exe')]
        : [join('chrome-linux', 'chrome'), join('chrome-linux64', 'chrome')]

  for (const dir of chromiumDirs) {
    for (const rel of relCandidates) {
      const candidate = join(cacheDir, dir, rel)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

export function shouldInjectPlaywrightChromiumPath(source) {
  return (
    source === 'playwright-cached-headless-shell' ||
    source === 'playwright-cached-fallback' ||
    source === 'system-chrome-fallback'
  )
}

export function resolvePlaywrightChromium(repoRoot, env) {
  if (env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    if (!existsSync(env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)) {
      throw new Error(
        `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH 指向的路径不存在：${env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}`,
      )
    }
    return {path: env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, source: 'env'}
  }
  try {
    const req = createRequire(join(repoRoot, 'package.json'))
    const {chromium} = req('@playwright/test')
    const bundled = chromium.executablePath()
    if (bundled && existsSync(bundled)) {
      return {path: bundled, source: 'playwright-bundled'}
    }
  } catch {
    // Fallback below.
  }
  const cachedShell = resolveCachedPlaywrightHeadlessShell(env)
  if (cachedShell) {
    return {path: cachedShell, source: 'playwright-cached-headless-shell'}
  }
  const cached = resolveCachedPlaywrightChromium(env)
  if (cached) {
    return {path: cached, source: 'playwright-cached-fallback'}
  }
  const systemChrome = resolveChromeBin(env)
  if (systemChrome) {
    return {path: systemChrome, source: 'system-chrome-fallback'}
  }
  return {path: null, source: 'missing'}
}

function checkTcpPort(host, port, timeoutMs = 800) {
  return new Promise(resolvePort => {
    const socket = net.createConnection({host, port})
    let settled = false
    const done = open => {
      if (settled) return
      settled = true
      socket.destroy()
      resolvePort(open)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

async function waitForHttpReady(url, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return true
    } catch {
      // Server still booting.
    }
    await new Promise(r => setTimeout(r, 1000))
  }
  return false
}

function safeExec(command, args, cwd) {
  try {
    return execFileSync(command, args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()
  } catch {
    return 'unknown'
  }
}

async function collectEnvironment(repoRoot, env) {
  const editorPkg = JSON.parse(
    readFileSync(join(repoRoot, 'packages', 'editor', 'package.json'), 'utf8'),
  )
  const dirtyOutput = safeExec('git', ['status', '--short'], repoRoot)
  const dirtyCount = dirtyOutput && dirtyOutput !== 'unknown'
    ? dirtyOutput.split('\n').filter(Boolean).length
    : 0
  const [playground8081, yWebsocket12345] = await Promise.all([
    checkTcpPort('127.0.0.1', 8081),
    checkTcpPort('127.0.0.1', 12345),
  ])

  return {
    branch: safeExec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot),
    headSha: safeExec('git', ['rev-parse', '--short', 'HEAD'], repoRoot),
    dirtyCount,
    editorVersion: editorPkg.version,
    nodeVersion: process.version,
    pnpmVersion: safeExec('pnpm', ['-v'], repoRoot),
    platform: process.platform,
    arch: process.arch,
    chromeBin: resolveChromeBin(env),
    playwrightChromium: resolvePlaywrightChromium(repoRoot, env),
    ports: {
      playground8081,
      yWebsocket12345,
    },
  }
}

function runProcessCapture(command, args, {cwd, env, logPath, streamOutput = true}) {
  return new Promise((resolveRun, rejectRun) => {
    const startedAt = Date.now()
    const chunks = []
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', chunk => {
      chunks.push(chunk)
      if (streamOutput) process.stdout.write(chunk)
    })
    child.stderr.on('data', chunk => {
      chunks.push(chunk)
      if (streamOutput) process.stderr.write(chunk)
    })
    child.on('error', rejectRun)
    child.on('close', (code, signal) => {
      const output = Buffer.concat(chunks).toString('utf8')
      if (logPath) {
        mkdirSync(dirname(logPath), {recursive: true})
        writeFileSync(logPath, output, 'utf8')
      }
      resolveRun({
        exitCode: code ?? (signal ? 1 : 0),
        signal,
        durationMs: Date.now() - startedAt,
        output,
      })
    })
  })
}

export function detectPlaygroundModeFromHtml(html) {
  const source = String(html ?? '')
  if (/<script\b[^>]*\bsrc=["'][^"']*polyfills(?:\.[^"']+)?\.js["']/i.test(source)) {
    return 'zone'
  }
  if (/<script\b[^>]*\bsrc=["'][^"']*main(?:\.[^"']+)?\.js["']/i.test(source)) {
    return 'zoneless'
  }
  return 'unknown'
}

async function probeRunningPlaygroundMode(url) {
  try {
    const response = await fetch(url)
    if (!response.ok) return 'unknown'
    return detectPlaygroundModeFromHtml(await response.text())
  } catch {
    return 'unknown'
  }
}

async function findAvailablePort(host, startPort, maxAttempts = 20) {
  for (let offset = 0; offset < maxAttempts; offset++) {
    const candidate = startPort + offset
    const inUse = await checkTcpPort(host, candidate)
    if (!inUse) return candidate
  }
  throw new Error(`在 ${startPort}-${startPort + maxAttempts - 1} 范围内未找到空闲端口`)
}

async function startManagedPlayground(repoRoot, env, logPath, zoneless = false, port = 8081) {
  const chunks = []
  const configuration = zoneless ? 'zoneless' : 'development'
  const url = `http://127.0.0.1:${port}`
  const commandArgs =
    port === 8081
      ? [zoneless ? 'playground:zoneless' : 'playground']
      : ['exec', 'ng', 'serve', 'playground', '--configuration', configuration, '--port', String(port), '--host', '127.0.0.1']
  const child = spawn('pnpm', commandArgs, {
    cwd: repoRoot,
    env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', chunk => chunks.push(chunk))
  child.stderr.on('data', chunk => chunks.push(chunk))

  const ready = await waitForHttpReady(url, 120_000)
  if (!ready) {
    stopChildTree(child)
    if (logPath) {
      mkdirSync(dirname(logPath), {recursive: true})
      writeFileSync(logPath, Buffer.concat(chunks).toString('utf8'), 'utf8')
    }
    throw new Error(`托管启动 Playground (${configuration} · ${url}) 超时`)
  }

  const detectedMode = await probeRunningPlaygroundMode(url)
  const expectedMode = zoneless ? 'zoneless' : 'zone'
  if (detectedMode !== 'unknown' && detectedMode !== expectedMode) {
    stopChildTree(child)
    throw new Error(`托管启动 Playground 模式校验失败：期望 ${expectedMode}，实际检测到 ${detectedMode}`)
  }

  return {
    port,
    url,
    stop: () => {
      stopChildTree(child)
      if (logPath) {
        mkdirSync(dirname(logPath), {recursive: true})
        writeFileSync(logPath, Buffer.concat(chunks).toString('utf8'), 'utf8')
      }
    },
  }
}

function stopChildTree(child) {
  if (!child || child.exitCode !== null || child.killed) return
  try {
    if (process.platform !== 'win32' && child.pid) {
      process.kill(-child.pid, 'SIGTERM')
    } else {
      child.kill('SIGTERM')
    }
  } catch {
    // Process already exited.
  }
}

function printHelp() {
  console.log(`
BlockCraft 编辑器分层全链路验证工具

用法:
  node ./scripts/verify-editor-fullchain.mjs [选项]

选项:
  --suite <smoke|zoneless|core|collab|stress|full>  指定 E2E 套件（默认：core）
  --domain <d1,d2,...>                     按领域筛选 E2E（覆盖 --suite 的 E2E 列表）
  --zoneless                               使用纯 Zoneless Playground 配置构建与运行 E2E（--suite zoneless 默认开启）
  --no-zoneless                            强制使用 Zone.js Playground 模式
  --browser <chromium|firefox|webkit|all>  浏览器矩阵（默认：chromium）
  --workers <n>                            普通 E2E 并发数（默认：2；协同用例固定串行隔离）
  --retries <n>                            Playwright 重试次数（默认：0）
  --only <build|unit|e2e>                  仅执行单一阶段
  --skip-build                             跳过构建与边界门禁
  --skip-unit                              跳过单测阶段
  --skip-agent-unit                        跳过 blockcraft-agent 单测
  --skip-e2e                               跳过 Playwright E2E 阶段
  --fail-fast                              任一阶段失败立即中止（默认跑完全部阶段汇总基线）
  --output <dir>                           指定报告输出目录（默认：output/editor-verification/<runId>）
  --list                                   列出全部套件与 10 大核心领域清单
  --plan                                   仅做预检并打印执行计划，不执行测试
  -h, --help                               显示帮助
`.trim())
}

function printCatalog(repoRoot) {
  console.log('=== 可用验证套件 (--suite) ===')
  for (const [id, suite] of Object.entries(EDITOR_VERIFICATION_SUITES)) {
    const specs = uniqueSpecs(suite.resolveSpecs(repoRoot))
    console.log(`  - ${id.padEnd(8)} (${String(specs.length).padStart(3)} specs)  ${suite.label}`)
  }
  console.log('\n=== 核心 E2E 领域 (--domain) ===')
  for (const [id, domain] of Object.entries(EDITOR_E2E_DOMAINS)) {
    const mode = domain.isolated ? '[串行隔离]' : '[支持并行]'
    console.log(`  - ${id.padEnd(18)} (${String(domain.specs.length).padStart(2)} specs) ${mode} ${domain.label}`)
  }
}

export async function runFullChainVerification(argv = process.argv.slice(2), repoRoot = defaultRepoRoot) {
  const options = parseArgs(argv)
  if (options.help) {
    printHelp()
    return 0
  }
  if (options.list) {
    printCatalog(repoRoot)
    return 0
  }

  const plan = buildExecutionPlan(options, repoRoot)
  if (plan.e2e.missingSpecs.length > 0) {
    throw new Error(`套件清单中存在缺失文件：\n${plan.e2e.missingSpecs.join('\n')}`)
  }

  const runtimeEnv = {
    ...process.env,
    PLAYWRIGHT_PLAYGROUND_MODE: options.zoneless ? 'zoneless' : 'development',
  }
  const chromeBin = resolveChromeBin(runtimeEnv)
  if (chromeBin && !runtimeEnv.CHROME_BIN) {
    runtimeEnv.CHROME_BIN = chromeBin
  }
  const pwChromium = resolvePlaywrightChromium(repoRoot, runtimeEnv)
  if (
    (options.browser === 'chromium' || options.browser === 'all') &&
    shouldInjectPlaywrightChromiumPath(pwChromium.source) &&
    pwChromium.path
  ) {
    runtimeEnv.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = pwChromium.path
  }

  const environment = await collectEnvironment(repoRoot, runtimeEnv)

  if (options.plan) {
    console.log(JSON.stringify({environment, plan}, null, 2))
    return 0
  }

  if (
    plan.stages.e2e &&
    (options.browser === 'chromium' || options.browser === 'all') &&
    pwChromium.source === 'missing'
  ) {
    throw new Error(
      '未找到 Playwright Chromium 或系统 Chrome 可执行文件，请运行 `pnpm exec playwright install chromium` 或配置 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH',
    )
  }

  const startedAt = Date.now()
  const runId = `run-${new Date().toISOString().replace(/[:.]/g, '-')}`
  const outputRoot = join(repoRoot, 'output', 'editor-verification')
  const outputDir = options.outputDir ? resolve(repoRoot, options.outputDir) : join(outputRoot, runId)
  const logsDir = join(outputDir, 'logs')
  mkdirSync(logsDir, {recursive: true})

  console.log(`\n=== BlockCraft 编辑器全链路验证 [${runId}] ===`)
  console.log(
    `套件: ${plan.suite} | 模式: ${plan.playgroundMode === 'zoneless' ? 'Zoneless (无 Zone.js)' : 'Zone.js'} | 浏览器: ${plan.browser} | Git: ${environment.branch}@${environment.headSha} | @ccc/blockcraft@${environment.editorVersion}`,
  )
  console.log(
    `端口预检: 8081=${environment.ports.playground8081 ? '复用' : '自动拉起'}, 12345=${environment.ports.yWebsocket12345 ? '复用' : '自动拉起'} | Chromium=${pwChromium.source}`,
  )
  console.log('')

  const stages = []
  let abortedByFailFast = false
  let e2eSummary = null

  const shouldContinue = () => !abortedByFailFast

  // Stage 1: build:editor + boundary & zoneless/DTS gates
  if (plan.stages.buildAndGates && shouldContinue()) {
    console.log('\n[Stage 1] 构建 @ccc/blockcraft 与全部边界/Zoneless/DTS 门禁...')
    const logFile = 'logs/01-build-and-gates.log'
    const res = await runProcessCapture('pnpm', ['build:editor'], {
      cwd: repoRoot,
      env: runtimeEnv,
      logPath: join(outputDir, logFile),
    })
    const clean = stripAnsi(res.output)
    const passCount = (clean.match(/^PASS:/gm) || []).length
    const warningCount = (clean.match(/WARNING:/g) || []).length
    const passed = res.exitCode === 0
    stages.push({
      id: 'build-and-gates',
      label: '构建与边界门禁 (build:editor)',
      status: passed ? 'passed' : 'failed',
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      summary: passed
        ? `15 入口构建通过 · ${passCount} 项门禁 PASS${warningCount ? ` · ${warningCount} 警告` : ''}`
        : `exit=${res.exitCode}`,
      logFile,
      failures: passed
        ? []
        : [{title: 'pnpm build:editor', error: firstMeaningfulLines(clean.split('\n').slice(-20).join('\n'), 3)}],
    })
    if (!passed && options.failFast) abortedByFailFast = true
  }

  // Stage 1b: build:playground:zoneless (only when --zoneless is active)
  if (plan.stages.buildPlaygroundZoneless && shouldContinue()) {
    console.log('\n[Stage 1b] 校验纯 Zoneless Playground 构建 (build:playground:zoneless)...')
    const logFile = 'logs/01b-build-playground-zoneless.log'
    const res = await runProcessCapture('pnpm', ['build:playground:zoneless'], {
      cwd: repoRoot,
      env: runtimeEnv,
      logPath: join(outputDir, logFile),
    })
    const clean = stripAnsi(res.output)
    const passed = res.exitCode === 0
    stages.push({
      id: 'build-playground-zoneless',
      label: '纯 Zoneless Playground 构建校验',
      status: passed ? 'passed' : 'failed',
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      summary: passed ? '无 Zone.js 配置构建通过' : `exit=${res.exitCode}`,
      logFile,
      failures: passed
        ? []
        : [{title: 'pnpm build:playground:zoneless', error: firstMeaningfulLines(clean.split('\n').slice(-20).join('\n'), 3)}],
    })
    if (!passed && options.failFast) abortedByFailFast = true
  }

  // Stage 2: packages/editor Karma unit tests
  if (plan.stages.unitEditor && shouldContinue()) {
    console.log('\n[Stage 2] 运行 packages/editor Karma 单测...')
    const logFile = 'logs/02-unit-editor.log'
    const karmaConfigArgs = existsSync(join(repoRoot, 'scripts', 'karma.verify.conf.cjs'))
      ? ['--karma-config=scripts/karma.verify.conf.cjs']
      : []
    const res = await runProcessCapture(
      'pnpm',
      ['exec', 'ng', 'test', 'editor', '--watch=false', '--browsers=ChromeHeadless', '--progress=false', ...karmaConfigArgs],
      {
        cwd: repoRoot,
        env: runtimeEnv,
        logPath: join(outputDir, logFile),
        streamOutput: false,
      },
    )
    const parsed = parseKarmaOutput(res.output)
    const passed = res.exitCode === 0 && parsed.failed === 0 && !parsed.loadError && !parsed.disconnected
    const summary = parsed.loadError
      ? `加载失败：${parsed.loadError}`
      : parsed.disconnected
        ? `浏览器中途断连（已执行 ${parsed.executed}/${parsed.total}）· ${parsed.passed} 通过 · ${parsed.failed} 失败`
        : `${parsed.passed}/${parsed.total} 通过 · ${parsed.failed} 失败${parsed.skipped ? ` · ${parsed.skipped} 跳过` : ''}`
    console.log(`  -> editor 单测完成 (${formatDuration(res.durationMs)}): ${summary}`)
    stages.push({
      id: 'unit-editor',
      label: '内核单测 (packages/editor)',
      status: passed ? 'passed' : 'failed',
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      metrics: parsed,
      summary,
      logFile,
      failures: parsed.loadError
        ? [{title: 'Karma load error', error: parsed.loadError}]
        : parsed.failures,
    })
    if (!passed && options.failFast) abortedByFailFast = true
  }

  // Stage 3: packages/blockcraft-agent Karma unit tests
  if (plan.stages.unitAgent && shouldContinue()) {
    console.log('\n[Stage 3] 运行 packages/blockcraft-agent Karma 单测...')
    const logFile = 'logs/03-unit-agent.log'
    const karmaConfigArgs = existsSync(join(repoRoot, 'scripts', 'karma.verify.conf.cjs'))
      ? ['--karma-config=scripts/karma.verify.conf.cjs']
      : []
    const res = await runProcessCapture(
      'pnpm',
      ['exec', 'ng', 'test', 'blockcraft-agent', '--watch=false', '--browsers=ChromeHeadless', '--progress=false', ...karmaConfigArgs],
      {
        cwd: repoRoot,
        env: runtimeEnv,
        logPath: join(outputDir, logFile),
        streamOutput: false,
      },
    )
    const parsed = parseKarmaOutput(res.output)
    const passed = res.exitCode === 0 && parsed.failed === 0 && !parsed.loadError
    const summary = parsed.loadError
      ? `加载失败：${parsed.loadError}`
      : `${parsed.passed}/${parsed.total} 通过 · ${parsed.failed} 失败`
    console.log(`  -> agent 单测完成 (${formatDuration(res.durationMs)}): ${summary}`)
    stages.push({
      id: 'unit-agent',
      label: 'Agent 包单测 (blockcraft-agent)',
      status: passed ? 'passed' : 'failed',
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      metrics: parsed,
      summary,
      logFile,
      failures: parsed.loadError
        ? [{title: 'blockcraft-agent Karma load error', error: parsed.loadError}]
        : parsed.failures,
    })
    if (!passed && options.failFast) abortedByFailFast = true
  }

  // Stage 4: Node script tests
  if (plan.stages.unitScripts && shouldContinue()) {
    console.log(`\n[Stage 4] 运行仓库脚本单测 (${plan.scriptTests.length} files)...`)
    const logFile = 'logs/04-unit-scripts.log'
    const res = await runProcessCapture(
      process.execPath,
      ['--test', ...plan.scriptTests],
      {
        cwd: repoRoot,
        env: runtimeEnv,
        logPath: join(outputDir, logFile),
        streamOutput: false,
      },
    )
    const parsed = parseNodeTestOutput(res.output)
    const passed = res.exitCode === 0 && parsed.failed === 0
    const summary = `${parsed.passed}/${parsed.total} 通过 · ${parsed.failed} 失败`
    console.log(`  -> 脚本单测完成 (${formatDuration(res.durationMs)}): ${summary}`)
    stages.push({
      id: 'unit-scripts',
      label: '工具脚本单测 (scripts/*.test.mjs)',
      status: passed ? 'passed' : 'failed',
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      metrics: parsed,
      summary,
      logFile,
      failures: passed
        ? []
        : [{title: 'scripts/*.test.mjs', error: firstMeaningfulLines(stripAnsi(res.output).split('\n').slice(-20).join('\n'), 3)}],
    })
    if (!passed && options.failFast) abortedByFailFast = true
  }

  // Stage 5: Playwright E2E (parallel batch + isolated collab/stress batch)
  if (plan.stages.e2e && plan.e2e.totalSpecs > 0 && shouldContinue()) {
    const e2eStartedAt = Date.now()
    const cliPath = join(repoRoot, 'node_modules', '@playwright', 'test', 'cli.js')
    const projectArgs = options.browser === 'all' ? [] : [`--project=${options.browser}`]
    const rawReports = []
    let combinedExitCode = 0
    const e2eLogFiles = []

    let managedPlayground = null
    const cleanupManagedPlayground = () => {
      managedPlayground?.stop()
      managedPlayground = null
    }
    const onSignal = signal => {
      cleanupManagedPlayground()
      process.exit(signal === 'SIGINT' ? 130 : 143)
    }
    process.once('SIGINT', onSignal)
    process.once('SIGTERM', onSignal)
    const needBothBatches =
      plan.e2e.parallelSpecs.length > 0 && plan.e2e.isolatedSpecs.length > 0
    let playgroundPort = 8081
    let needManagedPlayground =
      !environment.ports.playground8081 && (needBothBatches || options.zoneless)
    try {
      if (environment.ports.playground8081) {
        const runningMode = await probeRunningPlaygroundMode('http://127.0.0.1:8081')
        const expectedMode = options.zoneless ? 'zoneless' : 'zone'
        if (runningMode !== 'unknown' && runningMode !== expectedMode) {
          playgroundPort = await findAvailablePort('127.0.0.1', 8082)
          needManagedPlayground = true
          console.log(
            `\n[Stage 5] 检测到 8081 正在运行 ${runningMode} 模式 Playground，自动避让并在空闲端口 ${playgroundPort} 拉起独立 ${expectedMode} 模式实例（不干扰 8081）...`,
          )
        }
      }
      runtimeEnv.PLAYWRIGHT_PLAYGROUND_PORT = String(playgroundPort)
      runtimeEnv.PLAYWRIGHT_BASE_URL = `http://127.0.0.1:${playgroundPort}`
      if (needManagedPlayground) {
        console.log(
          `\n[Stage 5] 预启动共享 Playground (${options.zoneless ? 'Zoneless 模式' : 'Zone.js 模式'} · http://127.0.0.1:${playgroundPort}) 供 E2E 使用...`,
        )
        managedPlayground = await startManagedPlayground(
          repoRoot,
          runtimeEnv,
          join(logsDir, '05-playground-server.log'),
          options.zoneless,
          playgroundPort,
        )
      }

      const batches = [
        {
          name: 'parallel',
          label: `并行核心 E2E（${plan.e2e.parallelSpecs.length} specs, workers=${options.workers}）`,
          specs: plan.e2e.parallelSpecs,
          workers: options.workers,
          logFile: 'logs/05a-e2e-parallel.log',
          jsonFile: join(outputDir, 'playwright-parallel.json'),
          artifactsDir: join(outputDir, 'playwright-artifacts', 'parallel'),
        },
        {
          name: 'isolated',
          label: `隔离协同/压测 E2E（${plan.e2e.isolatedSpecs.length} specs, workers=1）`,
          specs: plan.e2e.isolatedSpecs,
          workers: 1,
          logFile: 'logs/05b-e2e-isolated.log',
          jsonFile: join(outputDir, 'playwright-isolated.json'),
          artifactsDir: join(outputDir, 'playwright-artifacts', 'isolated'),
        },
      ].filter(batch => batch.specs.length > 0)

      for (const batch of batches) {
        console.log(`\n[Stage 5 · ${batch.name}] ${batch.label}...`)
        e2eLogFiles.push(batch.logFile)
        const batchEnv = {
          ...runtimeEnv,
          PLAYWRIGHT_JSON_OUTPUT_NAME: batch.jsonFile,
        }
        const args = [
          cliPath,
          'test',
          ...batch.specs,
          ...projectArgs,
          `--workers=${batch.workers}`,
          `--retries=${options.retries}`,
          `--output=${batch.artifactsDir}`,
          '--reporter=line,json',
        ]
        const res = await runProcessCapture(process.execPath, args, {
          cwd: repoRoot,
          env: batchEnv,
          logPath: join(outputDir, batch.logFile),
        })
        if (res.exitCode !== 0) combinedExitCode = res.exitCode
        if (existsSync(batch.jsonFile)) {
          rawReports.push(JSON.parse(readFileSync(batch.jsonFile, 'utf8')))
        }
        if (res.exitCode !== 0 && options.failFast) {
          abortedByFailFast = true
          break
        }
      }
    } finally {
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
      cleanupManagedPlayground()
    }

    e2eSummary = summarizePlaywrightReports(rawReports)
    const t = e2eSummary.totals
    const passed = combinedExitCode === 0 && t.failed === 0
    stages.push({
      id: 'e2e',
      label: `Playwright E2E (${plan.suite} · ${plan.browser})`,
      status: passed ? 'passed' : 'failed',
      exitCode: combinedExitCode,
      durationMs: Date.now() - e2eStartedAt,
      metrics: t,
      summary: `${t.passed}/${t.total} 通过 · ${t.failed} 失败${t.flaky ? ` · ${t.flaky} flaky` : ''}${t.skipped ? ` · ${t.skipped} 跳过` : ''}`,
      logFile: e2eLogFiles.join(', '),
      failures: e2eSummary.failures,
    })
  }

  const allPassed = stages.every(stage => stage.status === 'passed' || stage.status === 'skipped')
  const report = {
    schemaVersion: '1.0',
    runId,
    generatedAt: new Date().toISOString(),
    passed: allPassed,
    durationMs: Date.now() - startedAt,
    environment,
    plan,
    stages,
    e2eSummary,
  }

  const reportJsonPath = join(outputDir, 'report.json')
  const reportMdPath = join(outputDir, 'report.md')
  const markdown = renderMarkdownReport(report)
  writeFileSync(reportJsonPath, JSON.stringify(report, null, 2), 'utf8')
  writeFileSync(reportMdPath, markdown, 'utf8')

  if (!options.outputDir) {
    mkdirSync(outputRoot, {recursive: true})
    copyFileSync(reportJsonPath, join(outputRoot, 'latest.json'))
    copyFileSync(reportMdPath, join(outputRoot, 'latest.md'))
  }

  console.log('\n' + '='.repeat(72))
  console.log(`验证结论: ${allPassed ? '✅ PASS' : '❌ FAILED'} | 总耗时: ${formatDuration(report.durationMs)}`)
  for (const stage of stages) {
    const icon = stage.status === 'passed' ? '✅' : '❌'
    console.log(`  ${icon} ${stage.label}: ${stage.summary} (${formatDuration(stage.durationMs)})`)
  }
  console.log(`报告路径:`)
  console.log(`  - ${reportMdPath}`)
  console.log(`  - ${reportJsonPath}`)
  console.log('='.repeat(72) + '\n')

  return allPassed ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runFullChainVerification()
    .then(exitCode => {
      process.exitCode = exitCode
    })
    .catch(error => {
      console.error('[verify-editor-fullchain] 执行异常:', error instanceof Error ? error.message : error)
      process.exitCode = 1
    })
}
