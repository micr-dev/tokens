/// <reference types="bun" />

import assert from "node:assert/strict";
import test from "node:test";
import { mock } from "bun:test";
import { Window } from "happy-dom";
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { buildAnalytics } from "../lib/analytics";
import type {
  DetailsAnalytics,
  PublishedCostPayload,
  PublishedUsagePayload,
} from "../lib/types";

let selectedSegment: string | null = "models";

mock.module("next/navigation", () => ({
  useSelectedLayoutSegment: () => selectedSegment,
}));
mock.module("next/link", () => ({
  default: ({
    scroll: _scroll,
    ...props
  }: ComponentProps<"a"> & { scroll?: boolean }) => createElement("a", props),
}));

const { SvgUsage } = await import("../app/svg-usage");

function createAnalytics() {
  const models = ["gpt-5.4", "gpt-5-mini"];
  const usage: PublishedUsagePayload = {
    version: "2026-03-03",
    start: "2026-01-03",
    end: "2026-02-05",
    updatedAt: "2026-02-05T00:00:00.000Z",
    providers: [
      {
        provider: "codex",
        daily: models.map((name, index) => {
          const tokens = {
            input: (index + 1) * 100,
            output: 0,
            cache: { input: 0, output: 0 },
            total: (index + 1) * 100,
          };

          return {
            date: index === 0 ? "2026-01-03" : "2026-02-05",
            ...tokens,
            breakdown: [{ name, tokens }],
          };
        }),
      },
    ],
  };
  const monthly = models.map((_, index) => ({
    month: index === 0 ? "2026-01" : "2026-02",
    inputTokens: (index + 1) * 100,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalTokens: (index + 1) * 100,
    costUsd: index + 1,
  }));
  const cost: PublishedCostPayload = {
    version: "2026-03-03",
    generatedAt: usage.updatedAt,
    source: "test fixture",
    dateRange: { start: usage.start, end: usage.end },
    grandTotalTokens: 300,
    harnessTotalCostUsd: 3,
    modelTotalCostUsd: 3,
    coverageNote: "Complete test costs",
    harnesses: [
      {
        id: "codex",
        label: "Codex",
        activeDays: 2,
        firstDate: usage.start,
        lastDate: usage.end,
        totalCostUsd: 3,
        totalTokens: 300,
        inputTokens: 300,
        outputTokens: 0,
        cacheReadTokens: 0,
        monthly,
      },
    ],
    models: models.map((name, index) => ({
      name,
      totalCostUsd: index + 1,
      totalTokens: monthly[index].totalTokens,
      inputTokens: monthly[index].inputTokens,
      outputTokens: 0,
      cacheReadTokens: 0,
      monthsActive: 1,
      monthly: [monthly[index]],
    })),
    monthlyTotals: monthly,
    modelWarnings: [],
  };

  return buildAnalytics(usage, cost);
}

async function mountUsage(segment: string, analytics: DetailsAnalytics) {
  selectedSegment = segment;
  const dom = new Window({ url: "http://localhost/" });
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  const requestFrame = (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  };
  const cancelFrame = (id: number) => {
    frames.delete(id);
  };
  Object.defineProperties(dom, {
    requestAnimationFrame: { value: requestFrame },
    cancelAnimationFrame: { value: cancelFrame },
  });
  const globals: Record<string, unknown> = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    SVGElement: dom.SVGElement,
    SVGRectElement: dom.SVGRectElement,
    PointerEvent: dom.PointerEvent,
    MouseEvent: dom.MouseEvent,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: requestFrame,
    cancelAnimationFrame: cancelFrame,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );

  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  await act(async () => {
    root.render(
      createElement(SvgUsage, { svgMarkup: "", analytics, children: null }),
    );
  });

  return {
    host,
    async navigate(segment: string | null) {
      selectedSegment = segment;
      await act(async () => {
        root.render(
          createElement(SvgUsage, { svgMarkup: "", analytics, children: null }),
        );
      });
    },
    async hover(target: Element, previous?: Element) {
      await act(async () => {
        previous?.dispatchEvent(
          new PointerEvent("pointerout", {
            bubbles: true,
            relatedTarget: target,
          }),
        );
        target.dispatchEvent(
          new PointerEvent("pointerover", {
            bubbles: true,
            relatedTarget: previous ?? null,
            clientX: 100,
            clientY: 100,
          }),
        );
        target.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 100,
            clientY: 100,
          }),
        );
        const pending = [...frames.values()];
        frames.clear();
        pending.forEach((callback) => callback(0));
      });
    },
    async click(target: Element) {
      await act(async () => {
        target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    },
    async cleanup() {
      await act(async () => root.unmount());
      await dom.happyDOM.close();

      for (const [key, descriptor] of originals) {
        if (descriptor) {
          Object.defineProperty(globalThis, key, descriptor);
        } else {
          Reflect.deleteProperty(globalThis, key);
        }
      }
    },
  };
}

