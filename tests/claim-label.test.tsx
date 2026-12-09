import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ClaimLabelLegend, EvidenceTypeLabel, VerdictLabel } from "@/components/studio/ClaimLabel";
import { EVIDENCE_TYPES, VERDICTS } from "@/lib/studio/claim-labels";

afterEach(cleanup);

describe("EvidenceTypeLabel", () => {
  it.each([
    ["observed", "Observed"],
    ["inferred", "Inferred"],
    ["hypothesis", "Hypothesis"],
  ] as const)("shows %s as the visible word %s, named as the evidence axis", (type, word) => {
    render(<EvidenceTypeLabel type={type} />);
    const el = screen.getByText(word);
    expect(el.closest("[data-evidence]")?.textContent).toBe(`Evidence: ${word}`);
  });

  it("tells the three types apart by border style as well as colour", () => {
    const styles = EVIDENCE_TYPES.map((type) => {
      const { container } = render(<EvidenceTypeLabel type={type} />);
      const cls = (container.firstElementChild as HTMLElement).className;
      cleanup();
      return cls.includes("border-dashed") ? "dashed" : "solid";
    });
    expect(styles).toEqual(["solid", "solid", "dashed"]);
  });

  it("gives the meaning on hover", () => {
    render(<EvidenceTypeLabel type="hypothesis" />);
    expect(screen.getByText("Hypothesis").closest("[data-evidence]")?.getAttribute("title")).toBe("A guess to test. Not seen in sources.");
  });
});

describe("VerdictLabel", () => {
  it.each([
    ["supported", "Supported"],
    ["contradicted", "Contradicted"],
    ["unverified", "Unverified"],
  ] as const)("shows %s as the visible word %s, named as the check's verdict", (verdict, word) => {
    render(<VerdictLabel verdict={verdict} />);
    expect(screen.getByText(word).closest("[data-verdict]")?.textContent).toBe(`Verdict: ${word}`);
  });

  it("never reuses an evidence-type word", () => {
    for (const verdict of VERDICTS) {
      render(<VerdictLabel verdict={verdict} />);
      expect(document.body.textContent).not.toMatch(/Observed|Inferred|Hypothesis/);
      cleanup();
    }
  });
});

describe("ClaimLabelLegend", () => {
  it("explains the evidence types, and the verdicts only when asked", () => {
    render(<ClaimLabelLegend />);
    fireEvent.click(screen.getByText("What these labels mean"));
    expect(screen.getByText(/Seen in a source/)).toBeTruthy();
    expect(screen.getByText(/Wisentry's reading/)).toBeTruthy();
    expect(screen.getByText(/A guess to test/)).toBeTruthy();
    expect(screen.queryByText("Supported")).toBeNull();
    cleanup();
    render(<ClaimLabelLegend verdicts />);
    expect(screen.getByText("Supported")).toBeTruthy();
    expect(screen.getByText("Contradicted")).toBeTruthy();
    expect(screen.getByText("Unverified")).toBeTruthy();
  });
});
