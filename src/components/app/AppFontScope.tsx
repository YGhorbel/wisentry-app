import type { ReactNode } from "react";
import { APP_FONT_CLASSES } from "@/app/app-fonts";
import { BodyFontClasses } from "./BodyFontClasses";
import "./app-fonts.css";

/** Wraps an app layout (Studio, My board, onboarding, sign-in) so everything inside, portals included, uses Geist. */
export function AppFontScope({ children }: { children: ReactNode }) {
  return (
    <div className={`${APP_FONT_CLASSES.join(" ")} app-font-scope`}>
      <BodyFontClasses classes={APP_FONT_CLASSES} />
      {children}
    </div>
  );
}
