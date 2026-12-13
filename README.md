# llms.txt & Sitemap Integrity Guard

Check the links in **`/llms.txt`** and **`/sitemap.xml`** after a documentation deployment. The GitHub Action and CLI use Node 20 or later and have no package dependencies.

## What to fix after a failed run

* **A guide moved.** Open the job summary. The broken URL row lists each manifest that still points to the old address. Update those sources, deploy and rerun.
* **The homepage came back with HTTP 200.** Version 1.0.2 rejects HTML returned for a manifest, including a child sitemap. Check the named file on the deployed host and place its route before the catch-all page. Version 1.0.1 could report success in this case.
* **There is no sitemap by design.** Set `check_sitemap` to `'false'` or use `--skip-sitemap`. The llms.txt check still runs.

Use this only for trusted manifests and public, non-sensitive URLs you have permission to request. It follows redirects and can visit linked external URLs. The summary includes failed URLs. Keep private URLs and tokens out of these files and logs.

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
      - uses: quicksilverlab/llms-sitemap-guard@v1.0.2
        with:
          url: https://example.com
          check_llms: 'true'
          check_sitemap: 'true'
          check_mojibake: 'true'
          fail_on_broken: 'true'
```

## CLI Usage (Zero Install)

```bash
npx github:quicksilverlab/llms-sitemap-guard#v1.0.2 https://example.com
```

Options: `--skip-llms`, `--skip-sitemap`, `--skip-mojibake`, `--max-urls 250`, `--concurrency 10`, `--timeout-ms 10000`, `--json`, `--no-fail`.

## Action Inputs & Outputs

| Input | Default | Description |
| :--- | :--- | :--- |
| `url` | *(required)* | Target site origin (e.g. `https://example.com`) |
| `check_llms` | `true` | Fetch `/llms.txt` and check absolute HTTP and HTTPS links |
| `check_sitemap` | `true` | Read `/sitemap.xml` and check links in supported sitemaps and indexes |
| `check_mojibake` | `true` | Detect common UTF-8 decoding regressions (`â€”`, `â†’`, `Â·`, `Ã©`) |
| `max_urls` | `250` | Maximum unique URLs checked per run |
| `concurrency` | `10` | Concurrent HTTP workers (1–20) |
| `fail_on_broken` | `true` | Exit non-zero if any broken URL, manifest error, or mojibake is found |

The four outputs are `checked_count`, `ok_count`, `broken_count` and `mojibake_count`. A manifest can fail with zero broken page links. Use the job status and the **Manifests** table for that decision, or check `totals.manifestErrors` in the CLI JSON.

## Coverage limits

The check reads the first 200,000 characters of text or XML, visits up to eight children per index and ten sitemap files total, and checks at most 1,000 discovered URLs. It recognizes ordinary unprefixed sitemap elements and plain absolute URLs in `<loc>`. Serve manifests with a text or XML content type. Unsupported formats can produce a manifest error or incomplete results. A pass covers the sample checked. It cannot certify XML validity, detect every soft 404 on linked pages, or prove that search engines indexed a document.

## Built by Quicksilver Lab

Part of [Quicksilver Lab](https://quicksilverlab.com)'s open-source diagnostic tooling — alongside [`CapiGuard Theme Release Diff`](https://github.com/marketplace/actions/capiguard-theme-release-diff) for Shopify tracking integrity.
