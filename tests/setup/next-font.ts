import { vi } from "vitest";

// `next/font/google` is compiled away by Next; its runtime module is empty, so any import of a layout that
// loads a font would throw under vitest. Each loader returns stable class names plus the options it was given.
vi.mock("next/font/google", () => {
  const loader = (family: string) => (options: Record<string, unknown> = {}) => ({
    className: `font-class-${family}`,
    variable: `font-variable-${family}`,
    style: { fontFamily: family },
    options,
  });
  return {
    Geist: loader("Geist"),
    Geist_Mono: loader("Geist_Mono"),
    Inter: loader("Inter"),
    JetBrains_Mono: loader("JetBrains_Mono"),
    Space_Grotesk: loader("Space_Grotesk"),
  };
});
