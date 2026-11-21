import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LlmsSettings, PromptsSettings } from "@/components/dashboard/settings-view";
import { MODELS, PROMPTS } from "@/lib/dashboard/data";

afterEach(cleanup);

describe("Settings switches have accessible names", () => {
  it("names every prompt switch", () => {
    render(<PromptsSettings />);
    expect(screen.getAllByRole("switch")).toHaveLength(PROMPTS.length);
    for (const prompt of PROMPTS) {
      expect(screen.getByRole("switch", { name: `Track prompt: ${prompt.text}` })).toBeTruthy();
    }
  });

  it("names every LLM switch", () => {
    render(<LlmsSettings />);
    expect(screen.getAllByRole("switch")).toHaveLength(MODELS.length);
    for (const model of MODELS) {
      expect(screen.getByRole("switch", { name: `Include ${model.label}` })).toBeTruthy();
    }
  });
});
