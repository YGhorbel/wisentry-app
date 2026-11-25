// Founder chat step 2: the capability_request inbox contract on the memory store. No database, no network, no model.
import { isInternalOwnerDefault, memoryInboxStore, type IsInternalOwner } from "../src/inbox/store";
import { runInboxCapabilityContract } from "./inbox-capability-contract";

// The internal-owner rule is read through `internal`, so `withInternal` can switch it on the same rows; `reset` restores the default.
let owners = new Map<string, string>();
let internal: IsInternalOwner = isInternalOwnerDefault;
const make = () => memoryInboxStore({ ownerOf: (p) => owners.get(p) ?? null, isInternalOwner: (o) => internal(o) });
let store = make();
runInboxCapabilityContract("memory", () => ({
  get store() { return store; },
  project: (tag) => `mem-${tag}`,
  own: async (p, o) => { owners.set(p, o); },
  withInternal: (rule) => { internal = rule; return store; },
  reset: async () => { owners = new Map(); internal = isInternalOwnerDefault; store = make(); },
}));
