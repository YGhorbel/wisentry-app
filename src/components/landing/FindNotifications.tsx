"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { FaArrowUp, FaDiscord, FaFacebook, FaHeart, FaReddit, FaRegComment, FaRegThumbsUp, FaRetweet, FaTiktok, FaXTwitter, FaYoutube } from "react-icons/fa6";

type App = "reddit" | "tiktok" | "discord" | "facebook" | "youtube" | "x";
type Note = { app: App; head: string; time: string; text: ReactNode };

// Illustrative only: invented people and posts, no real accounts.
const NOTES: Note[] = [
  { app: "reddit", head: "r/skincare · u/dana_k", time: "2m", text: "Tried a vitamin C serum for a month. Not sure it did anything." },
  { app: "tiktok", head: "@maya.glow", time: "5m", text: "My skin is so sensitive. Need a serum that will not break me out." },
  { app: "discord", head: "#skin-routine", time: "8m", text: <>Anyone tried this new serum brand? <b className="jb-at">@sam</b> said it was too pricey.</> },
  { app: "facebook", head: "Sensitive skin support · Group", time: "12m", text: "Looking for a simple routine that is not ten steps." },
  { app: "youtube", head: "Comment · Morning skincare routine", time: "15m", text: "Love this, but I cannot afford every product you used." },
  { app: "x", head: "@sam_skin", time: "21m", text: "Serums all promise the same thing. Paying double for what?" },
];

const ICON: Record<App, ReactNode> = {
  reddit: <FaReddit />, tiktok: <FaTiktok />, discord: <FaDiscord />, facebook: <FaFacebook />, youtube: <FaYoutube />, x: <FaXTwitter />,
};

/** The little numbers under each post, in that app's own vocabulary. */
const FOOT: Record<App, ReactNode> = {
  reddit: <><FaArrowUp /> 214 <FaRegComment /> 38</>,
  tiktok: <><FaHeart /> 4.1k <FaRegComment /> 126</>,
  discord: <><FaRegComment /> reply</>,
  facebook: <><FaRegThumbsUp /> Like <FaRegComment /> Reply</>,
  youtube: <><FaRegThumbsUp /> 87 <FaRegComment /> Reply</>,
  x: <><FaRetweet /> 12 <FaHeart /> 96</>,
};

const VISIBLE = 5;
const first = (): { n: number }[] => [{ n: 2 }, { n: 1 }, { n: 0 }];

/** New mentions slide in at the top, one app style per source. Pauses off-screen; stays still under reduced motion
 *  (and where IntersectionObserver is missing), showing three notifications. */
export function FindNotifications() {
  const root = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState(first);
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
    const t = setInterval(() => setItems((cur) => [{ n: cur[0].n + 1 }, ...cur].slice(0, VISIBLE)), 2400);
    return () => clearInterval(t);
  }, [live]);

  return (
    <div className="jb-notes" ref={root} aria-hidden="true">
      {items.map(({ n }) => {
        const d = NOTES[n % NOTES.length];
        return (
          <div className="jb-slot" key={n}>
            <figure className={`jb-note jb-note-${d.app}`}>
              <span className="jb-note-ico">{ICON[d.app]}</span>
              <div className="jb-note-main">
                <figcaption><span className="jb-note-head">{d.head}</span><span className="jb-note-time">{d.time}</span></figcaption>
                <p>{d.text}</p>
                <div className="jb-note-foot">
                  <span className="jb-note-stats">{FOOT[d.app]}</span>
                </div>
              </div>
            </figure>
          </div>
        );
      })}
    </div>
  );
}
