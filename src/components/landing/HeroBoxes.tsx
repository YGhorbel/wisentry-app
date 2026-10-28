import AnimatedGradientBackground from "@/components/ui/animated-gradient-background";

const ROWS = 34;
const COLS = 48;
// Chart palette, dark-surface variants: azure, violet, pink, amber, emerald, cyan.
const HUES = ["#5AA2FF", "#A78BFA", "#F472B6", "#FBBF24", "#34D399", "#22D3EE"];

/** Decorative skewed grid. Cells light up in a chart hue on hover and fade out slowly. Pure CSS, no JS. */
export function HeroBoxes() {
  const cells = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      cells.push(
        <span
          key={`${r}-${c}`}
          className={`lp-box${r % 2 === 0 && c % 2 === 0 ? " lp-box-plus" : ""}`}
          style={{ "--hue": HUES[(r * 5 + c * 3) % HUES.length] } as React.CSSProperties}
        />,
      );
    }
  }
  return (
    <div className="lp-boxes" aria-hidden="true">
      <AnimatedGradientBackground className="lp-boxes-bg" />
      <div className="lp-boxes-mask">
        <div className="lp-boxes-grid" style={{ gridTemplateColumns: `repeat(${COLS}, 64px)` }}>
          {cells}
        </div>
      </div>
      <div className="lp-boxes-fade" />
    </div>
  );
}
