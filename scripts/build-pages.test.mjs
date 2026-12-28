import test from 'node:test';
import assert from 'node:assert/strict';
import {
  injectPlaygroundSpaFallback,
  normalizeBasePath,
} from './build-pages.mjs';

test('normalizeBasePath normalizes slashes cleanly', () => {
  assert.equal(normalizeBasePath(''), '/blockcraft/');
  assert.equal(normalizeBasePath('/'), '/');
  assert.equal(normalizeBasePath('blockcraft'), '/blockcraft/');
  assert.equal(normalizeBasePath('/blockcraft'), '/blockcraft/');
  assert.equal(normalizeBasePath('/blockcraft/'), '/blockcraft/');
});

test('injectPlaygroundSpaFallback injects redirect guard inside head once', () => {
  const html = '<!doctype html><html><head><meta charset="utf-8"></head><body>404</body></html>';
  const injected = injectPlaygroundSpaFallback(html, '/blockcraft/');

  assert.match(injected, /<head>\s*<script>/);
  assert.match(injected, /__bc_ghp_redirect__/);
  assert.match(injected, /"\/blockcraft\/playground\/"/);
  assert.equal(injectPlaygroundSpaFallback(injected, '/blockcraft/'), injected);
});
