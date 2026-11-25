/**
 * P12 and P6: every agent declares what text it reads and what stands between that text and the model. A test (`tests/guard-coverage.test.ts`) reads the
 * source of every file that builds an agent and fails when an agent is missing here, or when a declared shield is not really in the code, so a new agent
 * cannot read outside text without someone saying so on purpose.
 *
 * reads: `untrusted` = text from the web, answer engines or other people (posts, pages, engine answers, evidence quotes); `founder` = what the founder typed
 * or the Brief built from it; `internal` = nothing outside.
 * shields: `normaliser` (UnicodeNormalizer processor on the agent), `scan` (the free pattern scan `scanForInjection` runs in these files before the model is
 * called), `detector` (the model detector, strict: a detector that cannot run stops the call), `delimiter` (the data sits inside this tag and the
 * instructions say it is data), `tools` (none, or the read-only tools of the explore agent).
 */
export type Reads = "untrusted" | "founder" | "internal";
export type GuardEntry = { file: string; reads: Reads; tools: "none" | "read-only"; normaliser?: boolean; scan?: string[]; detector?: boolean; delimiter?: string; note?: string };

export const AGENT_GUARDS: Record<string, GuardEntry> = {
  "brief-extractor": { file: "brief/agents/extractor.ts", reads: "untrusted", tools: "none", normaliser: true, detector: true, scan: ["brief/workflow.ts"], delimiter: "<page>", note: "reads a founder's own site" },
  "company-enricher": { file: "enrich/extract.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["enrich/company.ts"], delimiter: "<page>" },
  "listener-classifier": { file: "listener/classifier.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["listener/classifier.ts"], delimiter: "<post>" },
  "ledger-judge": { file: "ledger/judge.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["ledger/checks.ts"], delimiter: "<claim>", note: "evidence is scanned when it is admitted" },
  "visibility-judge": { file: "visibility/judge/llm.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["visibility/judge/llm.ts"], delimiter: "<answer>", note: "scan added in brick 8e: an answer engine's text is third-party text" },
  "visibility-opportunities": { file: "visibility/opportunities/agent.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["visibility/opportunities/run.ts"], delimiter: "<domain", note: "scan added in brick 8e" },
  "insight-segments": { file: "insights/agents.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["insights/quotes.ts"], delimiter: "<quote" },
  "insight-objections": { file: "insights/agents.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["insights/quotes.ts"], delimiter: "<quote" },
  "insight-explore": { file: "insights/agents.ts", reads: "untrusted", tools: "read-only", normaliser: true, scan: ["insights/quotes.ts"], delimiter: "<quote", note: "the only agent with tools: search the ledger, read the Brief, read one quote" },
  "insight-theme-labeller": { file: "insights/label.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["insights/label.ts"], delimiter: "<quote" },
  "insight-quote-miner": { file: "insights/quotes.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["insights/quotes.ts"], delimiter: "<quote" },
  "chat-answer": { file: "answer/agent.ts", reads: "untrusted", tools: "none", normaliser: true, scan: ["insights/search.ts", "answer/run.ts"], delimiter: "<quote", note: "reads the founder's ask (scanned first) and ledger quotes; every claim goes through the Verifier" },
  "report-writer": { file: "report/writer.ts", reads: "untrusted", tools: "none", normaliser: true, delimiter: "<claim", note: "sees verified claims and their quotes only" },
  "report-readthrough": { file: "report/readthrough.ts", reads: "untrusted", tools: "none", normaliser: true, delimiter: "<", note: "sees the report sentences it may edit" },
  "report-experiments": { file: "report/experiments.ts", reads: "untrusted", tools: "none", normaliser: true, delimiter: "<claim" },
  "report-contradictions": { file: "report/contradictions.ts", reads: "untrusted", tools: "none", normaliser: true, delimiter: "<" },
  "onboarding-understand": { file: "onboarding/agents.ts", reads: "founder", tools: "none", normaliser: true, scan: ["onboarding/detect.ts", "onboarding/patch.ts"], note: "a message the free checks flag runs on the guarded variant" },
  "onboarding-understand-guarded": { file: "onboarding/agents.ts", reads: "founder", tools: "none", normaliser: true, detector: true, scan: ["onboarding/detect.ts"] },
  "onboarding-respond": { file: "onboarding/agents.ts", reads: "founder", tools: "none", note: "writes the Guide's next message from the Brief; its output is plain text shown to the founder" },
  "onboarding-infer": { file: "onboarding/agents.ts", reads: "founder", tools: "none", note: "labelled guesses at finalize only; the founder confirms" },
  "brief-suggester": { file: "brief/agents/suggester.ts", reads: "founder", tools: "none", delimiter: "<brief>" },
  "visibility-prompt-suggester": { file: "visibility/prompt-suggester.ts", reads: "founder", tools: "none", delimiter: "<brief>" },
  hello: { file: "mastra/agents/hello.ts", reads: "internal", tools: "none", note: "development smoke agent" },
};
