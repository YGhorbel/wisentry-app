import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConsentGate,
  DataModeBadge,
  EmptyState,
  ErrorState,
  LoadingState,
  NoEvidenceCard,
  RETRY_LABEL,
  SampleBadge,
} from "@/components/app/states";
import DashboardError from "@/app/dashboard/error";
import DashboardLoading from "@/app/dashboard/loading";
import StudioError from "@/app/studio/error";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

const STATES_DIR = join(__dirname, "../src/components/app/states");

describe("shared states: one retry label", () => {
  it("is 'Try again'", () => {
    expect(RETRY_LABEL).toBe("Try again");
  });

  it("no app or component file labels a button 'Retry'", () => {
    const files = [
      "src/components/dashboard/sourced-state.tsx",
      "src/components/studio/RunsPage.tsx",
      "src/components/studio/ClaimsPage.tsx",
      "src/components/studio/GapsPage.tsx",
      "src/components/studio/StudioListPage.tsx",
      "src/components/studio/AnswerStates.tsx",
      "src/app/dashboard/error.tsx",
      "src/app/studio/error.tsx",
    ];
    for (const f of files) {
      const src = readFileSync(join(__dirname, "..", f), "utf8");
      expect(src, f).not.toMatch(/>\s*Retry\s*</);
    }
  });
});

describe("LoadingState", () => {
  it("is a busy status named after what loads, with an sr-only line", () => {
    const { container } = render(<LoadingState label="runs" rows={4} />);
    const status = screen.getByRole("status", { name: "Loading runs" });
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(within(status).getByText("Loading runs").className).toContain("sr-only");
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(4);
  });

  it("defaults to a plain 'Loading' and stops animating under reduced motion", () => {
    const { container } = render(<LoadingState />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    container.querySelectorAll('[data-slot="skeleton"]').forEach((s) => expect(s.className).toContain("motion-reduce:animate-none"));
  });
});

describe("EmptyState", () => {
  it("is a status with a title, a hint and one link action", () => {
    render(<EmptyState title="No runs yet" hint="The first run fills this in." action={{ label: "See runs", href: "/studio/runs" }} />);
    const status = screen.getByRole("status");
    expect(within(status).getByText("No runs yet")).toBeTruthy();
    expect(within(status).getByText("The first run fills this in.")).toBeTruthy();
    expect(within(status).getByRole("link", { name: "See runs" }).getAttribute("href")).toBe("/studio/runs");
  });

  it("takes a button action", () => {
    const onClick = vi.fn();
    render(<EmptyState title="Your board is empty" action={{ label: "Use the starter set", onClick }} />);
    fireEvent.click(screen.getByRole("button", { name: "Use the starter set" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders no action when none is given", () => {
    render(<EmptyState title="Nothing waiting" />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("ErrorState", () => {
  it("is an alert with a plain message and 'Try again' when retryable", () => {
    const onRetry = vi.fn();
    render(<ErrorState message="Runs are not available right now." onRetry={onRetry} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Runs are not available right now.");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("has no button when not retryable, and can hold the retry disabled", () => {
    const { rerender } = render(<ErrorState message="Studio only runs in development for now." />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<ErrorState message="Too many requests." onRetry={() => {}} retryDisabled />);
    expect((screen.getByRole("button", { name: "Try again" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("is neutral, never red", () => {
    const { container } = render(<ErrorState message="x" />);
    expect(container.innerHTML).not.toMatch(/red|destructive/i);
  });

  it("takes an id, so a form field can point at the alert (B5)", () => {
    render(<ErrorState id="signin-error" message="Enter a valid email address." />);
    expect(screen.getByRole("alert").id).toBe("signin-error");
  });
});

describe("ConsentGate", () => {
  it("is a region named by its h2, with 'I agree' primary and 'Not now'", () => {
    const onAgree = vi.fn();
    const onDecline = vi.fn();
    render(
      <ConsentGate title="Before the first run" onAgree={onAgree} onDecline={onDecline}>
        <p>[PLACEHOLDER: consent wording, founder to approve]</p>
      </ConsentGate>,
    );
    const region = screen.getByRole("region", { name: "Before the first run" });
    expect(within(region).getByRole("heading", { level: 2, name: "Before the first run" })).toBeTruthy();
    const agree = within(region).getByRole("button", { name: "I agree" });
    const later = within(region).getByRole("button", { name: "Not now" });
    expect(agree.className).toContain("bg-primary");
    expect(later.className).not.toContain("bg-primary");
    fireEvent.click(agree);
    fireEvent.click(later);
    expect(onAgree).toHaveBeenCalledTimes(1);
    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  it("is busy while agreeing and shows a failure as an alert", () => {
    render(
      <ConsentGate title="Consent" onAgree={() => {}} busy error="We could not save that. Try again.">
        <p>text</p>
      </ConsentGate>,
    );
    expect((screen.getByRole("button", { name: /agree|saving/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("We could not save that.");
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
  });
});

describe("SampleBadge and DataModeBadge", () => {
  it("SampleBadge says 'Sample data' in text", () => {
    render(<SampleBadge />);
    expect(screen.getByText("Sample data")).toBeTruthy();
  });

  it("DataModeBadge reads sample, live with a date, or plain live", () => {
    const { rerender } = render(<DataModeBadge mode="sample" />);
    expect(screen.getByText("Sample data")).toBeTruthy();
    rerender(<DataModeBadge mode="live" asOf="2026-11-10" />);
    expect(screen.getByText("Live, updated 10 Nov 2026")).toBeTruthy();
    rerender(<DataModeBadge mode="live" asOf="never" />);
    expect(screen.getByText("Live")).toBeTruthy();
    rerender(<DataModeBadge mode="live" />);
    expect(screen.getByText("Live")).toBeTruthy();
  });

  it("never hides at small widths", () => {
    const { container } = render(<DataModeBadge mode="sample" />);
    const cls = (container.firstElementChild as HTMLElement).className;
    expect(cls).not.toMatch(/(^|\s)hidden(\s|$)|(^|\s)sm:|(^|\s)md:/);
  });
});

describe("NoEvidenceCard (moved out of Studio)", () => {
  it("is a status that says what is missing", () => {
    render(<NoEvidenceCard title="No audit yet" hint="Add a site first" />);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("No audit yet");
    expect(status.textContent).toContain("Add a site first");
  });
});

describe("states use app tokens, not hex", () => {
  it("no hex colour in any shared state file", () => {
    for (const f of readdirSync(STATES_DIR)) {
      const src = readFileSync(join(STATES_DIR, f), "utf8");
      expect(src, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
});

describe("app error and loading boundaries", () => {
  it.each([
    ["dashboard", DashboardError],
    ["studio", StudioError],
  ] as const)("%s error: one h1, an alert, Try again calls retry, Back to Ask, never the error text", (_, Page) => {
    const retry = vi.fn();
    render(<Page error={new Error("secret idea text")} retry={retry} />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Something went wrong");
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(document.body.textContent).not.toContain("secret idea text");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Back to Ask" }).getAttribute("href")).toBe("/studio");
  });

  it("dashboard loading has one h1 and a busy status", () => {
    render(<DashboardLoading />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");
  });
});
