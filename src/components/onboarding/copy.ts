/** Every visible string of the onboarding page. Voice: docs/design-brief.md (plain, specific, no hype, no prices, no stats). */
export const COPY = {
  title: "Tell us what you're building",
  intro: "Paste your site's address or describe it in a sentence. The Guide asks a few short questions and fills in your Brief.",
  emptyThread: "Start with your site's address, or just say what you're making.",
  placeholder: "Paste your site or describe it in a sentence",
  composerLabel: "Your message",
  send: "Send",
  thinking: "The Guide is writing…",
  error: "The Guide could not answer. Try again.",
  retry: "Try again",
  consentTitle: "Before the Guide starts",
  consentPlaceholder: "[PLACEHOLDER: consent wording, founder to approve]",
  consentBody: "The Guide needs your agreement before it starts work on your project. It keeps what you tell it so it can build your Brief.",
  consentAccept: "I agree, continue",
  consentBusy: "Saving…",
  consentFailed: "That did not go through. Try again.",
  panelTitle: "Your Brief",
  panelHint: "Check what we got. Tap any line to change it.",
  suggestionsUnavailable: "We couldn't suggest communities and keywords this time. You can add your own below, or continue without them.",
  progress: (filled: number, total: number) => `${filled} of ${total} filled`,
  more: "More details",
  legendTitle: "What do these labels mean?",
  continue: "Continue to workspace",
  continueHint: "You can finish the rest later.",
  briefButton: (filled: number) => `Brief (${filled})`,
  doneTitle: "Your Brief is saved",
  doneBody: (v: number) => `Version ${v}. The workspace comes next; until then you can still change any line.`,
  siteTitle: "Reading your site",
  save: "Save",
  cancel: "Cancel",
  saveFailed: "That change was not saved. Try again.",
  notSet: "Tap to add",
  statuses: {
    confirmed: ["Confirmed", "You told us this."],
    observed: ["Read from your site", "Taken from your page. Check it."],
    inferred: ["Our guess", "Worked out from your answers. Change it if it is off."],
    missing: ["Still open", "Not filled yet."],
  },
  fields: {
    product: "Product", audience: "Audience", problem: "Problem", objective: "Goal", competitors: "Competitors", countries: "Countries",
    oneLiner: "One line", targetCommunities: "Communities", keywords: "Keywords", negativeKeywords: "Words to exclude", languages: "Languages",
  } as Record<string, string>,
} as const;

export const MAIN_FIELDS = ["product", "audience", "problem", "objective", "competitors", "countries"] as const;
export const MORE_FIELDS = ["oneLiner", "targetCommunities", "keywords", "negativeKeywords", "languages"] as const;
export const LIST_FIELDS: readonly string[] = ["competitors", "targetCommunities", "keywords", "negativeKeywords", "languages", "countries"];
