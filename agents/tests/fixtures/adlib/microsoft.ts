/**
 * Synthetic Microsoft Ads Library responses: fictional advertisers, example links, no real ads. The field names follow #226 (Title,
 * Description, DisplayUrl, DestinationUrl, AdDetails.StartDate and EndDate, ImpressionsByCountry); the exact wrapper and id names are an
 * assumption until the approved probe checks one live response.
 */
export const MS_LIST = {
  value: [
    { AdId: 9001, AdvertiserId: 77, AdvertiserName: "Lumen Example", Title: "Sleep better tonight", Description: "Free 30-night trial, free returns", DisplayUrl: "lumen.example", DestinationUrl: "https://lumen.example/trial" },
    { AdId: 9002, AdvertiserId: 77, AdvertiserName: "Lumen Example", Title: "Sleep better tonight", Description: "10% off your first order", DisplayUrl: "lumen.example", DestinationUrl: "https://lumen.example/offer" },
    { AdId: 9003, AdvertiserId: 77, AdvertiserName: "Lumen Example", Title: "Only shown outside the EEA", Description: "n/a", DisplayUrl: "lumen.example", DestinationUrl: "https://lumen.example/x" },
  ],
};

export const MS_DETAIL: Record<string, unknown> = {
  "9001": {
    AdId: 9001, AdvertiserName: "Lumen Example", Title: "Sleep better tonight", Description: "Free 30-night trial, free returns",
    AdDetails: { StartDate: "2026-01-05T00:00:00Z", EndDate: "2026-03-05T00:00:00Z", ImpressionsByCountry: [{ CountryCode: "DE" }, { CountryCode: "fr" }, { CountryCode: "CH" }] },
  },
  "9002": {
    AdId: 9002, AdvertiserName: "Lumen Example", Title: "Sleep better tonight", Description: "10% off your first order",
    AdDetails: { StartDate: "2026-11-01T00:00:00Z", EndDate: null, ImpressionsByCountry: [{ CountryCode: "NL" }] },
  },
  "9003": {
    AdId: 9003, AdvertiserName: "Lumen Example", Title: "Only shown outside the EEA", Description: "n/a",
    AdDetails: { StartDate: "2026-02-01T00:00:00Z", EndDate: "2026-02-10T00:00:00Z", ImpressionsByCountry: [{ CountryCode: "GB" }, { CountryCode: "TR" }] },
  },
};
