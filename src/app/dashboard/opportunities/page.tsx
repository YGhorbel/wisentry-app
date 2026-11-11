import { redirect } from "next/navigation";
import { sectionHref } from "@/lib/dashboard/sections";

export default function Page() {
  redirect(sectionHref("sources", "opportunities"));
}
