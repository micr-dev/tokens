import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { UsageSummary } from "../../../cli/src/interfaces";
import {
  addDailyTokenTotals,
  totalsToRows,
  type DailyTotalsByDate,
} from "../../../cli/src/lib/utils";

interface CapyItem {
  start: string;
  dimensions: { model: string | null; itemType: string; userId: string | null };
  tokens: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
}

export function addCapyItems(
  totals: DailyTotalsByDate,
  items: CapyItem[],
  userId: string,
) {
  for (const { start, dimensions, tokens } of items) {
    if (dimensions.userId !== userId || dimensions.itemType !== "llm") continue;
    const {
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens,
      cacheWriteTokens,
    } = tokens;
    if (
      ![input, output, cacheReadTokens, cacheWriteTokens].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      ) ||
      cacheReadTokens + cacheWriteTokens > input
    ) {
      throw new Error(`Invalid Capy token counts for ${start}`);
    }
    if (!input && !output) continue;
    // Keep the UTC bucket's calendar date in the publisher's local date format.
    const date = new Date(start.slice(0, 10) + "T00:00:00");
    addDailyTokenTotals(
      totals,
      date,
      {
        input,
        output,
        cache: { input: cacheReadTokens, output: cacheWriteTokens },
        total: input + output,
      },
      dimensions.model ?? "unknown",
    );
  }
}

async function fetchCapyUsage(key: string, userId: string, end: Date) {
  const totals: DailyTotalsByDate = new Map();
  // The API permits at most one year per daily query. The account's first
  // activity was in November 2026, so refresh every year from then onward.
  for (let year = 2026; year <= end.getUTCFullYear(); year++) {
    const url = new URL("https://api.capy.ai/api/v1/usage/series");
    const until = Math.min(end.getTime(), Date.UTC(year + 1, 0, 1));
    url.searchParams.set("from", new Date(Date.UTC(year, 0, 1)).toISOString());
    url.searchParams.set("to", new Date(until).toISOString());
    url.searchParams.set("userIds", userId);
    url.searchParams.append("groupBy", "user");
    url.searchParams.append("groupBy", "item");
    url.searchParams.set("limit", "1000");
    while (true) {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok)
        throw new Error(`Capy usage request failed (HTTP ${response.status})`);
      const page: { items: CapyItem[]; cursor: string | null } =
        await response.json();
      addCapyItems(totals, page.items, userId);
      if (!page.cursor) break;
      url.searchParams.set("cursor", page.cursor);
    }
  }
  return totalsToRows(totals);
}

export async function loadCapySummary(): Promise<UsageSummary | null> {
  const path = join(homedir(), ".config/capy-acp/api-key");
  if (!existsSync(path)) return null;
  const userId = readFileSync(
    join(homedir(), ".config/capy-acp/user-id"),
    "utf8",
  ).trim();
  if (!userId) throw new Error("Capy requires a personal user ID.");
  const daily = await fetchCapyUsage(
    readFileSync(path, "utf8").trim(),
    userId,
    new Date(),
  );
  return daily.length ? { provider: "capy", daily } : null;
}
