import type { Metadata } from "next";
import { PromptsSettings } from "@/components/dashboard/settings-view";

export const metadata: Metadata = { title: "Prompts" };

export default function Page() {
  return <PromptsSettings />;
}
