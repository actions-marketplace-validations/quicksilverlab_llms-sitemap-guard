// Zero-dependency /llms.txt & /sitemap.xml Integrity Guard
// Pure Node 20+ ESM — audits AI crawler manifests, XML sitemaps, and UTF-8 encoding health.

const MOJIBAKE_RE = /(?:â€[™“”–—•]|â†[’‘]|Â·|Ã©|Ã¨|Ã¼|Ã¶|Ã¤|ï»¿)/;
const XML_LOC_RE = /<loc>\s*(https?:\/\/[^<\s]+)\s*<\/loc>/gi;
const URL_RE = /https?:\/\/[^\s<>)"'`]+/gi;

export function normalizeOrigin(raw) {
  const s = String(raw || "").trim();
  if (!s) throw new Error("Target URL is required");
  const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  const u = new URL(withProto);
  return u.origin;
}

export function extractMarkdownUrls(text) {
  const out = new Set();
  for (const m of String(text || "").match(URL_RE) || []) {
    const clean = m.replace(/[.,;:!?)\]]+$/, "");
    try {
      const u = new URL(clean);
      if (u.protocol === "http:" || u.protocol === "https:") out.add(u.href);
    } catch {}
  }
  return [...out];
}

export function extractSitemapUrls(xml) {
  const s = String(xml || "");
  const isIndex = /<sitemapindex\b/i.test(s);
  const locs = new Set();
  for (const m of s.matchAll(XML_LOC_RE)) {
    const clean = m[1].replace(/&amp;/g, "&").trim();
    try {
      const u = new URL(clean);
      if (u.protocol === "http:" || u.protocol === "https:") locs.add(u.href);
    } catch {}
  }
  return { isIndex, locs: [...locs] };
}

export function detectMojibake(text) {
  const m = String(text || "").match(MOJIBAKE_RE);
  return m ? m[0] : null;
}

// A static host can serve its HTML catch-all route for missing manifests with
// HTTP 200. Reject it before extracting links or following nested sitemaps.
function manifestError(response, sitemap = false) {
  if (!response.ok) return response.error || `HTTP ${response.status}`;
  const body = response.body.replace(/<!--[\s\S]*?-->/g, "").trim().replace(/^(?:<\?[\s\S]*?\?>\s*)+/, "");
  if (/^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.contentType) ||
      /^(?:<!doctype\s+html\b|<(?:html|head|body|title|main|div|script|meta|style|link|h[1-6])\b)/i.test(body)) {
    return "Received an HTML page instead of a manifest";
  }
  if (!body) return "Empty or unreadable manifest";
  if (sitemap && !/^<(?:urlset|sitemapindex)(?:\s|>)/i.test(body)) return "Expected a sitemap urlset or sitemapindex";
  return null;
}

async function fetchWithTimeout(url, timeoutMs, userAgent) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "User-Agent": userAgent, Accept: "text/html,application/xml,text/plain,*/*;q=0.8" }
    });
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const isText = ct.includes("text/") || ct.includes("xml") || ct.includes("json") || ct.includes("javascript");
    let body = "";
    if (isText) {
      body = (await res.text()).slice(0, 200_000);
    } else {
      try { await res.arrayBuffer(); } catch {}
    }
    return { ok: res.status >= 200 && res.status < 400, status: res.status, finalUrl: res.url, contentType: ct, body };
  } catch (err) {
    return { ok: false, status: 0, error: err?.name === "AbortError" ? `timeout (${timeoutMs}ms)` : String(err?.message || err), body: "" };
  } finally {
    clearTimeout(timer);
  }
}

