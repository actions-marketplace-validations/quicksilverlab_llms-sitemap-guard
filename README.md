# llms.txt & Sitemap Integrity Guard

Zero-dependency GitHub Action & Node CLI that audits your site's **`/llms.txt`** (AI crawler manifest) and **`/sitemap.xml`** (including nested `<sitemapindex>` files) on every deployment or schedule — catching broken `404` URLs and UTF-8 mojibake (`â€”`, `â†’`, `Â·`) before search engines or LLMs index them.

## Why It Exists

AI search engines and documentation agents rely on `/llms.txt` and `/sitemap.xml` to discover canonical pages. A single renamed slug silently turns into a `404` in `/llms.txt` even when your site build passes. This Action fails CI fast and prints a clean Markdown summary directly to `$GITHUB_STEP_SUMMARY`.

## GitHub Actions Usage

```yaml
name: Verify llms.txt & Sitemap
on:
  push:
    branches: [main]
  schedule:
    - cron: '0 6 * * *'

jobs:
  crawl-integrity:
    runs-on: ubuntu-latest
    steps:
      - uses: quicksilverlab/llms-sitemap-guard@v1.0.1
        with:
          url: https://example.com
          check_llms: 'true'
          check_sitemap: 'true'
          check_mojibake: 'true'
          fail_on_broken: 'true'
```

## CLI Usage (Zero Install)

```bash
npx github:quicksilverlab/llms-sitemap-guard https://example.com
```

Options: `--skip-llms`, `--skip-sitemap`, `--skip-mojibake`, `--max-urls 250`, `--concurrency 10`, `--timeout-ms 10000`, `--json`, `--no-fail`.

## Action Inputs & Outputs

| Input | Default | Description |
| :--- | :--- | :--- |
| `url` | *(required)* | Target site origin (e.g. `https://example.com`) |
| `check_llms` | `true` | Fetch `/llms.txt` and verify every linked URL |
| `check_sitemap` | `true` | Fetch `/sitemap.xml` (recursing `<sitemapindex>`) and verify every `<loc>` |
| `check_mojibake` | `true` | Detect common UTF-8 decoding regressions (`â€”`, `â†’`, `Â·`, `Ã©`) |
| `max_urls` | `250` | Maximum unique URLs checked per run |
| `concurrency` | `10` | Concurrent HTTP workers (1–20) |
| `fail_on_broken` | `true` | Exit non-zero if any broken URL, manifest error, or mojibake is found |

Outputs: `checked_count`, `ok_count`, `broken_count`, `mojibake_count`.

## Built by Quicksilver Lab

Part of [Quicksilver Lab](https://quicksilverlab.com)'s open-source diagnostic tooling — alongside [`CapiGuard Theme Release Diff`](https://github.com/marketplace/actions/capiguard-theme-release-diff) for Shopify tracking integrity.
