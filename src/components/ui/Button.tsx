import Link from "next/link";
import type { ComponentProps } from "react";

type Variant = "primary" | "outline" | "white" | "ghost-white";

export function Button({
  variant = "primary",
  small = false,
  className = "",
  ...props
}: ComponentProps<typeof Link> & { variant?: Variant; small?: boolean }) {
  const cls = `btn btn-${variant}${small ? " btn-sm" : ""} ${className}`.trim();
  return <Link className={cls} {...props} />;
}
