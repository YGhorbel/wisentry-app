import { describe, expect, it } from "vitest";
import { verifyQuotes } from "../src/brief/pipeline";
import { missing, type Extraction } from "../src/brief/schema";
import { filterItems, supportText } from "../src/brief/support";

const base = (): Extraction => ({ product: missing(), oneLiner: missing(), audience: missing(), problem: missing(), competitors: missing(), keywords: missing(), countries: missing() });
const page = "Acme Pets sells healthy dog treats. We serve owners in Germany and France. Free delivery, grain free recipes, vet approved snacks.";

describe("supportText: a free-text value must be backed by its own quote", () => {
  it("accepts a value that sits inside the quote", () => {
    expect(supportText("healthy dog treats", "Acme sells healthy dog treats daily")).toBe(true);
  });
  it("accepts a short paraphrase whose words are mostly in the quote", () => {
    expect(supportText("Healthy treats for dogs", "Healthy dog treats for busy owners")).toBe(true);
  });
  it("rejects a value the quote does not talk about", () => {
    expect(supportText("Fortune 500 executives", "Healthy dog treats for busy owners")).toBe(false);
  });
  it("rejects a value that is only half covered (below 60%)", () => {
    expect(supportText("treats for aggressive puppies", "Healthy dog treats for busy owners")).toBe(false);
  });
  it("tolerates inflections and accents in other languages", () => {
    expect(supportText("Particulier ondernemers", "Voor particulieren en ondernemers")).toBe(true);
    expect(supportText("équipes freelancers", "Equipe de freelancers et d'équipes")).toBe(true);
  });
  it("rejects a value with no content words unless it is literally in the quote", () => {
    expect(supportText("it", "Healthy dog treats")).toBe(false);
  });
});

describe("filterItems: list items must appear in their evidence", () => {
  it("keeps the supported items and counts the dropped ones", () => {
    expect(filterItems(["Germany", "Japan", "France"], "owners in germany and france")).toEqual({ kept: ["Germany", "France"], dropped: 1 });
  });
  it("matches across case and accents", () => {
    expect(filterItems(["Italië"], "klanten in italie")).toEqual({ kept: ["Italië"], dropped: 0 });
  });
  it("returns nothing kept when nothing is supported", () => {
    expect(filterItems(["Japan"], "owners in germany")).toEqual({ kept: [], dropped: 1 });
  });
});

describe("verifyQuotes with support rules", () => {
  it("turns an audience the quote does not state into missing, with the rule named", () => {
    const e = base();
    e.audience = { status: "observed", value: "Fortune 500 executives", quote: "Acme Pets sells healthy dog treats." };
    const r = verifyQuotes(e, page);
    expect(r.extraction.audience).toEqual({ status: "missing" });
    expect(r.invented).toEqual(["audience"]);
    expect(r.reasons).toEqual([{ field: "audience", rule: "value_not_in_quote" }]);
  });
  it("keeps a problem that its quote supports", () => {
    const e = base();
    e.problem = { status: "observed", value: "healthy dog treats", quote: "Acme Pets sells healthy dog treats." };
    expect(verifyQuotes(e, page).invented).toEqual([]);
  });
  it("drops countries the quote does not name and keeps the rest", () => {
    const e = base();
    e.countries = { status: "observed", value: ["Germany", "Japan", "France"], quote: "We serve owners in Germany and France." };
    const r = verifyQuotes(e, page);
    expect(r.extraction.countries).toMatchObject({ status: "observed", value: ["Germany", "France"] });
    expect(r.invented).toEqual(["countries"]);
    expect(r.reasons).toEqual([{ field: "countries", rule: "item_not_in_quote" }]);
  });
  it("makes countries missing when none is named in the quote", () => {
    const e = base();
    e.countries = { status: "observed", value: ["Japan"], quote: "We serve owners in Germany and France." };
    expect(verifyQuotes(e, page).extraction.countries).toEqual({ status: "missing" });
  });
  it("checks keywords against the whole page, not one quote", () => {
    const e = base();
    e.keywords = { status: "observed", value: ["grain free", "vet approved", "organic quinoa"], quote: "Free delivery, grain free recipes" };
    const r = verifyQuotes(e, page);
    expect(r.extraction.keywords).toMatchObject({ status: "observed", value: ["grain free", "vet approved"] });
    expect(r.reasons).toEqual([{ field: "keywords", rule: "item_not_on_page" }]);
  });
  it("makes keywords missing when none appear on the page", () => {
    const e = base();
    e.keywords = { status: "observed", value: ["organic quinoa"], quote: "Free delivery, grain free recipes" };
    expect(verifyQuotes(e, page).extraction.keywords).toEqual({ status: "missing" });
  });
  it("names the rule for the existing checks too", () => {
    const e = base();
    e.product = { status: "observed", value: "ATTACKER", quote: "Acme Pets sells healthy dog treats." };
    e.oneLiner = { status: "observed", value: "x", quote: "not on the page at all" };
    const r = verifyQuotes(e, page);
    expect(r.reasons).toEqual([{ field: "product", rule: "name_not_in_quote" }, { field: "oneLiner", rule: "quote_not_on_page" }]);
  });
  it("legacy mode skips the new support rules (same-sample baseline)", () => {
    const e = base();
    e.audience = { status: "observed", value: "Fortune 500 executives", quote: "Acme Pets sells healthy dog treats." };
    e.countries = { status: "observed", value: ["Japan"], quote: "We serve owners in Germany and France." };
    const r = verifyQuotes(e, page, { support: false });
    expect(r.invented).toEqual([]);
    expect(r.extraction.audience.status).toBe("observed");
  });
});
