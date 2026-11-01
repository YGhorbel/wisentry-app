import { createCollection } from "@/lib/collection";

/** /blog, from `content/blog/*.md`. */
export const blog = createCollection("blog", "Blog post", "Blog");
