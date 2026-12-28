#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export function normalizeBasePath(rawBase) {
  const trimmed = String(rawBase || '/blockcraft/').trim();
  if (!trimmed || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export function buildPlaygroundSpaFallbackScript(basePath) {
  const base = normalizeBasePath(basePath);
  const playgroundPrefix = `${base}playground/`;
  const playgroundBare = `${base}playground`;
  return `<script>
(function () {
  var p = location.pathname;
  var prefix = ${JSON.stringify(playgroundPrefix)};
  var bare = ${JSON.stringify(playgroundBare)};
  if (p === bare || p.indexOf(prefix) === 0) {
    var target = p === bare ? prefix + location.search + location.hash : p + location.search + location.hash;
    try {
      sessionStorage.setItem('__bc_ghp_redirect__', target);
    } catch (e) {}
    location.replace(prefix);
  }
})();
</script>`;
}

export function injectPlaygroundSpaFallback(html, basePath) {
  const script = buildPlaygroundSpaFallbackScript(basePath);
  if (html.includes('__bc_ghp_redirect__')) return html;
  const headMatch = html.match(/<head\b[^>]*>/i);
  if (headMatch) {
    const insertAt = headMatch.index + headMatch[0].length;
    return `${html.slice(0, insertAt)}\n    ${script}${html.slice(insertAt)}`;
  }
  return `${script}\n${html}`;
}

function parseCliArgs(argv) {
  let base = process.env.PAGES_BASE || '/blockcraft/';
  let outDir = path.join(REPO_ROOT, 'dist', 'pages');
  let publish = false;
  let remote = 'origin';
  let branch = 'gh-pages';
  let skipBuild = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base' && argv[i + 1]) {
      base = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      outDir = path.resolve(REPO_ROOT, argv[++i]);
    } else if (arg === '--publish') {
      publish = true;
    } else if (arg === '--remote' && argv[i + 1]) {
      remote = argv[++i];
    } else if (arg === '--branch' && argv[i + 1]) {
      branch = argv[++i];
    } else if (arg === '--skip-build') {
      skipBuild = true;
    }
  }

  return {
    base: normalizeBasePath(base),
    outDir,
    publish,
    remote,
    branch,
    skipBuild,
  };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    ...options,
  });
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(' ')}`);
  }
}

function runCapture(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    ...options,
  });
  if (result.status !== 0) {
    throw new Error(
      `Command failed (${result.status}): ${command} ${args.join(' ')}\n${result.stderr || ''}`,
    );
  }
  return result.stdout.trim();
}

function resolvePlaygroundOutputDir() {
  const browserDir = path.join(REPO_ROOT, 'dist', 'playground', 'browser');
  if (fs.existsSync(path.join(browserDir, 'index.html'))) {
    return browserDir;
  }
  const rootDir = path.join(REPO_ROOT, 'dist', 'playground');
  if (fs.existsSync(path.join(rootDir, 'index.html'))) {
    return rootDir;
  }
  throw new Error('Built playground output not found under dist/playground');
}

function assemblePagesBundle(base, outDir) {
  const docsDist = path.join(REPO_ROOT, 'apps', 'docs', 'docs', '.vitepress', 'dist');
  if (!fs.existsSync(path.join(docsDist, 'index.html'))) {
    throw new Error(`Built VitePress docs not found at ${docsDist}`);
  }
  const playgroundDist = resolvePlaygroundOutputDir();

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.cpSync(docsDist, outDir, { recursive: true });

  const playgroundTarget = path.join(outDir, 'playground');
  fs.cpSync(playgroundDist, playgroundTarget, { recursive: true });

  fs.writeFileSync(path.join(outDir, '.nojekyll'), '', 'utf8');

  const notFoundPath = path.join(outDir, '404.html');
  if (fs.existsSync(notFoundPath)) {
    const original = fs.readFileSync(notFoundPath, 'utf8');
    fs.writeFileSync(notFoundPath, injectPlaygroundSpaFallback(original, base), 'utf8');
  } else {
    fs.writeFileSync(
      notFoundPath,
      `<!doctype html><html><head>${buildPlaygroundSpaFallbackScript(base)}</head><body>Not Found</body></html>`,
      'utf8',
    );
  }

  console.log(`\n[build-pages] Assembled GitHub Pages bundle at ${path.relative(REPO_ROOT, outDir)}`);
  console.log(`  - Docs root:       ${base}`);
  console.log(`  - Playground root: ${base}playground/`);
}

function readOptionalGitConfig(key) {
  const result = spawnSync('git', ['config', '--get', key], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  return result.status === 0 ? result.stdout.trim() : '';
}

function publishToGhPages(outDir, remote, branch) {
  const remoteUrl = runCapture('git', ['remote', 'get-url', remote]);
  const sourceSha = runCapture('git', ['rev-parse', '--short', 'HEAD']);
  const userName = readOptionalGitConfig('user.name');
  const userEmail = readOptionalGitConfig('user.email');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blockcraft-pages-'));

  try {
    fs.cpSync(outDir, tmpDir, { recursive: true });
    run('git', ['init', '-b', branch], { cwd: tmpDir });
    if (userName) run('git', ['config', 'user.name', userName], { cwd: tmpDir });
    if (userEmail) run('git', ['config', 'user.email', userEmail], { cwd: tmpDir });
    run('git', ['add', '-A'], { cwd: tmpDir });
    run(
      'git',
      ['commit', '-m', `chore(pages): deploy docs and playground from ${sourceSha}`],
      { cwd: tmpDir },
    );
    run('git', ['push', '--force', remoteUrl, `HEAD:${branch}`], { cwd: tmpDir });
    console.log(`\n[deploy-pages] Published to ${remote}/${branch} (${remoteUrl})`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const playgroundBaseHref = `${opts.base}playground/`;

  if (!opts.skipBuild) {
    console.log(`[build-pages] Building docs with DOCS_BASE=${opts.base}`);
    run('pnpm', ['--filter', '@blockcraft/docs', 'docs:build'], {
      env: { ...process.env, DOCS_BASE: opts.base },
    });

    console.log(`[build-pages] Building playground with --base-href ${playgroundBaseHref}`);
    run('pnpm', [
      'exec',
      'ng',
      'build',
      'playground',
      '--configuration',
      'production',
      '--base-href',
      playgroundBaseHref,
    ]);
  }

  assemblePagesBundle(opts.base, opts.outDir);

  if (opts.publish) {
    publishToGhPages(opts.outDir, opts.remote, opts.branch);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
