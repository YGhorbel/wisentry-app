/** Illustrative sample posts for the platform feed. Every name, handle, number and quote here is invented: no real people,
 *  accounts, brands or statistics. The feed is labelled SAMPLE on the page. Topics are everyday B2C customer problems
 *  (skincare, fitness, food, pets, money, language, home, running, coffee, baby, travel, fashion) written the way each
 *  platform's users actually talk. `tone` picks a gradient placeholder for the media, so no photo or video is hosted. */

export type MediaIcon =
  | "spa" | "dumbbell" | "bowl" | "paw" | "piggy" | "language" | "house" | "run" | "coffee" | "baby" | "plane" | "shirt";

/** What Wisentry would read from a post, using the page's three evidence types: o = observed signal, i = AI interpretation,
 *  h = hypothesis to test. Sample wording only, like the posts themselves. */
export type Insight = readonly ["o" | "i" | "h", string];

type PostBody =
  | { p: "reddit"; sub: string; user: string; age: string; title: string; body?: string; up: string; comments: string }
  | { p: "x"; img?: string; name: string; handle: string; age: string; text: string; replies: string; reposts: string; likes: string }
  | { p: "threads"; img?: string; handle: string; age: string; text: string; likes: string; replies: string }
  | { p: "instagram"; handle: string; caption: string; likes: string; tone: number; icon: MediaIcon }
  | { p: "tiktok"; handle: string; caption: string; sound: string; likes: string; comments: string; tone: number; icon: MediaIcon }
  | { p: "youtube"; channel: string; title: string; views: string; age: string; dur: string; tone: number; icon: MediaIcon }
  | { p: "facebook"; img?: string; name: string; group: string; age: string; text: string; reactions: string; comments: string }
  | { p: "discord"; img?: string; server: string; channel: string; user: string; time: string; text: string; replies: string; tone: number }
  | { p: "whatsapp"; group: string; name: string; text: string; time: string };

export const IMG = {
  ava: "https://cdn.21st.dev/assets/mirror/55/55cf6231499bcdc496f15ff1d28d4170ac9b99e9279495caa44fca70886d8b2e.jpg",
  ana: "https://cdn.21st.dev/assets/mirror/f0/f07b84f12ef125cbb837a7bd64da401992f5f62bd55fee10d01cd3dcc8abae80.jpg",
  mat: "https://cdn.21st.dev/assets/mirror/7c/7c0d2aa99715b15c218385f5679347782843c02f939d8eee6f9cb1cad6ba6ed0.jpg",
  maya: "https://cdn.21st.dev/assets/mirror/f8/f8f2ddc445b6b2318430260bdebb665c9415865827230565aa42f57c9c794baf.jpg",
  noah: "https://cdn.21st.dev/assets/mirror/ae/ae1d49872fdd6f8d9aa933f6ca8bce8cb1ba7e87dfb9d2926661184cb7bfe26d.jpg",
  luc: "https://cdn.21st.dev/assets/mirror/9a/9aac54d62e727561f6958213b8a3649230a3bba61ba5ddf63c69d3c6e4aecb0a.jpg",
  haru: "https://cdn.21st.dev/assets/mirror/e5/e55f3cdab57eb4084f7006cfe9f7f047e638e1b257a53498aaed14b83087152a.jpg",
  emma: "https://cdn.21st.dev/assets/mirror/03/03410c155320ba33ecb8d798807c6c9610f33b2b2acdd4ed961a68185806df79.jpg",
};

export type Post = PostBody & { ins: Insight };

/** The page's three evidence types, in chart colours that keep white text readable (azure, violet, deep amber). */
export const KINDS = {
  o: { label: "Observed signal", color: "#0A6CFF" },
  i: { label: "AI interpretation", color: "#7C3AED" },
  h: { label: "Hypothesis", color: "#B45309" },
} as const;
export type Kind = keyof typeof KINDS;

