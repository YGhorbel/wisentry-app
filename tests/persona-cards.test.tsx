import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PersonaCardsWidget } from "@/components/dashboard/persona-cards";
import { PersonaListSchema, SAMPLE_PERSONAS, samplePersonas } from "@/lib/dashboard/personas";
import { getWidget, isWidgetId } from "@/lib/dashboard/widget-registry";

afterEach(cleanup);

describe("persona data", () => {
  it("is valid against the schema and carries no quote or stat", () => {
    expect(PersonaListSchema.safeParse(SAMPLE_PERSONAS).success).toBe(true);
    const text = JSON.stringify(SAMPLE_PERSONAS);
    expect(text).not.toContain("$");
    expect(text).not.toMatch(/\d+\s?%/);
  });

  it("rejects a persona without an archetype label", () => {
    expect(PersonaListSchema.safeParse({ personas: [{ id: "x" }] }).success).toBe(false);
  });

  it("is a Sourced sample", () => {
    const s = samplePersonas();
    expect(s.status).toBe("ok");
    if (s.status === "ok") expect(s.isSample).toBe(true);
  });
});

describe("PersonaCardsWidget", () => {
  it("shows the SAMPLE badge and one card per persona, with no h1", () => {
    render(<PersonaCardsWidget />);
    expect(screen.getAllByText("SAMPLE").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("listitem")).toHaveLength(SAMPLE_PERSONAS.personas.length);
    expect(screen.queryAllByRole("heading", { level: 1 })).toHaveLength(0);
  });

  it("uses a placeholder where a real quote would go and links to Studio", () => {
    render(<PersonaCardsWidget />);
    expect(screen.getAllByText(/\[PLACEHOLDER: real quote/)).toHaveLength(SAMPLE_PERSONAS.personas.length);
    const links = screen.getAllByRole("link", { name: /Ask in Studio/ });
    expect(links[0]!.getAttribute("href")).toMatch(/^\/studio/);
  });

  it("shows the empty state when there are no personas", () => {
    render(<PersonaCardsWidget value={{ status: "empty", mode: "sample", reason: "no_data" }} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });
});

describe("registry", () => {
  it("registers persona-cards", () => {
    expect(isWidgetId("persona-cards")).toBe(true);
    expect(getWidget("persona-cards").title).toBe("Persona cards");
  });
});
