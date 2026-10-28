import { CATEGORIES } from "./sample-categories";

// All content behind these types is SAMPLE / illustrative. Replace with real report data later.

export type CategoryId = "fitness" | "finance" | "language" | "food";
export type ObjectiveId = "audience" | "markets" | "pain" | "channels";
export type TabId = "audience" | "gather" | "problems" | "markets" | "experiments";
export type EvidenceKind = "o" | "i" | "h";
export type Strength = "Stronger" | "Moderate" | "Weaker";

export interface Entry {
  kind: EvidenceKind;
  title: string;
  body: string;
  strength?: Strength;
}

export interface Segment {
  id: string;
  name: string;
  line: string;
  traits: string[];
  /** Exactly three: observed signal, AI interpretation, hypothesis (in that order). */
  evidence: [string, string, string];
  next: string[];
}

export interface Category {
  id: CategoryId;
  name: string;
  example: string;
  segments: Segment[];
  gather: Entry[];
  problems: Entry[];
  markets: Entry[];
  experiments: Entry[];
}

export { CATEGORIES };

export const CATEGORY_IDS: CategoryId[] = ["fitness", "finance", "language", "food"];

export const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  o: "Observed signal",
  i: "AI interpretation",
  h: "Hypothesis",
};

export const OBJECTIVES: Record<ObjectiveId, { name: string; tab: TabId; hint: string }> = {
  audience: {
    name: "Find my audience",
    tab: "audience",
    hint: "Starting on the audience map. Next, check where each segment gathers.",
  },
  markets: {
    name: "Compare potential markets",
    tab: "markets",
    hint: "Starting on market opportunities. Read the problems to see what may block adoption.",
  },
  pain: {
    name: "Understand customer pain points",
    tab: "problems",
    hint: "Starting on problems and objections. Then see which segment feels each one most.",
  },
  channels: {
    name: "Find promising acquisition channels",
    tab: "gather",
    hint: "Starting on where they gather. Then see which experiments fit each place.",
  },
};

export const OBJECTIVE_IDS: ObjectiveId[] = ["audience", "markets", "pain", "channels"];

export const TABS: { id: TabId; label: string; intro: string }[] = [
  {
    id: "audience",
    label: "Audience map",
    intro:
      "Who your customers may be, grouped into segments. Select a segment to see its traits, evidence and next steps.",
  },
  {
    id: "gather",
    label: "Where they gather",
    intro: "Where people talk about this problem. Signal words are illustrative, not measured.",
  },
  {
    id: "problems",
    label: "Problems and objections",
    intro: "The problems, objections and unmet needs people describe. Signal words are illustrative.",
  },
  {
    id: "markets",
    label: "Market opportunities",
    intro: "Countries and languages that may be worth testing, with the reasoning behind each.",
  },
  {
    id: "experiments",
    label: "Experiments",
    intro: "Go-to-market experiments you could run yourself. Each one is a hypothesis, not a promise.",
  },
];

export const CATEGORY_LIST = CATEGORY_IDS.map((id) => ({ id, name: CATEGORIES[id].name }));
export const OBJECTIVE_LIST = OBJECTIVE_IDS.map((id) => ({ id, name: OBJECTIVES[id].name }));