/** Four columns for the tilted marquee; each mixes platforms so no column reads as one network. */
export const FEED_COLUMNS: Post[][] = [
  [
    { p: "reddit", ins: ["o", "Asks if a 10-step routine beats one product"], sub: "r/SkincareAddiction", user: "u/dewy_not_oily", age: "5h", title: "Is a 10-step routine actually worth it, or am I just paying for the shelf?", body: "Three months in, one product did most of the work. Which would you keep?", up: "2.1k", comments: "384" },
    { p: "tiktok", ins: ["o", "Desk-job back pain, wants a 3-minute fix"], handle: "@morning.reset", caption: "my 3-minute stretch before work that fixed my back #deskjob", sound: "original sound", likes: "48.2K", comments: "612", tone: 3, icon: "dumbbell" },
    { p: "x", ins: ["i", "Meal-prep apps assume cooking is the hobby"], img: IMG.maya, name: "Maya Patel", handle: "@maya", age: "2h", text: "Meal-prep apps all assume you love cooking on Sundays. I just want dinner sorted for 4 nights.", replies: "41", reposts: "63", likes: "1.4K" },
    { p: "youtube", ins: ["o", "Compares budget espresso setups"], channel: "Quiet Kitchen Co.", title: "I tried every budget espresso setup so you don't have to", views: "182K views", age: "3 weeks ago", dur: "14:08", tone: 1, icon: "coffee" },
    { p: "whatsapp", ins: ["o", "Picky dog, third food brand this month"], group: "Dog parents - Eastside", name: "Marta", text: "Anyone found a grain-free food the picky ones actually finish? Third brand this month 😩", time: "18:42" },
  ],
  [
    { p: "instagram", ins: ["i", "Buying less: rotation matters more than volume"], handle: "wardrobe.slowly", caption: "Bought less this year. Wore more. Here is what stayed in the rotation.", likes: "9,846", tone: 4, icon: "shirt" },
    { p: "facebook", ins: ["o", "Parents compare sleep sack vs swaddle at 4 months"], img: IMG.emma, name: "Emma Lee", group: "New Parents: Night Shift Club", age: "1d", text: "Sleep sack vs swaddle at 4 months, what finally worked for you? We are running on fumes.", reactions: "212", comments: "96" },
    { p: "discord", ins: ["i", "Language-app streaks fade around week 3"], server: "LinguaLounge", channel: "#beginners", img: IMG.mat, user: "mateo_r", time: "Today at 6:42 PM", replies: "12 Replies", text: "does anyone actually finish a language app streak past week 3? or is it just me", tone: 2 },
    { p: "reddit", ins: ["o", "Asks which budgeting app lasts a full year"], sub: "r/personalfinance", user: "u/budget_in_progress", age: "9h", title: "Which budgeting app did you stick with for a full year, and why?", up: "1.7k", comments: "521" },
    { p: "threads", ins: ["i", "Unsure if packing cubes help or add bulk"], img: IMG.luc, handle: "@luc", age: "3h", text: "Packing cubes: life changing or just a way to carry more stuff? Honest answers only.", likes: "832", replies: "74" },
  ],
  [
    { p: "tiktok", ins: ["h", "Test a raised-bowl alternative for picky dogs"], handle: "@pawsandplans", caption: "he will NOT eat from a bowl anymore, so I tried this #dogtok", sound: "Lo-fi beat - sample", likes: "126K", comments: "2,041", tone: 0, icon: "paw" },
    { p: "x", ins: ["i", "Shoppers cannot predict shoe lifespan before buying"], img: IMG.noah, name: "Noah Smith", handle: "@noah", age: "6h", text: "Ran in three pairs this month. The cheap ones lasted longest. Why is this so hard to know before buying?", replies: "28", reposts: "35", likes: "902" },
    { p: "instagram", ins: ["o", "One drawer at a time: organising small flats"], handle: "tiny.home.notes", caption: "Small flat, big storage problem. Day 12 of fixing one drawer at a time.", likes: "4,213", tone: 5, icon: "house" },
    { p: "facebook", ins: ["o", "Debates carry-on only for 10 days"], img: IMG.ana, name: "Ana Miller", group: "Weekend Trips & Packing Tips", age: "2d", text: "Carry-on only for 10 days. Realistic or am I kidding myself? Photos of your bags welcome!", reactions: "389", comments: "142" },
    { p: "youtube", ins: ["i", "Tracking spend for 90 days builds trust"], channel: "Everyday Budget", title: "I tracked every expense for 90 days. Here is what surprised me", views: "64K views", age: "5 days ago", dur: "11:32", tone: 2, icon: "piggy" },
  ],
  [
    { p: "discord", ins: ["h", "Test a small-space gear bundle"], server: "Home Gym Crew", channel: "#gear-talk", img: IMG.ava, user: "ava.g", time: "Today at 9:05 AM", replies: "7 Replies", text: "adjustable dumbbells or a rack? small apartment, 2 people sharing", tone: 3 },
    { p: "reddit", ins: ["h", "Test weekly flavour swaps to cut prep fatigue"], sub: "r/MealPrepSunday", user: "u/rice_and_regret", age: "1d", title: "Week 6: still eating the same chicken bowl. How do you keep prep from getting boring?", up: "3.4k", comments: "290" },
    { p: "whatsapp", ins: ["h", "Test a flat-foot fit guide for runners"], group: "Run Club Thursday", name: "Aki", text: "Does anyone know a shoe that works for flat feet and is not the usual brand?", time: "07:15" },
    { p: "tiktok", ins: ["o", "New parents share 5-hour sleep wins by night 4"], handle: "@baby.sleep.diary", caption: "night 4 of the new routine. Not magic, but we got 5 hours #newmom", sound: "original sound", likes: "21.9K", comments: "407", tone: 1, icon: "baby" },
    { p: "threads", ins: ["h", "Test shade-inclusive sunscreen messaging"], img: IMG.haru, handle: "@haru", age: "7h", text: "Sunscreen that does not leave a white cast on deeper skin tones: drop your finds below.", likes: "1.1K", replies: "163" },
  ],
];

export const FEED_PLATFORMS = ["Reddit", "X", "Threads", "Instagram", "TikTok", "YouTube", "Facebook", "Discord", "WhatsApp"] as const;
