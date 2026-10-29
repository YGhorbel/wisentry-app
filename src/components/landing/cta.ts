/** Where "Book a demo" points. Set NEXT_PUBLIC_BOOK_DEMO_URL to the real booking link; until then it opens a new Google Meet. */
export const BOOK_DEMO_URL: string = process.env.NEXT_PUBLIC_BOOK_DEMO_URL?.trim() || "https://meet.google.com/new";
export const BOOK_DEMO_IS_EXTERNAL: boolean = /^https?:\/\//i.test(BOOK_DEMO_URL);
/** "Get started" target until signup exists. */
export const GET_STARTED_HREF = "#sources";
/** Where "Join our Discord community" points. Set NEXT_PUBLIC_DISCORD_URL to the real invite link; until then it opens discord.com. */
export const DISCORD_URL: string = process.env.NEXT_PUBLIC_DISCORD_URL?.trim() || "https://discord.com";
