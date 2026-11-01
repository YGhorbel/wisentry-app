import type { ReactElement } from "react";
import type { GuideMeta } from "@/lib/guides";
import "./guide-cover.css";

type MarkerKind = "tick" | "dot" | "pause";

/** The end-of-path marker: tick = validated, pause = insufficient evidence, dot = in progress. */
function marker(cx: number, cy: number, kind: MarkerKind) {
  return (
    <>
      <circle className="gc-marker" cx={cx} cy={cy} r={10} />
      {kind === "tick" && <path className="gc-mark" d={`M${cx - 4.5} ${cy + 0.5}l3 3 6-6.5`} />}
      {kind === "pause" && <path className="gc-mark" d={`M${cx - 2.5} ${cy - 4}v8M${cx + 2.5} ${cy - 4}v8`} />}
    </>
  );
}

const STEP_HEIGHTS = [24, 44, 64, 84, 104];

function ladder() {
  const tops = STEP_HEIGHTS.map((h, i) => ({ x: 60 + i * 45, y: 160 - h }));
  return (
    <>
      <line className="gc-ground" x1={24} y1={160} x2={276} y2={160} />
      {STEP_HEIGHTS.map((h, i) => (
        <rect key={h} className={i === STEP_HEIGHTS.length - 1 ? "gc-hi" : "gc-soft"} x={40 + i * 45} y={160 - h} width={40} height={h} rx={4} />
      ))}
      <polyline className="gc-path" points={tops.map((t) => `${t.x},${t.y - 12}`).join(" ")} />
      {tops.slice(0, -1).map((t) => (
        <circle key={t.x} className="gc-node" cx={t.x} cy={t.y - 12} r={3.5} />
      ))}
      {marker(240, 44, "tick")}
    </>
  );
}

const SCATTER: [number, number][] = [[30, 60], [52, 124], [36, 154], [88, 46], [92, 138], [104, 100], [116, 62], [118, 164], [76, 178]];
const GRID_X = [170, 200, 230];
const GRID_Y = [70, 100, 130];

function signal() {
  return (
    <>
      <circle className="gc-scatter" cx={60} cy={80} r={8} />
      {SCATTER.map(([x, y]) => (
        <circle key={`${x}-${y}`} className="gc-scatter" cx={x} cy={y} r={4} />
      ))}
      {GRID_Y.flatMap((y) => GRID_X.map((x) => <circle key={`${x}-${y}`} className="gc-hi" cx={x} cy={y} r={4.5} />))}
      <line className="gc-path" x1={128} y1={100} x2={248} y2={100} />
      {marker(266, 100, "tick")}
    </>
  );
}

function objections() {
  return (
    <>
      <line className="gc-ground" x1={24} y1={140} x2={276} y2={140} />
      <rect className="gc-soft" x={120} y={96} width={30} height={44} rx={4} />
      <rect className="gc-hi" x={120} y={96} width={30} height={8} rx={3} />
      <rect className="gc-soft" x={200} y={116} width={18} height={24} rx={4} />
      <rect className="gc-hi" x={200} y={116} width={18} height={6} rx={3} />
      <path className="gc-path" d="M24 140H100C110 140 108 78 135 78C162 78 160 140 170 140H190C196 140 195 106 209 106C223 106 222 140 228 140H252" />
      {marker(268, 140, "dot")}
    </>
  );
}

const CLUSTER: [number, number][] = [[-14, -16], [10, -20], [22, 0], [4, 10], [-18, 6], [-4, 24], [18, 20]];

function earlyDemand() {
  return (
    <>
      <circle className="gc-soft" cx={84} cy={100} r={44} />
      {CLUSTER.map(([dx, dy]) => (
        <circle key={`o${dx}${dy}`} className="gc-hi" cx={84 + dx} cy={100 + dy} r={4.5} />
      ))}
      <circle className="gc-ring" cx={216} cy={100} r={44} />
      {CLUSTER.map(([dx, dy]) => (
        <circle key={`h${dx}${dy}`} className="gc-faint" cx={216 + dx} cy={100 + dy} r={4.5} />
      ))}
      <line className="gc-path" x1={128} y1={100} x2={144} y2={100} />
      {marker(150, 100, "dot")}
    </>
  );
}

/** Fallback for guides with no (or an unknown) `cover`: a plain path and marker. */
function plainPath() {
  return (
    <>
      <path className="gc-path" d="M24 130C64 130 76 72 128 72S196 128 232 100L252 100" />
      {marker(268, 100, "dot")}
    </>
  );
}

const ART = new Map<string, () => ReactElement>([
  ["ladder", ladder],
  ["signal", signal],
  ["objections", objections],
  ["early-demand", earlyDemand],
]);

/** Decorative card cover (the card title carries the meaning). Pillars render dark, clusters light. */
export function GuideCover({ cover, role }: Pick<GuideMeta, "cover" | "role">) {
  const art = ART.get(cover) ?? plainPath;
  return (
    <div className={`gc ${role === "pillar" ? "gc--dark" : "gc--light"}`} data-cover={ART.has(cover) ? cover : "path"} aria-hidden="true">
      <svg viewBox="0 0 300 200" focusable="false">
        <rect className="gc-bg" width={300} height={200} />
        {art()}
      </svg>
    </div>
  );
}
