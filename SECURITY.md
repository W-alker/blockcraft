# Security Policy

## Supported Versions

BlockCraft is currently preparing for its public open-source release (`0.x` series). Security fixes are applied to the active development line and the latest minor release.

| Version | Supported |
| ------- | --------- |
| `0.13.x` (current) | :white_check_mark: |
| `< 0.13.0` | :x: |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

If you discover a security vulnerability (such as XSS via HTML/Markdown/DOCX adapters, embed sandbox escape, clipboard sanitization bypass, or unsafe deserialization):

1. Use **GitHub Private Vulnerability Reporting** under the repository's **Security → Advisories** tab, or contact the maintainers directly.
2. Include as much detail as possible:
   - Affected package and version (e.g., `packages/editor`, `packages/editor/adapters`, `packages/blockcraft-agent`)
   - Minimal reproduction steps, payload, or snapshot
   - Potential impact and suggested mitigation (if any)

### Response Expectations

- **Acknowledgement**: within 3 business days
- **Initial triage & severity assessment**: within 7 business days
- **Coordinated disclosure**: we will coordinate a fix and release advisory before public disclosure

## Security Boundaries to Keep in Mind

- **HTML / Embed Sanitization**: Host applications must enforce server-side authorization and Content Security Policy (CSP) when hosting untrusted embeds or uploaded assets.
- **Document Agent (`packages/blockcraft-agent`)**: Client-side confirmation gates (`allowWrite`) are UX safeguards, not server authorization boundaries. Model API keys must never be exposed in browser bundles.
- **Incoming Content Guard**: `DocConfig.maxIncomingContentBytes` defaults to 1.5 MB per paste/import operation to prevent memory exhaustion on CRDT updates.
