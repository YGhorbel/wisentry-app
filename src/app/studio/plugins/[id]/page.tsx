import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PLUGIN_IDS } from "@/lib/studio";
import { getPluginDoc } from "@/lib/studio/plugin-docs";

type Props = { params: Promise<{ id: string }> };

const robots = { index: false, follow: false };

/** One page per plugin id; any other id is a 404. */
export function generateStaticParams() {
  return PLUGIN_IDS.map((id) => ({ id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const doc = getPluginDoc((await params).id);
  return { title: doc ? doc.title : "Plugin not found", robots };
}

const prose =
  "min-w-0 text-(--app-text) [overflow-wrap:anywhere] [&_a]:text-(--app-link) [&_a]:underline [&_code]:rounded [&_code]:bg-(--app-sidebar) [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_h2]:mt-8 [&_h2]:mb-2 [&_h2]:text-xl [&_li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mt-3 [&_ul]:list-disc [&_ul]:pl-6";

/** "How to connect" for one plugin (H16). Static, trusted markdown from `content/plugins/`: names of env vars only, never a value or a field to type one. */
export default async function PluginConnectPage({ params }: Props) {
  const doc = getPluginDoc((await params).id);
  if (!doc) notFound();
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5 px-4 py-8">
      <Link href="/studio/plugins" className="w-fit text-sm text-(--app-link) underline">
        Back to Plugins
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl sm:text-4xl">{doc.title}</h1>
        <p className="text-(--app-text-muted)">{doc.summary}</p>
      </div>
      <div className={prose} dangerouslySetInnerHTML={{ __html: doc.html }} />
    </div>
  );
}
