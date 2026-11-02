const CODES =
  "AE AR AT AU BD BE BG BR CA CH CL CN CO CY CZ DE DK DZ EC EE EG ES FI FR GB GH GR HK HR HU ID IE IN IQ IS IT JM JO JP KE KR KW LB LK LT LU LV MA MX MY NG NL NO NP NZ OM PA PE PH PK PL PS PT QA RO RS SA SE SG SI SK TH TN TR TW TZ UA UG US UY VN ZA ZW";

const OVERRIDES: Record<string, string> = { PS: "Palestine" };

const names = new Intl.DisplayNames(["en"], { type: "region" });

/** Countries offered in the waitlist form, sorted by English name. */
export const COUNTRIES: string[] = CODES.split(" ")
  .map((c) => OVERRIDES[c] ?? names.of(c) ?? c)
  .sort((a, b) => a.localeCompare(b));
