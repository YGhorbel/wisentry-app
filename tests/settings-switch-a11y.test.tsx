import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LlmsSettings, PromptsSettings } from "@/components/dashboard/settings-view";

afterEach(cleanup);

const HIT_AREA = ["after:absolute", "after:-inset-x-1", "after:-inset-y-3", "after:content-['']"];
const FOCUS = ["focus-visible:outline-2", "focus-visible:outline-offset-2", "focus-visible:outline-ring"];

function expectSwitchA11y(el: HTMLElement) {
  const classes = el.className.split(/\s+/);
  for (const cls of [...HIT_AREA, ...FOCUS]) expect(classes).toContain(cls);
  // visible pill unchanged
  expect(classes).toContain("h-5");
  expect(classes).toContain("w-9");
}

describe.each([
  ["prompt", PromptsSettings],
  ["LLM", LlmsSettings],
])("%s switches", (_name, Component) => {
  it("has a 44px hit area and a focus-visible outline", () => {
    render(<Component />);
    const switches = screen.getAllByRole("switch");
    expect(switches.length).toBeGreaterThan(0);
    for (const sw of switches) expectSwitchA11y(sw);
  });

  it("still toggles aria-checked on click", () => {
    render(<Component />);
    const sw = screen.getAllByRole("switch")[0];
    const before = sw.getAttribute("aria-checked");
    fireEvent.click(sw);
    expect(sw.getAttribute("aria-checked")).not.toBe(before);
  });
});
