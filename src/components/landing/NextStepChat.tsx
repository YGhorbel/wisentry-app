"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { FaCheck, FaUser } from "react-icons/fa6";

// Illustrative only: an invented chat. Wisentry proposes next steps and, once the founder gives a time, posts and reports back.
const OPTIONS = [
  { title: "Ask two skincare groups", meta: "About an hour, no budget", rec: true },
  { title: "Reply on routine videos", meta: "Two evenings" },
  { title: "Share a sample routine", meta: "One weekend" },
];

const PLAN = [
  ["Ask", "Would you switch from a drugstore serum if this fit your budget?"],
  ["Where", "Two skincare groups"],
  ["Stop if", "Replies say a dupe is enough"],
];

type Msg = { id: number; me?: boolean; body: (picked: boolean) => ReactNode };

const MSGS: Msg[] = [
  {
    id: 1,
    body: (picked) => (
      <>
        <p>Cheaper options came up most. Pick your next step:</p>
        <ul className="jb-opts">
          {OPTIONS.map((o, i) => (
            <li className={`jb-opt${picked && o.rec ? " jb-opt-on" : ""}`} key={o.title}>
              <span className="jb-opt-n">{picked && o.rec ? <FaCheck /> : i + 1}</span>
              <span className="jb-opt-t">
                <b>{o.title}</b>
                <i>{o.meta}</i>
              </span>
              {o.rec && <em>Recommended</em>}
            </li>
          ))}
        </ul>
      </>
    ),
  },
  { id: 2, me: true, body: () => <p>Start with the recommended one.</p> },
  {
    id: 3,
    body: () => (
      <>
        <p>Good call. Here is your plan. When should I post it?</p>
        <div className="jb-plan-mini">
          <dl>
            {PLAN.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </>
    ),
  },
  { id: 4, me: true, body: () => <p>Friday at 6 pm works.</p> },
  {
    id: 5,
    body: () => (
      <>
        <p>Nice, I will post it then and get back to you once replies come in.</p>
        <span className="jb-sched">Scheduled · Fri 6 pm</span>
      </>
    ),
  },
];

/** How many messages are on screen, and whether Wisentry is "typing", at each tick. */
const STATES = [
  { n: 0, typing: true }, { n: 1 }, { n: 1 }, { n: 2 }, { n: 2, typing: true }, { n: 3 }, { n: 3 },
  { n: 4 }, { n: 4, typing: true }, { n: 5 }, { n: 5 }, { n: 5 },
];
const TICK = 1700;

const Wis = () => (
  <span className="jb-wav">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/brand/wisentry-symbol-azure.svg" alt="" width={16} height={16} />
  </span>
);

/** A short chat: Wisentry offers next steps, the founder picks the recommended one, Wisentry drafts the plan.
 *  Pauses off-screen; under reduced motion (or without IntersectionObserver) it shows the finished chat. */
export function NextStepChat() {
  const root = useRef<HTMLDivElement>(null);
  const [i, setI] = useState(STATES.length - 1);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const el = root.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([en]) => setLive(en.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!live || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI((x) => (x >= STATES.length - 1 ? 0 : x + 1)), TICK);
    return () => clearInterval(t);
  }, [live]);

  const { n, typing } = STATES[i];

  return (
    <div className="jb-chat" ref={root} aria-hidden="true">
      {MSGS.slice(0, n).map((m) => (
        <div className={`jb-msg${m.me ? " jb-msg-me" : ""}`} key={m.id}>
          {m.me ? <span className="jb-wav jb-wav-me"><FaUser /></span> : <Wis />}
          <div className="jb-bub">
            {m.body(n >= 2)}
            {m.id === 4 && (n >= 5 || typing) && <span className="jb-react">👍</span>}
          </div>
        </div>
      ))}
      {typing && (
        <div className="jb-msg" key={`t${n}`}>
          <Wis />
          <div className="jb-bub jb-typing"><span /><span /><span /></div>
        </div>
      )}
    </div>
  );
}
