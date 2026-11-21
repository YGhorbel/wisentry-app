import { Skeleton } from "@/components/shadcn/skeleton";

/** Loading placeholder. Static fill when the user prefers reduced motion. */
export function StateSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading"
      className="flex min-w-0 max-w-full flex-col gap-3"
    >
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton
          key={i}
          className="h-12 w-full bg-[#e6eefb] motion-reduce:animate-none"
        />
      ))}
      <span className="sr-only">Loading</span>
    </div>
  );
}
