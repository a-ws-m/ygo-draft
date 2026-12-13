/**
 * The builder is a client-side tool (the working set lives in the browser and
 * publishes through `/api/cubes`), so it opts **out** of the root
 * `+layout.ts`'s `prerender = true` — a child route may override a parent's
 * option, and `prerender = false` excludes it from the prerender manifest so the
 * Worker SSRs it on request.
 */
export const prerender = false;
