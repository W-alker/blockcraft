#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const defaultWorkspaceRoot = path.resolve(path.dirname(__filename), '..');

export const REQUIRED_OSS_FILES = [
  'LICENSE',
  'README.md',
  'README.zh-CN.md',
  'CONTRIBUTING.md',
  'CODE_OF_CONDUCT.md',
  'SECURITY.md',
  'CHANGELOG.md',
  'ROADMAP.md',
  '.editorconfig',
  '.prettierrc.json',
  '.prettierignore',
  '.github/CODEOWNERS',
  '.github/dependabot.yml',
  '.github/PULL_REQUEST_TEMPLATE.md',
  '.github/ISSUE_TEMPLATE/bug_report.yml',
  '.github/ISSUE_TEMPLATE/feature_request.yml',
  '.github/ISSUE_TEMPLATE/config.yml',
  '.github/workflows/ci.yml',
  '.github/workflows/e2e.yml',
  '.github/workflows/docs.yml',
  '.github/workflows/security.yml',
  'apps/docs/docs/.vitepress/config.mts',
  'apps/docs/docs/index.md',
  'apps/docs/docs/zh/index.md',
];

const HARDCODED_EXTERNAL_HOSTS = [
  'affine-worker.toeverything.workers.dev',
  'api.translate.zvo.cn',
  'fanyi.baidu.com',
  'face.jinqidongli.com',
];

const OPTIONAL_HEAVY_PEERS = [
  'mermaid',
  'konva',
  'shiki',
  'katex',
  '@visimer/core',
  '@visimer/dom',
];

export function parseArgs(argv) {
  let mode = 'prep';
  let json = false;
  let root = defaultWorkspaceRoot;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--strict' || arg === '--public' || arg === '--mode=public') {
      mode = 'public';
    } else if (arg === '--mode=prep') {
      mode = 'prep';
    } else if (arg === '--mode') {
      const next = argv[++i];
      if (next !== 'prep' && next !== 'public') {
        throw new Error(`Invalid --mode value: ${next ?? '(missing)'}`);
      }
      mode = next;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--root') {
      root = path.resolve(argv[++i] ?? '.');
    } else if (arg.startsWith('--root=')) {
      root = path.resolve(arg.slice('--root='.length));
    }
  }

  return { mode, json, root };
}

