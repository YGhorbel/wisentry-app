import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

type Props = {
  /** The page's one h1. */
  title: string;
  /** One plain line under the heading. */
  description?: ReactNode;
  children: ReactNode;
};

/**
 * The frame for /signin and /signin/verify (issue #246, section 2.4): the brand logo linked home, then a centred card,
 * at most 400px wide, on the app canvas. The logo file in public/brand/ is used as is.
 */
export function AuthFrame({ title, description, children }: Props) {
  return (
    <div className="flex min-h-dvh flex-col items-center bg-(--app-canvas) px-4 py-10 text-(--app-text) sm:py-16">
      <header className="flex w-full max-w-[400px] justify-center sm:justify-start">
        <Link href="/" className="inline-flex min-h-11 items-center rounded-(--app-radius-control)">
          <Image
            src="/brand/wisentry-logo-azure.svg"
            alt="Wisentry home"
            width={140}
            height={32}
            unoptimized
            priority
            className="h-8 w-auto"
          />
        </Link>
      </header>
      <main
        id="main"
        className="mt-6 flex w-full max-w-[400px] flex-col gap-6 rounded-(--app-radius-card) border border-(--app-divider) bg-(--app-surface) p-6 shadow-(--app-shadow-card) sm:mt-8 sm:p-8"
      >
        <div className="flex flex-col gap-2">
          <h1 className="text-(length:--app-font-h1-home) font-semibold leading-tight text-(--app-heading)">{title}</h1>
          {description ? <p className="text-base text-(--app-text-muted)">{description}</p> : null}
        </div>
        {children}
      </main>
    </div>
  );
}
