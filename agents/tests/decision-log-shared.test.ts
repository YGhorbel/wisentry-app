// Founder chat step 2: the DecisionLogStore contract on the memory fake, fed by a memory InboxStore and in-memory feedback and Brief rows.
// No database, no network, no model. The fake reads the inbox through `list`, as the view reads app.inbox_items.
import { memoryDecisionLogStore, type BriefRow, type FeedbackRow } from "../src/decisions/store-memory";
import { memoryInboxStore } from "../src/inbox/store";
import { runDecisionLogContract } from "./decision-log-contract";

let inbox = memoryInboxStore();
let feedback: FeedbackRow[] = [];
let briefs: BriefRow[] = [];
let seq = 0;

runDecisionLogContract("memory", () => ({
  get inbox() { return inbox; },
  log: { list: async (p, o) => memoryDecisionLogStore({ inbox: p ? await inbox.list(p) : [], feedback, briefs }).list(p, o) },
  feedback: async (row) => {
    const id = ++seq, reportId = `rpt_${String(id).padStart(20, "0")}`;
    feedback.push({ ...row, id, reportId });
    return { id: String(id), reportId };
  },
  brief: async (row) => { const id = ++seq; briefs.push({ ...row, id }); return String(id); },
  project: (tag) => `mem-${tag}`,
  reset: async () => { inbox = memoryInboxStore(); feedback = []; briefs = []; },
}));
