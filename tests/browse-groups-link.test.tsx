import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerState } from "@/components/studio/AnswerStates";
import { parseGroupParam } from "@/lib/dashboard/group-param";
import { WIDGET_GROUPS, WIDGET_REGISTRY } from "@/lib/dashboard/widget-registry";

/** "Browse groups" deep link: the Studio can't-answer state opens the library on the closest widget's group (`?group=`). */

afterEach(cleanup);

function browseHref() {
  return screen.getByRole("link", { name: "Browse groups" }).getAttribute("href");
}

describe("Browse groups link", () => {
  it("points at the closest widget's group", () => {
    render(<AnswerState kind="cant_answer" closest={["fanout", "share"]} onAsk={vi.fn()} />);
    expect(browseHref()).toBe(`/dashboard?group=${WIDGET_REGISTRY.fanout.group}`);
  });

  it("sends an empty group when there is no closest widget", () => {
    render(<AnswerState kind="cant_answer" closest={[]} onAsk={vi.fn()} />);
    expect(browseHref()).toBe("/dashboard?group=");
  });
});

describe("parseGroupParam", () => {
  it("accepts every group id", () => {
    for (const g of WIDGET_GROUPS) expect(parseGroupParam(g.id)).toBe(g.id);
  });

  it.each(["", "nope", "CITED", " cited", "cited ", "__proto__"])("rejects %j", (raw) => {
    expect(parseGroupParam(raw)).toBeNull();
  });
});
