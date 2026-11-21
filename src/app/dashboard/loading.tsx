import { StateSkeleton } from "@/components/dashboard/state-skeleton";

export default function Loading() {
  return (
    <div className="p-4 sm:p-6">
      <StateSkeleton rows={4} />
    </div>
  );
}
