import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SENTIMENT_COLORS } from "@/lib/dashboard/sentiment-colors";

// Regression (#246 B1): sentiment used chart-2 and chart-5, and the chart remap made negative emerald. Sentiment colours
// come from the semantic status roles in app-theme.css, never from a chart slot.
const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");
const theme = read("src/components/app/app-theme.css");
const globals = read("src/app/globals.css");

const appDecls = new Map(
  [...(theme.match(/(^|\n)\.app\s*{([^}]*)}/)?.[2] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(
    ([, n, v]) => [n, v.trim()],
  ),
);
const brand = new Map([...globals.matchAll(/(--color-[\w-]+):\s*(#[0-9a-f]{6});/gi)].map(([, n, v]) => [n, v.toLowerCase()]));

/** The chain of custom properties a value walks through, ending at its hex value. */
function chain(value: string): string[] {
  const ref = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (!ref) return [value.toLowerCase()];
  const next = appDecls.get(ref) ?? brand.get(ref);
  if (!next) throw new Error(`unresolved ${ref}`);
  return [ref, ...chain(next)];
}
const hex = (value: string) => chain(value).at(-1)!;

/** Hue in degrees, for the "is this green" check. */
function hue(h: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return -1;
  const raw = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (raw * 60 + 360) % 360;
}
const isGreen = (h: string) => hue(h) >= 75 && hue(h) <= 170;

describe("sentiment colours", () => {
  it("map each side to its status role, not a chart slot", () => {
    expect(SENTIMENT_COLORS).toEqual({
      positive: "var(--app-success)",
      mixed: "var(--app-warning)",
      neutral: "var(--app-neutral)",
      negative: "var(--app-danger)",
    });
    for (const value of Object.values(SENTIMENT_COLORS)) {
      expect(chain(value).some((step) => /^--(app-)?chart-/.test(step)), value).toBe(false);
    }
  });

  it("never resolve negative to a green or success token", () => {
    const steps = chain(SENTIMENT_COLORS.negative);
    expect(steps).not.toContain("--app-success");
    expect(steps).not.toContain("--color-success");
    expect(steps).not.toContain("--color-emerald");
    expect(isGreen(hex(SENTIMENT_COLORS.negative))).toBe(false);
    expect(hex(SENTIMENT_COLORS.negative)).toBe(brand.get("--color-danger"));
  });

  it("never resolve positive to a danger token", () => {
    const steps = chain(SENTIMENT_COLORS.positive);
    expect(steps).not.toContain("--app-danger");
    expect(steps).not.toContain("--color-danger");
    expect(hex(SENTIMENT_COLORS.positive)).not.toBe(brand.get("--color-danger"));
    expect(hex(SENTIMENT_COLORS.positive)).toBe(brand.get("--color-success"));
  });

  it("keep neutral apart from both ends", () => {
    const neutral = hex(SENTIMENT_COLORS.neutral);
    expect(neutral).not.toBe(hex(SENTIMENT_COLORS.positive));
    expect(neutral).not.toBe(hex(SENTIMENT_COLORS.negative));
    expect(isGreen(neutral)).toBe(false);
  });

  it("are the only sentiment map the dashboard widgets use", () => {
    for (const file of ["src/components/dashboard/board-widgets-answers.tsx", "src/components/dashboard/sentiment-view.tsx"]) {
      const src = read(file);
      expect(src, file).toMatch(/import \{[^}]*SENTIMENT_COLORS[^}]*\} from "@\/lib\/dashboard\/sentiment-colors"/);
      expect(src, file).not.toMatch(/const SENTIMENT_COLORS/);
    }
  });
});
