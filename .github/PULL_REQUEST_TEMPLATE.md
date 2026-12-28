## Summary

<!-- Briefly describe what this PR changes and why. -->

Closes #

## Type of Change

- [ ] Bug fix (non-breaking change fixing an issue)
- [ ] Feature (non-breaking change adding functionality)
- [ ] Breaking change (fix or feature changing existing public contract)
- [ ] Documentation / AI Skills / Playground / CI update
- [ ] Refactor / Performance improvement

## Verification Checklist

- [ ] `pnpm build:editor` passed (including all 9 boundary, style, Zoneless & DTS gates)
- [ ] Relevant unit tests (`pnpm test`) added/updated and passing
- [ ] Relevant Playwright E2E or `pnpm verify:editor:smoke` verified (if UI/interaction changed)
- [ ] `pnpm build:docs` passed (if documentation changed)
- [ ] Checked real DOM / computed styles / dark & light themes (if UI/CSS changed)

## Architecture & AI Skill Pack Sync (Required for Public API / Architecture Changes)

- [ ] Not an architecture or public-contract change
- [ ] Updated affected files under `packages/editor/ai-skills/` (and refreshed `Last updated:` dates)
- [ ] Added an entry to `packages/editor/ai-skills/MIGRATIONS.md`
- [ ] Did **not** modify `packages/editor/package.json` version unless explicitly requested for release

## Screenshots / Recordings (if applicable)

<!-- Attach before/after screenshots for UI or Playground changes. -->
