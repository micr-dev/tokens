import { existsSync, readFileSync } from "node:fs";

import { parseJsonTextWithLimit } from "../../../../packages/cli/src/lib/utils";
import type {
  Insights,
  JsonUsageSummary,
  ModelUsage,
} from "../../../../packages/cli/src/interfaces";

const DECEPTICON_MAX_IMPORT_BYTES_ENV = "SLOPMETER_WEB_DECEPTICON_MAX_BYTES";
const DEFAULT_DECEPTICON_MAX_IMPORT_BYTES = 8 * 1024 * 1024;

/**
 * One-time import of the Decepticon hunt fleet's estimated token usage
 * (Nov 28 - Dec 2, 2026, ~32 cloud VMs running source-review hunts). The
 * fleet's own usage records died with the VMs and the old gateway host, so
 * these daily rows are an estimate derived from supervisor telemetry
 * (per-VM call rates, fleet size, and uptime measured at 15-minute
 * intervals). The import is a raw JsonUsageSummary payload, not a message
 * log, so it is validated structurally only.
 */
export async function loadDecepticonSummary(
  importPath: string,
): Promise<JsonUsageSummary | null> {
  if (!existsSync(importPath)) {
    return null;
  }

  const maxBytes = getPositiveIntegerEnv(
    DECEPTICON_MAX_IMPORT_BYTES_ENV,
    DEFAULT_DECEPTICON_MAX_IMPORT_BYTES,
  );
  const payload = parseJsonTextWithLimit<{ providers: JsonUsageSummary[] }>(
    readFileSync(importPath, "utf8"),
    importPath,
    { maxBytes },
  );

  const summary = payload.providers?.find(
    (provider) => provider.provider === "decepticon",
  );

  if (!summary || !Array.isArray(summary.daily) || summary.daily.length === 0) {
    throw new Error(
      `Decepticon import at ${importPath} has no decepticon provider rows.`,
    );
  }

  return {
    provider: "decepticon",
    daily: summary.daily,
    insights: summary.insights ?? buildDecepticonInsights(summary.daily),
  };
}

// The estimated import has a single synthetic model entry per day; derive
// insights from the rows when the file omits them.
function buildDecepticonInsights(daily: JsonUsageSummary["daily"]): Insights {
  const modelTotals = new Map<string, ModelUsage["tokens"]>();

  for (const row of daily) {
    for (const breakdown of row.breakdown ?? []) {
      const existing = modelTotals.get(breakdown.name);
      if (!existing) {
        modelTotals.set(breakdown.name, breakdown.tokens);
        continue;
      }
      existing.input += breakdown.tokens.input;
      existing.output += breakdown.tokens.output;
      existing.cache.input += breakdown.tokens.cache.input;
      existing.cache.output += breakdown.tokens.cache.output;
      existing.total += breakdown.tokens.total;
    }
  }

  let top: ModelUsage | undefined;
  for (const [name, tokens] of modelTotals) {
    if (!top || tokens.total > top.tokens.total) {
      top = { name, tokens };
    }
  }

  return {
    mostUsedModel: top,
    recentMostUsedModel: top,
    streaks: {
      longest: daily.length,
      current: 0,
    },
  };
}

function getPositiveIntegerEnv(name: string, fallback: number) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
