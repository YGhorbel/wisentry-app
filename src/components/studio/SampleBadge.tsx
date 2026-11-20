import { Badge } from "@/components/shadcn/badge";

/** Shown wherever data is sample. Text, never colour alone. */
export function SampleBadge() {
  return (
    <Badge variant="outline" className="border-[#d9e6fa] bg-white text-[#4a5878]">
      Sample data
    </Badge>
  );
}
