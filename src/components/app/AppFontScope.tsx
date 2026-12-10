import type { ReactNode } from "react";
import { APP_FONT_CLASSES } from "@/app/app-fonts";
import { BodyFontClasses } from "./BodyFontClasses";
import "./app-fonts.css";
import "./app-theme.css";

/** The Geist font classes plus `app`, which turns on the app tokens (app-theme.css). Module level, so the effect that copies them to <body> runs once. */
const APP_SCOPE_CLASSES = [...APP_FONT_CLASSES, "app"] as const;

/** Wraps an app layout (Studio, My board, onboarding, sign-in) so everything inside, portals included, uses Geist and the app tokens. */
export function AppFontScope({ children }: { children: ReactNode }) {
  return (
    <div className={`${APP_SCOPE_CLASSES.join(" ")} app-font-scope`}>
      <BodyFontClasses classes={APP_SCOPE_CLASSES} />
      {children}
    </div>
  );
}
