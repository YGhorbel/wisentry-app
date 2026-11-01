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

const FACT_ROWS = [
  { y: 100, w: 56 },
  { y: 114, w: 40 },
  { y: 128, w: 48 },
];

/** Blog: a product card whose facts line up and travel along the path. */
function readable() {
  return (
    <>
      <rect className="gc-soft" x={44} y={44} width={84} height={112} rx={6} />
      <rect className="gc-hi" x={52} y={52} width={68} height={36} rx={4} />
      {FACT_ROWS.map((r) => (
        <rect key={r.y} className="gc-hi" x={52} y={r.y} width={r.w} height={6} rx={3} />
      ))}
      <path className="gc-path" d="M128 100C158 100 164 76 190 76S222 124 252 100" />
      <circle className="gc-node" cx={170} cy={86} r={3.5} />
      <circle className="gc-node" cx={208} cy={108} r={3.5} />
      {marker(268, 100, "dot")}
    </>
  );
}

const ANSWER_ROWS = [
  { y: 30, named: 1 },
  { y: 83, named: 3 },
  { y: 136, named: 0 },
];

/** Blog: the same question asked three times; the brand shows up in a different place each time. */
function answers() {
  return (
    <>
      {ANSWER_ROWS.map((row) => (
        <g key={row.y}>
          <rect className="gc-ring" x={40} y={row.y} width={206} height={34} rx={8} />
          {[0, 1, 2, 3, 4].map((i) => (
            <circle key={i} className={i === row.named ? "gc-hi" : "gc-soft"} cx={68 + i * 35} cy={row.y + 17} r={i === row.named ? 6 : 5} />
          ))}
        </g>
      ))}
      <line className="gc-path" x1={246} y1={100} x2={258} y2={100} />
      {marker(274, 100, "pause")}
    </>
  );
}

/** Blog: a small test comes first on the path; the big spend is still ahead. */
function testFirst() {
  return (
    <>
      <line className="gc-ground" x1={24} y1={160} x2={276} y2={160} />
      <rect className="gc-hi" x={60} y={136} width={28} height={24} rx={4} />
      <rect className="gc-soft" x={176} y={84} width={72} height={76} rx={4} />
      <path className="gc-path" d="M24 122H46C56 122 58 112 74 112C90 112 92 122 104 122H138" />
      {marker(152, 122, "dot")}
    </>
  );
}

const HEARD: [number, number][] = [[40, 56], [74, 130], [52, 160], [104, 84], [112, 148], [138, 112], [88, 40]];

/** Use case: scattered voices drift toward the thing that is not built yet. */
function listenFirst() {
  return (
    <>
      {HEARD.map(([x, y]) => (
        <circle key={`${x}-${y}`} className="gc-hi" cx={x} cy={y} r={4.5} />
      ))}
      <rect className="gc-ring" x={188} y={56} width={72} height={88} rx={8} />
      <path className="gc-path" d="M148 112C160 112 166 100 176 100H186" />
      {marker(204, 100, "dot")}
    </>
  );
}

const MARKETS = [
  { cx: 62, cy: 100, r: 30, hi: false },
  { cx: 148, cy: 100, r: 22, hi: true },
  { cx: 232, cy: 100, r: 36, hi: false },
];

/** Use case: three candidate markets of different sizes; the path picks one. */
function firstMarket() {
  return (
    <>
      {MARKETS.map((m) => (
        <circle key={m.cx} className={m.hi ? "gc-hi" : "gc-soft"} cx={m.cx} cy={m.cy} r={m.r} />
      ))}
      <path className="gc-path" d="M24 164H120C138 164 148 158 148 146" />
      {marker(148, 134, "dot")}
    </>
  );
}

const PHRASES = [
  { y: 52, w: 70 },
  { y: 78, w: 108 },
  { y: 104, w: 54 },
  { y: 130, w: 88 },
];

/** Use case: customer phrases stack up; the most repeated one becomes the headline. */
function message() {
  return (
    <>
      {PHRASES.map((p, i) => (
        <rect key={p.y} className={i === 1 ? "gc-hi" : "gc-soft"} x={32} y={p.y} width={p.w} height={14} rx={7} />
      ))}
      <rect className="gc-hi" x={176} y={70} width={92} height={22} rx={11} />
      <rect className="gc-soft" x={176} y={102} width={64} height={10} rx={5} />
      <path className="gc-path" d="M140 85H160" />
      {marker(160, 85, "dot")}
    </>
  );
}

/** Use case: three small tests in a row; the first is ready, the rest wait. */
function firstTests() {
  return (
    <>
      <line className="gc-ground" x1={24} y1={150} x2={276} y2={150} />
      <rect className="gc-hi" x={44} y={70} width={56} height={56} rx={6} />
      <rect className="gc-ring" x={122} y={70} width={56} height={56} rx={6} />
      <rect className="gc-ring" x={200} y={70} width={56} height={56} rx={6} />
      <path className="gc-path" d="M24 150H62" />
      {marker(72, 150, "dot")}
    </>
  );
}

const OPTIONS_Y = [38, 68, 98, 128, 158];

/** Guide: many options narrow to the few an assistant would name. */
function shortlist() {
  return (
    <>
      {OPTIONS_Y.map((y) => (
        <g key={y}>
          <rect className="gc-soft" x={32} y={y - 6} width={76} height={12} rx={6} />
          <path className="gc-path" d={`M112 ${y}L150 100`} />
        </g>
      ))}
      <line className="gc-path" x1={150} y1={100} x2={168} y2={100} />
      {marker(178, 100, "dot")}
      <rect className="gc-hi" x={200} y={84} width={68} height={12} rx={6} />
      <rect className="gc-hi" x={200} y={106} width={48} height={12} rx={6} />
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
  ["readable", readable],
  ["answers", answers],
  ["test-first", testFirst],
  ["shortlist", shortlist],
  ["listen-first", listenFirst],
  ["first-market", firstMarket],
  ["message", message],
  ["first-tests", firstTests],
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
