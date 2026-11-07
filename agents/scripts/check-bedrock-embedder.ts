// Type-level check only (no AWS call): does an @ai-sdk/amazon-bedrock embedding model fit Mastra's `embedder`?
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { Memory } from "@mastra/memory";
import { embedModelId } from "../src/models";

const bedrock = createAmazonBedrock({ region: "us-east-1" });
const embedder = bedrock.embedding(embedModelId()); // D12 decided: cohere.embed-v4:0
export const memory = new Memory({ embedder, options: { lastMessages: 5 } });
console.log("embedder accepted by Memory:", typeof memory === "object");
