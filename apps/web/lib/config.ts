// Public configuration. Only NEXT_PUBLIC_* values: they are built into the pages.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "/api";
export const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000";
export const LEGAL_DRAFT = process.env.NEXT_PUBLIC_LEGAL_DRAFT !== "false";
/** Shows "Continue with Google". Set to "true" only after the Google provider is set up in Supabase (docs/DEPLOY.md). */
export const GOOGLE_SIGN_IN = process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN === "true";
/** Search engines may index only when this is exactly "true" (production). Unset = blocked, so a dev build never leaks. */
export const INDEXABLE = process.env.NEXT_PUBLIC_INDEXABLE === "true";

/** Public URL of a stored brand image. The path is validated by the database, never typed by a visitor. */
export const imageUrl = (path: string | null | undefined) => (path ? `${SUPABASE_URL}/storage/v1/object/public/brand/${path}` : null);

/** The platform's own address (the root domain): where a business signs up. */
export const rootUrl = () => `${ROOT_DOMAIN.startsWith("localhost") ? "http" : "https"}://${ROOT_DOMAIN}`;

export const siteUrl =(slug: string, path = "") => {
  const scheme = ROOT_DOMAIN.startsWith("localhost") ? "http" : "https";
  return `${scheme}://${slug}.${ROOT_DOMAIN}${path}`;
};
