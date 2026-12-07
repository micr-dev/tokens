import { existsSync, readFileSync } from "node:fs";

import { parseJsonTextWithLimit } from "../../../../packages/cli/src/lib/utils";
import type {
  Insights,
  JsonUsageSummary,
  ModelUsage,
} from "../../../../packages/cli/src/interfaces";

const OTHER_MAX_IMPORT_BYTES_ENV = "SLOPMETER_WEB_OTHER_MAX_BYTES";
const DEFAULT_OTHER_MAX_IMPORT_BYTES = 8 * 1024 * 1024;

/**
 * One-time import of token usage from tools without their own scanner:
 * - Decepticon hunt fleet (Nov 28 - Dec 2, 2026, ~32 cloud VMs): estimates
 *   derived from supervisor telemetry, since the fleet's own records died
 *   with the VMs and the old gateway host. Model names carry "(est.)".
 * - Beale bounty hunts (Oct 30 - Nov 9, 2026): exact per-turn usage
 *   extracted from Beale's session event store. Model names carry "[beale]".
 * The import is a raw JsonUsageSummary payload, not a message log, so it is
 * validated structurally only.
 */
export async function loadOtherUsageSummary(
  importPath: string,
): Promise<JsonUsageSummary | null> {
  if (!existsSync(importPath)) {
    return null;
  }

  const maxBytes = getPositiveIntegerEnv(
    OTHER_MAX_IMPORT_BYTES_ENV,
    DEFAULT_OTHER_MAX_IMPORT_BYTES,
  );
  const payload = parseJsonTextWithLimit<{ providers: JsonUsageSummary[] }>(
    readFileSync(importPath, "utf8"),
    importPath,
    { maxBytes },
  );

  const summary = payload.providers?.find(
    (provider) => provider.provider === "other",
  );

  if (!summary || !Array.isArray(summary.daily) || summary.daily.length === 0) {
    throw new Error(
      `Other-tools import at ${importPath} has no other provider rows.`,
    );
  }

  return {
    provider: "other",
    daily: summary.daily,
    insights: summary.insights ?? buildOtherInsights(summary.daily),
  };
}

// The estimated import has a single synthetic model entry per day; derive
// insights from the rows when the file omits them.
function buildOtherInsights(daily: JsonUsageSummary["daily"]): Insights {
  const modelTotals = new Map<string, ModelUsage["tokens"]>();

  for (const row of daily) {
    for (const breakdown of row.breakdown ?? []) {
      const existing = modelTotals.get(breakdown.name);
      if (!existing) {
        modelTotals.set(breakdown.name, {
          input: breakdown.tokens.input,
          output: breakdown.tokens.output,
          cache: { ...breakdown.tokens.cache },
          total: breakdown.tokens.total,
        });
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
