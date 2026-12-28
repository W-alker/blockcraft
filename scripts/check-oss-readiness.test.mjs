import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateReadiness, parseArgs } from './check-oss-readiness.mjs';

test('parseArgs defaults to prep mode and supports strict/public flags', () => {
  assert.equal(parseArgs([]).mode, 'prep');
  assert.equal(parseArgs(['--strict']).mode, 'public');
  assert.equal(parseArgs(['--mode', 'public']).mode, 'public');
  assert.equal(parseArgs(['--mode=prep', '--json']).json, true);
  assert.throws(() => parseArgs(['--mode', 'invalid']), /Invalid --mode/);
});

test('evaluateReadiness passes in prep mode when foundation files exist even with Phase 1 backlog', () => {
  const audit = {
    missingFiles: [],
    docsDistIgnored: true,
    decoupling: {
      csesUiEditorFiles: 77,
      privateRegistryHits: 4,
      internalScopeFiles: 500,
      hardcodedExternalUrlHits: 6,
      trackedDocsDistFiles: 33,
      hasStrayHttpFile: true,
      missingPackageLicenses: ['packages/editor/package.json'],
      missingOptionalPeerMeta: ['mermaid', 'konva'],
      editorZhUiFiles: 318,
      editorSourceFiles: 1248,
    },
  };

  const prep = evaluateReadiness(audit, 'prep');
  assert.equal(prep.ok, true);
  assert.equal(prep.failures.length, 0);
  assert.ok(prep.pending.length >= 8);

  const strict = evaluateReadiness(audit, 'public');
  assert.equal(strict.ok, false);
  assert.ok(strict.failures.length >= 8);
});

test('evaluateReadiness fails in prep mode when required OSS files are missing', () => {
  const audit = {
    missingFiles: ['LICENSE', 'SECURITY.md'],
    docsDistIgnored: false,
    decoupling: {
      csesUiEditorFiles: 0,
      privateRegistryHits: 0,
      internalScopeFiles: 0,
      hardcodedExternalUrlHits: 0,
      trackedDocsDistFiles: 0,
      hasStrayHttpFile: false,
      missingPackageLicenses: [],
      missingOptionalPeerMeta: [],
      editorZhUiFiles: 0,
      editorSourceFiles: 10,
    },
  };

  const prep = evaluateReadiness(audit, 'prep');
  assert.equal(prep.ok, false);
  assert.equal(prep.failures.length, 2);
});
