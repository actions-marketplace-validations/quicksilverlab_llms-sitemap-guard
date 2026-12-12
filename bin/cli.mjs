#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { formatMarkdownSummary, runAudit } from "../src/guard.mjs";

function boolVal(v, fallback) {
  if (v === undefined || v === null || v === "") return fallback;
  return !/^(false|0|no|off)$/i.test(String(v).trim());
}

function parseCli(argv) {
  const args = argv.slice(2);
  if (args.includes("--ci")) {
    return {
      url: process.env.INPUT_URL || "",
      checkLlms: boolVal(process.env.INPUT_CHECK_LLMS, true),
      checkSitemap: boolVal(process.env.INPUT_CHECK_SITEMAP, true),
      checkMojibake: boolVal(process.env.INPUT_CHECK_MOJIBAKE, true),
      maxUrls: Number(process.env.INPUT_MAX_URLS || 250),
      concurrency: Number(process.env.INPUT_CONCURRENCY || 10),
      timeoutMs: Number(process.env.INPUT_TIMEOUT_MS || 10000),
      failOnBroken: boolVal(process.env.INPUT_FAIL_ON_BROKEN, true),
      json: false
    };
  }
  const opts = { url: "", checkLlms: true, checkSitemap: true, checkMojibake: true, maxUrls: 250, concurrency: 10, timeoutMs: 10000, failOnBroken: true, json: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--skip-llms") opts.checkLlms = false;
    else if (a === "--skip-sitemap") opts.checkSitemap = false;
    else if (a === "--skip-mojibake") opts.checkMojibake = false;
    else if (a === "--no-fail") opts.failOnBroken = false;
    else if (a === "--json") opts.json = true;
    else if (a === "--max-urls") opts.maxUrls = Number(args[++i] || 250);
    else if (a === "--concurrency") opts.concurrency = Number(args[++i] || 10);
    else if (a === "--timeout-ms") opts.timeoutMs = Number(args[++i] || 10000);
    else if (!a.startsWith("-") && !opts.url) opts.url = a;
  }
  return opts;
}

const opts = parseCli(process.argv);
if (!opts.url) {
  console.error("Usage: llms-sitemap-guard <https://example.com> [--skip-llms] [--skip-sitemap] [--skip-mojibake] [--max-urls 250] [--json]");
  process.exit(2);
}

const report = await runAudit(opts);
const md = formatMarkdownSummary(report);

if (opts.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(md);
}

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    [
      `checked_count=${report.totals.checked}`,
      `ok_count=${report.totals.ok}`,
      `broken_count=${report.totals.broken}`,
      `mojibake_count=${report.totals.mojibake}`
    ].join("\n") + "\n"
  );
}
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

const failed = report.totals.broken > 0 || report.totals.manifestErrors > 0 || report.totals.mojibake > 0;
if (opts.failOnBroken && failed) {
  process.exit(1);
}
