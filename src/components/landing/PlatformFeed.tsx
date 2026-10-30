import type { IconType } from "react-icons";
import {
  FaArrowDown, FaArrowUp, FaBaby, FaBowlFood, FaCheckDouble, FaHeart, FaHouse, FaLanguage, FaMugHot, FaMusic, FaPaw,
  FaPersonRunning, FaPiggyBank, FaPlane, FaPlay, FaRegBookmark, FaRegComment, FaRegHeart, FaRegPaperPlane, FaRegThumbsUp,
  FaRetweet, FaShare, FaShirt, FaSpa, FaDumbbell, FaHashtag, FaPlus,
} from "react-icons/fa6";
import { Marquee } from "@/components/ui/marquee";
import { FeedCursor } from "./FeedCursor";
import { GRID_ICONS } from "./grid-icons";
import { FEED_COLUMNS, type MediaIcon, type Post } from "./feed-data";
import "./feed.css";

const MEDIA: Record<MediaIcon, IconType> = {
  spa: FaSpa, dumbbell: FaDumbbell, bowl: FaBowlFood, paw: FaPaw, piggy: FaPiggyBank, language: FaLanguage,
  house: FaHouse, run: FaPersonRunning, coffee: FaMugHot, baby: FaBaby, plane: FaPlane, shirt: FaShirt,
};

const NAME_OF: Record<Post["p"], string> = {
  reddit: "Reddit", x: "X", threads: "Threads", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube",
  facebook: "Facebook", discord: "Discord", whatsapp: "WhatsApp",
};
const brand = (p: Post["p"]) => GRID_ICONS.find((i) => i.name === NAME_OF[p]) as (typeof GRID_ICONS)[number];

/** Avatars are initials on a gradient unless a sample portrait URL is given. */
function Avatar({ name, tone = 0, size = 28, img }: { name: string; tone?: number; size?: number; img?: string }) {
  if (img) {
    // Remote sample portrait: plain <img> (no next/image config needed), no referrer sent, decorative.
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="pf-av" src={img} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" style={{ width: size, height: size, objectFit: "cover" }} />;
  }
  const letter = name.replace(/^(@|u\/)/, "").charAt(0).toUpperCase() || "?";
  return (
    <span className={`pf-av pf-t${tone % 6}`} style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {letter}
    </span>
  );
}

/** Gradient placeholder where a photo or video would sit. Swap for next/image or a poster later (see the media notes). */
function Media({ tone, icon, ratio, play }: { tone: number; icon: MediaIcon; ratio: string; play?: boolean }) {
  const Glyph = MEDIA[icon];
  return (
    <div className={`pf-media pf-t${tone % 6}`} style={{ aspectRatio: ratio }}>
      <Glyph className="pf-media-glyph" />
      {play && <span className="pf-play"><FaPlay /></span>}
    </div>
  );
}

/** The grid's brand colours are tuned for the dark hero, so X and Threads (white there) get their own dark ink on these light cards. */
const TAG_INK: Partial<Record<Post["p"], string>> = { x: "#0F1419", threads: "#101010" };

function Tag({ p }: { p: Post["p"] }) {
  const { Icon, color } = brand(p);
  return (
    <span className="pf-tag" style={{ color: TAG_INK[p] ?? color }} title={NAME_OF[p]}>
      <Icon size={13} />
    </span>
  );
}

