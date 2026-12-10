import { Skeleton } from "@/components/shadcn/skeleton";
import { cn } from "@/lib/utils";

type Props = {
  /** What is loading, read as "Loading {label}". */
  label?: string;
  rows?: number;
  /** Height of each skeleton row, as a Tailwind class. */
  rowClassName?: string;
};

/** Skeleton rows announced as a busy status. No motion under reduced motion. */
export function LoadingState({ label, rows = 3, rowClassName = "h-12" }: Props) {
  const text = label ? `Loading ${label}` : "Loading";
  return (
    <div role="status" aria-busy="true" aria-label={text} className="flex min-w-0 flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton
          key={i}
          className={cn("w-full rounded-(--app-radius-card) motion-reduce:animate-none", rowClassName)}
        />
      ))}
      <span className="sr-only">{text}</span>
    </div>
  );
}
