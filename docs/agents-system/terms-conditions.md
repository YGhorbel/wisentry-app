# Terms conditions for the data sources

The founder's sign-off on the terms of four data sources, dated 2026-11-18. The research behind it is issue [#163](https://github.com/YGhorbel/wisentry-app/issues/163). This is not legal advice.

The registry (`agents/src/registry/index.ts`) points here from the `note` of the GSC and GA4 rows. Bing and Linkup are `internal_test_only` since H34a (founder approval 2026-11-19, pre-launch internal use; terms review with an advisor before launch).

All pages below were read on 2026-11-18. Re-read all four before deploy (step Z in [`04-build-order.md`](04-build-order.md)).

## GSC

Google Search Console API.

- **Status:** `ok`, with conditions. Founder sign-off 2026-11-18.
- **Read on:** 2026-11-18.
- **Sources:**
  - [Google APIs Terms of Service](https://developers.google.com/terms)
  - [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)
  - [Search Console API usage limits](https://developers.google.com/webmaster-tools/limits)
  - [Search Console API overview](https://developers.google.com/webmaster-tools)
  - [OAuth scopes list](https://developers.google.com/identity/protocols/oauth2/scopes)
  - [OAuth app verification requirements](https://support.google.com/cloud/answer/13464321)

Conditions:

1. Ask for read-only scopes only.
2. Connect through OAuth, with the user's consent.
3. The privacy policy says that we store the data and that a model may read it.
4. Get the user's explicit consent before any GSC data reaches a model.
5. Delete the stored data when the user disconnects.
6. Offer the user an export of their data.

Open: whether `webmasters.readonly` is a sensitive scope. This decides Google app verification. Check it in Cloud Console before deploy.

Not met yet: no OAuth flow, consent gate, delete or export exists in code. The plugin still reads a key file.

## GA4

Google Analytics 4 Data API.

- **Status:** `ok`, with conditions. Founder sign-off 2026-11-18.
- **Read on:** 2026-11-18.
- **Sources:**
  - [Google APIs Terms of Service](https://developers.google.com/terms)
  - [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)
  - [GA4 Data API quotas](https://developers.google.com/analytics/devguides/reporting/data/v1/quotas)
  - [Google Analytics developer branding guidelines](https://developers.google.com/analytics/terms/branding-policy)
  - [GA4 Data API overview](https://developers.google.com/analytics/devguides/reporting/data/v1)
  - [OAuth scopes list](https://developers.google.com/identity/protocols/oauth2/scopes)

Conditions:

1. Ask for read-only scopes only.
2. Connect through OAuth, with the user's consent.
3. The privacy policy says that we store the data and that a model may read it.
4. Get the user's explicit consent before any GA4 data reaches a model.
5. Delete the stored data when the user disconnects.
6. Offer the user an export of their data.
7. Every GA4 widget shows the Google Analytics logo, a link back to Google Analytics, and a "from Google Analytics" label.

Open: whether `analytics.readonly` is a sensitive scope. This decides Google app verification. Check it in Cloud Console before deploy.

Not met yet: no OAuth flow, consent gate, delete, export or GA attribution exists in code. The plugin still reads a key file.

## Bing

Bing Webmaster Tools API.

- **Status:** `internal_test_only` (H34a, 2026-11-19): own-site data only until the founder reads the in-product API terms.
- **Read on:** 2026-11-18.
- **Sources:**
  - [Getting access](https://learn.microsoft.com/en-us/bingwebmaster/getting-access)
  - [OAuth 2.0](https://learn.microsoft.com/en-us/bingwebmaster/oauth2)
  - [Bing Webmaster API overview](https://learn.microsoft.com/en-us/bingwebmaster/)
  - [Microsoft Services Agreement](https://www.microsoft.com/en-us/servicesagreement)
  - [ApiErrorCode enum](https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.apierrorcode)

The API terms are shown only inside Bing Webmaster Tools, after sign-in. The founder reads them himself. Until then Bing reads own-site data only, in internal tests.

## Linkup

Linkup search and fetch API. Wisentry calls it with its own key, for public web search.

- **Status:** `internal_test_only` (H34a, 2026-11-19), as the Listener sources already were.
- **Read on:** 2026-11-18.
- **Sources:**
  - [Linkup Terms of Use](https://www.linkup.so/terms-of-use)
  - [Rate limits](https://docs.linkup.so/pages/documentation/development/rate-limits)
  - [Pricing](https://www.linkup.so/pricing)
  - [Security overview](https://docs.linkup.so/pages/security-and-privacy/overview)

Two questions are open with Linkup:

1. Section 4.2: may we show Answers to paying customers?
2. Section 6.5: training on and retention of our data, including prompts.

Rule until they answer: **never put customer-private data in a Linkup query.**

- A query is built only from public inputs: brand, domain, category, keyword, community, competitor and prompt text, plus fixed wording in our code.
- GSC and GA4 rows, uploaded logs and memory items are private. They never go into a query.
- In code, every query goes through `linkupQuery` in `agents/src/linkup/query-guard.ts`. It takes typed parts and refuses any field that is not on the public list. The client's `SearchBody.q` accepts only its output.
- The guard checks where a part says it came from. It cannot check the text itself, so whoever adds a part must label it honestly.
