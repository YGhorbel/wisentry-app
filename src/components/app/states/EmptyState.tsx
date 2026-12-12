import Link from "next/link";
import type { ReactNode } from "react";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

export type EmptyAction = { label: string; href: string } | { label: string; onClick: () => void };

type Props = {
  title: ReactNode;
  /** One line: what is missing and what fills it. */
  hint?: ReactNode;
  /** The one action. */
  action?: EmptyAction;
  icon?: ReactNode;
  /** "card" is a dashed box; "plain" sits inside another surface. */
  variant?: "card" | "plain";
  /** Extra content under the hint, such as suggestions. */
  children?: ReactNode;
  className?: string;
};

const ACTION_CLASS = "min-h-11 self-start";

/** Title, one-line hint and one action, announced as a status. */
export function EmptyState({ title, hint, action, icon, variant = "card", children, className }: Props) {
  return (
    <div
      role="status"
      className={cn(
        "flex min-w-0 max-w-full flex-col gap-3 text-sm text-(--app-text)",
        variant === "card" &&
          "rounded-(--app-radius-card) border border-dashed border-(--app-border-input) bg-(--app-canvas) p-4",
        className,
      )}
    >
      <div className="flex items-start gap-2">
        {icon ? <span className="mt-0.5 shrink-0 text-(--app-text-muted) [&_svg]:size-5">{icon}</span> : null}
        <div className="min-w-0">
          <p className="break-words font-medium">{title}</p>
          {hint ? <p className="mt-1 break-words text-(--app-text-muted)">{hint}</p> : null}
        </div>
      </div>
      {children}
      {action ? (
        "href" in action ? (
          <Link href={action.href} data-slot="button" className={cn(buttonVariants({ variant: "outline" }), ACTION_CLASS)}>
            {action.label}
          </Link>
        ) : (
          <Button type="button" variant="outline" className={ACTION_CLASS} onClick={action.onClick}>
            {action.label}
          </Button>
        )
      ) : null}
    </div>
  );
}
