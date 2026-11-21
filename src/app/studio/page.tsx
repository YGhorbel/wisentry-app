import { Suspense } from "react";
import { StudioHome } from "@/components/studio/StudioHome";
import { StudioHomeFromUrl } from "@/components/studio/StudioHomeFromUrl";

export default function StudioPage() {
  return (
    <Suspense fallback={<StudioHome />}>
      <StudioHomeFromUrl />
    </Suspense>
  );
}
