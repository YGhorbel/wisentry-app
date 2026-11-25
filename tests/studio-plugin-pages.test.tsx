import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import PluginConnectPage, { generateMetadata, generateStaticParams } from "@/app/studio/plugins/[id]/page";
import { PluginRowCard } from "@/components/studio/StudioRowCards";
import { StudioListPage } from "@/components/studio/StudioListPage";
import { PLUGIN_IDS, SAMPLE_PLUGINS } from "@/lib/studio";
import { getPluginDoc } from "@/lib/studio/plugin-docs";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const root = process.cwd();
const raw = (id: string) => fs.readFileSync(path.join(root, "content", "plugins", `${id}.md`), "utf8");
const agentsSrc = (file: string) => fs.readFileSync(path.join(root, "agents", "src", file), "utf8");
const constant = (file: string, name: string) => {
  const m = new RegExp(`${name} = "([A-Z0-9_]+)"`).exec(agentsSrc(file));
  if (!m) throw new Error(`${name} not found in ${file}`);
  return m[1];
};

/** The env names each status loader in `agents/src/studio/lists.ts` reads, taken from the agents source so the pages cannot drift. */
const ENV_NAMES: Record<(typeof PLUGIN_IDS)[number], string[]> = {
  gsc: [constant("seo/gsc/auth.ts", "GSC_KEY_ENV")],
  bing: [constant("seo/bing/auth.ts", "BING_KEY_ENV")],
  ga4: [constant("traffic/ga4/config.ts", "GA4_KEY_ENV"), constant("traffic/ga4/config.ts", "GA4_PROPERTY_ENV")],
  linkup: [/env\.(LINKUP_API_KEY)\b/.exec(agentsSrc("linkup/client.ts"))![1]],
};

const page = async (id: string) => render(await PluginConnectPage({ params: Promise.resolve({ id }) }));

describe("plugin connect pages (H16)", () => {
  it("has one published page per plugin id, and no page without an id", () => {
    for (const id of PLUGIN_IDS) expect(getPluginDoc(id), id).not.toBeNull();
    const files = fs.readdirSync(path.join(root, "content", "plugins")).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3));
    expect(files.sort()).toEqual([...PLUGIN_IDS].sort());
    expect(generateStaticParams()).toEqual(PLUGIN_IDS.map((id) => ({ id })));
  });

  it("rejects unknown ids", async () => {
    expect(getPluginDoc("nope")).toBeNull();
    expect(getPluginDoc("../blog/x")).toBeNull();
    await expect(PluginConnectPage({ params: Promise.resolve({ id: "nope" }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("names every env var its status loader reads, and covers status and disconnect", () => {
    for (const id of PLUGIN_IDS) {
      const text = raw(id);
      for (const name of ENV_NAMES[id]) expect(text, `${id} ${name}`).toContain(`\`${name}\``);
      expect(text, id).toMatch(/^## What Wisentry reads/m);
      expect(text, id).toMatch(/^## Check the status/m);
      expect(text, id).toMatch(/^## Disconnect/m);
      expect(text, id).toContain("Studio > Plugins");
    }
  });

  it("has no input and no key-like value", async () => {
    for (const id of PLUGIN_IDS) {
      const text = raw(id);
      const html = getPluginDoc(id)!.html;
      expect(html, id).not.toMatch(/<(input|textarea|select|form|button)\b/i);
      // An env name followed by "=" and something would be a value; names stand alone.
      expect(text, id).not.toMatch(/\b[A-Z][A-Z0-9_]{3,}=\S/);
      expect(text, id).not.toMatch(/PRIVATE KEY|BEGIN [A-Z ]+-----|client_email|private_key/);
      expect(text, id).not.toMatch(/\b(sk|pk|AIza|ghp|xox[bp])[-_][A-Za-z0-9]/);
      // Long token-like runs (keys, secrets, ids pasted by mistake). URLs are checked separately.
      expect(text.replace(/https:\/\/\S+/g, ""), id).not.toMatch(/[A-Za-z0-9_+/=-]{32,}/);
      expect(text, id).not.toMatch(/\/(home|Users|root)\/|[A-Z]:\\/);
      expect(text, id).not.toMatch(/\S+\.json\b/);
      await page(id);
      expect(document.querySelector("input, textarea, select, form"), id).toBeNull();
      cleanup();
    }
  });

  it("renders exactly one h1, the page title, and is noindex", async () => {
    for (const id of PLUGIN_IDS) {
      await page(id);
      const h1s = screen.getAllByRole("heading", { level: 1 });
      expect(h1s, id).toHaveLength(1);
      expect(h1s[0].textContent).toBe(getPluginDoc(id)!.title);
      expect(screen.getByRole("link", { name: /Back to Plugins/ }).getAttribute("href")).toBe("/studio/plugins");
      const meta = await generateMetadata({ params: Promise.resolve({ id }) });
      expect(meta.robots).toEqual({ index: false, follow: false });
      cleanup();
    }
  });
});

describe("plugin rows link to their page (H16)", () => {
  it("each row card links to /studio/plugins/<id>", () => {
    for (const row of SAMPLE_PLUGINS.rows) {
      render(<ul><PluginRowCard row={row} /></ul>);
      const link = screen.getByRole("link", { name: `How to connect ${row.name}` });
      expect(link.getAttribute("href")).toBe(`/studio/plugins/${row.id}`);
      cleanup();
    }
  });

  it("the Plugins list has a link for every plugin id", () => {
    render(<StudioListPage kind="plugins" live={false} />);
    const items = screen.getAllByRole("listitem");
    const hrefs = items.map((li) => within(li).getByRole("link").getAttribute("href"));
    expect(hrefs.sort()).toEqual(PLUGIN_IDS.map((id) => `/studio/plugins/${id}`).sort());
  });
});
