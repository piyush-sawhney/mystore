#!/usr/bin/env node
/**
 * Public-route JS budget gate.
 *
 * The storefront and Digital Parchi must stay fast on a budget Android phone,
 * so their lazy-loaded JS graph (route chunk + shared chunks it pulls in) is
 * capped. The shared app shell (`index.html` entry: React, Router, client) is
 * measured separately because every route pays it once.
 *
 * Usage: node scripts/check-bundle-budget.mjs [distDir]
 * Env:   BUNDLE_BUDGET_KB (default 90)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const dist = process.argv[2] ?? "dist";
const budgetKb = Number(process.env.BUNDLE_BUDGET_KB ?? 90);
const manifest = JSON.parse(readFileSync(join(dist, ".vite/manifest.json"), "utf8"));

const publicRoutes = [
  "src/features/storefront/StorefrontPage.tsx",
  "src/features/tracking/TrackingPage.tsx",
  "src/features/tracking/BillPage.tsx",
];

function collect(key, seen = new Set()) {
  const entry = manifest[key];
  // index.html is the always-loaded app shell; it is not route-specific.
  if (!entry || key === "index.html" || seen.has(key)) return seen;
  seen.add(key);
  for (const imported of entry.imports ?? []) collect(imported, seen);
  return seen;
}

let failed = false;
for (const route of publicRoutes) {
  const chunks = [...collect(route)];
  const gzipped = chunks.reduce((total, key) => {
    const buffer = readFileSync(join(dist, manifest[key].file));
    return total + gzipSync(buffer, { level: 9 }).length;
  }, 0);
  const kb = gzipped / 1024;
  const status = kb <= budgetKb ? "ok" : "OVER BUDGET";
  console.log(`${route}: ${kb.toFixed(1)} KB gzip across ${chunks.length} chunks (${status})`);
  if (kb > budgetKb) failed = true;
}

if (failed) {
  console.error(`\nPublic route JS exceeds the ${budgetKb} KB gzip budget.`);
  process.exit(1);
}
console.log(`\nAll public routes are within the ${budgetKb} KB gzip budget.`);
