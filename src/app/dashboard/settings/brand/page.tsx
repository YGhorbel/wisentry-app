import type { Metadata } from "next";
import { BrandSettings } from "@/components/dashboard/settings-view";

export const metadata: Metadata = { title: "Brand" };

export default function Page() {
  return <BrandSettings />;
}
