import { fetchPage } from "../brief/fetch";
import { dnsLookup, nodeTransport, USER_AGENT } from "../brief/transport";

/**
 * The safe live reader for a cleared feed: the same fetcher as the Brief (http(s) on 80/443, every hop resolved and checked against private
 * addresses, robots.txt obeyed, size and time capped), widened to accept XML. It is wired only when the manifest has a cleared feed. The error says why, never the address.
 */
export const liveFeedText = (): ((url: string) => Promise<string>) => async (url) => {
  const r = await fetchPage(url, { lookup: dnsLookup, transport: nodeTransport, userAgent: USER_AGENT, extraContentTypes: ["xml"], maxBytes: 2_000_000 });
  if (!r.ok) throw new Error(`feed read failed: ${r.reason}`);
  return r.html;
};