function tooltipLabel(host: HTMLElement) {
  return host.querySelector(".cursor-tooltip__eyebrow")?.textContent;
}

function detailsControl(host: HTMLElement, group: string, label: string) {
  const control = [
    ...host.querySelectorAll(`[role="group"][aria-label="${group}"] button`),
  ].find((button) => button.textContent === label);
  assert.ok(control, `${group} control ${label} exists`);
  return control;
}

test("Details range controls update the chart and totals for every grouping", async () => {
  const ui = await mountUsage("details", createAnalytics());

  try {
    for (const group of ["Harnesses", "Models", "Families"]) {
      await ui.click(detailsControl(ui.host, "Usage grouping", group));

      for (const [label, days, total] of [
        ["7d", 7, "200"],
        ["1y", 365, "300"],
        ["90d", 90, "300"],
        ["30d", 30, "200"],
      ] as const) {
        await ui.click(detailsControl(ui.host, "Range", label));
        assert.equal(
          detailsControl(ui.host, "Range", label).getAttribute("aria-pressed"),
          "true",
        );
        assert.equal(ui.host.querySelectorAll(".burn-chart__day").length, days);
        assert.equal(
          ui.host.querySelector(".burn-table tfoot td")?.textContent,
          total,
        );
      }
    }
  } finally {
    await ui.cleanup();
  }
});

test("Details keeps the selected range and grouping when returning from another tab", async () => {
  const ui = await mountUsage("details", createAnalytics());

  try {
    await ui.click(detailsControl(ui.host, "Range", "1y"));
    await ui.click(detailsControl(ui.host, "Usage grouping", "Families"));
    const annualChart = ui.host
      .querySelector(".burn-chart__svg")
      ?.getAttribute("aria-label");
    assert.ok(annualChart);

    for (const segment of ["models", "cost", null]) {
      await ui.navigate(segment);
      assert.equal(ui.host.querySelector(".burn-view"), null);
      await ui.navigate("details");
      assert.equal(
        detailsControl(ui.host, "Range", "1y").getAttribute("aria-pressed"),
        "true",
      );
      assert.equal(
        detailsControl(ui.host, "Usage grouping", "Families").getAttribute(
          "aria-pressed",
        ),
        "true",
      );
      assert.equal(ui.host.querySelectorAll(".burn-chart__day").length, 365);
      assert.equal(
        ui.host.querySelector(".burn-chart__svg")?.getAttribute("aria-label"),
        annualChart,
      );
      assert.equal(
        ui.host.querySelector(".burn-table tfoot td")?.textContent,
        "300",
      );
    }
  } finally {
    await ui.cleanup();
  }
});

test("Details control changes clear the previous chart tooltip", async () => {
  const ui = await mountUsage("details", createAnalytics());

  try {
    for (const [group, label] of [
      ["Range", "1y"],
      ["Usage grouping", "Families"],
    ]) {
      const day = ui.host.querySelector(".burn-chart__day:last-child");
      assert.ok(day);
      await ui.hover(day);
      assert.ok(tooltipLabel(ui.host));
      // Keyboard activation need not move the pointer off the old target.
      await ui.click(detailsControl(ui.host, group, label));
      assert.equal(tooltipLabel(ui.host), undefined);
      await ui.hover(day);
      assert.ok(tooltipLabel(ui.host));
    }
  } finally {
    await ui.cleanup();
  }
});

