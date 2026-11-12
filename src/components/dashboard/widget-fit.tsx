"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

/** Widget-local density from measured box — not the viewport. */
export type WidgetDensity = "xs" | "sm" | "md" | "lg";

export type WidgetFit = {
  width: number;
  height: number;
  /** Body height after shell chrome (~title row). */
  bodyHeight: number;
  density: WidgetDensity;
  isNarrow: boolean;
  isShort: boolean;
};

const WidgetFitContext = createContext<WidgetFit | null>(null);

export function useWidgetFit(): WidgetFit {
  return useContext(WidgetFitContext) ?? FALLBACK_FIT;
}

export function useOptionalWidgetFit(): WidgetFit | null {
  return useContext(WidgetFitContext);
}

const FALLBACK_FIT: WidgetFit = {
  width: 640,
  height: 360,
  bodyHeight: 300,
  density: "md",
  isNarrow: false,
  isShort: false,
};

/** Shell title row + body padding estimate. */
const SHELL_CHROME_PX = 44;

export function densityFromSize(width: number, height: number): WidgetDensity {
  if (width < 320 || height < 200) return "xs";
  if (width < 480 || height < 280) return "sm";
  if (width < 720) return "md";
  return "lg";
}

/**
 * How many list/table rows fit in the widget body without scrolling.
 * `reservedPx` covers headers, charts, or other non-row chrome above the list.
 */
export function visibleCountFor(
  bodyHeight: number,
  rowPx: number,
  reservedPx = 0,
  minCount = 3,
): number {
  const usable = Math.max(0, bodyHeight - reservedPx);
  const count = Math.floor(usable / Math.max(1, rowPx));
  return Math.max(minCount, count);
}

export function useVisibleCount(rowPx: number, reservedPx = 0, minCount = 3): number {
  const { bodyHeight } = useWidgetFit();
  return useMemo(
    () => visibleCountFor(bodyHeight, rowPx, reservedPx, minCount),
    [bodyHeight, minCount, reservedPx, rowPx],
  );
}

export function WidgetFitRoot({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    const measure = () => {
      const rect = node.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };

    measure();
    const ro = new ResizeObserver(() => measure());
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const fit = useMemo<WidgetFit>(() => {
    const width = size.width || FALLBACK_FIT.width;
    const height = size.height || FALLBACK_FIT.height;
    const density = densityFromSize(width, height);
    const chrome = density === "xs" ? 36 : SHELL_CHROME_PX;
    return {
      width,
      height,
      bodyHeight: Math.max(0, height - chrome),
      density,
      isNarrow: width < 420,
      isShort: height < 260,
    };
  }, [size.height, size.width]);

  return (
    <WidgetFitContext.Provider value={fit}>
      <div
        ref={ref}
        data-slot="widget-fit"
        data-density={fit.density}
        data-narrow={fit.isNarrow ? "" : undefined}
        data-short={fit.isShort ? "" : undefined}
        className={cn(
          "@container/widget flex h-full min-h-0 min-w-0 flex-col overflow-hidden [container-type:size]",
          className,
        )}
        style={
          {
            "--widget-w": `${fit.width}px`,
            "--widget-h": `${fit.height}px`,
            "--widget-body-h": `${fit.bodyHeight}px`,
          } as CSSProperties
        }
      >
        {children}
      </div>
    </WidgetFitContext.Provider>
  );
}

/** Chart plot area fills leftover flex space inside the widget. */
export function WidgetChartSlot({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const { density } = useWidgetFit();
  return (
    <div
      className={cn(
        "min-h-0 w-full min-w-0 flex-1",
        density === "xs" ? "min-h-24" : "min-h-28",
        className,
      )}
    >
      {children}
    </div>
  );
}