function listTrackedFiles(workspaceRoot) {
  try {
    const output = execFileSync('git', ['ls-files'], {
      cwd: workspaceRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return output.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

function readTextSafe(filePath) {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function stripJsComments(source) {
  return source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

export function collectOssAudit(workspaceRoot) {
  const missingFiles = REQUIRED_OSS_FILES.filter(
    rel => !existsSync(path.join(workspaceRoot, rel)),
  );

  const gitignore = readTextSafe(path.join(workspaceRoot, '.gitignore'));
  const docsDistIgnored =
    gitignore.includes('apps/docs/docs/.vitepress/dist') &&
    gitignore.includes('apps/docs/docs/.vitepress/cache');

  const trackedFiles = listTrackedFiles(workspaceRoot);
  const trackedSet = new Set(trackedFiles);

  let csesUiEditorFiles = 0;
  let privateRegistryHits = 0;
  let internalScopeFiles = 0;
  let hardcodedExternalUrlHits = 0;
  let editorZhUiFiles = 0;
  let editorSourceFiles = 0;

  const textExt = /\.(?:ts|tsx|js|mjs|cjs|html|scss|css|json|md|yml|yaml)$/;
  const zhRegex = /[\u4e00-\u9fff]/;

  for (const rel of trackedFiles) {
    if (!textExt.test(rel)) continue;
    if (rel === 'scripts/check-oss-readiness.mjs' || rel === 'scripts/check-oss-readiness.test.mjs') {
      continue;
    }

    const fullPath = path.join(workspaceRoot, rel);
    const content = readTextSafe(fullPath);
    if (!content) continue;

    if (rel.startsWith('packages/editor/') && /['"]@cses\/ui(?:\/[^'"]+)?['"]/.test(content)) {
      csesUiEditorFiles += 1;
    }

    if (content.includes('npm.runtongqiuben.com')) {
      privateRegistryHits += 1;
    }

    if (content.includes('@ccc/')) {
      internalScopeFiles += 1;
    }

    if (
      (rel.startsWith('packages/') || rel.startsWith('apps/playground/')) &&
      !rel.endsWith('.spec.ts') &&
      HARDCODED_EXTERNAL_HOSTS.some(host => content.includes(host))
    ) {
      hardcodedExternalUrlHits += 1;
    }

    if (
      rel.startsWith('packages/editor/') &&
      !rel.startsWith('packages/editor/ai-skills/') &&
      (rel.endsWith('.ts') || rel.endsWith('.html')) &&
      !rel.endsWith('.spec.ts')
    ) {
      editorSourceFiles += 1;
      if (zhRegex.test(stripJsComments(content))) {
        editorZhUiFiles += 1;
      }
    }
  }

  const trackedDocsDistFiles = trackedFiles.filter(f =>
    f.startsWith('apps/docs/docs/.vitepress/dist/'),
  ).length;
  const hasStrayHttpFile = trackedSet.has('http:/localhost:8081');

  const editorPkgPath = path.join(workspaceRoot, 'packages/editor/package.json');
  const agentPkgPath = path.join(workspaceRoot, 'packages/blockcraft-agent/package.json');
  const editorPkg = existsSync(editorPkgPath) ? JSON.parse(readTextSafe(editorPkgPath)) : {};
  const agentPkg = existsSync(agentPkgPath) ? JSON.parse(readTextSafe(agentPkgPath)) : {};

  const missingPackageLicenses = [
    !editorPkg.license ? 'packages/editor/package.json' : null,
    !agentPkg.license ? 'packages/blockcraft-agent/package.json' : null,
  ].filter(Boolean);

  const missingOptionalPeerMeta = OPTIONAL_HEAVY_PEERS.filter(
    dep =>
      Boolean(editorPkg.peerDependencies?.[dep]) &&
      !editorPkg.peerDependenciesMeta?.[dep]?.optional,
  );

  return {
    missingFiles,
    docsDistIgnored,
    decoupling: {
      csesUiEditorFiles,
      privateRegistryHits,
      internalScopeFiles,
      hardcodedExternalUrlHits,
      trackedDocsDistFiles,
      hasStrayHttpFile,
      missingPackageLicenses,
      missingOptionalPeerMeta,
      editorZhUiFiles,
      editorSourceFiles,
    },
  };
}

export function evaluateReadiness(audit, mode = 'prep') {
  const failures = [];
  const pending = [];

  if (audit.missingFiles.length > 0) {
    failures.push(`Missing required OSS foundation files: ${audit.missingFiles.join(', ')}`);
  }

  if (!audit.docsDistIgnored) {
    failures.push('.gitignore must exclude apps/docs/docs/.vitepress/dist and .vitepress/cache');
  }

  const {
    csesUiEditorFiles,
    privateRegistryHits,
    internalScopeFiles,
    hardcodedExternalUrlHits,
    trackedDocsDistFiles,
    hasStrayHttpFile,
    missingPackageLicenses,
    missingOptionalPeerMeta,
    editorZhUiFiles,
    editorSourceFiles,
  } = audit.decoupling;

  const publicGates = [
    {
      failed: csesUiEditorFiles > 0,
      message: `@cses/ui still imported in ${csesUiEditorFiles} file(s) under packages/editor`,
    },
    {
      failed: privateRegistryHits > 0,
      message: `Private npm registry (npm.runtongqiuben.com) referenced in ${privateRegistryHits} tracked file(s)`,
    },
    {
      failed: internalScopeFiles > 0,
      message: `Internal scope (@ccc/) referenced in ${internalScopeFiles} tracked file(s)`,
    },
    {
      failed: hardcodedExternalUrlHits > 0,
      message: `Hardcoded third-party service URLs found in ${hardcodedExternalUrlHits} source file(s)`,
    },
    {
      failed: trackedDocsDistFiles > 0,
      message: `${trackedDocsDistFiles} built VitePress dist file(s) still tracked in git`,
    },
    {
      failed: hasStrayHttpFile,
      message: 'Stray tracked file http:/localhost:8081 still exists in git index',
    },
    {
      failed: missingPackageLicenses.length > 0,
      message: `Missing "license" field in: ${missingPackageLicenses.join(', ')}`,
    },
    {
      failed: missingOptionalPeerMeta.length > 0,
      message: `Heavy optional peers lack peerDependenciesMeta.optional: ${missingOptionalPeerMeta.join(', ')}`,
    },
  ];

  for (const gate of publicGates) {
    if (!gate.failed) continue;
    if (mode === 'public') {
      failures.push(gate.message);
    } else {
      pending.push(gate.message);
    }
  }

  if (editorZhUiFiles > 0) {
    pending.push(
      `i18n backlog: ${editorZhUiFiles}/${editorSourceFiles} non-test editor TS/HTML files contain Chinese strings`,
    );
  }

  return {
    ok: failures.length === 0,
    mode,
    failures,
    pending,
  };
}

function runCli() {
  const { mode, json, root } = parseArgs(process.argv.slice(2));
  const audit = collectOssAudit(root);
  const result = evaluateReadiness(audit, mode);

  if (json) {
    console.log(JSON.stringify({ ...result, audit }, null, 2));
  } else {
    const header = result.ok
      ? `PASS [mode=${mode}]: Open-source foundation checks passed.`
      : `FAIL [mode=${mode}]: ${result.failures.length} blocking issue(s) detected.`;
    console.log(header);

    if (result.failures.length > 0) {
      console.log('\nBlocking failures:');
      for (const item of result.failures) {
        console.log(`  - ${item}`);
      }
    }

    if (result.pending.length > 0) {
      console.log('\nRemaining items before public release (tracked for Phase 1-3):');
      for (const item of result.pending) {
        console.log(`  - ${item}`);
      }
    }
  }

  if (!result.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCli();
}
