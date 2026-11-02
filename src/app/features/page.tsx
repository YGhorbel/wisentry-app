import type { Metadata } from "next";
import { Community } from "@/components/features/Community";
import { FinalCta } from "@/components/features/FinalCta";
import { Hero } from "@/components/features/Hero";
import { Input } from "@/components/features/Input";
import { React } from "@/components/features/React";
import { Report } from "@/components/features/Report";
import { Where } from "@/components/features/Where";

export const metadata: Metadata = {
  robots: { index: false },
  title: "Features | Wisentry",
  description:
    "Wisentry shows B2C founders which social platforms and countries their users are on, and how prospective users are likely to react to their product.",
};

export default function Features() {
  return (
    <>
      <Hero />
      <Where />
      <React />
      <Input />
      <Report />
      <Community />
      <FinalCta />
    </>
  );
}
