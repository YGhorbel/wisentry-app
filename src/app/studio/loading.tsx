import { LoadingState } from "@/components/app/states";

export default function StudioLoading() {
  return (
    <div className="mx-auto flex w-full min-w-0 max-w-2xl flex-col gap-4 p-4 sm:p-6">
      <h1 className="sr-only">Loading</h1>
      <LoadingState rows={4} />
    </div>
  );
}
