import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement, Profiler, StrictMode } from "react";
import { Window } from "happy-dom";
import { Cursor, type CursorProps } from "../components/cursor";

async function createHarness() {
  const window = new Window({ width: 800, height: 600 });
  const frames = new Map<number, FrameRequestCallback>();
  const observers = new Set<TestResizeObserver>();
  let nextFrame = 0;
  let commits = 0;
  let layoutReads = 0;
  let tooltipWidth = 320;
  let tooltipHeight = 200;

  class TestResizeObserver {
    constructor(readonly callback: () => void) {}
    observe() {
      observers.add(this);
    }
    disconnect() {
      observers.delete(this);
    }
  }

  Object.defineProperties(window, {
    requestAnimationFrame: {
      configurable: true,
      value(callback: FrameRequestCallback) {
        frames.set(++nextFrame, callback);
        return nextFrame;
      },
    },
    cancelAnimationFrame: {
      configurable: true,
      value(id: number) {
        frames.delete(id);
      },
    },
  });
  Object.defineProperties(window.HTMLElement.prototype, {
    offsetWidth: {
      configurable: true,
      get() {
        layoutReads++;
        return tooltipWidth;
      },
    },
    offsetHeight: {
      configurable: true,
      get() {
        layoutReads++;
        return tooltipHeight;
      },
    },
  });

  const globals: Record<string, unknown> = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    SVGElement: window.SVGElement,
    ResizeObserver: TestResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originalGlobals = new Map(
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

  const { createRoot } = await import("react-dom/client");
  const container = window.document.createElement("div");
  window.document.body.append(container);
  const root = createRoot(container as unknown as HTMLElement);
  let mounted = true;

  return {
    window,
    frames,
    observers,
    get commits() {
      return commits;
    },
    get layoutReads() {
      return layoutReads;
    },
    get shell() {
      return container.querySelector<InstanceType<typeof window.HTMLElement>>(
        ".cursor-shell",
      )!;
    },
    get icon() {
      return container.querySelector<InstanceType<typeof window.SVGElement>>(
        ".cursor-shell__icon",
      )!;
    },
    get tooltip() {
      return container.querySelector<InstanceType<typeof window.HTMLElement>>(
        ".cursor-tooltip",
      )!;
    },
    async render(props: Partial<CursorProps> = {}) {
      await act(async () => {
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(
              Profiler,
              { id: "cursor", onRender: () => commits++ },
              createElement(Cursor, {
                active: true,
                className: "cursor-tooltip",
                children: "Tooltip",
                ...props,
              }),
            ),
          ),
        );
      });
    },
    move(x: number, y: number) {
      window.dispatchEvent(
        new window.PointerEvent("pointermove", { clientX: x, clientY: y }),
      );
    },
    async flushFrame() {
      await act(async () => {
        const callbacks = [...frames.values()];
        frames.clear();
        for (const callback of callbacks) callback(0);
      });
    },
    setTooltipSize(width: number, height: number) {
      tooltipWidth = width;
      tooltipHeight = height;
    },
    notifyTooltipResize() {
      for (const observer of observers) observer.callback();
    },
    resizeViewport(width: number, height: number) {
      Object.defineProperties(window, {
        innerWidth: { configurable: true, value: width },
        innerHeight: { configurable: true, value: height },
      });
      window.dispatchEvent(new window.Event("resize"));
    },
    async unmount() {
      if (mounted) {
        await act(async () => root.unmount());
        mounted = false;
      }
    },
    async cleanup() {
      if (mounted) {
        await act(async () => root.unmount());
      }
      await window.happyDOM.close();
      for (const [key, descriptor] of originalGlobals) {
        if (descriptor) {
          Object.defineProperty(globalThis, key, descriptor);
        } else {
          Reflect.deleteProperty(globalThis, key);
        }
      }
    },
  };
}

