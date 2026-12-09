/**
 * Synthetic rows shaped like the BigQuery public dataset `google_ads_transparency_center.creative_stats` as quoted in #226: fictional
 * advertisers, no real ads. The column names are an assumption until the founder reads the schema in a signed-in console.
 */
export const GOOGLE_ROWS: unknown[] = [
  {
    advertiser_id: "AR0001", creative_id: "CR0001", advertiser_disclosed_name: "Lumen Example",
    creative_page_url: "https://adstransparency.google.com/advertiser/AR0001/creative/CR0001",
    region_stats: [
      { region_code: "DE", first_shown: "2026-04-01", last_shown: "2026-05-10" },
      { region_code: "FR", first_shown: "2026-03-20", last_shown: "2026-05-01" },
      { region_code: "TR", first_shown: "2026-01-01", last_shown: "2026-08-01" },
    ],
  },
  {
    advertiser_id: "AR0001", creative_id: "CR0002", advertiser_disclosed_name: "Lumen Example",
    creative_page_url: "https://adstransparency.google.com/advertiser/AR0001/creative/CR0002",
    region_stats: [{ region_code: "GB", first_shown: "2026-02-01", last_shown: "2026-02-20" }],
  },
  {
    advertiser_id: "AR0001", creative_id: "CR0003", advertiser_disclosed_name: "Lumen Example",
    creative_page_url: "https://lumen.example/landing",
    region_stats: [{ region_code: "NL", first_shown: "2026-06-01", last_shown: "2026-06-02" }],
  },
  { advertiser_id: "AR0001", creative_id: 7 },
];
