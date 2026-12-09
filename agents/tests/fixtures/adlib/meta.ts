/**
 * A synthetic Graph API `ads_archive` page: fictional advertisers, no real ads. Field names follow Meta's Ad Library API reference as quoted
 * in #226; nothing here came from a live call. The snapshot URL shows why it is never kept: it carries the access token.
 */
export const META_PAGE = {
  data: [
    {
      id: "5550001", page_id: "880", page_name: "Halo Labs",
      ad_creative_bodies: ["Your skin, but calmer.\nTry it for 14 days."],
      ad_creative_link_titles: ["Free 14-day trial"], ad_creative_link_descriptions: ["Cancel any time"],
      ad_delivery_start_time: "2026-09-01", ad_delivery_stop_time: "2026-09-30",
      ad_snapshot_url: "https://www.facebook.com/ads/archive/render_ad/?id=5550001&access_token=FAKE-TOKEN",
    },
    {
      id: "5550002", page_id: "880", page_name: "Halo Labs",
      ad_creative_bodies: [], ad_creative_link_titles: ["Bundle and save 20%"],
      ad_delivery_start_time: "2026-11-10",
      ad_snapshot_url: "https://www.facebook.com/ads/archive/render_ad/?id=5550002&access_token=FAKE-TOKEN",
    },
    { id: "5550003", page_name: "Halo Labs", ad_delivery_start_time: "not a date" },
  ],
  paging: { cursors: { after: "c1" } },
};
