import { LoadingState } from "@/components/app/states";

export default function Loading() {
  return (
    <div className="p-4 sm:p-6">
      <h1 className="sr-only">Loading</h1>
      <LoadingState label="your board" rows={4} />
    </div>
  );
}
