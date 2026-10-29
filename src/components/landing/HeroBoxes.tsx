"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import AnimatedGradientBackground from "@/components/ui/animated-gradient-background";
import { GRID_ICONS } from "./grid-icons";

const ROWS = 26;
const COLS = 36;
const G = ROWS * COLS;
// Dark-surface chart palette: azure, violet, pink, amber, emerald, lime.
const HUES = ["#5AA2FF", "#A78BFA", "#F472B6", "#FBBF24", "#34D399", "#B6F23A"];
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",");

const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]];
// Five worms in three sizes: bigger worms are longer and slower. `len` is the body length in cells, `ms` the time per step.
const WORMS = [
  { len: 16, ms: 200 },
  ...Array.from({ length: 2 }, () => ({ len: 10, ms: 150 })),
  ...Array.from({ length: 2 }, () => ({ len: 5, ms: 105 })),
];
const MAX_ICONS = 14;
type Pop = { id: number; cell: number; icon: number; eaten?: boolean };

/** Decorative skewed grid. Five worms (large, medium, small) crawl through it, each in its own chart colour. App and social
 *  icons pop into random squares; the closest worm to each icon goes for it and grows when it eats. Cells also light up in
 *  a chart colour on hover.
 *
 *  Cost: no pathfinding per step. Each icon (and each worm's home cell) gets one breadth-first distance map when it
 *  appears; a worm then just steps to the neighbour with the smaller distance. Assignment is a greedy closest-pair
 *  match over cached distances. At most 5 cell style writes per worm step. Everything pauses when the hero is off-screen
 *  or the tab is hidden, and is skipped under reduced motion. */