function CardBody({ post }: { post: Post }) {
  switch (post.p) {
    case "reddit":
      return (
        <article className="pf-card pf-reddit">
          <div className="pf-vote"><FaArrowUp /><b>{post.up}</b><FaArrowDown /></div>
          <div className="pf-main">
            <p className="pf-meta"><b>{post.sub}</b> · {post.user} · {post.age}</p>
            <p className="pf-title">{post.title}</p>
            {post.body && <p className="pf-body">{post.body}</p>}
            <p className="pf-foot"><FaRegComment /> {post.comments} comments <FaShare /> Share</p>
          </div>
          <Tag p="reddit" />
        </article>
      );
    case "x":
      return (
        <article className="pf-card pf-x">
          <header><Avatar name={post.name} tone={2} img={post.img} /><div><b>{post.name}</b><span>{post.handle} · {post.age}</span></div><Tag p="x" /></header>
          <p className="pf-body">{post.text}</p>
          <p className="pf-foot pf-x-actions"><span><FaRegComment /> {post.replies}</span><span><FaRetweet /> {post.reposts}</span><span><FaRegHeart /> {post.likes}</span><span className="pf-x-end"><FaRegBookmark /><FaShare /></span></p>
        </article>
      );
    case "threads":
      return (
        <article className="pf-card pf-threads">
          <header><Avatar name={post.handle} tone={4} img={post.img} /><div><b>{post.handle.slice(1)}</b><span>{post.age}</span></div><Tag p="threads" /></header>
          <p className="pf-body">{post.text}</p>
          <p className="pf-foot"><span><FaRegHeart /> {post.likes}</span><span><FaRegComment /> {post.replies}</span><span><FaRetweet /></span><span><FaRegPaperPlane /></span></p>
        </article>
      );
    case "instagram":
      return (
        <article className="pf-card pf-ig">
          <header><span className="pf-ring"><Avatar name={post.handle} tone={post.tone} size={26} /></span><b>{post.handle}</b><Tag p="instagram" /></header>
          <Media tone={post.tone} icon={post.icon} ratio="1 / 1" />
          <p className="pf-foot pf-ig-actions"><FaRegHeart /><FaRegComment /><FaRegPaperPlane /><FaRegBookmark /></p>
          <p className="pf-body"><b>{post.likes} likes</b><br /><b>{post.handle}</b> {post.caption}</p>
        </article>
      );
    case "tiktok":
      return (
        <article className="pf-card pf-tt">
          <Media tone={post.tone} icon={post.icon} ratio="9 / 13" />
          <div className="pf-tt-rail"><span className="pf-tt-av"><Avatar name={post.handle} tone={post.tone + 2} size={30} /><i><FaPlus /></i></span><span><FaHeart />{post.likes}</span><span><FaRegComment />{post.comments}</span><span><FaShare /></span></div>
          <div className="pf-tt-cap"><b>{post.handle}</b><p>{post.caption}</p><small><FaMusic /> {post.sound}</small></div>
          <Tag p="tiktok" />
        </article>
      );
    case "youtube":
      return (
        <article className="pf-card pf-yt">
          <div className="pf-yt-thumb"><Media tone={post.tone} icon={post.icon} ratio="16 / 9" play /><span className="pf-dur">{post.dur}</span></div>
          <div className="pf-yt-row"><Avatar name={post.channel} tone={post.tone + 1} size={32} /><div><p className="pf-title">{post.title}</p><p>{post.channel}<br />{post.views} · {post.age}</p></div><Tag p="youtube" /></div>
        </article>
      );
    case "facebook":
      return (
        <article className="pf-card pf-fb">
          <header><Avatar name={post.name} tone={1} size={34} img={post.img} /><div><b>{post.name}</b><span>{post.group} · {post.age}</span></div><Tag p="facebook" /></header>
          <p className="pf-body">{post.text}</p>
          <p className="pf-fb-count"><FaRegThumbsUp /> {post.reactions}<span>{post.comments} comments</span></p>
          <p className="pf-foot pf-fb-actions"><span><FaRegThumbsUp /> Like</span><span><FaRegComment /> Comment</span><span><FaShare /> Share</span></p>
        </article>
      );
    case "discord":
      return (
        <article className="pf-card pf-dc">
          <p className="pf-dc-head"><FaHashtag />{post.channel.slice(1)}<span>{post.server}</span></p>
          <div className="pf-dc-msg">
            <Avatar name={post.user} tone={post.tone} size={34} img={post.img} />
            <div>
              <p className="pf-dc-who"><b className={`pf-dc-n${post.tone % 3}`}>{post.user}</b><time>{post.time}</time></p>
              <p className="pf-dc-text">{post.text}</p>
              <p className="pf-dc-thread"><FaRegComment /> {post.replies}</p>
            </div>
          </div>
          <Tag p="discord" />
        </article>
      );
    case "whatsapp":
      return (
        <article className="pf-card pf-wa">
          <p className="pf-meta"><b>{post.group}</b></p>
          <div className="pf-wa-bubble"><b>{post.name}</b><p>{post.text}</p><small>{post.time} <FaCheckDouble /></small></div>
          <Tag p="whatsapp" />
        </article>
      );
  }
}

/** Wraps a card with its evidence tag so the feed cursor can read it (data-k = evidence kind, data-t = what was read). */
function Card({ post }: { post: Post }) {
  return (
    <div className="pf-hit" data-k={post.ins[0]} data-t={post.ins[1]}>
      <CardBody post={post} />
    </div>
  );
}

/** A tilted wall of sample posts, each drawn in its platform's own style, scrolling in alternating directions.
 *  Purely decorative (aria-hidden) and labelled as sample content. */
// The four columns, the same four reversed, then two more in a new order; the first two and the last are dropped, leaving seven.
// The stage clips whatever does not fit.
const WALL = [
  ...FEED_COLUMNS,
  ...FEED_COLUMNS.map((c) => [...c].reverse()),
  FEED_COLUMNS[2],
  FEED_COLUMNS[3].slice().reverse(),
].slice(2, -1);

const TOTAL = new Set(FEED_COLUMNS.flat().map((p) => p.ins[1])).size;

export function PlatformFeed() {
  return (
    <div className="pf">
      <FeedCursor total={TOTAL}>
        <div className="pf-tilt">
          {WALL.map((col, i) => (
            <Marquee key={i} reverse={i % 2 === 1} duration={52 + i * 8}>
              {col.map((post, j) => <Card key={j} post={post} />)}
            </Marquee>
          ))}
        </div>
      </FeedCursor>
    </div>
  );
}
