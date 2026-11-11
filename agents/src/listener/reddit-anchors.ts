/**
 * (base36 Reddit id, ISO date) pairs for S16's id-based age estimate. Numbers only: no title, subreddit, URL or text.
 * Derived 2026-11-07 from 12 of the 33 dated threads in the 2026-11-03 research runs; the last 12 pairs (2026-11-04 to 2026-11-07) come from
 * page-text ages in the 2026-11-08 live Linkup run (relative ages, so each date is good to about a day). Reddit ids grow roughly linearly
 * with time, so between anchors the estimate is linear; outside the table it is unknown. The 2015 point only makes
 * very old ids read as "years old" (they are stale either way); do not trust dates between it and the first 2026 anchor.
 */
export const REDDIT_ANCHORS: ReadonlyArray<readonly [string, string]> = [
  ["49qaqr", "2015-11-06"], ["1wxsrak", "2026-10-04"], ["1x07y50", "2026-10-07"], ["1x34jxm", "2026-10-11"],
  ["1x65yuu", "2026-10-14"], ["1xbpim8", "2026-10-21"], ["1xel9t8", "2026-10-24"], ["1xfvtix", "2026-10-26"],
  ["1xj5nr8", "2026-10-29"], ["1xkvvn0", "2026-11-01"], ["1xm9d18", "2026-11-03"], ["1xmk4te", "2026-11-03"],
  ["1xn4clu", "2026-11-04"], ["1xnpjl5", "2026-11-05"], ["1xoenf6", "2026-11-05"], ["1xopiqx", "2026-11-06"],
  ["1xou0ko", "2026-11-06"], ["1xpkran", "2026-11-07"], ["1xpx3zl", "2026-11-07"], ["1xq2469", "2026-11-07"],
  ["1xq5xbq", "2026-11-07"], ["1xq8s70", "2026-11-07"], ["1xqbug9", "2026-11-07"], ["1xqiwlz", "2026-11-07"],
];
