"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type SVGProps,
} from "react";

const viewportPadding = 12;
const fallbackTooltipWidth = 320;
const fallbackTooltipHeight = 220;
const pointerHotspot = { x: 3, y: 3 };
const tooltipOffset = { x: 18, y: 18 };

export interface CursorProps {
  active: boolean;
  accentColor?: string | null;
  children: ReactNode;
  className?: string;
  position?: { x: number; y: number } | null;
  showTooltip?: boolean;
}

function parseColor(color: string) {
  const hex = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);

  if (hex) {
    const value = hex[1];
    const normalized =
      value.length === 3
        ? value
            .split("")
            .map((part) => `${part}${part}`)
            .join("")
        : value;

    return {
      r: Number.parseInt(normalized.slice(0, 2), 16),
      g: Number.parseInt(normalized.slice(2, 4), 16),
      b: Number.parseInt(normalized.slice(4, 6), 16),
    };
  }

  const rgb = color
    .trim()
    .match(/^rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:,\s*[\d.]+)?\)$/i);

  if (rgb) {
    return {
      r: Number.parseInt(rgb[1], 10),
      g: Number.parseInt(rgb[2], 10),
      b: Number.parseInt(rgb[3], 10),
    };
  }

  return null;
}

function withAlpha(color: string, alpha: number) {
  const parsed = parseColor(color);

  if (!parsed) {
    return color;
  }

  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${alpha})`;
}

function getContrastColor(color: string) {
  const parsed = parseColor(color);

  if (!parsed) {
    return "#f8fafc";
  }

  const channels = [parsed.r, parsed.g, parsed.b].map((value) => {
    const normalized = value / 255;

    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  const luminance =
    channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;

  return luminance > 0.45 ? "#0f172a" : "#f8fafc";
}

function MouseIcon(props: Readonly<SVGProps<SVGSVGElement>>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={26}
      height={31}
      fill="none"
      aria-hidden="true"
      {...props}
    >
      <g clipPath="url(#cursor-clip)">
        <path
          fill="currentColor"
          fillRule="evenodd"
          stroke="var(--cursor-outline)"
          strokeLinecap="square"
          strokeWidth={2}
          d="M21.993 14.425 2.549 2.935l4.444 23.108 4.653-10.002z"
          clipRule="evenodd"
        />
      </g>
      <defs>
        <clipPath id="cursor-clip">
          <path fill="currentColor" d="M0 0h26v31H0z" />
        </clipPath>
      </defs>
    </svg>
  );
}

function clampTooltipPosition(
  x: number,
  y: number,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
) {
  return {
    x: Math.max(
      viewportPadding,
      Math.min(x, viewport.width - size.width - viewportPadding),
    ),
    y: Math.max(
      viewportPadding,
      Math.min(y, viewport.height - size.height - viewportPadding),
    ),
  };
}

export function Cursor({
  active,
  accentColor,
  children,
  className,
  position,
  showTooltip = false,
}: Readonly<CursorProps>) {
  const frameRef = useRef<number | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<SVGSVGElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const trackedPositionRef = useRef<{
    x: number;
    y: number;
  } | null>(null);
  const controlledPositionRef = useRef(position);
  const activeRef = useRef(active);
  const tooltipSizeRef = useRef({
    width: fallbackTooltipWidth,
    height: fallbackTooltipHeight,
  });
  const viewportRef = useRef({ width: 0, height: 0 });

  // Pointer movement only updates transforms. Keep it outside React so a
  // moving tooltip neither commits a render nor forces a layout every frame.
  const drawPosition = useCallback(() => {
    const shell = shellRef.current;
    const icon = iconRef.current;
    const resolvedPosition =
      controlledPositionRef.current ?? trackedPositionRef.current;

    if (!shell || !icon) {
      return;
    }

    if (!activeRef.current || !resolvedPosition) {
      shell.style.visibility = "hidden";
      return;
    }

    icon.style.transform = `translate3d(${resolvedPosition.x - pointerHotspot.x}px, ${resolvedPosition.y - pointerHotspot.y}px, 0)`;

    const tooltip = tooltipRef.current;

    if (tooltip) {
      const clamped = clampTooltipPosition(
        resolvedPosition.x + tooltipOffset.x,
        resolvedPosition.y + tooltipOffset.y,
        tooltipSizeRef.current,
        viewportRef.current,
      );

      tooltip.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
    }

    shell.style.visibility = "visible";
  }, []);

  const measureTooltip = useCallback(() => {
    const tooltip = tooltipRef.current;

    if (tooltip) {
      tooltipSizeRef.current = {
        width: tooltip.offsetWidth,
        height: tooltip.offsetHeight,
      };
    }
  }, []);

  useLayoutEffect(() => {
    activeRef.current = active;
    controlledPositionRef.current = position;
    viewportRef.current = {
      width: window.innerWidth,
      height: window.innerHeight,
    };
    drawPosition();
  }, [active, position, drawPosition]);

  useLayoutEffect(() => {
    // Measure new content before painting, then observe size changes caused by
    // font loading or wrapping. No element dimensions are read on pointermove.
    measureTooltip();
    drawPosition();

    const tooltip = tooltipRef.current;

    if (!tooltip) {
      return;
    }

    const observer = new ResizeObserver(() => {
      measureTooltip();
      drawPosition();
    });
    observer.observe(tooltip);

    return () => observer.disconnect();
  }, [children, className, showTooltip, drawPosition, measureTooltip]);

  useEffect(() => {
    function flushPointerPosition() {
      frameRef.current = null;
      drawPosition();
    }

    function handlePointerMove(event: PointerEvent) {
      trackedPositionRef.current = { x: event.clientX, y: event.clientY };

      if (!activeRef.current || controlledPositionRef.current) {
        return;
      }

      if (frameRef.current === null) {
        frameRef.current = window.requestAnimationFrame(flushPointerPosition);
      }
    }

    function clearPointer() {
      trackedPositionRef.current = null;

      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }

      drawPosition();
    }

    function handleResize() {
      viewportRef.current = {
        width: window.innerWidth,
        height: window.innerHeight,
      };
      measureTooltip();
      drawPosition();
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("blur", clearPointer);
    window.addEventListener("resize", handleResize);
    document.documentElement.addEventListener("mouseleave", clearPointer);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("blur", clearPointer);
      window.removeEventListener("resize", handleResize);
      document.documentElement.removeEventListener("mouseleave", clearPointer);

      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [drawPosition, measureTooltip]);

  const accent = accentColor?.trim() || "#111111";
  const foreground = getContrastColor(accent);

  const shellStyle = {
    visibility: "hidden",
    "--cursor-accent": accent,
    "--cursor-foreground": foreground,
    "--cursor-muted": withAlpha(foreground, 0.78),
    "--cursor-outline": withAlpha(
      "#ffffff",
      foreground === "#0f172a" ? 0.7 : 0.96,
    ),
    "--cursor-note": withAlpha(foreground, 0.14),
  } as CSSProperties;

  return (
    <div ref={shellRef} className="cursor-shell" style={shellStyle}>
      <MouseIcon ref={iconRef} className="cursor-shell__icon" />
      {showTooltip ? (
        <div ref={tooltipRef} className={className}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
