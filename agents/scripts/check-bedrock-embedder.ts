// Type-level check only (no AWS call): does an @ai-sdk/amazon-bedrock embedding model fit Mastra's `embedder`?
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { Memory } from "@mastra/memory";

const bedrock = createAmazonBedrock({ region: "us-east-1" });
const embedder = bedrock.embedding("amazon.titan-embed-text-v2:0"); // candidate only, decision D12 is open
export const memory = new Memory({ embedder, options: { lastMessages: 5 } });
console.log("embedder accepted by Memory:", typeof memory === "object");
