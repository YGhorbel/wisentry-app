import type { ReactNode } from "react";
import { Highlight } from "./Sources";
import { FindNotifications } from "./FindNotifications";
import { HearBoard } from "./HearBoard";
import { NextStepChat } from "./NextStepChat";
import "./jobs.css";

const icon = (d: ReactNode) => (
  <svg className="jb-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

const JOBS = [
  {
    id: "find",
    title: "Find your people",
    body: "",
    icon: icon(<><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /></>),
    Ill: FindNotifications,
  },
  {
    id: "hear",
    title: "Hear what they say",
    body: "",
    icon: icon(<path d="M4 5h16v11H9l-5 4V5z" />),
    Ill: HearBoard,
  },
  {
    id: "plan",
    title: "Pick your next step",
    body: "",
    icon: icon(<><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" /></>),
    Ill: NextStepChat,
  },
];

/** Three jobs as three equal cards. Card size comes from the --jb-* variables in jobs.css. */
export function Jobs() {
  return (
    <section className="lp-section lp-bg-mist" id="how-it-works" aria-labelledby="jobs-title">
      <div className="container">
        <div className="jb-grid">
          {JOBS.map(({ id, title, body, icon: ic, Ill }) => (
            <article className={`jb-card jb-card-${id} lp-rise`} key={id}>
              {ic}
              <h3 className="jb-title">{title}</h3>
              {body && <p className="jb-body">{body}</p>}
              <div className="jb-ill">
                <Ill />
              </div>
            </article>
          ))}
        </div>
        <div className="lp-sec-head jb-foot lp-rise">
          <h2 id="jobs-title">Real conversations <Highlight word="in" color="var(--ice)" />.<br />Clear next steps <Highlight word="out" color="#DDF3A8" base={300} />.</h2>
        </div>
      </div>
    </section>
  );
}
