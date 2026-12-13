import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { detectMojibake, extractMarkdownUrls, extractSitemapUrls, formatMarkdownSummary, runAudit } from "../src/guard.mjs";

test("extractMarkdownUrls strips trailing punctuation and deduplicates URLs", () => {
  const urls = extractMarkdownUrls("Check [Docs](https://example.com/a), and https://example.com/b. Also https://example.com/a!");
  assert.deepEqual(urls, ["https://example.com/a", "https://example.com/b"]);
});

test("extractSitemapUrls distinguishes sitemapindex from urlset", () => {
  const idx = extractSitemapUrls("<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap></sitemapindex>");
  assert.equal(idx.isIndex, true);
  assert.deepEqual(idx.locs, ["https://example.com/s1.xml"]);

  const set = extractSitemapUrls("<urlset><url><loc>https://example.com/p?a=1&amp;b=2</loc></url></urlset>");
  assert.equal(set.isIndex, false);
  assert.deepEqual(set.locs, ["https://example.com/p?a=1&b=2"]);
});

test("detectMojibake flags common UTF-8 decoding corruption and passes clean UTF-8", () => {
  assert.equal(detectMojibake("Clean — em dash → arrow · dot"), null);
  assert.equal(detectMojibake("Broken â€” em dash"), "â€”");
  assert.equal(detectMojibake("Broken Â· dot"), "Â·");
});

test("HTTP 200 HTML fallbacks fail both checks without crawling the page's links", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    return new Response('<!-- fallback -->\n<!doctype html><body><a href="https://placeholder.test/">Home</a></body>', {
      headers: { "content-type": url.endsWith(".xml") ? "application/xml" : "text/html; charset=utf-8" }
    });
  });
  const report = await runAudit({ url: "https://demo.test" });
  assert.deepEqual(calls, ["https://demo.test/llms.txt", "https://demo.test/sitemap.xml"]);
  assert.equal(report.totals.checked, 0);
  assert.equal(report.totals.manifestErrors, 2);
  assert.match(formatMarkdownSummary(report), /^## ❌/);
  assert.match(formatMarkdownSummary(report), /HTML page/);
});

test("a valid XML index cannot mask empty, malformed or fallback child manifests", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    const docs = {
      "/sitemap.xml": '<?xml version="1.0"?>\n<!-- ok --><sitemapindex xmlns="urn:sample">' +
        ["zero", "wrong", "home"].map(name => `<sitemap><loc>https://demo.test/${name}</loc></sitemap>`).join("") +
        "</sitemapindex>",
      "/zero": "<urlset><!-- <loc>https://demo.test/ignored</loc> --></urlset>",
      "/wrong": "<feed><loc>https://demo.test/ignored</loc></feed>",
      "/home": "<html><body>Home</body></html>"
    };
    return new Response(docs[new URL(url).pathname], { headers: { "content-type": "text/plain" } });
  });
  const report = await runAudit({ url: "https://demo.test", checkLlms: false });
  assert.equal(report.manifests[0].ok, true);
  assert.deepEqual(report.manifestErrors.map(m => m.path), ["/zero", "/wrong", "/home"]);
  assert.equal(report.totals.checked, 0);
});

test("empty or HTML-shaped text/plain llms files fail even when sitemap checks are disabled", async (t) => {
  const documents = [" \n", "<main>Home</main>", "<meta charset=utf-8><title>Home</title>", "<h1>Home</h1>"];
  let index = 0;
  t.mock.method(globalThis, "fetch", async () => new Response(documents[index++], { headers: { "content-type": "text/plain" } }));
  for (let i = 0; i < documents.length; i++) {
    const report = await runAudit({ url: "https://demo.test", checkSitemap: false });
    assert.equal(report.totals.manifestErrors, 1);
    assert.equal(report.totals.checked, 0);
  }
});

test("a stylesheet query leaves a valid sitemap intact and hidden draft links stay out of the audit", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(url);
    if (url.endsWith("/llms.txt")) return new Response("# Docs\n<!-- [Old](https://demo.test/old) -->");
    if (url.endsWith("/sitemap.xml")) return new Response(
      '<?xml version="1.0"?>\n<?xml-stylesheet href="/style.xsl?v=2" type="text/xsl"?>\n' +
      '<urlset><url><loc>https://demo.test/guide</loc></url></urlset>',
      { headers: { "content-type": "application/xml" } });
    return new Response("<h1>Guide</h1>", { headers: { "content-type": "text/html" } });
  });
  const report = await runAudit({ url: "https://demo.test" });
  assert.equal(report.totals.manifestErrors, 0);
  assert.equal(report.totals.ok, 1);
  assert.deepEqual(calls, ["https://demo.test/llms.txt", "https://demo.test/sitemap.xml", "https://demo.test/guide"]);
});

test("runAudit end-to-end catches 404s, mojibake, and recurses sitemap index cleanly", async () => {
  let base = "";
  const srv = http.createServer((req, res) => {
    const p = req.url;
    if (p === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`# Demo\n- [Home](${base}/)\n- [Broken](${base}/missing-guide)\n`);
    } else if (p === "/sitemap.xml") {
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(`<sitemapindex><sitemap><loc>${base}/s-pages.xml</loc></sitemap></sitemapindex>`);
    } else if (p === "/s-pages.xml") {
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(`<urlset><url><loc>${base}/</loc></url><url><loc>${base}/bad-utf8</loc></url></urlset>`);
    } else if (p === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html><body>Clean — OK</body></html>");
    } else if (p === "/bad-utf8") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html><body>Corrupted â†’ arrow</body></html>");
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
    }
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const rep = await runAudit({ url: base, concurrency: 4, timeoutMs: 3000 });
    assert.equal(rep.totals.checked, 3);
    assert.equal(rep.totals.ok, 2);
    assert.equal(rep.totals.broken, 1);
    assert.equal(rep.broken[0].status, 404);
    assert.deepEqual(rep.broken[0].sources, ["/llms.txt"]);
    assert.equal(rep.totals.mojibake, 1);
    assert.equal(rep.mojibakeIssues[0].url, `${base}/bad-utf8`);
    const md = formatMarkdownSummary(rep);
    assert.match(md, /Broken URLs/);
    assert.match(md, /missing-guide/);
    assert.match(md, /UTF-8 Mojibake Findings/);
  } finally {
    srv.close();
  }
});

test("mojibake check only inspects same-origin pages and ignores external docs quoting mojibake", async () => {
  let extBase = "";
  const extSrv = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<html><body>Example mojibake docs: â€” â†’ Â·</body></html>");
  });
  await new Promise((r) => extSrv.listen(0, "127.0.0.1", r));
  extBase = `http://127.0.0.1:${extSrv.address().port}`;

  let mainBase = "";
  const mainSrv = http.createServer((req, res) => {
    if (req.url === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`# Main\n- [Home](${mainBase}/)\n- [External](${extBase}/readme)\n`);
    } else {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html><body>Clean UTF-8 — OK</body></html>");
    }
  });
  await new Promise((r) => mainSrv.listen(0, "127.0.0.1", r));
  mainBase = `http://127.0.0.1:${mainSrv.address().port}`;

  try {
    const rep = await runAudit({ url: mainBase, checkSitemap: false, concurrency: 4, timeoutMs: 3000 });
    assert.equal(rep.totals.checked, 2);
    assert.equal(rep.totals.ok, 2);
    assert.equal(rep.totals.broken, 0);
    assert.equal(rep.totals.mojibake, 0);
  } finally {
    mainSrv.close();
    extSrv.close();
  }
});
