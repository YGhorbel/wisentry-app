// Founder chat step 2: the FirstRunStore contract on the memory store. No database, no network, no model.
import { memoryFirstRunStore } from "../src/projects/first-run";
import { runFirstRunContract } from "./first-run-contract";

const store = memoryFirstRunStore();
let n = 0;
runFirstRunContract("memory", () => ({ store, project: () => `mem-firstrun-${++n}` }));