test("cursor coalesces pointer movement without React commits or layout reads", async () => {
  const harness = await createHarness();
  try {
    await harness.render({ showTooltip: true });
    assert.equal(harness.shell.style.visibility, "hidden");
    const commits = harness.commits;
    const layoutReads = harness.layoutReads;

    harness.move(10, 10);
    harness.move(20, 30);
    harness.move(100, 120);
    assert.equal(harness.frames.size, 1);
    await harness.flushFrame();

    assert.equal(harness.shell.style.visibility, "visible");
    assert.equal(harness.icon.style.transform, "translate3d(97px, 117px, 0)");
    assert.equal(
      harness.tooltip.style.transform,
      "translate3d(118px, 138px, 0)",
    );

    for (let index = 0; index < 20; index++) {
      harness.move(100 + index, 120 + index);
      await harness.flushFrame();
    }
    assert.equal(harness.commits, commits);
    assert.equal(harness.layoutReads, layoutReads);
  } finally {
    await harness.cleanup();
  }
});

test("cursor reclamps after tooltip content, observed size, and viewport changes", async () => {
  const harness = await createHarness();
  try {
    await harness.render({ showTooltip: true });
    harness.move(790, 590);
    await harness.flushFrame();
    assert.equal(
      harness.tooltip.style.transform,
      "translate3d(468px, 388px, 0)",
    );

    harness.setTooltipSize(200, 400);
    await harness.render({ showTooltip: true, children: "Longer tooltip" });
    assert.equal(
      harness.tooltip.style.transform,
      "translate3d(588px, 188px, 0)",
    );

    harness.setTooltipSize(400, 300);
    harness.notifyTooltipResize();
    assert.equal(
      harness.tooltip.style.transform,
      "translate3d(388px, 288px, 0)",
    );

    harness.resizeViewport(500, 400);
    assert.equal(harness.tooltip.style.transform, "translate3d(88px, 88px, 0)");
    harness.resizeViewport(100, 100);
    assert.equal(harness.tooltip.style.transform, "translate3d(12px, 12px, 0)");
  } finally {
    await harness.cleanup();
  }
});

test("cursor preserves controlled positions and tracks movement while inactive", async () => {
  const harness = await createHarness();
  try {
    await harness.render({ position: { x: 0, y: 0 } });
    assert.equal(harness.shell.style.visibility, "visible");
    assert.equal(harness.icon.style.transform, "translate3d(-3px, -3px, 0)");

    harness.move(600, 400);
    assert.equal(harness.frames.size, 0);
    await harness.render({ position: { x: 200, y: 100 } });
    assert.equal(harness.icon.style.transform, "translate3d(197px, 97px, 0)");

    await harness.render({ position: null });
    assert.equal(harness.icon.style.transform, "translate3d(597px, 397px, 0)");
    await harness.render({ active: false });
    assert.equal(harness.shell.style.visibility, "hidden");
    harness.move(100, 100);
    assert.equal(harness.frames.size, 0);

    await harness.render({ active: true });
    assert.equal(harness.shell.style.visibility, "visible");
    assert.equal(harness.icon.style.transform, "translate3d(97px, 97px, 0)");
  } finally {
    await harness.cleanup();
  }
});

test("cursor clears pending movement on blur, leave, and unmount", async () => {
  const harness = await createHarness();
  try {
    await harness.render({ showTooltip: true });
    harness.move(100, 100);
    harness.window.dispatchEvent(new harness.window.Event("blur"));
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.shell.style.visibility, "hidden");

    harness.move(200, 200);
    await harness.flushFrame();
    assert.equal(harness.shell.style.visibility, "visible");
    harness.move(300, 300);
    harness.window.document.documentElement.dispatchEvent(
      new harness.window.Event("mouseleave"),
    );
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.shell.style.visibility, "hidden");

    harness.move(400, 400);
    assert.equal(harness.frames.size, 1);
    await harness.unmount();
    assert.equal(harness.frames.size, 0);
    assert.equal(harness.observers.size, 0);
    harness.move(500, 500);
    assert.equal(harness.frames.size, 0);
  } finally {
    await harness.cleanup();
  }
});
