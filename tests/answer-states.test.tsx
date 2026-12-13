import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EvidenceChip } from "@/components/studio/EvidenceChip";
import { NoEvidenceCard } from "@/components/app/states";
import { PartialEvidenceLine, UnverifiedClaim } from "@/components/studio/AnswerStates";

afterEach(cleanup);

describe("EvidenceChip", () => {
  it("shows quote, source and date as text", () => {
    render(<EvidenceChip quote="Too pricey for me" source="example.com" date="2026-11-10" />);
    expect(screen.getByText(/Too pricey for me/)).toBeTruthy();
    expect(screen.getByText(/example\.com/)).toBeTruthy();
    expect(screen.getByText(/10 Nov 2026/)).toBeTruthy();
  });

  it("links out safely when href is given, and stays plain without it", () => {
    const { rerender } = render(<EvidenceChip quote="q" source="s" href="https://example.com/a" />);
    const link = screen.getByRole("link");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("target")).toBe("_blank");
    rerender(<EvidenceChip quote="q" source="s" />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("ignores non-http hrefs", () => {
    render(<EvidenceChip quote="q" source="s" href="javascript:alert(1)" />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("does not throw on a bad date", () => {
    render(<EvidenceChip quote="q" source="s" date="not a date" />);
    expect(screen.getByText(/not a date/)).toBeTruthy();
  });
});

describe("PartialEvidenceLine", () => {
  it("says how many claims are verified, with an icon hidden from readers", () => {
    const { container } = render(<PartialEvidenceLine verified={2} total={3} />);
    expect(screen.getByText("2 of 3 claims verified")).toBeTruthy();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
  it("renders nothing when all claims are verified", () => {
    const { container } = render(<PartialEvidenceLine verified={3} total={3} />);
    expect(container.textContent).toBe("");
  });
  it("uses singular for one claim", () => {
    render(<PartialEvidenceLine verified={0} total={1} />);
    expect(screen.getByText("0 of 1 claim verified")).toBeTruthy();
  });
});

describe("UnverifiedClaim", () => {
  it("reveals 'No quote yet' on press and hides it again", () => {
    render(<UnverifiedClaim>Onboarding confusion</UnverifiedClaim>);
    const btn = screen.getByRole("button", { name: /Onboarding confusion/ });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("No quote yet")).toBeNull();
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("No quote yet")).toBeTruthy();
    fireEvent.click(btn);
    expect(screen.queryByText("No quote yet")).toBeNull();
  });
  it("uses a dashed underline, never red", () => {
    render(<UnverifiedClaim>x</UnverifiedClaim>);
    const cls = screen.getByRole("button").className;
    expect(cls).toContain("decoration-dashed");
    expect(cls).not.toMatch(/red|destructive/);
  });
});

describe("NoEvidenceCard", () => {
  it("is a status with the default message and two actions", () => {
    const search = vi.fn();
    const save = vi.fn();
    render(<NoEvidenceCard onSearchMore={search} onSaveScheduled={save} />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText("I could not find verified evidence for this")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Search more sources" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as scheduled question" }));
    expect(search).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("hides an action whose handler is missing", () => {
    render(<NoEvidenceCard onSearchMore={() => {}} />);
    expect(screen.queryByRole("button", { name: "Save as scheduled question" })).toBeNull();
  });
  it("accepts a title and hint for reuse outside the playground", () => {
    render(<NoEvidenceCard title="No audit yet" hint="Add a site first" />);
    expect(screen.getByText("No audit yet")).toBeTruthy();
    expect(screen.getByText("Add a site first")).toBeTruthy();
  });
});
