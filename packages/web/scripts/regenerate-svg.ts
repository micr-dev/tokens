import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildBundledPublishedDataModule, renderPublishedSvg } from "./publish-usage";
import type { PublishedUsagePayload } from "../../cli/src/lib/export";
import type { PublishedCostPayload } from "../lib/types";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const JSON_PATH = resolve(
  REPO_ROOT,
  ".slopmeter-data/published/daily-usage.json",
);
const COST_PATH = resolve(
  REPO_ROOT,
  ".slopmeter-data/published/cost-analysis.json",
);
const SVG_OUTPUT_PATH = resolve(
  REPO_ROOT,
  ".slopmeter-data/published/heatmap-last-year.svg",
);
const MODULE_PATH = resolve(
  REPO_ROOT,
  "packages/web/lib/published-data.generated.ts",
);

const payload: PublishedUsagePayload = JSON.parse(
  readFileSync(JSON_PATH, "utf8"),
);

const costPayload: PublishedCostPayload | null = (() => {
  try {
    return JSON.parse(readFileSync(COST_PATH, "utf8"));
  } catch {
    return null;
  }
})();

// Regenerate SVG from the corrected data
const svg = renderPublishedSvg(payload);
console.log("SVG regenerated, length:", svg.length);

// Save SVG file
writeFileSync(SVG_OUTPUT_PATH, svg, "utf8");
console.log("SVG written to:", SVG_OUTPUT_PATH);

// Verify the SVG has correct totals
const inputMatch = svg.match(/INPUT TOKENS<\/text><text[^>]*>([^<]+)/);
const totalMatch = svg.match(/TOTAL TOKENS<\/text><text[^>]*>([^<]+)/);
console.log("SVG All Providers input:", inputMatch?.[1]);
console.log("SVG All Providers total:", totalMatch?.[1]);

// Rebuild the TS module (same format as publish-usage.ts)
const moduleContent = buildBundledPublishedDataModule(
  payload,
  svg,
  costPayload,
);
writeFileSync(MODULE_PATH, moduleContent, "utf8");
console.log("TS module written to:", MODULE_PATH);
