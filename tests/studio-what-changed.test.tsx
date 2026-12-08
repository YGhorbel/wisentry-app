import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ResultBody } from "@/components/studio/ResultPanel";
import { sampleSource } from "@/lib/dashboard/source/sample";
import { visualise } from "@/lib/studio";

afterEach(cleanup);

describe("Studio 'What changed' (#177)", () => {
  it("lists under the visibility panel where you or a competitor started or stopped being named, each engine via the API", async () => {
    const r = await visualise(sampleSource, { projectId: "p1", widgetId: "visibility", range: 30, model: "all" });
    if (r.status !== "ok") throw new Error("expected ok");
    render(<ResultBody item={r.item} />);
    const section = screen.getByRole("region", { name: "What changed" });
    const items = within(section).getAllByRole("listitem");
    expect(items.length).toBeGreaterThan(0);
    for (const li of items) expect(within(li).getByTestId("engine-label").textContent).toContain("via the API");
    expect(section.textContent).toContain("You stopped being named");
    expect(section.textContent).toContain("You started being named");
    expect(section.textContent).not.toMatch(/gemini/i);
  });

  it("draws nothing when there is no change to show", async () => {
    const r = await visualise(sampleSource, { projectId: "p1", widgetId: "share", range: 30, model: "perplexity" });
    if (r.status !== "ok") throw new Error("expected ok");
    render(<ResultBody item={r.item} />);
    expect(screen.queryByRole("region", { name: "What changed" })).toBeNull();
  });
});