test("model hover updates the tooltip without rebuilding the chart; period controls still work", async () => {
  const analytics = createAnalytics();
  let scalesReads = 0;
  analytics.vendors = analytics.vendors.map(
    (vendor) =>
      new Proxy(vendor, {
        get(target, key, receiver) {
          if (key === "scales") scalesReads += 1;
          return Reflect.get(target, key, receiver);
        },
      }),
  );
  const ui = await mountUsage("models", analytics);

  try {
    const segments = [...ui.host.querySelectorAll(".models-bar__segment")];
    assert.equal(segments.length, 2);
    const initialReads = scalesReads;
    assert.ok(initialReads > 0);

    await ui.hover(segments[0]);
    const firstLabel = tooltipLabel(ui.host);
    assert.ok(firstLabel);
    await ui.hover(segments[1], segments[0]);
    assert.ok(tooltipLabel(ui.host));
    assert.notEqual(tooltipLabel(ui.host), firstLabel);
    assert.equal(
      scalesReads,
      initialReads,
      "hover must not reread model chart data",
    );

    const weekButton = [...ui.host.querySelectorAll("button")].find(
      (button) => button.textContent === "Week",
    );
    assert.ok(weekButton);
    await ui.click(weekButton);
    assert.ok(ui.host.querySelector(".models-view--week"));
    assert.ok(
      scalesReads > initialReads,
      "period changes must update the chart",
    );
    assert.equal(
      tooltipLabel(ui.host),
      undefined,
      "period changes clear stale tooltips",
    );
  } finally {
    await ui.cleanup();
  }
});

test("cost hover leaves monthly buckets untouched; hiding a model still updates the chart", async () => {
  const analytics = createAnalytics();
  assert.ok(analytics.cost);
  let monthlyReads = 0;
  analytics.cost.models = analytics.cost.models.map(
    (model) =>
      new Proxy(model, {
        get(target, key, receiver) {
          if (key === "monthly") monthlyReads += 1;
          return Reflect.get(target, key, receiver);
        },
      }),
  );
  const ui = await mountUsage("cost", analytics);

  try {
    const rows = [...ui.host.querySelectorAll(".cost-visible-toggle")];
    assert.equal(rows.length, 2);
    assert.equal(ui.host.querySelectorAll(".cost-chart__segment").length, 2);
    const initialReads = monthlyReads;
    assert.ok(initialReads > 0);

    await ui.hover(rows[0]);
    const firstLabel = tooltipLabel(ui.host);
    assert.ok(firstLabel);
    await ui.hover(rows[1], rows[0]);
    assert.ok(tooltipLabel(ui.host));
    assert.notEqual(tooltipLabel(ui.host), firstLabel);
    assert.equal(
      monthlyReads,
      initialReads,
      "hover must not rebuild cost buckets",
    );

    await ui.click(rows[0]);
    assert.ok(rows[0].classList.contains("is-hidden"));
    assert.equal(ui.host.querySelectorAll(".cost-chart__segment").length, 1);
    assert.ok(
      monthlyReads > initialReads,
      "visibility controls must recompute buckets",
    );
  } finally {
    await ui.cleanup();
  }
});

test("moving between children of one tooltip target does not parse its payload again", async () => {
  const ui = await mountUsage("cost", createAnalytics());

  try {
    const row = ui.host.querySelector(".cost-visible-toggle");
    assert.ok(row);
    const label = row.querySelector(".cost-visible-toggle__label");
    const value = row.querySelector(".cost-visible-toggle__value");
    assert.ok(label);
    assert.ok(value);
    const getAttribute = row.getAttribute.bind(row);
    let payloadReads = 0;
    row.getAttribute = (name: string) => {
      if (name === "data-details-tooltip") payloadReads += 1;
      return getAttribute(name);
    };

    await ui.hover(label);
    const initialReads = payloadReads;
    const initialLabel = tooltipLabel(ui.host);
    assert.ok(initialReads > 0);
    assert.ok(initialLabel);
    await ui.hover(value, label);
    assert.equal(tooltipLabel(ui.host), initialLabel);
    assert.equal(payloadReads, initialReads);
  } finally {
    await ui.cleanup();
  }
});