export function HeroBoxes() {
  const gridRef = useRef<HTMLDivElement>(null);
  const [pops, setPops] = useState<Pop[]>([]);

  // Built once: icon changes re-render this component, but these element references never change, so React skips the 936 cells.
  const cells = useMemo(
    () =>
      Array.from({ length: G }, (_, i) => {
        const r = Math.floor(i / COLS), c = i % COLS;
        return <span key={i} className={`lp-box lp-h${(r * 5 + c * 3) % HUES.length}${r % 2 === 0 && c % 2 === 0 ? " lp-box-plus" : ""}`} />;
      }),
    [],
  );

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const cellEls = grid.children;

    // The hero shows only the middle of the grid, so worms and icons stay on cells that are on screen and clear of the hero text.
    const free = new Uint8Array(G);
    let visible: number[] = [];
    let spots: number[] = [];
    const measure = () => {
      const area = grid.parentElement?.parentElement?.getBoundingClientRect();
      if (!area) return;
      const rects = Array.from({ length: G }, (_, i) => cellEls[i].getBoundingClientRect()); // one layout, G reads
      visible = [];
      rects.forEach((b, i) => {
        const x = b.left + b.width / 2, y = b.top + b.height / 2;
        if (x > area.left + 24 && x < area.right - 24 && y > area.top + 24 && y < area.bottom - 24) visible.push(i);
      });
      if (visible.length < 20) {
        // Measurement failed (zero-size or detached): use the middle block of the grid.
        visible = [];
        for (let r = 8; r < ROWS - 8; r++) for (let c = 10; c < COLS - 10; c++) visible.push(r * COLS + c);
      }
      // Range bounds hug the actual text/buttons; the blocks themselves are full-width.
      const text = [...document.querySelectorAll(".lp-hero-center > *")].map((e) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        return range.getBoundingClientRect?.() ?? e.getBoundingClientRect(); // jsdom has no Range rects
      });
      // A cell is a big skewed tile, so test its whole bounding box (not just its centre) against the text, with a small pad.
      // No fallback to "everything": if the text leaves little room, worms and icons simply have little room.
      const pad = 12;
      spots = visible.filter((i) => {
        const b = rects[i];
        return !text.some((t) => b.left < t.right + pad && b.right > t.left - pad && b.top < t.bottom + pad && b.bottom > t.top - pad);
      });
      free.fill(0);
      for (const i of spots) free[i] = 1;
    };
    measure();

    // Distance maps: field[cell] = steps to the source over free cells (-1 = unreachable). One shared queue, no allocation per search.
    const queue = new Int16Array(G);
    const flood = (field: Int16Array, src: number) => {
      field.fill(-1);
      if (!free[src]) return field;
      field[src] = 0;
      let h = 0, t = 0;
      queue[t++] = src;
      while (h < t) {
        const cur = queue[h++], r = Math.floor(cur / COLS), c = cur % COLS, d = field[cur] + 1;
        for (const [dr, dc] of DIRS) {
          const nr = r + dr, nc = c + dc;
          if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
          const n = nr * COLS + nc;
          if (free[n] && field[n] < 0) { field[n] = d; queue[t++] = n; }
        }
      }
      return field;
    };

    // Each worm has a fixed home cell, spread evenly over the free cells; it rests there when no icon is left to chase.
    const homeOf = (id: number) => spots[Math.floor(((id + 0.5) * spots.length) / WORMS.length)] ?? 0;
    const homeFields = WORMS.map(() => new Int16Array(G));
    const fields = new Map<number, Int16Array>(); // icon id -> distance map

    const worms = WORMS.map((w, i) => {
      const color = rgb(HUES[i % HUES.length]);
      return {
        ...w, id: i, target: -1, r: 0, c: 0, body: [] as number[], extra: 0, steps: 0, due: i * 15,
        head: `rgba(${color},.92)`, mid: `rgba(${color},.55)`, tail: `rgba(${color},.25)`,
      };
    });
    type Worm = (typeof worms)[number];
    const spawn = (w: Worm) => {
      const at = homeOf(w.id);
      w.r = Math.floor(at / COLS);
      w.c = at % COLS;
    };
    worms.forEach(spawn);

    // Icons live in `live` (read by the worms) and are mirrored into React state for rendering.
    const live: Pop[] = [];
    let nextId = 1;
    const timeouts = new Set<ReturnType<typeof setTimeout>>();
    const later = (fn: () => void, ms: number) => {
      const t = setTimeout(() => { timeouts.delete(t); fn(); }, ms);
      timeouts.add(t);
    };
    const sync = () => setPops(live.map((p) => ({ ...p })));
    const rebuild = () => {
      homeFields.forEach((f, i) => flood(f, homeOf(i)));
      for (const p of live) if (!p.eaten) flood(fields.get(p.id) as Int16Array, p.cell);
    };
    rebuild();
    let disposed = false;
    const onResize = () => {
      if (disposed) return;
      measure();
      rebuild();
      worms.forEach((w) => { if (!free[w.r * COLS + w.c]) spawn(w); });
      for (const p of [...live]) if (!p.eaten && !free[p.cell]) retire(p); // an icon the new layout puts under the text
    };
    window.addEventListener("resize", onResize);
    document.fonts?.ready.then(onResize);

    const owners = new Map<number, number>(); // cell index -> number of worm segments on it
    const dye = (idx: number, color: string) => {
      const el = cellEls[idx] as HTMLElement | undefined;
      if (!el) return;
      el.classList.add("lp-box-worm");
      el.style.backgroundColor = color;
    };
    // A worm resting at home is still drawn, so it never looks like a missing worm.
    worms.forEach((w) => {
      const at = w.r * COLS + w.c;
      w.body.push(at);
      owners.set(at, 1);
      dye(at, w.head);
    });
    const release = (idx: number) => {
      const n = (owners.get(idx) ?? 1) - 1;
      if (n > 0) return void owners.set(idx, n);
      owners.delete(idx);
      const el = cellEls[idx] as HTMLElement | undefined;
      el?.classList.remove("lp-box-worm");
      el?.style.removeProperty("background-color");
    };

    // Greedy matching: the closest (worm, icon) pair by path length goes first; each worm and icon is used once.
    const assign = () => {
      const pairs: { wi: number; id: number; d: number }[] = [];
      for (const p of live) {
        const f = fields.get(p.id);
        if (p.eaten || !f) continue;
        worms.forEach((w, wi) => {
          const d = f[w.r * COLS + w.c];
          if (d >= 0) pairs.push({ wi, id: p.id, d });
        });
      }
      pairs.sort((x, y) => x.d - y.d || x.wi - y.wi || x.id - y.id);
      const usedWorm = new Set<number>(), usedPop = new Set<number>();
      worms.forEach((w) => (w.target = -1));
      for (const { wi, id } of pairs) {
        if (usedWorm.has(wi) || usedPop.has(id)) continue;
        usedWorm.add(wi);
        usedPop.add(id);
        worms[wi].target = id;
      }
    };
    const retire = (pop: Pop) => {
      pop.eaten = true;
      fields.delete(pop.id);
      sync();
      later(() => {
        const at = live.indexOf(pop);
        if (at >= 0) { live.splice(at, 1); sync(); }
      }, 400);
    };
    const popIn = () => {
      if (live.filter((p) => !p.eaten).length >= MAX_ICONS) return;
      for (let tries = 0; tries < 10; tries++) {
        const cell = spots[Math.floor(Math.random() * spots.length)];
        if (cell === undefined || live.some((p) => p.cell === cell) || owners.has(cell)) continue;
        const recent = live.slice(-6).map((p) => p.icon);
        let icon = Math.floor(Math.random() * GRID_ICONS.length);
        while (recent.includes(icon)) icon = (icon + 1) % GRID_ICONS.length;
        const pop: Pop = { id: nextId++, cell, icon };
        live.push(pop);
        fields.set(pop.id, flood(new Int16Array(G), cell)); // the only search this icon will ever cost
        sync();
        assign();
        // Uneaten icons pop out on their own after a while.
        later(() => { if (live.includes(pop) && !pop.eaten) retire(pop); }, 12000 + Math.random() * 6000);
        return;
      }
    };
    const eat = (cell: number, w: Worm) => {
      const pop = live.find((p) => p.cell === cell && !p.eaten);
      if (!pop) return;
      w.extra = Math.min(6, w.extra + 2);
      retire(pop);
      assign();
    };

    const step = (w: Worm) => {
      // No randomness, no search: step to the neighbour one closer to the target (or home) on its distance map.
      const cur = w.r * COLS + w.c;
      const field = (w.target >= 0 && fields.get(w.target)) || homeFields[w.id];
      const d = field[cur];
      if (d === 0) return; // arrived: rest
      if (d < 0) return void spawn(w); // boxed in (e.g. after a resize): restart at home
      let next = -1;
      for (const [dr, dc] of DIRS) {
        const nr = w.r + dr, nc = w.c + dc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
        if (field[nr * COLS + nc] === d - 1) { next = nr * COLS + nc; break; }
      }
      if (next < 0) return void spawn(w);
      w.r = Math.floor(next / COLS);
      w.c = next % COLS;

      w.body.push(next);
      owners.set(next, (owners.get(next) ?? 0) + 1);
      eat(next, w);
      if (++w.steps % 25 === 0 && w.extra > 0) w.extra--; // digest: grown worms shrink back
      while (w.body.length > w.len + w.extra) release(w.body.shift() as number);
      // Three tones instead of a per-cell gradient: head, neck, and the last three cells, so a step costs at most 5 writes.
      const n = w.body.length;
      dye(next, w.head);
      if (n > 1) dye(w.body[n - 2], w.mid);
      for (let k = 0; k < Math.min(3, n - 1); k++) dye(w.body[k], w.tail);
    };

    let timer: ReturnType<typeof setInterval> | undefined;
    let spawner: ReturnType<typeof setInterval> | undefined;
    let assigner: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      const now = performance.now();
      for (const w of worms) if (now >= w.due) { step(w); w.due = now + w.ms; }
    };
    const start = () => {
      if (!timer) timer = setInterval(tick, 40);
      if (!spawner) spawner = setInterval(popIn, 450);
      if (!assigner) assigner = setInterval(assign, 250);
    };
    const stop = () => {
      clearInterval(timer);
      clearInterval(spawner);
      clearInterval(assigner);
      timer = spawner = assigner = undefined;
    };

    // Run only while the hero is on screen and the tab is visible.
    let inView = true;
    const update = () => (document.hidden || !inView ? stop() : start());
    document.addEventListener("visibilitychange", update);
    const hero = grid.parentElement?.parentElement;
    const io = hero && typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([e]) => { inView = e.isIntersecting; update(); }) : null;
    if (hero) io?.observe(hero);
    start();

    return () => {
      io?.disconnect();
      document.removeEventListener("visibilitychange", update);
      disposed = true;
      window.removeEventListener("resize", onResize);
      stop();
      timeouts.forEach(clearTimeout);
      for (const idx of owners.keys()) {
        const el = cellEls[idx] as HTMLElement | undefined;
        el?.classList.remove("lp-box-worm");
        el?.style.removeProperty("background-color");
      }
      live.length = 0;
      setPops([]);
    };
  }, []);

  return (
    <div className="lp-boxes" aria-hidden="true">
      <AnimatedGradientBackground className="lp-boxes-bg" />
      <div className="lp-boxes-mask">
        <div ref={gridRef} className="lp-boxes-grid" style={{ gridTemplateColumns: `repeat(${COLS}, 96px)` }}>
          {cells}
        </div>
      </div>
      <div className="lp-boxes-fade" />
      <div className="lp-boxes-mask lp-boxes-icons">
        <div
          className="lp-boxes-grid lp-icons-grid"
          style={{ gridTemplateColumns: `repeat(${COLS}, 96px)`, gridTemplateRows: `repeat(${ROWS}, 48px)` }}
        >
          {pops.map((p) => {
            const { Icon, color } = GRID_ICONS[p.icon];
            return (
              <span
                key={p.id}
                className="lp-pop"
                data-state={p.eaten ? "eaten" : "in"}
                style={{
                  gridColumn: (p.cell % COLS) + 1,
                  gridRow: Math.floor(p.cell / COLS) + 1,
                  color,
                  "--bg": `${color}38`,
                  "--bd": `${color}99`,
                } as React.CSSProperties}
              >
                <span className="lp-pop-tile" />
                <span className="lp-pop-icon">
                  <Icon size={26} />
                </span>
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
