import { CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

/** The one retry label, everywhere in the app. */
export const RETRY_LABEL = "Try again";

type Props = {
  /** A plain line: what failed and that nothing was lost. Never the raw error. */
  message: ReactNode;
  /** Shows "Try again" when given. */
  onRetry?: () => void;
  retryDisabled?: boolean;
  icon?: ReactNode;
  /** Lets a form field point at the alert with `aria-describedby`. */
  id?: string;
  className?: string;
};

/** A neutral alert (never red), with "Try again" when the failure is retryable. */
export function ErrorState({ message, onRetry, retryDisabled, icon, id, className }: Props) {
  return (
    <div
      id={id}
      role="alert"
      className={cn(
        "flex min-w-0 max-w-full flex-col gap-3 rounded-(--app-radius-card) border border-(--app-divider) bg-(--app-canvas) p-4 text-sm text-(--app-text)",
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0 text-(--app-text-muted) [&_svg]:size-5">
          {icon ?? <CircleAlertIcon aria-hidden />}
        </span>
        <div className="min-w-0 break-words font-medium">{message}</div>
      </div>
      {onRetry ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 self-start"
          disabled={retryDisabled}
          onClick={onRetry}
        >
          {RETRY_LABEL}
        </Button>
      ) : null}
    </div>
  );
}