export async function runAudit({
  url,
  checkLlms = true,
  checkSitemap = true,
  checkMojibake = true,
  maxUrls = 250,
  concurrency = 10,
  timeoutMs = 10000,
  userAgent = "llms-sitemap-guard/1.0 (+https://github.com/quicksilverlab/llms-sitemap-guard)"
}) {
  const origin = normalizeOrigin(url);
  const urlSources = new Map();
  const manifests = [];
  const addUrl = (href, src) => {
    if (!urlSources.has(href)) urlSources.set(href, new Set());
    urlSources.get(href).add(src);
  };

  if (checkLlms) {
    const llmsUrl = `${origin}/llms.txt`;
    const r = await fetchWithTimeout(llmsUrl, timeoutMs, userAgent);
    const error = manifestError(r);
    const moj = checkMojibake && !error ? detectMojibake(r.body) : null;
    const found = error ? [] : extractMarkdownUrls(r.body.replace(/<!--[\s\S]*?-->/g, ""));
    for (const u of found) addUrl(u, "/llms.txt");
    manifests.push({ path: "/llms.txt", url: llmsUrl, status: r.status, ok: !error, urlCount: found.length, mojibake: moj, error });
  }

  if (checkSitemap) {
    const queue = [`${origin}/sitemap.xml`];
    const visited = new Set();
    while (queue.length && visited.size < 10) {
      const smUrl = queue.shift();
      if (visited.has(smUrl)) continue;
      visited.add(smUrl);
      const r = await fetchWithTimeout(smUrl, timeoutMs, userAgent);
      const error = manifestError(r, true);
      if (error) {
        manifests.push({ path: new URL(smUrl).pathname, url: smUrl, status: r.status, ok: false, urlCount: 0, mojibake: null, error });
        continue;
      }
      const { isIndex, locs } = extractSitemapUrls(r.body.replace(/<!--[\s\S]*?-->/g, ""));
      if (!locs.length) {
        manifests.push({ path: new URL(smUrl).pathname, url: smUrl, status: r.status, ok: false, urlCount: 0, mojibake: null, error: "No usable sitemap locations" });
        continue;
      }
      manifests.push({ path: new URL(smUrl).pathname, url: smUrl, status: r.status, ok: true, isIndex, urlCount: locs.length, mojibake: null, error: null });
      if (isIndex) {
        for (const child of locs.slice(0, 8)) queue.push(child);
      } else {
        for (const loc of locs) addUrl(loc, new URL(smUrl).pathname);
      }
    }
  }

  const allUrls = [...urlSources.keys()].slice(0, Math.max(1, Math.min(1000, Number(maxUrls) || 250)));
  const workers = Math.max(1, Math.min(20, Number(concurrency) || 10));
  const results = [];
  let cursor = 0;

  async function worker() {
    while (cursor < allUrls.length) {
      const target = allUrls[cursor++];
      const r = await fetchWithTimeout(target, timeoutMs, userAgent);
      let isSameOrigin = false;
      try { isSameOrigin = new URL(target).origin === origin; } catch {}
      const moj = checkMojibake && r.ok && isSameOrigin ? detectMojibake(r.body) : null;
      results.push({
        url: target,
        sources: [...urlSources.get(target)],
        status: r.status,
        ok: r.ok,
        error: r.error || null,
        mojibake: moj
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(workers, Math.max(1, allUrls.length)) }, worker));

  const broken = results.filter((x) => !x.ok);
  const mojibakeIssues = [
    ...manifests.filter((m) => m.mojibake).map((m) => ({ url: m.url, sample: m.mojibake, sources: [m.path] })),
    ...results.filter((x) => x.mojibake).map((x) => ({ url: x.url, sample: x.mojibake, sources: x.sources }))
  ];
  const manifestErrors = manifests.filter((m) => !m.ok);

  return {
    origin,
    checkedAt: new Date().toISOString(),
    manifests,
    totals: {
      checked: results.length,
      ok: results.length - broken.length,
      broken: broken.length,
      manifestErrors: manifestErrors.length,
      mojibake: mojibakeIssues.length
    },
    broken,
    manifestErrors,
    mojibakeIssues
  };
}

export function formatMarkdownSummary(report) {
  const { origin, totals, manifests, broken, mojibakeIssues } = report;
  const pass = totals.broken === 0 && totals.manifestErrors === 0 && totals.mojibake === 0;
  const lines = [
    `## ${pass ? "✅" : "❌"} llms.txt & Sitemap Integrity Guard — \`${origin}\``,
    "",
    `| Metric | Value |`,
    `| :--- | ---: |`,
    `| Unique URLs checked | ${totals.checked} |`,
    `| Healthy (HTTP 2xx/3xx) | ${totals.ok} |`,
    `| Broken URLs (4xx/5xx/error) | ${totals.broken} |`,
    `| Manifest errors | ${totals.manifestErrors} |`,
    `| UTF-8 mojibake findings | ${totals.mojibake} |`,
    ""
  ];
  if (manifests.length) {
    lines.push("### Manifests", "| Manifest | Status | URLs Found |", "| :--- | :--- | ---: |");
    for (const m of manifests) {
      lines.push(`| \`${m.path}\` | ${m.ok ? `HTTP ${m.status}` : `FAIL (${m.error || m.status})`} | ${m.urlCount} |`);
    }
    lines.push("");
  }
  if (broken.length) {
    lines.push("### Broken URLs", "| Status | URL | Referenced In |", "| :--- | :--- | :--- |");
    for (const b of broken) {
      lines.push(`| ${b.status || b.error} | ${b.url} | ${b.sources.join(", ")} |`);
    }
    lines.push("");
  }
  if (mojibakeIssues.length) {
    lines.push("### UTF-8 Mojibake Findings", "| Sample | URL |", "| :--- | :--- |");
    for (const m of mojibakeIssues) lines.push(`| \`${m.sample}\` | ${m.url} |`);
    lines.push("");
  }
  return lines.join("\n");
}
