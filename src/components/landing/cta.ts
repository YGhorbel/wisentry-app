/** Where "Book a demo" points. Set NEXT_PUBLIC_BOOK_DEMO_URL to the real booking link; until then it jumps to the final CTA section so it is never dead. */
export const BOOK_DEMO_URL: string = process.env.NEXT_PUBLIC_BOOK_DEMO_URL?.trim() || "#final-cta";
export const BOOK_DEMO_IS_EXTERNAL: boolean = /^https?:\/\//i.test(BOOK_DEMO_URL);
/** "Get started" target until signup exists. */
export const GET_STARTED_HREF = "#sample-report";
