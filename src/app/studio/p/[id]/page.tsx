import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlaygroundView } from "@/components/studio/PlaygroundView";
import { SAMPLE_PLAYGROUND } from "@/lib/studio";

export const metadata: Metadata = { title: "Playground", robots: { index: false, follow: false } };

/** Only sample playgrounds exist until the playground agent (ST4) and storage do. Any other id is a 404. */
const KNOWN = [SAMPLE_PLAYGROUND];

export function generateStaticParams() {
  return KNOWN.map((p) => ({ id: p.id }));
}

export default async function PlaygroundPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const playground = KNOWN.find((p) => p.id === id);
  if (!playground) notFound();
  return <PlaygroundView playground={playground} />;
}
