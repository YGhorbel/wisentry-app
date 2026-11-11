import type { Metadata } from "next";
import { LlmsSettings } from "@/components/dashboard/settings-view";

export const metadata: Metadata = { title: "LLMs" };

export default function Page() {
  return <LlmsSettings />;
}
